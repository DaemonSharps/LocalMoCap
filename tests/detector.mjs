import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PoseLandmarker, HandLandmarker, FaceLandmarker} from '@mediapipe/tasks-vision';
import {openDetector,analyze} from '../src/detect.js';

// Deterministic camera + MediaPipe stubs. Check the session lifecycle without
// a physical webcam and explicitly exercise graph initialization and GPU errors.
const assets=JSON.stringify({js:'',wasm:'',pose:'',hand:'',face:''});
globalThis.document={
  getElementById:()=>({textContent:assets}),
  createElement:()=>({
    getContext(type) {
      if(type==='webgl2') return {getExtension:()=>null};
      return {
        canvas:this,fillRect(){},
        drawImage(source) {this.canvas.shift=source.shift},
        getImageData(){return {data:new Uint8ClampedArray(this.canvas.width*this.canvas.height*4)}}
      };
    }
  })
};

function setup({failGPUAt,failInit,onOpen}={}) {
  const calls=[],closed=[],reports=[];
  const video=Object.assign(new EventTarget(),{videoWidth:640,videoHeight:480,shift:0});
  const options={mode:'auto',report:mode=>reports.push(mode)};
  const graph=(name,model)=>async (_, {baseOptions:{delegate}})=>{
    if (failInit===name) throw new Error('Model unavailable');
    onOpen?.(name,delegate,video);
    return {...model(delegate),close(){closed.push(delegate+name)}};
  };
  PoseLandmarker.createFromOptions=graph('body',delegate=>({
    detectForVideo(canvas,ms) {
      calls.push({delegate,ms});
      if (delegate==='GPU' && calls.length===failGPUAt) throw new Error('GPU failed');
      const pose=Array.from({length:33},(_,i)=>({
        x:(i%2 ? .6 : .4)+canvas.shift,y:i<23 ? .3 : .7,z:0,visibility:1
      }));
      return {landmarks:[pose],worldLandmarks:[structuredClone(pose)]};
    }
  }));
  HandLandmarker.createFromOptions=graph('hands',()=>({
    detect() {
      const points=Array.from({length:21},()=>({x:.5,y:.5,z:0}));
      return {landmarks:[points],worldLandmarks:[points]};
    }
  }));
  FaceLandmarker.createFromOptions=graph('face',()=>({
    detect() {
      return {
        faceLandmarks:[Array(478).fill({x:.5,y:.5})],
        faceBlendshapes:[{categories:[{categoryName:'jawOpen',score:.35}]}]
      };
    }
  }));
  return {calls,closed,reports,video,options};
}

test('live preview, time restart, sub-millisecond samples and position reset',async()=>{
  const {video,options,calls,closed}=setup();
  const d=await openDetector(video,{...options,fingers:true,face:true,
    markers:{left:'#ff0099',right:'#00ffff'}});
  const first=await d.sample(3);
  assert.equal(first.time,3);
  assert.deepEqual(first.root,[0,0,0]);
  assert.equal(first.points.length,33);
  assert.equal(first.left.length,21);
  assert.equal(first.rightXY.length,21);
  assert.equal(first.face.jawOpen,.35);
  assert.ok(first.faceXY instanceof Float32Array);
  assert.equal(first.faceXY.length,478*2);
  assert.deepEqual([...first.faceXY.slice(-2)],[320,240]);
  assert.deepEqual(first.markers,[]);
  video.shift=.03;
  assert.ok((await d.sample(3.0001)).root[0]>0);
  d.resetOrigin();
  assert.deepEqual((await d.sample(0)).root,[0,0,0]);
  assert.equal((await d.sample(.04)).time,.04);
  assert.deepEqual(calls.map(c=>c.ms),[3001,3002,3003,3043]);
  d.close();
  d.close();
  assert.deepEqual(closed,['GPUbody','GPUhands','GPUface']);
  await assert.rejects(d.sample(.1),{name:'AbortError'});
});

test('first live GPU error reprocesses a frozen image and switches to CPU once',async()=>{
  const {video,options,calls,closed,reports}=setup({
    failGPUAt:1, onOpen(_,delegate,v){if(delegate==='CPU') v.shift=.1}
  });
  const d=await openDetector(video,options);
  const a=await d.sample(0);
  assert.equal(a.points[11].x,.6*640);
  assert.ok((await d.sample(.1)).root[0]>0);
  assert.deepEqual(reports,['GPU','CPU']);
  assert.deepEqual(calls.map(c=>c.delegate),['GPU','CPU','CPU']);
  d.close();
  assert.deepEqual(closed,['GPUbody','CPUbody']);
});

test('forced GPU failures close all graphs',async()=>{
  const {video,closed,reports,options}=setup({failGPUAt:1});
  const d=await openDetector(video,{...options,mode:'GPU',fingers:true});
  await assert.rejects(d.sample(0),/Сбой GPU/);
  assert.deepEqual(reports,['GPU']);
  assert.deepEqual(closed,['GPUbody','GPUhands']);
});

test('abort during open and while idle both release live models',async()=>{
  for (const during of [true,false]) {
    const controller=new AbortController();
    const {video,closed,reports,options}=setup({onOpen(){if(during)controller.abort()}});
    const pending=openDetector(video,{...options,signal:controller.signal});
    if (during) await assert.rejects(pending,{name:'AbortError'});
    else {
      const d=await pending;
      controller.abort();
      await assert.rejects(d.sample(0),{name:'AbortError'});
    }
    assert.deepEqual(reports,['GPU']);
    assert.deepEqual(closed,['GPUbody']);
  }
});

