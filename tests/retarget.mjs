import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { makeRig } from '../src/rig.js';
import { makeModel } from '../src/export.js';
import { loadCharacter, bakeCharacter, exportCharacter } from '../src/retarget.js';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
globalThis.ProgressEvent ??= class {};

const times = [0,1];
const rotate = name => new T.QuaternionKeyframeTrack(name+'.quaternion',times,[0,0,0,1, 0,0,-.8,.6]);
const solution = {
  bones: makeRig(),
  clip: new T.AnimationClip('Capture',1,[
    rotate('LeftArm'),rotate('LeftHandIndex1'),rotate('LeftLeg'),
    new T.VectorKeyframeTrack('Hips.position',times,[0,.96,0, .3,.96,0])
  ]),
  face:{times,channels:{jawOpen:[0,1]}}
};
const track = (clip,name) => clip.tracks.find(t=>t.name===name);
async function sample() {
  const model=makeModel(makeRig());
  model.getObjectByName('LeftArm').name='mixamorigLeftArm';
  model.getObjectByName('LeftLeg').name='LeftLowerLeg';
  model.getObjectByName('LeftHandIndex1').name='LeftIndexProximal';
  const mesh=model.getObjectByName('Mannequin');
  const offsets=new T.Float32BufferAttribute(new Float32Array(mesh.geometry.attributes.position.array.length),3);
  offsets.setY(0,.1);
  mesh.geometry.morphTargetsRelative=true;
  mesh.geometry.morphAttributes.position=[offsets,offsets.clone()];
  mesh.updateMorphTargets();
  mesh.morphTargetDictionary={Jaw_Open:0,Other:1};
  const base=new T.AnimationClip('Idle',1,[
    new T.VectorKeyframeTrack('Hips.position',times,[0,.96,0, 0,.96,1]),
    new T.NumberKeyframeTrack('Mannequin.morphTargetInfluences',times,[0,0,0,.25]),
    rotate('RightArm')
  ]);
  return new GLTFExporter().parseAsync(model,{binary:true,animations:[base]});
}
const bytes=await sample();
const c=await loadCharacter(new Blob([bytes]));

test('mapped capture blends with existing motion and untouched shape keys',async ()=>{
  assert.equal(c.mapping.LeftArm,'mixamorigLeftArm');
  assert.equal(c.mapping.LeftLeg,'LeftLowerLeg');
  assert.equal(c.mapping.LeftHandIndex1,'LeftIndexProximal');
  assert.equal(c.faceMap.jawOpen,'Jaw_Open');
  const mixed=bakeCharacter(c,solution,{baseIndex:0,weight:.5,mask:'upper'});
  assert.deepEqual([...track(mixed,'Mannequin.morphTargetInfluences').values],[0,0,.5,.25]);
  assert.equal(track(mixed,'Hips.position').values.at(-1),1);
  assert(!track(mixed,'LeftLowerLeg.quaternion'));
  assert(track(mixed,'RightArm.quaternion'));
  const scene=clone(c.scene);
  const mixer=new T.AnimationMixer(scene);
  mixer.clipAction(mixed).play();
  mixer.setTime(.5);
  assert(scene.getObjectByName('mixamorigLeftArm').quaternion.z<-.1);
  assert.equal(scene.getObjectByName('Mannequin').morphTargetInfluences[0],.25);
  assert.equal(c.scene.getObjectByName('mixamorigLeftArm').quaternion.z,0);
  assert.equal(track(c.animations[0],'Mannequin.morphTargetInfluences').values[2],0);
  const result=await loadCharacter(new Blob([await exportCharacter(c,mixed)]));
  assert.deepEqual(result.animations.map(a=>a.name),['Idle','LocalMoCap']);
  assert.equal(result.animations[1].tracks.length,mixed.tracks.length);
  assert.equal(bakeCharacter(result,solution).name,'LocalMoCap_2');
});

test('masks, manual bindings, travel and arm rest orientation',()=>{
  const hands=bakeCharacter(c,solution,{mask:'hands'});
  assert.deepEqual(hands.tracks.map(t=>t.name),['LeftIndexProximal.quaternion']);
  const face=bakeCharacter(c,solution,{mask:'face',faceMap:{jawOpen:'Other'}});
  assert.deepEqual([...face.tracks[0].values],[0,0,0,1]);
  const all=bakeCharacter(c,solution,{travel:true,baseIndex:0,mapping:{LeftLeg:'',LeftArm:'RightArm'}});
  assert(!track(all,'LeftLowerLeg.quaternion'));
  assert(!track(all,'mixamorigLeftArm.quaternion'));
  assert(Math.abs(track(all,'Hips.position').values[3]-.3)<1e-5);
  const arm=c.scene.getObjectByName('mixamorigLeftArm');
  arm.rotation.z=-.4;
  const adapted=bakeCharacter(c,solution,{mask:'upper'});
  const values=track(adapted,'mixamorigLeftArm.quaternion').values;
  assert(Math.abs(values[2])<1e-5);
  assert(Math.abs(values[6]+.8)<1e-5);
  arm.rotation.z=0;
});

test('rejects remote URIs and embeds explicitly selected glTF sidecars', async ()=>{
  const view=new DataView(bytes);
  const n=view.getUint32(12,true);
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,n)));
  const file=()=>new Blob([JSON.stringify(json)]);
  json.buffers[0].uri='https://invalid.example/download.bin';
  await assert.rejects(loadCharacter(file()),/Внешние/);
  json.buffers[0].uri='assets/character.bin';
  await assert.rejects(loadCharacter(file()),/выберите/i);
  const asset=new File([bytes.slice(28+n)],'character.bin');
  const local=await loadCharacter(file(),[asset]);
  const glb=await exportCharacter(local,bakeCharacter(local,solution));
  const result=await loadCharacter(new Blob([glb]));
  assert.equal(result.animations.length,2);
  assert.equal(result.boneNames.length,65);
});
