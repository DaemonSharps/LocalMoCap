import { PoseLandmarker, HandLandmarker } from '@mediapipe/tasks-vision';

function assets() {
  const data = JSON.parse(document.getElementById('assets').textContent);
  const bytes = key => {
    const str = atob(data[key]);
    const b = new Uint8Array(str.length);
    for (let i=0; i<str.length; ++i) b[i]=str.charCodeAt(i);
    return b;
  };
  const url = (key,type) => URL.createObjectURL(new Blob([bytes(key)],{type}));
  return {
    wasm: {wasmLoaderPath:url('js','text/javascript'), wasmBinaryPath:url('wasm','application/wasm')},
    pose:bytes('pose'), hand:bytes('hand')
  };
}
let cached;
const midpoint = (a,b) => ({x:(a.x+b.x)/2, y:(a.y+b.y)/2});
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const visible = a => a && a.visibility >= .35;

// Look at full-resolution wrist crops even for wide shots. Match the wrist
// in source pixels: handedness labels assume a mirrored selfie camera.
function detectHand(detector, video, p, side, ctx) {
  const wrist = p[15+side], elbow = p[13+side];
  if (!visible(wrist)) return;
  const center = midpoint(p[17+side],p[19+side]);
  const torso = dist(midpoint(p[11],p[12]),midpoint(p[23],p[24]));
  const size = Math.max(50, Math.min(Math.max(video.videoWidth,video.videoHeight),
    Math.max(4*dist(wrist,center),1.65*dist(elbow,wrist),.76*torso)));
  const x = center.x - size/2, y = center.y - size/2;
  const canvas = ctx.canvas;
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(video,x,y,size,size,0,0,canvas.width,canvas.height);
  const r = detector.detect(canvas);
  if (!r.landmarks.length) return;
  const xy = r.landmarks[0].map(pt=>({x:x+size*pt.x,y:y+size*pt.y}));
  if (dist(xy[0],wrist) > size*.29) return;
  return {xy,world:r.worldLandmarks[0],error:dist(xy[0],wrist)};
}

function seek(video,t) {
  if(video.currentTime === t && video.readyState>=2 && !video.seeking) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const done = () => {cleanup(); resolve()};
    const fail = () => {cleanup(); reject(new Error('Ошибка чтения кадра. Попробуйте MP4 с кодеком H.264.'))};
    const timer = setTimeout(fail,12000);
    function cleanup() {
      clearTimeout(timer);
      video.removeEventListener('seeked',done);
      video.removeEventListener('error',fail);
    }
    video.addEventListener('seeked',done);
    video.addEventListener('error',fail);
    video.currentTime = t;
  });
}

export async function analyze(video, {fps, fingers, signal, progress}) {
  const total = Math.ceil(video.duration * fps);
  if(total<2) throw new Error('Слишком короткое видео. Выберите более длинный ролик.');
  if(total>9000) throw new Error('Больше 9000 кадров. Уменьшите частоту или разделите видео на части.');
  cached ??= assets();
  const frames = [];
  let body, hand;
  try {
    body = await PoseLandmarker.createFromOptions(cached.wasm,{
      baseOptions:{modelAssetBuffer:cached.pose,delegate:'CPU'},runningMode:'VIDEO', numPoses:1
    });
    if (fingers) hand = await HandLandmarker.createFromOptions(cached.wasm,{
      baseOptions:{modelAssetBuffer:cached.hand,delegate:'CPU'},runningMode:'IMAGE',
      numHands:1, minHandDetectionConfidence:.38, minHandPresenceConfidence:.4
    });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 320;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    const w=video.videoWidth,h=video.videoHeight;
    // A fixed-size surface also handles video decoders with no first-frame
    // WebGL texture and limits body inference uploads for 4K footage.
    const source = document.createElement('canvas');
    const scale = Math.min(1,1280/Math.max(w,h));
    source.width=Math.round(w*scale);
    source.height=Math.round(h*scale);
    const sourceCtx=source.getContext('2d',{willReadFrequently:true});
    let origin;
    for(let i=0;i<total;i++) {
      signal.throwIfAborted();
      const time = i/fps;
      await seek(video,time);
      sourceCtx.drawImage(video,0,0,source.width,source.height);
      const result = body.detectForVideo(source, 1+Math.round(time*1000));
      const p = result.landmarks[0]?.map(pt=>({x:pt.x*w,y:pt.y*h,visibility:pt.visibility}));
      const f = {time,pose:result.worldLandmarks[0]??null,points:p};
      if(p) {
        // MediaPipe can extrapolate invisible legs well outside a cropped shot.
        p.forEach((point,j)=>{
          if(point.x<0 || point.y<0 || point.x>w || point.y>h) {
            point.visibility=0;
            f.pose[j].visibility=0;
          }
        });
        if([11,12,23,24].every(j=>visible(p[j]))) {
          const hip = midpoint(p[23],p[24]);
          const size = dist(hip,midpoint(p[11],p[12]));
          if(size>10) {
            origin ??= {...hip,scale:.47/size};
            f.root = [(hip.x-origin.x)*origin.scale,(origin.y-hip.y)*origin.scale,0];
          }
        }
        if(hand) {
          const hands = [0,1].map(side=>detectHand(hand,video,p,side,ctx));
          const [a,b]=hands;
          if(a && b && dist(a.xy[0],b.xy[0])<.3*Math.max(dist(a.xy[0],a.xy[9]),dist(b.xy[0],b.xy[9]))) {
            hands[a.error > b.error ? 0 : 1] = null;
          }
          f.left = hands[0]?.world;
          f.right = hands[1]?.world;
          f.leftXY = hands[0]?.xy;
          f.rightXY = hands[1]?.xy;
        }
      }
      frames.push(f);
      progress(f,i+1,total);
      if (i%4===0) await new Promise(resolve=>setTimeout(resolve,0));
    }
    signal.throwIfAborted();
    if(frames.at(-1).time < video.duration-1e-5)
      frames.push({...frames.at(-1),time:video.duration});
    return frames;
  } finally {
    body?.close();
    hand?.close();
  }
}
