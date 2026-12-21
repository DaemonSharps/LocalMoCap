import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {bakeCharacter,loadCharacter,exportCharacter} from '../src/retarget.js';
import {makeRig} from '../src/rig.js';
import {livePreview} from '../src/live-preview.js';
import {liveBindings} from '../src/preview.js';

const rad=T.MathUtils.degToRad;
const close=(actual,expected,tol=1e-5)=>assert(Math.abs(actual-expected)<tol,actual+' expected '+expected);
const rotation=(name,deg)=>new T.QuaternionKeyframeTrack(name+'.quaternion',[0,1],
  [0,0,0,1, 0,0,Math.sin(rad(deg)/2),Math.cos(rad(deg)/2)]);
const positions=new T.VectorKeyframeTrack('Hips.position',[0,1],[0,.96,0, 1,.96,0]);
const shot=(...tracks)=>({bones:makeRig(),clip:new T.AnimationClip('Capture',1,tracks)});
function actor() {
  const scene=new T.Group();
  const bones=makeRig();
  scene.add(bones[0]);
  return {scene,animations:[],mapping:Object.fromEntries(bones.map(b=>[b.name,b.name]))};
}
const find=(clip,name)=>clip.tracks.find(t=>t.name===name);
function quat(clip,name,time=1) {
  const values=find(clip,name+'.quaternion').createInterpolant().evaluate(time);
  return new T.Quaternion().fromArray(values);
}
const z=(...args)=>T.MathUtils.radToDeg(new T.Euler().setFromQuaternion(quat(...args)).z);

test('one-to-many links delay sparse motion, combine weights and edit angles in degrees',()=>{
  const rig=actor();
  rig.animations.push(new T.AnimationClip('Base',1,[rotation('Head',20),rotation('RightLeg',15)]));
  const result=bakeCharacter(rig,shot(rotation('LeftArm',90),rotation('RightArm',60),positions),{
    baseIndex:0,weight:.5,travel:true,links:[
      {source:'LeftArm',target:'LeftArm'},
      {source:'LeftArm',target:'RightArm',mirror:true,delay:250},
      {source:'LeftArm',target:'Head',weight:.5,invert:[false,false,true],
        offset:[0,0,15],min:[-180,-180,-30],max:[180,180,25]},
      {source:'Hips',target:'Hips',mirror:true,delay:250}
    ]});
  close(z(result,'LeftArm'),45);
  close(z(result,'RightArm',.25),0);
  close(z(result,'RightArm',.75),-22.5);
  close(z(result,'Head'),7.5);
  close(z(result,'RightLeg'),15);
  assert.deepEqual([...find(result,'RightArm.quaternion').times],[0,.25,1]);
  close(find(result,'Hips.position').values.at(-3),-.375);
  assert.equal(result.duration,1);
});

test('chain includes its endpoint and preserves the composed rotation',()=>{
  const rig=actor();
  const result=bakeCharacter(rig,shot(rotation('Head',90)),{
    mask:'upper',links:[{source:'Head',target:'Spine',end:'Spine2',mode:'chain'}]});
  assert.equal(result.tracks.length,3);
  for(const name of ['Spine','Spine1','Spine2']) close(z(result,name),30);
  const scene=clone(rig.scene);
  for (const name of ['Spine','Spine1','Spine2']) scene.getObjectByName(name).quaternion.copy(quat(result,name));
  const chest=scene.getObjectByName('Spine2').getWorldQuaternion(new T.Quaternion());
  close(chest.angleTo(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),rad(90))),0);
  assert.throws(()=>bakeCharacter(rig,shot(rotation('Head',90)),{
    links:[{source:'Head',target:'LeftArm',end:'RightHand',mode:'chain'}]}),/цепи/);
});

test('GLB preserves independent time grids on exported delayed links',async()=>{
  const asset={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],
    nodes:[{name:'Hips',children:[1,2]},{name:'LeftArm'},{name:'ExtraLeftArm'}],
    skins:[{joints:[0,1,2]}]};
  const rig=await loadCharacter(new Blob([JSON.stringify(asset)]));
  const result=bakeCharacter(rig,shot(rotation('LeftArm',90)),{links:[
    {source:'LeftArm',target:'LeftArm'},
    {source:'LeftArm',target:'ExtraLeftArm',delay:250}
  ]});
  const bytes=await exportCharacter(rig,result);
  const loaded=await loadCharacter(new Blob([bytes]));
  const clip=loaded.animations[0];
  assert.deepEqual([...find(clip,'LeftArm.quaternion').times],[0,1]);
  assert.deepEqual([...find(clip,'ExtraLeftArm.quaternion').times],[0,.25,1]);
  close(z(clip,'LeftArm',.5),45);
  close(z(clip,'ExtraLeftArm',.5),22.5);
});

test('IK drives a scaled, differently oriented arm and leaves the hand independently bindable',()=>{
  const rig=actor(), obj=name=>rig.scene.getObjectByName(name);
  obj('LeftArm').rotation.z=-.42;
  obj('LeftForeArm').position.multiplyScalar(1.7);
  obj('LeftHand').position.multiplyScalar(1.7);
  const result=bakeCharacter(rig,shot(rotation('LeftForeArm',100),rotation('LeftHand',35)),{
    links:[
      {source:'LeftHand',target:'LeftArm',end:'LeftHand',mode:'ik'},
      {source:'LeftHand',target:'LeftHand'}
    ]});
  assert.equal(result.tracks.length,3);
  close(z(result,'LeftArm',0),T.MathUtils.radToDeg(-.42));
  close(z(result,'LeftHand'),35);
  const scene=clone(rig.scene);
  for(const n of ['LeftArm','LeftForeArm','LeftHand'])
    scene.getObjectByName(n).quaternion.copy(quat(result,n));
  const wp=name=>scene.getObjectByName(name).getWorldPosition(new T.Vector3());
  const end=wp('LeftHand').sub(wp('LeftArm'));
  const desired=new T.Vector3(.29+.26*Math.cos(rad(100)),.26*Math.sin(rad(100)),0)
    .multiplyScalar(1.7).applyAxisAngle(new T.Vector3(0,0,1),-.42);
  close(end.distanceTo(desired),0);
  close(obj('LeftForeArm').rotation.z,0);
});

