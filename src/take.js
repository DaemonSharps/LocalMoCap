export const MAX_SAMPLES = 9000;

// Chrome records a streaming WebM. Read only the metadata, keeping the large
// encoded clusters as Blob slices. EBML sizes use a leading width marker.
function element(bytes, at) {
  function width(i) {
    if (!bytes[i]) throw new Error('Invalid EBML header');
    return Math.clz32(bytes[i]) - 23;
  }
  const idWidth = width(at);
  if (idWidth > 4) throw new Error('Invalid EBML ID');
  let id = 0;
  for (let j = 0; j < idWidth; j++) id = id * 256 + bytes[at+j];
  const sizeAt = at + idWidth;
  const n = width(sizeAt);
  const start = sizeAt+n;
  if (start > bytes.length) throw new Error('Truncated EBML header');
  let size = bytes[sizeAt] & (255 >> n);
  let unknown = size === (255 >> n);
  for (let j=sizeAt+1; j<start; j++) {
    size = size*256 + bytes[j];
    unknown = unknown && bytes[j]===255;
  }
  return {id, sizeAt, n, start, end:unknown ? Infinity : start + size};
}

function sizeField(size, width) {
  // Reserve the all-ones value for an unknown size.
  const bits = n => 1n << BigInt(7*n);
  let length = width;
  while (length <= 8 && BigInt(size) >= bits(length)-1n) length++;
  if (length>8) throw new Error('Too large');
  const bytes = new Uint8Array(length);
  let value = bits(length) + BigInt(size);
  for (let i=length-1; i>=0; i--) {
    bytes[i] = Number(value & 255n);
    value >>= 8n;
  }
  return bytes;
}

async function timedWebM(blob, seconds) {
  const bytes = new Uint8Array(await blob.slice(0,65536).arrayBuffer());
  const header = element(bytes,0);
  if (header.id !== 0x1a45dfa3 || seconds<=0) return null;
  const segment = element(bytes,header.end);
  if (segment.id !== 0x18538067) return null;
  let info, indexed=false, cluster;
  for(let at=segment.start; at<bytes.length;) {
    const field = element(bytes,at);
    if(field.id === 0x114d9b74 || field.id === 0x1c53bb6b) indexed=true;
    if(field.id === 0x1549a966) info=field;
    if(field.id === 0x1f43b675) {
      if(field.start<blob.size) cluster=field;
      break;
    }
    at = field.end;
  }
  if(!cluster || !info || info.end>bytes.length) return null;
  let unit=1e6;
  for(let at=info.start; at<info.end;) {
    const field = element(bytes,at);
    if (field.end>info.end) return null;
    // Keep an existing muxer's duration and index offsets intact.
    if(field.id===0x4489) return blob;
    if(field.id===0x2ad7b1) {
      unit=0;
      for(let j=field.start;j<field.end;j++) unit=unit*256+bytes[j];
    }
    at = field.end;
  }
  if (indexed || !unit) return null;
  const duration=new Uint8Array(11);
  duration.set([0x44,0x89,0x88]);
  new DataView(duration.buffer).setFloat64(3,seconds*1e9/unit);
  const infoSize = sizeField(info.end-info.start+duration.length, info.n);
  // Streaming clusters lack a size. Their enclosing segment must retain
  // its unknown-size marker even though Info now contains a finite duration.
  const segmentSize = segment.end===Infinity || cluster.end===Infinity
    ? Uint8Array.of(0x01,0xff,0xff,0xff,0xff,0xff,0xff,0xff)
    : sizeField(blob.size-segment.start+duration.length+infoSize.length-info.n, segment.n);
  return new Blob([
    bytes.subarray(0,segment.sizeAt), segmentSize,
    bytes.subarray(segment.start,info.sizeAt), infoSize,
    bytes.subarray(info.start,info.end), duration, blob.slice(info.end)
  ], {type:'video/webm'});
}

function videoCapture(stream) {
  const chunks=[];
  let recorder, done, timer;
  const stopped = new Promise(resolve=>{done=resolve});
  const cleanup = ok=>{
    clearTimeout(timer);
    recorder.ondataavailable=recorder.onstop=recorder.onerror=null;
    const blob = ok && chunks.length ? new Blob(chunks,{type:'video/webm'}) : null;
    chunks.length=0;
    done(blob);
  };
  function cancel() {
    cleanup(false);
    try { if (recorder.state!=='inactive') recorder.stop() } catch {}
  }
  let finishing=false;
  try {
    const track=stream.getVideoTracks().find(t=>t.readyState!=='ended');
    if (!track) return null;
    const mimeType=['video/webm;codecs=vp8','video/webm;codecs=vp9','video/webm']
      .find(type=>MediaRecorder.isTypeSupported(type));
    if(!mimeType) return null;
    // Only the video track is borrowed. Stopping the recorder must never
    // terminate the preview or alter the camera's tracks.
    recorder=new MediaRecorder(new MediaStream([track]),{mimeType});
    recorder.ondataavailable=e=>{ if(e.data?.size) chunks.push(e.data) };
    recorder.onerror=cancel;
    recorder.onstop=()=>cleanup(finishing && track.readyState!=='ended');
    recorder.start(1000);
  } catch {
    if(recorder) cancel();
    return null;
  }
  return {
    cancel,
    async finish(seconds) {
      if(recorder.state==='inactive') return null;
      finishing=true;
      try {
        timer=setTimeout(cancel,5000);
        recorder.stop();
        const data=await stopped;
        return data && await timedWebM(data,seconds);
      } catch {
        cancel();
        return null;
      }
    }
  };
}

export function startTake(stream, now=performance.now()) {
  const video=videoCapture(stream);
  const samples=[];
  let pending;
  return {
    get count(){return samples.length},
    push(frame) {
      const t=frame?.time;
      if(pending || samples.length>=MAX_SAMPLES || !Number.isFinite(t) || t<0 ||
          (samples.length && t<=samples.at(-1).time)) return false;
      samples.push({...frame});
      return true;
    },
    finish(end=performance.now()) {
      if(pending) return pending;
      const duration=Math.max(samples.at(-1)?.time??0,Number.isFinite(end-now)?(end-now)/1000:0);
      const frames=samples.slice();
      if(frames.length && frames[0].time>0) frames.unshift({...frames[0],time:0});
      if(frames.length && frames.at(-1).time<duration)
        frames.push({...frames.at(-1),time:duration});
      // If both endpoints were inserted at the limit, thin the interior only.
      if(frames.length>MAX_SAMPLES) frames.splice(Math.floor(MAX_SAMPLES/2),frames.length-MAX_SAMPLES);
      pending=Promise.resolve(video?.finish(duration)).then(blob=>({frames,duration,blob:blob??null}));
      return pending;
    },
    discard() {
      if(pending) return;
      samples.length=0;
      video?.cancel();
      pending=Promise.resolve({frames:[],duration:0,blob:null});
    }
  };
}
