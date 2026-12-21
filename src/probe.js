import {AnimationClip,QuaternionKeyframeTrack,Quaternion,Euler} from 'three';
import {makeRig} from './rig.js';
import {addExpressionTracks} from './export.js';

// A deterministic asymmetric motion makes swapped limbs, lag and joint
// limits easy to see before opening a camera or processing a whole file.
export function probeMotion() {
  const times=Array.from({length:121},(_,i)=>i/24);
  const bones=makeRig(),tracks=[];
  const phase=t=>t*2*Math.PI/5;
  const wave=t=>.5-.5*Math.cos(phase(t));
  function turn(name,angles) {
    const values=times.flatMap(t=>new Quaternion().setFromEuler(new Euler(...angles(phase(t)))).toArray());
    tracks.push(new QuaternionKeyframeTrack(name+'.quaternion',times,values));
  }
  turn('Hips',p=>[0,.21*Math.sin(p),0]);
  for(const name of ['Spine','Spine1','Spine2']) turn(name,p=>[.07*Math.sin(p),0,.085*Math.sin(2*p)]);
  for(const name of ['Head','Neck']) turn(name,p=>[.16*Math.sin(3*p),.32*Math.sin(p),0]);
  for(const [side,s] of [['Left',1],['Right',-1]]) {
    turn(side+'Arm',p=>[0,-s*.13,s*(-.6+.85*s*Math.sin(p))]);
    turn(side+'ForeArm',p=>[0,-s*.45,s*(.55+.47*Math.sin(3*p))]);
    turn(side+'Hand',p=>[.4*Math.sin(p),0,.45*Math.sin(4*p)]);
    turn(side+'UpLeg',p=>[-.55*Math.max(0,s*Math.sin(2*p)),0,0]);
    turn(side+'Leg',p=>[.75*Math.max(0,s*Math.sin(2*p)),0,0]);
    turn(side+'Foot',p=>[.14*Math.sin(2*p),0,0]);
    for(const {name} of bones.filter(b=>b.name.startsWith(side+'Hand') && /[123]$/.test(b.name)))
      turn(name,p=>[0,0,-s*.45*(1-Math.cos(2*p))]);
  }
  const face={times,channels:{jawOpen:times.map(t=>.52*wave(3*t))}};
  for(const side of ['Left','Right']) {
    face.channels['eyeBlink'+side]=times.map(t=>Math.max(0,1-Math.abs(t-1.6)*8));
    face.channels['mouthSmile'+side]=times.map(wave);
    face.channels['browOuterUp'+side]=times.map(t=>wave(2*t));
  }
  const clip=addExpressionTracks(new AnimationClip('Test',5,tracks),face);
  return {bones,clip,face};
}
