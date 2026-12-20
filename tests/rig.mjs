import { strict as assert } from 'node:assert';
import * as THREE from 'three';
import { makeRig, solve, solveAccelerated } from '../src/rig.js';

function frame(t, yaw=0, bend=0) {
  const b = makeRig();
  const byName = name => b.find(v => v.name === name);
  b[0].rotation.y = yaw;
  byName('LeftForeArm').rotation.z = bend;
  byName('LeftHandIndex2').rotation.z = -bend;
  const pos = (name, x=0, y=0, z=0) => {
    const p = byName(name).localToWorld(new THREE.Vector3(x,y,z));
    return {x:p.x, y:-p.y, z:-p.z, visibility:.99};
  };
  const pose = Array(33).fill(null);
  const f = {time:t, root:[t,.1,0], pose};
  pose[0] = pos('Head', 0,.05,.1);
  ['Left','Right'].forEach((side,i) => {
    const sign = i ? -1 : 1;
    pose[7+i] = pos('Head', sign*.08, .05);
    for (const [k,name] of [[11,'Arm'],[13,'ForeArm'],[15,'Hand'],[23,'UpLeg'],[25,'Leg'],[27,'Foot']])
      pose[k+i] = pos(side+name);
    pose[29+i] = pos(side+'Foot', 0, -.05, -.06);
    pose[31+i] = pos(side+'ToeBase');
    const hand = [pos(side+'Hand')];
    for (const finger of ['Thumb','Index','Middle','Ring','Pinky'])
      for (let j=1; j<=4; ++j) hand.push(pos(side+'Hand'+finger+j));
    f[side.toLowerCase()] = hand.map(p => ({...p, visibility:0}));
  });
  return f;
}

const data = [frame(0), {time:.05}, frame(.1, .6, 1)];
const {bones, clip} = solve(data, {smoothing:0, travel:true});
assert.equal(bones.length,65);
assert.equal(new Set(bones.map(b => b.name)).size, bones.length);
for (const [i,b] of bones.entries()) {
  if (i) assert.ok(bones.slice(0,i).includes(b.parent));
  assert.equal(b.quaternion.w,1);
}
assert.ok(clip.validate());
const track = name => clip.tracks.find(t=>t.name===name);
const read = (name,j) => new THREE.Quaternion().fromArray(track(name+'.quaternion').values,j*4);
const angle = (axis,radians) => new THREE.Quaternion().setFromAxisAngle(axis,radians);
const aboutZ = r => angle(new THREE.Vector3(0,0,1),r);
const aboutY = r => angle(new THREE.Vector3(0,1,0),r);
for (const j of [0,1,2]) {
  assert.ok(read('Hips',j).angleTo(aboutY(.3*j)) < .001);
  assert.ok(read('LeftForeArm',j).angleTo(aboutZ(.5*j)) < .001);
  assert.ok(read('LeftHandIndex2',j).angleTo(aboutZ(-.5*j)) < .001);
}
assert.ok(Math.abs(track('Hips.position').values[3]-.05) < 1e-5);
assert.ok(Math.abs(track('Hips.position').values[4]-1.06) < 1e-5);

const fullTurn = Array.from({length:51},(_,j) => frame(j/25,j*2*Math.PI/50));
for (const j of [0,1,10,11,12,13,14,15,16,17,18,19,20,50]) fullTurn[j].left=null;
const result = solve(fullTurn);
for (const t of result.clip.tracks) {
  assert.ok(t.values.every(Number.isFinite));
  if (t.name==='Hips.position') {
    assert.equal(t.values[9],0);
    continue;
  }
  let prev;
  for (let i=0; i<t.values.length; i+=4) {
    const q = new THREE.Quaternion().fromArray(t.values,i);
    assert.ok(Math.abs(q.length()-1) < 1e-5);
    if (prev) assert.ok(q.dot(prev)>=0);
    prev=q;
  }
}
assert.throws(()=>solve([]));
assert.throws(()=>solve([{time:0}]));
assert.throws(()=>solve([frame(0),frame(0)]));
const cropped = frame(0,0,.7);
cropped.pose.length=17;
const upper = solve([cropped]).clip;
assert.ok(upper.tracks.some(t=>t.name==='LeftHandIndex2.quaternion'));
assert.ok(!upper.tracks.some(t=>t.name==='LeftLeg.quaternion'));

const standing = frame(0), squat = frame(.5);
for(const i of [0,1]) {
  const knee=squat.pose[25+i], hip=squat.pose[23+i];
  knee.y=hip.y+.10;
  knee.z=-.42;
  squat.pose[27+i].y=knee.y+.42;
  squat.pose[27+i].z=knee.z;
}
const floor=solve([standing,squat],{smoothing:0,ground:true,travel:true});
const hips=floor.clip.tracks.find(t=>t.name==='Hips.position');
assert.ok(Math.abs(hips.values[1]-.96)<.002);
assert.ok(hips.values[4] < .70);
assert.ok(Math.abs(hips.values[3]-.5)<.00001);
const noSmoothing = await solveAccelerated(data,{smoothing:0,travel:true});
assert.equal(noSmoothing.filteredOnGPU,false);
assert.deepEqual(noSmoothing.clip.tracks,clip.tracks);
if (!globalThis.navigator?.gpu) {
  const noAdapter = await solveAccelerated(fullTurn);
  assert.equal(noAdapter.filteredOnGPU,false);
  assert.deepEqual(noAdapter.clip.tracks,result.clip.tracks);
}
console.log('Rig tests passed');
