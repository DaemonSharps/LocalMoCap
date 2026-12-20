// A small, original demo character for trying layer masks without a third-party rig.
import * as T from 'three';
import {writeFile} from 'node:fs/promises';
import {makeRig} from '../src/rig.js';
import {addExpressionTracks,exportGLB} from '../src/export.js';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result=await blob.arrayBuffer();
    this.onloadend();
  }
};
const tracks=[];
const times=Array.from({length:361},(_,i)=>i/24);
const wave = t=>Math.sin(t*2*Math.PI/3);
function turn(name,rotation) {
  const values=times.flatMap(t=>new T.Quaternion().setFromEuler(new T.Euler(...rotation(t))).toArray());
  tracks.push(new T.QuaternionKeyframeTrack(name+'.quaternion',times,values));
}
turn('Spine',t=>[.028*wave(t),.1*wave(t+.5),.05*wave(t)]);
turn('Neck',t=>[-.03*wave(t),.2*wave(t+.2),-.05*wave(t)]);
for(const [name,sign] of [['Left',1],['Right',-1]]){
  turn(name+'Arm',t=>[0,.05*wave(t),-sign*(1.4+.03*wave(t))]);
  turn(name+'ForeArm',t=>[0,-sign*(.35+.08*wave(t)),0]);
}
const clip=new T.AnimationClip('Idle',15,tracks);
const blink=times.map(t=>Math.max(0,1-Math.abs(t%3-2)*9));
addExpressionTracks(clip,{times,channels:{eyeBlinkLeft:blink,eyeBlinkRight:blink}});
const result=await exportGLB({bones:makeRig(),clip});
await writeFile('dist/Idle.glb',new Uint8Array(result));
