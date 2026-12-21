import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group} from 'three';
import {makeRig} from '../src/rig.js';
import {autoMap} from '../src/automap.js';
import {skeletonID,link,chainBones,fromSuggestions,optionsFor,validateProfile,remember,recall} from '../src/profiles.js';
import {probeMotion} from '../src/probe.js';
import {bakeCharacter} from '../src/retarget.js';

function example() {
  const scene=new Group(),bones=makeRig();
  scene.add(bones[0]);
  const actor={scene,animations:[],boneNames:bones.map(b=>b.name),morphNames:['Smile','Blink'],
    mapping:{LeftArm:'LeftArm'},faceMap:{eyeBlinkLeft:'Blink'}};
  const profile=fromSuggestions(actor,autoMap(actor));
  return {actor,profile};
}

test('recognition ignores filenames and traversal order, detects changed hierarchy and morphs',()=>{
  const {actor,profile}=example();
  const encoded=JSON.parse(JSON.stringify(profile));
  actor.morphNames.reverse();
  actor.scene.getObjectByName('Spine2').children.reverse();
  assert.equal(skeletonID(actor),profile.skeleton);
  assert.deepEqual(validateProfile(actor,encoded),profile);
  actor.scene.getObjectByName('Neck').add(actor.scene.getObjectByName('LeftHand'));
  assert.throws(()=>validateProfile(actor,profile),/скелета/);
  const other=example().actor;
  other.morphNames.pop();
  assert.throws(()=>validateProfile(other,profile),/скелета/);
});

test('intentionally blank profile entries survive JSON and override existing defaults',()=>{
  const {actor,profile}=example();
  profile.ignored=['LeftArm'];
  profile.links=profile.links.filter(l=>l.source!=='LeftArm');
  profile.faceMap.eyeBlinkLeft='';
  remember(validateProfile(actor,profile));
  profile.ignored.length=0;
  const restored=recall(example().actor);
  assert.deepEqual(restored.ignored,['LeftArm']);
  const options=optionsFor(restored);
  assert.equal(options.mapping.LeftArm,'');
  assert.equal(options.faceMap.eyeBlinkLeft,'');
  const clip=bakeCharacter(actor,probeMotion(),options);
  assert(!clip.tracks.some(t=>t.name==='LeftArm.quaternion'));
  assert(clip.tracks.some(t=>t.name==='RightArm.quaternion'));
});

test('chain ownership excludes only the IK endpoint',()=>{
  const {actor,profile}=example();
  const chain={...link('Head','LeftArm'),end:'LeftHand',mode:'chain'};
  const ik={...link('LeftHand','LeftArm'),end:'LeftHand',mode:'ik'};
  assert.deepEqual(chainBones(actor,chain),['LeftArm','LeftForeArm','LeftHand']);
  assert.deepEqual(chainBones(actor,ik),['LeftArm','LeftForeArm']);
  profile.links=[ik,link('LeftHand','LeftHand')];
  assert.deepEqual(validateProfile(actor,profile).links.map(l=>l.mode),['ik','direct']);
  profile.links[0]=chain;
  assert.throws(()=>validateProfile(actor,profile),/дважды/);
  assert.throws(()=>chainBones(actor,{...ik,end:'RightHand'}),/иерархии/);
});

test('rejects invalid links and competing face channels without modifying active profile',()=>{
  const {actor,profile}=example();
  const original=JSON.stringify(profile);
  for(const field of [{weight:-.01},{weight:1.1},{delay:2001},{lift:51},
    {min:[1,0,0],max:[0,0,0]},{mode:'other'},{mode:'ik',end:'Head'},
    {offset:[0,Infinity,0]},{invert:[1,0,0]},{mirror:'yes'},{source:'unknown'},{target:'unknown'}]) {
    const links=[{...link('Hips','Hips'),...field}];
    assert.throws(()=>validateProfile(actor,{...profile,links}));
  }
  for(const faceMap of [{mouthSmileLeft:'Smile',mouthSmileRight:'Smile'},{jawOpen:'Bad'},{foo:'Smile'}])
    assert.throws(()=>validateProfile(actor,{...profile,faceMap}));
  assert.equal(JSON.stringify(profile),original);
});
