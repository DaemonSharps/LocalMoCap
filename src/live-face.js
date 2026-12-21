import {FACE_NAMES,smoothFaceValue} from './face.js';
import {eyeLine} from './face-mesh.js';

const lerp=(a,b,t)=>a+(b-a)*t;

// Keep a separate state from the original sample, which is also used to
// calibrate the neutral expression and to recalculate the recording later.
export function liveFace() {
  let previous,seen;
  function reset() { previous=null;seen=-Infinity }
  reset();

  function sample(frame,strength) {
    const dt=frame.time-seen;
    if(dt<0 || dt>=.25) reset();
    if(!frame.face) {
      // A missed frame should not flash a neutral pose. Hold briefly, then
      // ease out. Keep the unattenuated sample for the next measurement.
      if(!previous || dt>=.22) {
        reset();
        return null;
      }
      const weight=Math.min(1,(.22-dt)/.16);
      const face={};
      for(const key of FACE_NAMES) face[key]=previous.face[key]*weight;
      return {face,roll:previous.roll*weight};
    }
    const face={};
    for(const key of FACE_NAMES) {
      face[key]=smoothFaceValue(key,previous?.face[key],frame.face[key]??0,dt,strength);
    }
    const angle=Math.max(-.55,Math.min(.55,eyeLine(frame.faceXY)?.roll??0));
    const roll=smoothFaceValue('roll',previous?.roll,angle,dt,strength);
    seen=frame.time;
    previous={face,roll};
    return previous;
  }
  return {sample,reset};
}

export function blendFace(a,b,t,live=false) {
  const face={};
  for(const key of FACE_NAMES) {
    const from=a[key]??0, to=b[key]??0;
    // A blink can last just one camera sample. Reach closure early enough
    // for a display refresh to show it before the next observation arrives.
    const closing=live && key.startsWith('eyeBlink') && to-from>.25;
    face[key]=lerp(from,to,closing ? Math.min(1,t*1.6) : t);
  }
  return face;
}

export function blendMonitor(a,b,t) {
  return {face:blendFace(a.face,b.face,t,true),roll:lerp(a.roll,b.roll,t)};
}

// Keep the source overlay and neutral calibration on the nearest measured
// frame. During playback the avatar can move between measurements.
export function playbackFace(frames,flat,index,time) {
  const i=frames[index].time>time ? index-1 : index;
  const a=frames[i], b=frames[i+1];
  if(!a?.face || !b?.face || b.time-a.time>=.25) return {face:flat[index].face};
  const fraction=(time-a.time)/(b.time-a.time);
  const rollA=eyeLine(a.faceXY)?.roll??0, rollB=eyeLine(b.faceXY)?.roll??0;
  return {
    face:blendFace(flat[i].face,flat[i+1].face,fraction),
    roll:Math.max(-.55,Math.min(.55,lerp(rollA,rollB,fraction)))
  };
}

// Once the character is solved, only tween the final morph weights. This
// also works for user mappings and doesn't rebake the GLB at display rate.
export function blendMorphs(a,b,t) {
  return b.map(track=>{
    if(!track.name.endsWith('.morphTargetInfluences')) return track;
    const source=a.find(old=>old.name===track.name)?.values;
    if(source?.length!==track.values.length) return track;
    const values=track.values.map((value,i)=>lerp(source[i],value,t));
    return {...track,values};
  });
}

// Present intermediate poses between inferences. There is only one pending
// animation frame, even when the camera delivers results in bursts.
export function livePresenter(clock=globalThis) {
  let current,mode,transition,request;
  function reset() {
    if(request!=null) clock.cancelAnimationFrame(request);
    current=transition=mode=request=null;
  }
  function tick(now) {
    request=null;
    const {at,end,draw,target}=transition;
    current=now>=end ? target : at(now);
    if(now>=end) transition=null;
    else request=clock.requestAnimationFrame(tick);
    draw(current);
  }
  function show(kind,target,dt,blend,draw) {
    if(kind!==mode || !current || !target || !(dt>0 && dt<.25) ||
        typeof clock.requestAnimationFrame!=='function') {
      reset();
      mode=kind;
      current=target;
      draw(target);
      return;
    }
    const start=clock.performance.now(), duration=Math.min(90,dt*1000);
    const from=transition ? transition.at(start) : current;
    const at=now=>blend(from,target,Math.max(0,Math.min(1,(now-start)/duration)));
    transition={at,end:start+duration,target,draw};
    request??=clock.requestAnimationFrame(tick);
  }
  return {show,reset};
}
