import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sampleIndex,cameraError} from '../src/camera.js';

test('sample index follows timestamps even when the frame rate varies',()=>{
  const keys=[0,.03,.046,.2,.4,1.3].map(time=>({time}));
  assert.equal(sampleIndex(undefined,0),-1);
  assert.equal(sampleIndex([],0),-1);
  for(const [t,i] of [[-1,0],[0,0],[.0381,2],[.12,2],[.124,3],[.7,4],[1.3,5],[2,5]])
    assert.equal(sampleIndex(keys,t),i);
  assert.equal(sampleIndex([{time:0}],100),0);
});
test('camera errors offer actionable guidance',()=>{
  assert.match(cameraError({name:'NotAllowedError'}),/доступ/i);
  assert.match(cameraError({name:'NotFoundError'}),/подключите/i);
  assert.match(cameraError({name:'NotReadableError'}),/закройте/i);
  assert.match(cameraError({name:'OverconstrainedError'}),/другое устройство/i);
  assert.equal(cameraError(new Error('тест')),'тест');
});
