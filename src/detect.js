import { PoseLandmarker, HandLandmarker, FaceLandmarker } from '@mediapipe/tasks-vision';

import {correctMarkers} from './markers.js';
import {getAdapter, withDelegate} from './delegate.js';
import {openWorker} from './worker-client.js';

function assets(text=document.getElementById('assets').textContent) {
  const data = JSON.parse(text);
  const bytes = key => {
    const str = atob(data[key]);
    const b = new Uint8Array(str.length);
    for (let i=0; i<str.length; ++i) b[i]=str.charCodeAt(i);
    return b;
  };
  const url = (key,type) => URL.createObjectURL(new Blob([bytes(key)],{type}));
  return {
    wasm: {wasmLoaderPath:url('js','text/javascript'), wasmBinaryPath:url('wasm','application/wasm')},
    pose:bytes('pose'), hand:bytes('hand'), face:bytes('face')
  };
}
let cached;
const canvasSurface = () => typeof document==='undefined'
  ? new OffscreenCanvas(1,1) : document.createElement('canvas');
const midpoint = (a,b) => ({x:(a.x+b.x)/2, y:(a.y+b.y)/2});
const dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const visible = a => a && a.visibility >= .35;

// Look at full-resolution wrist crops even for wide shots. Match the wrist
// in source pixels: handedness labels assume a mirrored selfie camera.
function detectHand(detector, video, p, side, ctx, w, h) {
  const wrist = p[15+side], elbow = p[13+side];
  if (!visible(wrist)) return;
  const center = midpoint(p[17+side],p[19+side]);
  const torso = dist(midpoint(p[11],p[12]),midpoint(p[23],p[24]));
  const size = Math.max(50, Math.min(Math.max(w,h),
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

function seek(video,t,signal) {
  if(video.currentTime === t && video.readyState>=2 && !video.seeking) return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const done = () => {cleanup(); resolve()};
    const fail = () => {cleanup(); reject(new Error('Ошибка чтения кадра. Попробуйте MP4 с кодеком H.264.'))};
    const abort = () => {cleanup(); reject(signal.reason)};
    const timer = setTimeout(fail,12000);
    signal?.addEventListener('abort',abort,{once:true});
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      video.removeEventListener('seeked',done);
      video.removeEventListener('error',fail);
    }
    video.addEventListener('seeked',done);
    video.addEventListener('error',fail);
    try { video.currentTime = t } catch { fail() }
  });
}

// Crop in the original video, before the downscale used by the pose network.
// Use independent image mode because the crop can shift between frames.
function detectFace(detector, video, p, ctx, frame, w, h) {
  let x=0,y=0,width=w,height=h;
  if (p && visible(p[0]) && visible(p[7]) && visible(p[8])) {
    const center = midpoint(p[7],p[8]);
    const size = Math.max(dist(p[7],p[8])*3.1, dist(p[2],p[5])*6.2, 72);
    if (size<Math.max(w,h)*.8) {
      width=height=size;
      x=center.x-size/2;
      y=center.y-size*.53;
    }
  }
  const scale=Math.min(1,512/Math.max(width,height));
  const canvas=ctx.canvas;
  const dw=width===height ? 384:Math.round(width*scale);
  const dh=width===height ? 384:Math.round(height*scale);
  if(canvas.width!==dw || canvas.height!==dh) {canvas.width=dw;canvas.height=dh}
  ctx.fillRect(0,0,dw,dh);
  ctx.drawImage(video,x,y,width,height,0,0,dw,dh);
  const result=detector.detect(canvas);
  const categories=result.faceBlendshapes[0]?.categories;
  if (!categories?.length) return;
  frame.face=Object.fromEntries(categories.map(c=>[c.categoryName,c.score]));
  frame.faceXY=[33,133,159,145,362,263,386,374,61,291,13,14,1].map(i=>{
    const pt=result.faceLandmarks[0][i];
    return {x:x+width*pt.x,y:y+height*pt.y};
  });
}

