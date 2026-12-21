import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeRig } from '../src/rig.js';
import { addExpressionTracks, exportGLB, makeModel } from '../src/export.js';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

test('face-only animation moves the visor in preview and exported GLB', async () => {
  const bones = makeRig();
  const clip = new THREE.AnimationClip('Capture', -1, []);
  const times = [0, .5, 1];
  addExpressionTracks(clip, {times, channels:{}});
  assert.equal(clip.tracks.length,0);
  const channels = {
    eyeBlinkLeft:[0,1,0], browOuterUpRight:[0,.5,0],
    mouthSmileRight:[0,.8,0], jawOpen:[0,.6,0],
    eyeSquintLeft:[0,.4,0],eyeWideRight:[0,.8,0],
    browDownLeft:[0,.6,0],mouthFrownLeft:[0,.7,0]
  };
  addExpressionTracks(clip, {times, channels});
  assert.equal(clip.duration,1);
  assert.equal(clip.tracks.length,1);

  function sample(group, animation) {
    const mesh = group.getObjectByName('Mannequin');
    const names = mesh.morphTargetDictionary;
    assert.equal(Object.keys(names).length,16);
    for (const key of Object.keys(channels)) assert.ok(key in names);
    const mixer = new THREE.AnimationMixer(group);
    mixer.clipAction(animation).play();
    mixer.setTime(.5);
    group.updateMatrixWorld(true);
    assert.equal(mesh.skeleton.bones.length,65);
    const headIndex = mesh.skeleton.bones.findIndex(b=>b.name==='Head');
    const {position,skinIndex} = mesh.geometry.attributes;
    const deltas = [];
    for (const [name,index] of Object.entries(names)) {
      const expected = channels[name]?.[1] ?? 0;
      assert.ok(Math.abs(mesh.morphTargetInfluences[index] - expected) < 1e-6);
      assert.ok(mesh.geometry.morphAttributes.position[index].array.some(v=>Math.abs(v)>.001));
    }
    const p = new THREE.Vector3();
    for(let i=0;i<position.count;++i) {
      mesh.getVertexPosition(i,p);
      const delta = p.y-position.getY(i);
      if(Math.abs(delta)<1e-5) continue;
      assert.equal(skinIndex.getX(i),headIndex);
      deltas.push(delta);
    }
    assert.ok(Math.max(...deltas)>.01);
    assert.ok(Math.min(...deltas)<-.01);
    return deltas;
  }

  const preview = sample(makeModel(bones),clip);
  const bytes = await exportGLB({bones,clip});
  const result = await new GLTFLoader().parseAsync(bytes,'');
  const actual = sample(result.scene,result.animations[0]);
  assert.equal(preview.length,actual.length);
  assert.ok(preview.every((d,i)=>Math.abs(d-actual[i])<1e-6));
});
