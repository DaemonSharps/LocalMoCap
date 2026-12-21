import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startTake} from '../src/take.js';

test('motion survives without MediaRecorder and keeps its time origin and end', async()=>{
  const take=startTake({},1000);
  assert.equal(take.push({time:-1}),false);
  assert.equal(take.push({time:NaN}),false);
  const a={time:.15,pose:[1]};
  assert.equal(take.push(a),true);
  assert.equal(take.push(a),false);
  assert.equal(take.push({time:.14}),false);
  assert.equal(take.push({time:.58,pose:[2]}),true);
  assert.equal(take.count,2);
  const done=take.finish(2200);
  assert.equal(take.push({time:4}),false);
  assert.equal(take.finish(4000),done);
  const result=await done;
  assert.equal(result.blob,null);
  assert.equal(result.duration,1.2);
  assert.deepEqual(result.frames.map(f=>f.time),[0,.15,.58,1.2]);
  assert.deepEqual(result.frames.map(f=>f.pose[0]),[1,1,2,2]);
  assert.equal(a.time,.15);
});

test('sample limit includes padded endpoints and no final duplicate', async()=>{
  const take=startTake(null,0);
  for(let i=1;i<=9000;i++) assert.ok(take.push({time:i/30}));
  assert.equal(take.count,9000);
  assert.equal(take.push({time:301}),false);
  const {frames}=await take.finish(301000);
  assert.equal(frames.length,9000);
  assert.equal(frames[0].time,0);
  assert.equal(frames.at(-1).time,301);
  assert.ok(frames.every((f,i)=>!i||f.time>frames[i-1].time));

  const two=startTake(null,0);
  two.push({time:0});
  two.push({time:1});
  assert.equal((await two.finish(1000)).frames.length,2);
});

// Tiny EBML structure with the same streaming size markers used by Chrome.
const webm = Buffer.from(
  '1a45dfa3801853806701ffffffffffffff1549a966872ad7b1830f4240'+
  '1654ae6b801f43b67501ffffffffffffffe78100','hex');

test('video track isolation, WebM timestamps and fallback paths',async t=>{
  const track={kind:'video',readyState:'live',stop:()=>assert.fail('stopped original stream')};
  const stream={getVideoTracks:()=>[track],getTracks:()=>[track,{kind:'audio'}]};
  const originals=[globalThis.MediaStream,globalThis.MediaRecorder];
  t.after(()=>{
    [globalThis.MediaStream,globalThis.MediaRecorder]=originals;
  });
  let active;
  let bytes=webm;
  globalThis.MediaStream=class {
    constructor(tracks){this.tracks=tracks}
  };
  globalThis.MediaRecorder=class {
    static isTypeSupported(type){return type==='video/webm;codecs=vp8'}
    constructor(stream){this.stream=stream;active=this}
    start(){this.state='recording'}
    stop(){
      this.state='inactive';
      queueMicrotask(()=>{
        this.ondataavailable?.({data:new Blob([bytes])});
        this.onstop?.();
      });
    }
  };

  const take=startTake(stream,10);
  assert.deepEqual(active.stream.tracks,[track]);
  take.push({time:.2});
  const result=await take.finish(2010);
  assert.equal(result.blob.type,'video/webm');
  const data=Buffer.from(await result.blob.arrayBuffer());
  assert.equal(data.length,webm.length+11);
  const duration=data.indexOf(Buffer.from('448988','hex'));
  assert.ok(duration>=0);
  assert.equal(data.readDoubleBE(duration+3),2000);
  assert.equal(data.readBigUInt64BE(9), 0x01ffffffffffffffn);
  assert.equal(data[21],0x92);
  assert.ok(data.subarray(-15).equals(webm.subarray(-15)));

  // Existing finite segments stay correctly sized with finite clusters.
  bytes=Buffer.from(webm);
  bytes.writeBigUInt64BE((1n<<56n)+BigInt(bytes.length-17),9);
  bytes.writeBigUInt64BE((1n<<56n)+3n,bytes.length-11);
  const known=await startTake(stream,0).finish(500);
  const finite=Buffer.from(await known.blob.arrayBuffer());
  assert.equal(finite.readBigUInt64BE(9),(1n<<56n)+BigInt(finite.length-17));

  const dropped=startTake(stream,0);
  dropped.push({time:0});
  dropped.discard();
  assert.equal(active.state,'inactive');
  assert.equal(dropped.count,0);
  assert.deepEqual(await dropped.finish(500),{frames:[],duration:0,blob:null});
  const failed=startTake(stream,0);
  failed.push({time:0});
  active.onerror();
  const fallback=await failed.finish(500);
  assert.equal(fallback.blob,null);
  assert.equal(fallback.frames.length,2);
  const interrupted=startTake(stream,0);
  active.stop();
  assert.equal((await interrupted.finish(500)).blob,null);
  bytes=new Uint8Array([0x01]);
  assert.equal((await startTake(stream,0).finish(500)).blob,null);
});
