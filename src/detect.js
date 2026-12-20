import { PoseLandmarker, HandLandmarker, FaceLandmarker } from '@mediapipe/tasks-vision';

import {correctMarkers} from './markers.js';
import {getAdapter, withDelegate} from './delegate.js';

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
    pose:bytes('pose'), hand:bytes('hand'), face:bytes('face')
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

// Crop in the original video, before the downscale used by the pose network.
// Use independent image mode because the crop can shift between frames.
function detectFace(detector, video, p, ctx, frame) {
  const w=video.videoWidth,h=video.videoHeight;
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

export async function analyze(video, options) {
  const total = Math.ceil(video.duration * options.fps);
  if(total<2) throw new Error('Слишком короткое видео. Выберите более длинный ролик.');
  if(total>9000) throw new Error('Больше 9000 кадров. Уменьшите частоту или разделите видео на части.');
  cached ??= assets();
  return withDelegate(options.mode, getAdapter(), delegate=>runPass(video,options,delegate,total), options.report);
}

async function runPass(video,{fps,fingers,face,markers,signal,progress},delegate,total) {
  const frames = [];
  let body, hand, facial, inference=true;
  const make = async (Model, buffer, options) => {
    signal.throwIfAborted();
    const canvas=document.createElement('canvas');
    if(delegate==='GPU' && !canvas.getContext('webgl2',{powerPreference:'high-performance'}))
      throw new Error('WebGL 2 недоступен.');
    return Model.createFromOptions(cached.wasm,{
      canvas,baseOptions:{modelAssetBuffer:buffer,delegate},...options
    });
  };
  try {
    body=await make(PoseLandmarker,cached.pose,{runningMode:'VIDEO', numPoses:1});
    if (fingers) hand=await make(HandLandmarker,cached.hand,{
      runningMode:'IMAGE',numHands:1, minHandDetectionConfidence:.38, minHandPresenceConfidence:.4
    });
    if(face) facial=await make(FaceLandmarker,cached.face,{
      runningMode:'IMAGE',numFaces:1,outputFaceBlendshapes:true
    });
    const faceCtx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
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
      inference=false;
      await seek(video,time || .001);
      signal.throwIfAborted();
      inference=true;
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
        if(markers) f.markers=correctMarkers(sourceCtx,p,f.pose,{...markers,width:w,height:h});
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
      if(facial) detectFace(facial,video,p,faceCtx,f);
      inference=false;
      frames.push(f);
      progress(f,i+1,total);
      if (i%4===0) await new Promise(resolve=>setTimeout(resolve,0));
    }
    signal.throwIfAborted();
    if(frames.at(-1).time < video.duration-1e-5)
      frames.push({...frames.at(-1),time:video.duration});
    return frames;
  } catch(e) {
    if(inference && e.name!=='AbortError') throw Object.assign(new Error(e.message??String(e)),{inference:true});
    throw e;
  } finally {
    for(const detector of [body,hand,facial]) {
      try { detector?.close() } catch(e){ console.warn(e) }
    }
  }
}
