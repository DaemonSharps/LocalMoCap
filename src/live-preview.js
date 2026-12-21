import * as T from 'three';
import {solve, makeRig} from './rig.js';
import {FACE_NAMES} from './face.js';
import {addExpressionTracks} from './export.js';
import {bakeCharacter} from './retarget.js';
import {linkHistory} from './link-time.js';
import {to2D, draw2D} from './screen.js';

// Cache one interpolant per base channel. The ordinary retargeter now sees
// only one sample, even for a loaded animation with thousands of frames.
function sampleActor(actor,base) {
  const history=linkHistory();
  const sources=(base?.tracks || []).map(track=>{
    const cubic=track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline;
    const stride=track.getValueSize()/(cubic ? 3 : 1);
    const key=new track.constructor(track.name,[0],new Float32Array(stride));
    return {key,interp:track.createInterpolant()};
  });
  const tracks=sources.map(s=>s.key);
  const clip=new T.AnimationClip('Base',0,tracks);
  const single={...actor,animations:base ? [clip] : []};
  return {
    actor, base,
    sample(solution,time,options) {
      const liveSource=history(time,solution.clip.tracks,options.links);
      for (const {key,interp} of sources)
        key.values.set(interp.evaluate(time).subarray(0,key.values.length));
      // If the user leaves the frame or the active mask has no matches,
      // keep playing this instant of the base animation.
      if (!solution.clip.tracks.length && !solution.face && !liveSource) return tracks;
      try {
        return bakeCharacter(single,solution,{...options,liveSource,baseIndex:base ? 0 : -1}).tracks;
      } catch(e) {
        if (e.message.includes('нет совпадающих каналов')) return tracks;
        throw e;
      }
    }
  };
}

const gain=(dt,strength,tau)=> strength>0 ? 1-Math.exp(-dt/(tau*strength)) : 1;
const hold=name=>name.includes('Hand') ? .16 : .4;

// Only delayed links buffer a short history of solved transforms. No
// images or raw landmark arrays are needed for live preview.
export function livePreview(view,character,flat) {
  const bones=makeRig();
  const body=new Map(), angles=new Map();
  let last=-Infinity, face, faceTime, root, player;
  const a=new T.Quaternion(), b=new T.Quaternion();
  function reset() {
    body.clear();
    angles.clear();
    face=root=player=null;
    last=-Infinity;
    view?.live([]);
    if (flat && !flat.hidden) draw2D(flat);
  }

  function expressions(frame,alpha) {
    if (frame.face) {
      const current={};
      for (const name of FACE_NAMES) {
        const value=frame.face[name] ?? 0;
        current[name]=face ? T.MathUtils.lerp(face[name],value,alpha) : value;
      }
      face=current;
      faceTime=frame.time;
    }
    if (!face) return;
    const fade=Math.max(0,1-(frame.time-faceTime)/.15);
    if (!fade) {
      face=null;
      return;
    }
    const channels={};
    for (const name of FACE_NAMES) channels[name]=[face[name]*fade];
    return {times:[0],channels};
  }

  function updateBody(frame,settings,alpha) {
    // Discard stale filters before the next observation so a mode switch
    // or a suspended tab cannot pull the new pose toward an old sample.
    for (const [name,entry] of body)
      if (frame.time-entry.time>hold(name)) body.delete(name);
    let tracks=[];
    if (frame.pose) {
      try {
        tracks=solve([{...frame,time:0}],{...settings,smoothing:0}).clip.tracks;
      } catch(e) {
        if (!e.message.includes('определить позу')) throw e;
      }
    }
    for (const track of tracks) {
      const old=body.get(track.name)?.track.values;
      if (old) {
        const values=track.values;
        if (values.length===4)
          a.fromArray(old).slerp(b.fromArray(values),alpha).normalize().toArray(values);
        else for (let i=0;i<3;i++) values[i]=T.MathUtils.lerp(old[i],values[i],alpha);
      }
      body.set(track.name,{track,time:frame.time});
    }
    return new T.AnimationClip('Live',0,Array.from(body.values(),entry=>entry.track));
  }

  function updateFlat(frame,settings,alpha,expression) {
    const current=to2D([frame],{face:expression},{smoothing:0}).frames[0];
    for (const [name,entry] of angles)
      if (frame.time-entry.time>hold(name)) angles.delete(name);
    for (const [name,value] of Object.entries(current.angles)) {
      const old=angles.get(name)?.value ?? value;
      const d=value-old;
      angles.set(name,{time:frame.time,value:old+alpha*Math.atan2(Math.sin(d),Math.cos(d))});
    }
    for (const [name,entry] of angles) current.angles[name]=entry.value;
    // A one-frame projection has no start position of its own. Use the
    // camera detector's displacement from its first reliable hip centre.
    if (!settings.travel || (root && frame.time-root.time>.4)) root=null;
    if (settings.travel && frame.root) {
      const [x,y]=frame.root;
      const target=[x/.47,-y/.47];
      root={time:frame.time,xy:target.map((n,i)=>T.MathUtils.lerp(root?.xy[i] ?? n,n,alpha))};
    }
    if (root) current.root=root.xy;
    draw2D(flat,current);
  }

  function update(frame,settings={}) {
    if (frame.time<last) reset();
    const dt=frame.time-last, smoothing=settings.smoothing ?? .35;
    last=frame.time;
    const alpha=gain(dt,smoothing,.11);
    const expression=expressions(frame,gain(dt,smoothing,.045));
    if (flat && !flat.hidden) {
      updateFlat(frame,settings,alpha,expression);
      return;
    }
    if (!view) return;
    const clip=updateBody(frame,settings,alpha);
    const layer=character?.live;
    if (!layer) {
      view.live(addExpressionTracks(clip,expression).tracks);
      return;
    }
    if (player?.actor!==layer.actor || player?.base!==layer.base)
      player=sampleActor(layer.actor,layer.base);
    const sample={bones,clip,face:expression};
    view.live(player.sample(sample,frame.time,{...layer,travel:settings.travel}));
  }
  return {update,reset};
}