function inferenceError(e,signal) {
  signal?.throwIfAborted();
  if (e?.name==='AbortError') return e;
  return Object.assign(new Error(e?.message ?? String(e), {cause:e}),{inference:true});
}

// Each file pass or camera session owns its graphs and reuses its canvases.
// Keep camera calibration separate so switching delegates preserves travel.
async function createSession({fingers,face,markers,signal},delegate,tracking) {
  signal?.throwIfAborted();
  cached ??= assets();
  const models = [], contexts = [];
  function close() {
    for(const detector of models.splice(0)) {
      try { detector.close() } catch(e) { console.warn(e) }
    }
    for(const gl of contexts.splice(0)) {
      try { gl.getExtension('WEBGL_lose_context')?.loseContext() } catch(e) { console.warn(e) }
    }
  }
  async function make(Model,buffer,options) {
    signal?.throwIfAborted();
    const canvas = canvasSurface();
    if(delegate==='GPU') {
      const gl = canvas.getContext('webgl2',{powerPreference:'high-performance'});
      if (!gl) throw new Error('WebGL 2 недоступен.');
      contexts.push(gl);
    }
    const model = await Model.createFromOptions(cached.wasm,{
      canvas,baseOptions:{modelAssetBuffer:buffer,delegate},...options
    });
    models.push(model);
    signal?.throwIfAborted();
    return model;
  }
  let body, hand, facial, faceCtx, ctx, sourceCtx;
  const surface = () => canvasSurface().getContext('2d',{willReadFrequently:true});
  try {
    body=await make(PoseLandmarker,cached.pose,{runningMode:'VIDEO', numPoses:1});
    if (fingers) hand=await make(HandLandmarker,cached.hand,{
      runningMode:'IMAGE',numHands:1, minHandDetectionConfidence:.38, minHandPresenceConfidence:.4
    });
    if(face) facial=await make(FaceLandmarker,cached.face,{
      runningMode:'IMAGE',numFaces:1,outputFaceBlendshapes:true
    });

    sourceCtx=surface();
    if(hand) {
      ctx=surface();
      ctx.canvas.width=ctx.canvas.height=320;
    }
    if(facial) faceCtx=surface();
  } catch(e) {
    close();
    throw inferenceError(e,signal);
  }

  let previous=0, offset=1;
  function sample(video,time) {
    signal?.throwIfAborted();
    if(!Number.isFinite(time)) throw new Error('Неверное время кадра.');
    const w=video.videoWidth ?? video.width, h=video.videoHeight ?? video.height;
    if(!w || !h) throw new Error('Нет изображения с источника видео.');
    const source=sourceCtx.canvas;
    if(w!==tracking.width || h!==tracking.height) {
      tracking.width=w;
      tracking.height=h;
      tracking.origin=null;
    }
    const scale=Math.min(1,1280/Math.max(w,h));
    const sw=Math.max(1,Math.round(w*scale)), sh=Math.max(1,Math.round(h*scale));
    if(source.width!==sw || source.height!==sh) {
      source.width=sw;
      source.height=sh;
    }
    // Recording can restart at t=0 after live preview. Preserve the caller's
    // timeline but never send a repeated or decreasing millisecond to MediaPipe.
    const ms=Math.round(time*1000);
    offset=Math.max(offset,previous+1-ms);
    previous=ms+offset;
    try {
      sourceCtx.drawImage(video,0,0,source.width,source.height);
      const result = body.detectForVideo(source, previous);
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
        if(markers) f.markers=correctMarkers(sourceCtx,p,f.pose,{...markers,width:w,height:h});
        if([11,12,23,24].every(j=>visible(p[j]))) {
          const hip = midpoint(p[23],p[24]);
          const size = dist(hip,midpoint(p[11],p[12]));
          if(size>10) {
            const origin = tracking.origin ??= {...hip,scale:.47/size};
            f.root = [(hip.x-origin.x)*origin.scale,(origin.y-hip.y)*origin.scale,0];
          }
        }
        if(hand) {
          const hands = [0,1].map(side=>detectHand(hand,video,p,side,ctx,w,h));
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
      if(facial) detectFace(facial,video,p,faceCtx,f,w,h);
      return f;
    } catch(e) {
      throw inferenceError(e,signal);
    }
  }
  return {sample,close,delegate};
}

export async function analyze(video,options) {
  const total = Math.ceil(video.duration * options.fps);
  if(total<2) throw new Error('Слишком короткое видео. Выберите более длинный ролик.');
  if(total>9000) throw new Error('Больше 9000 кадров. Уменьшите частоту или разделите видео на части.');
  // A file can be rewound. On automatic fallback restart the whole pass,
  // avoiding discontinuities caused by mixing two delegates within a clip.
  return withDelegate(options.mode ?? 'auto', getAdapter(), async delegate=>{
    const {signal,progress,fps}=options;
    const session=await createSession(options,delegate,{});
    const frames=[];
    try {
      for(let i=0;i<total;i++) {
        signal?.throwIfAborted();
        const time=i/fps;
        await seek(video,time || .001,signal);
        const f=session.sample(video,time);
        frames.push(f);
        progress(f,i+1,total);
        if (i%4===0) await new Promise(resolve=>setTimeout(resolve,0));
      }
      signal?.throwIfAborted();
      if(frames.at(-1).time < video.duration-1e-5)
        frames.push({...frames.at(-1),time:video.duration});
      return frames;
    } finally {
      session.close();
    }
  }, options.report ?? (()=>{}));
}

// The caller owns playback and camera tracks. Sample serially on fresh video
// frames; call resetOrigin() when starting a new take after preview.
export async function openDetector(video,options={}) {
  options.signal?.throwIfAborted();
  const device=getAdapter();
  if(typeof __LIVE_WORKER__==='string' && typeof Worker==='function' &&
     typeof OffscreenCanvas==='function' && typeof createImageBitmap==='function') {
    try {
      return await openWorker(__LIVE_WORKER__,video,options,device);
    } catch (e) {
      options.signal?.throwIfAborted();
      console.warn('Worker unavailable, using main thread',e);
    }
  }
  const engine=await openInference(options,device);
  return {...engine,sample:t=>engine.sample(video,t)};
}

// Shared by the dedicated worker and the direct video fallback. Decoding the
// inline weights and WASM inside the worker keeps setup off the UI thread.
export async function openInference(options,device,assetText) {
  const {signal,mode='auto',report=()=>{}}=options;
  signal?.throwIfAborted();
  cached ??= assets(assetText);
  const controller=new AbortController();
  const tracking={};
  const settings={...options,signal:controller.signal};
  const open=delegate=>createSession(settings,delegate,tracking);
  let session, busy=false;
  function close() {
    signal?.removeEventListener('abort',close);
    controller.abort();
    session?.close();
    session=null;
  }
  signal?.addEventListener('abort',close,{once:true});
  try {
    session=await withDelegate(mode,device,open,report);
    controller.signal.throwIfAborted();
  } catch(e) {
    close();
    throw e;
  }

  async function sample(video,t) {
    controller.signal.throwIfAborted();
    if (busy) throw new Error('Дождитесь обработки предыдущего кадра.');
    busy=true;
    try {
      try {
        return session.sample(video,t);
      } catch(e) {
        if(!e.inference || session.delegate!=='GPU') throw e;
        if(mode!=='auto') throw new Error('Сбой GPU. Выберите «Авто» или CPU. '+e.message);
        // Freeze just this frame while the CPU graphs initialize. Camera
        // playback continues independently, so retrying the video would
        // label a later image with an earlier timestamp.
        let snapshot=video;
        if(video.videoWidth) {
          snapshot=canvasSurface();
          snapshot.width=video.videoWidth;
          snapshot.height=video.videoHeight;
          snapshot.getContext('2d').drawImage(video,0,0);
        }
        session.close();
        report('CPU','Сбой GPU. Повтор на CPU');
        session=await open('CPU');
        return session.sample(snapshot,t);
      }
    } catch(e) {
      close();
      throw e;
    } finally {
      busy=false;
    }
  }
  return {sample,close,resetOrigin(){tracking.origin=null}};
}
