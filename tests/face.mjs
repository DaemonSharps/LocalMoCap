import assert from 'node:assert/strict';
import {test} from 'node:test';
import {faceTracks, FACE_NAMES} from '../src/face.js';
import {withDelegate} from '../src/delegate.js';

test('interpolate short expression gaps, relax to neutral for long ones',()=>{
  const data = [
    {time:0,face:{jawOpen:1}}, {time:.05}, {time:.10,face:{jawOpen:.5}},
    {time:.30}, {time:.50,face:{eyeBlinkLeft:1}}
  ];
  const {channels}=faceTracks(data,0);
  assert.equal(new Set(FACE_NAMES).size,51);
  assert.deepEqual(channels.jawOpen.map(x=>+x.toFixed(7)),[1,.75,.5,0,0]);
  assert.deepEqual(channels.eyeBlinkLeft,[0,0,0,0,1]);
  assert.deepEqual(faceTracks([{time:0}]).channels,{});
});

test('auto prefers GPU, retries an inference error on CPU, skips software adapters',async()=>{
  const calls=[];
  const fail=Object.assign(new Error('device lost'),{inference:true});
  const run=async mode=>{if(mode==='GPU')throw fail;return mode};
  const notify=mode=>calls.push(mode);
  assert.equal(await withDelegate('auto',{available:true},run,notify),'CPU');
  assert.deepEqual(calls,['GPU','CPU']);
  await withDelegate('auto',{available:false},run,notify);
  assert.deepEqual(calls,['GPU','CPU','CPU']);
  await assert.rejects(withDelegate('GPU',{available:true},run,notify),/Сбой GPU/);
  const abort=Object.assign(new Error('cancelled'),{name:'AbortError',inference:true});
  await assert.rejects(withDelegate('auto',{available:true},async()=>{throw abort},notify),/cancelled/);
  assert.deepEqual(calls,['GPU','CPU','CPU','GPU','GPU']);
});
