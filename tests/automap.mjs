import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Bone,Group} from 'three';
import {autoMap} from '../src/automap.js';
import {makeRig} from '../src/rig.js';

function renameRig({angle=0,legs=true,digits=true,clavicles=true,yaw=0}={}) {
  const scene=new Group(),bones=makeRig();
  scene.add(bones[0]);
  scene.position.set(13,1,-7);
  scene.scale.setScalar(100);
  scene.rotation.y=yaw;
  for(const [side,sign] of [['Left',1],['Right',-1]]) {
    const node=part=>scene.getObjectByName(side+part);
    if(!legs) node('UpLeg').removeFromParent();
    if(!digits) node('Hand').clear();
    if(!clavicles) {
      const collar=node('Shoulder');
      collar.parent.attach(node('Arm'));
      collar.removeFromParent();
    }
    node('Arm').rotation.z=-angle*sign;
    // Enumeration order is not a reliable clue to finger identity.
    node('Hand').children.reverse();
  }
  scene.getObjectByName('Spine2').children.reverse();
  const expected={},boneNames=[];
  scene.traverse(b=>{
    if(!b.isBone) return;
    const name='Bone_'+String((bones.indexOf(b)*31)%83).padStart(3,'0');
    if(!/(_End|4)$/.test(b.name)) expected[b.name]=name;
    b.name=name;
    boneNames.push(name);
  });
  return {actor:{scene,boneNames:boneNames.reverse(),mapping:{}},expected};
}

test('anonymous T and A poses, upper-body only, missing fingers or clavicles',()=>{
  for(const options of [{},{angle:.77,yaw:2.5},{legs:false,angle:.5},
    {digits:false,clavicles:false},{legs:false,digits:false,clavicles:false,angle:.8}]) {
    const {actor,expected}=renameRig(options);
    actor.scene.updateMatrixWorld(true);
    const before=JSON.stringify(actor.scene.toJSON());
    const {mapping,confidence}=autoMap(actor);
    assert.deepEqual(mapping,expected);
    assert.equal(new Set(Object.values(mapping)).size,Object.keys(mapping).length);
    assert.ok(Object.values(confidence).every(c=>c==='geometry'));
    assert.equal(JSON.stringify(actor.scene.toJSON()),before);
    assert.deepEqual(actor.mapping,{});
  }
});

test('named anchors fix handedness for a backwards-facing anonymous upper body',()=>{
  const {actor,expected}=renameRig({legs:false});
  actor.scene.children[0].rotation.y=Math.PI;
  actor.mapping={RightHand:expected.RightHand,Head:expected.Head};
  const {mapping,confidence}=autoMap(actor);
  assert.deepEqual(mapping,expected);
  assert.equal(confidence.RightHand,'name');
  assert.equal(confidence.LeftHand,'geometry');
});

test('an ambiguous four-finger hand gets no invented finger bindings',()=>{
  const {actor,expected}=renameRig();
  actor.scene.getObjectByName(expected.LeftHandIndex1).removeFromParent();
  const {mapping}=autoMap(actor);
  assert.equal(mapping.LeftHand,expected.LeftHand);
  assert.equal(mapping.RightHandIndex2,expected.RightHandIndex2);
  assert.ok(!Object.keys(mapping).some(k=>k.startsWith('LeftHand') && k!=='LeftHand'));
});

function checkNames(expected,overrides={},extras=[]) {
  const boneNames=[...Object.values(expected),...extras];
  const {mapping,confidence}=autoMap({scene:new Group(),boneNames,mapping:overrides});
  assert.deepEqual(mapping,expected);
  assert.deepEqual(Object.keys(confidence).sort(),Object.keys(mapping).sort());
  assert.ok(Object.values(confidence).every(c=>c==='name'));
}

