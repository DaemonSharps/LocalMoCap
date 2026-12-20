import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeRig } from '../src/rig.js';
import { exportGLB, makeModel } from '../src/export.js';

// GLTFExporter uses the browser FileReader API even for binary output.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

test('a scrubbed preview and a GLB round trip give the same pose and skin', async () => {
  const bones = makeRig();
  const clip = new THREE.AnimationClip('Capture', -1, [
    new THREE.VectorKeyframeTrack('Hips.position', [0, 1], [0, .96, 0, .2, .96, 0]),
    new THREE.QuaternionKeyframeTrack('LeftArm.quaternion', [0, 1], [0,0,0,1, 0,0,-.8,.6]),
    new THREE.QuaternionKeyframeTrack('LeftHandIndex2.quaternion', [0, 1], [0,0,0,1, 0,0,-.6,.8])
  ]);
  const preview = makeModel(bones);
  function sample(group, animation) {
    const mixer = new THREE.AnimationMixer(group);
    mixer.clipAction(animation).play();
    mixer.setTime(.75);
    group.updateMatrixWorld(true);
    const mesh = group.getObjectByName('Mannequin');
    assert(mesh.isSkinnedMesh);
    assert.equal(mesh.skeleton.bones.length, bones.length);
    const finger = group.getObjectByName('LeftHandIndex2');
    assert(finger.quaternion.z < -.35);
    const i = mesh.skeleton.bones.indexOf(finger);
    const { skinIndex, skinWeight, normal } = mesh.geometry.attributes;
    for (let k = 0; k < skinIndex.count; k++) {
      assert.equal(skinWeight.getX(k), 1);
      assert(Math.abs(new THREE.Vector3().fromBufferAttribute(normal, k).length() - 1) < 1e-4);
    }
    const idx = skinIndex.array.findIndex((value, k) => k % 4 === 0 && value === i) / 4;
    assert(idx >= 0);
    return mesh.getVertexPosition(idx, new THREE.Vector3());
  }
  const before = sample(preview, clip);
  assert(before.y < 1 && before.y > .45);
  assert.equal(bones[0].parent, null);
  assert.equal(bones[0].position.x, 0);
  const bytes = await exportGLB({ bones, clip });
  const result = await new GLTFLoader().parseAsync(bytes, '');
  assert.equal(result.animations.length, 1);
  assert.equal(result.animations[0].tracks.length, clip.tracks.length);
  const after = sample(result.scene, result.animations[0]);
  assert(before.distanceTo(after) < 1e-5);
});