test('IK accepts helper joints, delayed source and mirrored opposite limb',()=>{
  const rig=actor();
  const elbow=rig.scene.getObjectByName('RightForeArm');
  const helper=new T.Bone();
  helper.name='Twist';
  helper.position.copy(elbow.position).multiplyScalar(.5);
  elbow.position.multiplyScalar(.5);
  elbow.parent.add(helper);
  helper.add(elbow);
  const result=bakeCharacter(rig,shot(rotation('LeftForeArm',90)),{links:[
    {source:'LeftHand',target:'RightArm',end:'RightHand',mode:'ik',delay:250,mirror:true}
  ]});
  assert.equal(result.tracks.length,3);
  assert(!find(result,'RightHand.quaternion'));
  close(z(result,'RightForeArm',.25),0);
  for (const name of ['RightArm','Twist','RightForeArm'])
    rig.scene.getObjectByName(name).quaternion.copy(quat(result,name));
  const wp=name=>rig.scene.getObjectByName(name).getWorldPosition(new T.Vector3());
  const end=wp('RightHand').sub(wp('RightArm'));
  close(end.x,-.29-.26*Math.cos(rad(67.5)));
  close(end.y,.26*Math.sin(rad(67.5)));
});

function height(rig) {
  const y=[];
  rig.scene.traverse(b=>{ if (b.isBone) y.push(b.getWorldPosition(new T.Vector3()).y) });
  return Math.max(...y)-Math.min(...y);
}

test('positive and negative lifts add once per link, respecting weights and delayed translation',()=>{
  const rig=actor(), h=height(rig);
  const links=[
    {source:'LeftLeg',target:'LeftLeg',weight:.5,lift:20,delay:250},
    {source:'RightLeg',target:'Spine',end:'Spine2',mode:'chain',lift:-5},
    {source:'Hips',target:'Hips',delay:500}
  ];
  const solution=shot(rotation('LeftLeg',-90),rotation('RightLeg',90),positions);
  const result=bakeCharacter(rig,solution,{travel:true,weight:.5,links});
  const root=find(result,'Hips.position');
  assert.deepEqual([...root.times],[0,.25,.5,1]);
  close(root.values[3],0);
  close(root.values[4],.96-h*.025*.25);
  close(root.values.at(-3),.25);
  close(root.values.at(-2),.96+h*(.05*.75-.025));
  const noHips=bakeCharacter(rig,solution,{links:links.slice(0,2)});
  assert.equal(find(noHips,'Hips.position'),undefined);
  const zero=bakeCharacter(rig,solution,{links:links.map(l=>({...l,lift:0}))});
  assert.deepEqual([...find(zero,'Hips.position').times],[0,.5,1]);
  close(find(zero,'Hips.position').values.at(-2),.96);
});

test('lift saturates at 90 degrees in world Y and preserves base animation under scaled parents',()=>{
  const rig=actor();
  rig.scene.rotation.z=Math.PI/2;
  rig.scene.scale.setScalar(2);
  const h=height(rig);
  rig.animations.push(new T.AnimationClip('Idle',1,[positions]));
  const result=bakeCharacter(rig,shot(rotation('LeftLeg',180)),{baseIndex:0,links:[
    {source:'Hips',target:'Hips'},
    {source:'LeftLeg',target:'LeftLeg',lift:10}
  ]});
  const sample=find(result,'Hips.position').createInterpolant();
  for (const t of [0,.25,.5,.75,1]) {
    const [x,y,z]=sample.evaluate(t);
    close(x,t+h*.1*Math.min(1,t*2)/2);
    close(y,.96);
    close(z,0);
  }
});

test('live links interpolate past frames even when the current body is missing, then reset',()=>{
  const rig=actor(), scene=clone(rig.scene);
  const live=livePreview({live:liveBindings(scene)},{live:{actor:rig,links:[
    {source:'Hips',target:'Hips'},
    {source:'LeftForeArm',target:'LeftForeArm'},
    {source:'LeftForeArm',target:'RightForeArm',delay:750,mirror:true,lift:10}
  ]}});
  function frame(time,angle) {
    const pose=Array(33).fill(null), point=(x,y)=>({x,y,z:0});
    pose[11]=point(.2,-.5); pose[12]=point(-.2,-.5);
    pose[23]=point(.1,0); pose[24]=point(-.1,0);
    pose[13]=point(.5,-.5); pose[15]=point(.5+.25*Math.cos(angle),-.5-.25*Math.sin(angle));
    return {time,pose};
  }
  const arm=side=>scene.getObjectByName(side+'ForeArm').rotation.z;
  live.update(frame(0,0),{smoothing:0});
  live.update(frame(.5,1),{smoothing:0});
  close(arm('Left'),1);
  close(arm('Right'),0);
  live.update({time:1},{smoothing:0});
  close(arm('Left'),0);
  close(arm('Right'),-.5);
  close(scene.getObjectByName('Hips').position.y,.96+height(rig)*.1/Math.PI);
  live.reset();
  close(scene.getObjectByName('Hips').position.y,.96);
  live.update(frame(0,.3),{smoothing:0});
  close(arm('Right'),-.3);
});