test('Mixamo namespace and Unity/Godot finger conventions',()=>{
  checkNames({
    Hips:'mixamorig:Hips',Spine:'mixamorigSpine',Spine1:'Chest',Spine2:'UpperChest',
    LeftArm:'LeftUpperArm', LeftForeArm:'LeftLowerArm',LeftHand:'LeftHand',
    LeftHandThumb1:'LeftThumbProximal',LeftHandThumb2:'LeftThumbIntermediate',
    LeftHandThumb3:'LeftThumbDistal',LeftHandPinky1:'LeftLittleProximal',
    RightHandThumb1:'RightThumbMetacarpal',RightHandThumb2:'RightThumbProximal',
    RightHandThumb3:'RightThumbDistal',RightHandIndex2:'mixamorig1RightHandIndex2',
    RightUpLeg:'RightUpperLeg',RightLeg:'RightLowerLeg',RightToeBase:'RightToes'
  },{LeftHandThumb2:'LeftThumbProximal'},
  ['mixamorigLeftHandIndex4','RightToe_End','HeadTop_End','ik_hand_l']);
});

test('Unreal torso, limbs, fingers, without control or twist bones',()=>{
  checkNames({
    Hips:'pelvis',Spine:'spine_01',Spine1:'spine_02',Spine2:'spine_03',
    Neck:'neck_01',Head:'head',LeftShoulder:'clavicle_l',LeftArm:'upperarm_l',
    LeftForeArm:'lowerarm_l',LeftHand:'hand_l',LeftHandThumb3:'thumb_03_l',
    RightHandIndex1:'index_01_r',RightUpLeg:'thigh_r',RightLeg:'calf_r',
    RightFoot:'foot_r',RightToeBase:'ball_r'
  },{},['root','upperarm_twist_01_l','ik_hand_r','ik_foot_l','index_metacarpal_l']);
  checkNames({Spine:'spine_01',Spine1:'spine_03',Spine2:'spine_05'},{},['spine_02','spine_04']);
});

test('Blender Rigify deform names and common sided labels',()=>{
  checkNames({
    Hips:'DEF-spine',Spine:'DEF-spine.001',Spine1:'DEF-spine.002',Spine2:'DEF-spine.003',
    Neck:'DEF-spine.004',Head:'DEF-spine.006',LeftShoulder:'DEF-shoulder.L',
    LeftArm:'DEF-upper_arm.L',LeftForeArm:'DEF-forearm.L',LeftHand:'DEF-hand.L',
    LeftHandMiddle2:'DEF-f_middle.02.L',RightUpLeg:'DEF-thigh.R',
    RightLeg:'DEF-shin.R',RightFoot:'DEF-foot.R',RightToeBase:'DEF-toe.R'
  },{},['DEF-spine.005','ORG-upper_arm.L','DEF-upper_arm.L.001','MCH-forearm.L']);
});

test('missing, duplicate, reserved and unsupported targets are not assigned',()=>{
  checkNames({}, {Head:'custom',Neck:'custom',Spine:'missing',
    LeftHandPinky4:'fingerTip',HeadTop_End:'HeadTop_End'},['Hips','Hips','custom','fingerTip','HeadTop_End']);
  checkNames({}, {}, ['root','ik_root','L_Arm_Twist','jaw','weapon_r','control_l','eye','toe_end']);
});

test('no geometry guesses on a chain or on two equally plausible bodies',()=>{
  const scene=new Group();
  let parent=scene;
  const boneNames=[];
  for(let i=0;i<20;i++) {
    const b=new Bone();
    parent.add(b);
    b.position.set(i/20,1,0);
    b.name='link'+i;
    boneNames.push(b.name);
    parent=b;
  }
  assert.deepEqual(autoMap({scene,boneNames}).mapping,{});
  const first=renameRig().actor;
  const second=renameRig().actor;
  second.scene.traverse(b=>{if(b.isBone)b.name='other_'+b.name});
  scene.add(first.scene,second.scene);
  scene.traverse(b=>{if(b.isBone && b.name.includes('Bone_'))boneNames.push(b.name)});
  assert.deepEqual(autoMap({scene,boneNames}).mapping,{});
});
