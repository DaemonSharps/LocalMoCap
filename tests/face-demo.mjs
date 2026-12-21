import test from 'node:test';
import assert from 'node:assert/strict';
import {FACE_NAMES} from '../src/face.js';
import {facePose,faceChannelLabel,examples} from '../src/face-demo.js';

test('the face inspector names all 51 channels in Russian and bounds invalid samples',()=>{
  const keys=Object.keys(facePose(null).values);
  assert.deepEqual(keys,FACE_NAMES);
  assert.equal(keys.length,51);
  const names=keys.map(faceChannelLabel);
  assert.equal(new Set(names).size,keys.length);
  for(const name of names) assert.match(name,/^[А-ЯЁ]/u);
  const pose=facePose({eyeBlinkLeft:3,jawOpen:-1,eyeBlinkRight:NaN,browDownLeft:Infinity});
  assert.equal(pose.values.eyeBlinkLeft,1);
  assert.equal(pose.values.jawOpen,0);
  assert.equal(pose.values.eyeBlinkRight,0);
  assert.equal(pose.values.browDownLeft,0);
  assert.ok(Object.values(facePose(null).values).every(v=>v===0));
});

test('each eye blinks and looks independently of the other',()=>{
  const neutral=facePose(null);
  const blink=facePose({eyeBlinkLeft:1});
  assert.equal(blink.halves[1].sign,1);
  assert.equal(blink.halves[1].open,0);
  assert.deepEqual(blink.halves[0],neutral.halves[0]);
  const looking=facePose({eyeLookInRight:1,eyeLookOutLeft:1,eyeLookDownRight:.5,eyeWideRight:1});
  const [right,left]=looking.halves;
  assert.equal(right.gazeX*right.sign,left.gazeX*left.sign);
  assert.ok(right.gazeY>0 && left.gazeY===0);
  assert.ok(right.open>left.open);
});

test('example poses use ordinary tracking channels and keep both closed-mouth expressions distinct',()=>{
  const poses=Object.fromEntries(examples.map(([label,values])=>{
    for(const key of Object.keys(values)) assert.ok(FACE_NAMES.includes(key));
    const pose=facePose(values);
    for(const [key,value] of Object.entries(values)) assert.equal(pose.values[key],value);
    return [label,pose];
  }));
  const angry=poses['Злость'], sad=poses['Грусть'], neutral=poses['Покой'];
  assert.equal(angry.gap,0);
  assert.equal(sad.gap,0);
  for(const i of [0,1]) {
    const a=angry.halves[i], s=sad.halves[i], n=neutral.halves[i];
    assert.ok(a.slant>.7 && s.slant<-.7 && n.slant===0);
    assert.ok(a.press>s.press && a.corner<s.corner);
    assert.ok(a.browStart<n.browStart && a.browInner>a.browOuter+20);
    assert.ok(s.browInner<s.browOuter-20 && s.corner>n.corner+15);
    assert.ok(poses['Улыбка'].halves[i].corner<n.corner-15);
    assert.ok(poses['Удивление'].halves[i].open>n.open);
  }
});

test('jaw, smile corners, cheeks, eyebrows and nose move independently',()=>{
  const open=facePose({jawOpen:.8,jawRight:.4});
  const closed=facePose({jawOpen:.8,jawRight:.4,mouthClose:1});
  assert.ok(open.gap>0 && closed.gap===0);
  assert.equal(open.jawY,closed.jawY);
  assert.ok(open.jawX<0 && open.mouthX<0);
  const pose=facePose({
    mouthSmileRight:1,mouthFrownLeft:.9,browOuterUpRight:.7,browDownLeft:.6,
    noseSneerRight:.75,cheekSquintLeft:.8
  });
  const [r,l]=pose.halves;
  assert.ok(r.corner<l.corner && r.browOuter<l.browOuter);
  assert.ok(r.nose>l.nose && l.cheek>r.cheek);
  assert.ok(facePose({mouthPucker:1}).halves[0].width<r.width);
});
