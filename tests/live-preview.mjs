import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {makeRig} from '../src/rig.js';
import {makeModel} from '../src/export.js';
import {liveBindings} from '../src/preview.js';
import {livePreview} from '../src/live-preview.js';

const close=(a,b)=>assert(Math.abs(a-b)<1e-5, a+' expected '+b);
function input(time,bend=0) {
  const pose=Array(33).fill(null);
  const add=(i,x,y)=>pose[i]={x,y,z:0,visibility:1};
  add(11,.2,-.5); add(12,-.2,-.5);
  add(23,.1,0); add(24,-.1,0);
  add(13,.5,-.5);
  add(15,.5+.25*Math.cos(bend),-.5-.25*Math.sin(bend));
  const points=pose.map(p=>p && {x:p.x*100+100,y:p.y*100+100});
  return {time,pose,points,root:[time,.1,0],face:{jawOpen:.8}};
}
function display(model) {
  const apply=liveBindings(model);
  return {live(tracks){
    for (const track of tracks) {
      assert.equal(track.times.length,1);
      assert.equal(track.times[0],0);
      assert(track.values.every(Number.isFinite));
    }
    apply(tracks);
  }};
}
function jaw(model) {
  const m=model.getObjectByName('Mannequin');
  return m.morphTargetInfluences[m.morphTargetDictionary.jawOpen];
}

test('live dummy filters causally, tolerates occlusion and restores rest on reset',()=>{
  const model=makeModel(makeRig());
  const live=livePreview(display(model));
  const arm=model.getObjectByName('LeftForeArm');
  const hips=model.getObjectByName('Hips');
  const settings={smoothing:1,travel:true};
  live.update(input(0),settings);
  live.update(input(.04,1),settings);
  const bend=arm.rotation.z;
  assert(bend>0 && bend<1);
  assert(hips.position.x>0 && hips.position.x<.04);
  close(jaw(model),.8);
  live.update({time:.08},settings);
  close(arm.rotation.z,bend);
  close(jaw(model),.8);
  live.update({time:.16},settings);
  assert(jaw(model)>0 && jaw(model)<.8);
  live.update({time:.6,face:{jawOpen:1}},settings);
  close(arm.rotation.z,0);
  close(hips.position.x,0);
  close(jaw(model),1);
  live.reset();
  close(jaw(model),0);
  live.update(input(0,1),settings);
  close(arm.rotation.z,1);
});

test('one live GLB sample mixes time-dependent base, masks and mapped expressions',()=>{
  const scene=makeModel(makeRig());
  const model=clone(scene);
  const actor={scene,animations:[],faceMap:{jawOpen:'jawOpen'},
    mapping:Object.fromEntries(makeRig().map(b=>[b.name,b.name]))};
  const base=new T.AnimationClip('Idle',2,[
    new T.VectorKeyframeTrack('Hips.position',[0,1,2],[0,.96,0, .4,.96,0, 0,.96,0]),
    new T.QuaternionKeyframeTrack('RightArm.quaternion',[0,2],[0,0,0,1, 0,0,.8,.6])
  ]);
  const layer={actor,base,weight:.5,mask:'face'};
  const live=livePreview(display(model),{live:layer});
  const obj=name=>model.getObjectByName(name);
  for (let i=0;i<=60;i++) live.update(input(i/60,1),{smoothing:0,travel:false});
  close(obj('Hips').position.x,.4);
  close(obj('LeftForeArm').rotation.z,0);
  close(jaw(model),.4);
  assert(obj('RightArm').rotation.z>.8);
  layer.mask='upper';
  live.update(input(1.5,1),{smoothing:0});
  close(obj('Hips').position.x,.2);
  close(obj('LeftForeArm').rotation.z,.5);
  layer.mask='hands';
  live.update(input(2,1),{smoothing:0});
  close(obj('Hips').position.x,0);
  close(obj('LeftForeArm').rotation.z,0);
  close(jaw(model),0);
  live.update({time:3});
  close(obj('RightArm').quaternion.z,.8);
  close(jaw(scene),0);
  close(scene.getObjectByName('RightArm').quaternion.z,0);
  live.reset();
  close(obj('RightArm').quaternion.z,0);
});

test('2D projection renders face, limb angles and camera displacement without WebGL',()=>{
  const turns=[],offsets=[],mouth=[];
  const ctx=new Proxy({
    rotate:r=>turns.push(r),translate:(x,y)=>offsets.push([x,y]),
    quadraticCurveTo:(x,y)=>mouth.push(y)
  },{get:(o,k)=>o[k] ?? (()=>{})});
  const flat={width:500,height:455,hidden:false,getContext:()=>ctx};
  const live=livePreview(undefined,undefined,flat);
  live.update(input(.47,1),{travel:true});
  assert(turns.some(n=>Math.abs(n+1)<1e-5));
  close(offsets[1][0],100);
  close(mouth[1],-17+18*.8);
  live.reset();
  close(mouth.at(-1),-17);
});