test('failure while loading optional model releases earlier models',async()=>{
  const {video,closed}=setup({failInit:'face'});
  await assert.rejects(openDetector(video,{mode:'CPU',fingers:true,face:true}),/Model unavailable/);
  assert.deepEqual(closed,['CPUbody','CPUhands']);
});

test('file analysis retries the entire pass on automatic fallback',async t=>{
  const warning=t.mock.method(console,'warn',()=>{});
  const {video,options,reports,closed}=setup({failGPUAt:2});
  const progress=[];
  video.duration=.25;
  Object.defineProperty(video,'currentTime',{set(){queueMicrotask(()=>video.dispatchEvent(new Event('seeked')))}});
  const frames=await analyze(video,{...options,fps:10,progress:(_,i)=>progress.push(i)});
  assert.equal(warning.mock.callCount(),1);
  assert.deepEqual(frames.map(f=>f.time),[0,.1,.2,.25]);
  assert.deepEqual(reports,['GPU','CPU']);
  assert.deepEqual(progress,[1,1,2,3]);
  assert.deepEqual(closed,['GPUbody','CPUbody']);
});

test('abort while waiting for a seek is immediate and does not retry',async()=>{
  const {video,options,reports,closed}=setup();
  const controller=new AbortController();
  video.duration=.25;
  Object.defineProperty(video,'currentTime',{set(){controller.abort()}});
  await assert.rejects(analyze(video,{...options,fps:10,signal:controller.signal}),{name:'AbortError'});
  assert.deepEqual(reports,['GPU']);
  assert.deepEqual(closed,['GPUbody']);
});

// Exercise the browser-side transport independently of MediaPipe. The real
// worker is also bundled into the offline HTML for the webcam integration test.
function workerEnvironment(t,reply) {
  const transfers=[];
  let stopped=0;
  const globals={
    __LIVE_WORKER__:'mock worker bundle',
    OffscreenCanvas:class {},
    createImageBitmap:async()=>({closed:false,close(){this.closed=true}}),
    Worker:class {
      postMessage(data,transfer){
        transfers.push({data,transfer});
        queueMicrotask(()=>reply(data,result=>this.onmessage({data:result})));
      }
      terminate(){stopped++}
    }
  };
  for (const [k,v] of Object.entries(globals)) {
    const original=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>original ? Object.defineProperty(globalThis,k,original) : delete globalThis[k]);
  }
  return {transfers,get stopped(){return stopped}};
}

test('live worker transfers just one bitmap, serializes reset and forwards reports',async t=>{
  const {video,options,reports,calls}=setup();
  const worker=workerEnvironment(t,(msg,send)=>{
    if(msg.type==='init'){
      send({type:'report',mode:'GPU',reason:''});
      send({type:'ready'});
    } else send({type:'frame',frame:{time:msg.time}});
  });
  const detector=await openDetector(video,{...options,fingers:true});
  const first=detector.sample(1);
  detector.resetOrigin();
  await assert.rejects(detector.sample(2),/предыдущего/);
  assert.deepEqual(await first,{time:1});
  assert.deepEqual(await detector.sample(0),{time:0});
  assert.deepEqual(await detector.sample(.03),{time:.03});
  assert.deepEqual(reports,['GPU']);
  assert.deepEqual(calls,[]);
  const [init,...samples]=worker.transfers;
  assert.equal(init.data.options.fingers,true);
  assert.equal(await init.data.assets.text(),assets);
  assert.deepEqual(samples.map(s=>s.data.reset),[false,true,false]);
  for(const {data,transfer} of worker.transfers) {
    assert.equal(transfer[0],data.bitmap);
    assert.ok(data.bitmap.closed);
  }
  detector.close();
  detector.close();
  assert.equal(worker.stopped,1);
});

test('worker initialization failure reopens the detector on the main thread',async t=>{
  t.mock.method(console,'warn',()=>{});
  const {video,options,calls}=setup();
  const worker=workerEnvironment(t,(_,send)=>send({type:'error',message:'no OffscreenCanvas'}));
  const detector=await openDetector(video,options);
  assert.equal(worker.stopped,1);
  assert.equal((await detector.sample(0)).pose.length,33);
  assert.equal(calls[0].delegate,'GPU');
  detector.close();
});

test('abort terminates worker during initialization or capture, with no main-thread retry',async t=>{
  const {video,options,calls}=setup();
  let holdInit=true;
  const worker=workerEnvironment(t,(msg,send)=>{
    if(!holdInit && msg.type==='init') send({type:'ready'});
  });
  const a=new AbortController();
  const opening=openDetector(video,{...options,signal:a.signal});
  a.abort();
  await assert.rejects(opening,{name:'AbortError'});
  holdInit=false;
  const b=new AbortController();
  const detector=await openDetector(video,{...options,signal:b.signal});
  const pending=detector.sample(1);
  await Promise.resolve();
  b.abort();
  await assert.rejects(pending,{name:'AbortError'});
  await assert.rejects(detector.sample(2),{name:'AbortError'});
  assert.equal(worker.stopped,2);
  assert.deepEqual(calls,[]);
});

test('abort does not wait for a camera that stalled during bitmap creation',async t=>{
  const {video,options}=setup();
  const worker=workerEnvironment(t,()=>{});
  let release;
  Object.defineProperty(globalThis,'createImageBitmap',{value:()=>new Promise(r=>{release=r})});
  const controller=new AbortController();
  const opening=openDetector(video,{...options,signal:controller.signal});
  controller.abort();
  await assert.rejects(opening,{name:'AbortError'});
  let closed=false;
  release({close(){closed=true}});
  await Promise.resolve();
  assert.ok(closed);
  assert.equal(worker.stopped,1);
  assert.equal(worker.transfers.length,0);
});
