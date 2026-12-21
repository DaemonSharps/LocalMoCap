import {test} from 'node:test';
import assert from 'node:assert/strict';
import {faceTracks, FACE_NAMES} from '../src/face.js';
import {liveFace,livePresenter,blendMonitor,blendMorphs,playbackFace} from '../src/live-face.js';
import {livePreview} from '../src/live-preview.js';

const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' expected '+b);
function input(time,value,roll=0) {
  const faceXY=new Float32Array(956);
  faceXY[526]=100*Math.cos(roll);
  faceXY[527]=100*Math.sin(roll);
  return {time,face:{mouthSmileRight:value,browDownLeft:value},faceXY};
}

test('18 FPS webcam dampens small reversals while retaining a one-frame blink and fast speech',()=>{
  const filter=liveFace();
  const frames=Array.from({length:90},(_,i)=>{
    const f=input(i/18,.30+(i%2?.04:-.04),i%2?.015:-.015);
    f.face.eyeBlinkRight=i===40?.95:0;
    f.face.jawOpen=i===40?.7:0;
    return f;
  });
  const original=structuredClone(frames);
  const live=frames.map(f=>filter.sample(f,.35));
  const {channels}=faceTracks(frames,.35);
  for(const name of ['mouthSmileRight','browDownLeft']) {
    assert.ok(live[81].face[name]-live[80].face[name]<.035);
    assert.ok(channels[name][81]-channels[name][80]<.02);
  }
  assert.ok(live[81].roll-live[80].roll<.012);
  assert.ok(live[40].face.eyeBlinkRight>.94 && live[41].face.eyeBlinkRight<.01);
  assert.ok(live[40].face.jawOpen>.67 && live[41].face.jawOpen<.03);
  assert.ok(channels.eyeBlinkRight[40]>.94 && channels.jawOpen[40]>.67);
  assert.deepEqual(frames,original);
  assert.deepEqual(Object.keys(live[0].face),FACE_NAMES);
});

test('filter respects sample timestamps, dropouts, restarts and zero smoothing',()=>{
  const f=liveFace();
  f.sample(input(1,.4),.6);
  close(f.sample({time:1.05},.6).face.browDownLeft,.4);
  close(f.sample({time:1.14},.6).face.browDownLeft,.2);
  assert.equal(f.sample({time:1.23},.6),null);
  close(f.sample(input(1.25,.25),.6).face.mouthSmileRight,.25);
  close(f.sample(input(1.26,.2),0).face.browDownLeft,.2);
  close(f.sample(input(2,.3),1).face.browDownLeft,.3);
  close(f.sample(input(0,.35),1).face.browDownLeft,.35);
  f.reset();
  assert.equal(f.sample({time:0},1),null);
  function step(times) {
    f.reset();
    f.sample(input(0,0),.5);
    return times.map(t=>f.sample(input(t,.03),.5).face.browDownLeft).at(-1);
  }
  close(step([.03,.07,.1]),step([.1]));
});

test('camera face monitor receives filtered values and distinguishes held poses from detections',()=>{
  const preview=livePreview();
  const output=[];
  const monitor={update:(face,xy,roll,detected)=>output.push({face,xy,roll,detected})};
  const frame=input(.05,.4,.04);
  preview.update(input(0,.3),{smoothing:.55},monitor);
  preview.update(frame,{smoothing:.55},monitor);
  assert.ok(output[1].face.browDownLeft>.3 && output[1].face.browDownLeft<.36);
  assert.ok(output[1].roll>0 && output[1].roll<.02);
  assert.equal(output[1].xy,frame.faceXY);
  preview.update({time:.10},{smoothing:.55},monitor);
  assert.equal(output[2].detected,false);
  close(output[2].face.browDownLeft,output[1].face.browDownLeft);
  preview.update(input(.11,.45),{smoothing:0},monitor);
  close(output[3].face.browDownLeft,.45);
});

test('a short blink reaches closure even if the screen misses the end of the interval',()=>{
  const pose=blendMonitor({face:{},roll:0},{face:{eyeBlinkLeft:1,jawOpen:1},roll:0},.68);
  close(pose.face.eyeBlinkLeft,1);
  close(pose.face.jawOpen,.68);
});

test('one presentation loop follows the latest result at display rate and cancels on reset',()=>{
  let now=0,id=0;
  const queued=new Map();
  const clock={performance:{now:()=>now},
    requestAnimationFrame:cb=>{queued.set(++id,cb);return id},
    cancelAnimationFrame:n=>queued.delete(n)};
  function tick(ms) {
    now=ms;
    const queue=[...queued.values()];
    queued.clear();
    for(const cb of queue) cb(ms);
  }
  const screen=livePresenter(clock);
  const shown=[];
  const show=(jaw,dt=.05,mode='face')=>screen.show(mode,{face:{jawOpen:jaw},roll:jaw*.2},
    dt,blendMonitor,target=>shown.push(target));
  show(0);
  show(1);
  tick(10);
  close(shown.at(-1).face.jawOpen,.2);
  close(shown.at(-1).roll,.04);
  tick(25);
  close(shown.at(-1).face.jawOpen,.5);
  show(.7);
  show(.8);
  assert.equal(queued.size,1);
  tick(50);
  close(shown.at(-1).face.jawOpen,.65);
  tick(76);
  close(shown.at(-1).face.jawOpen,.8);
  assert.equal(queued.size,0);
  show(.3);
  show(.9,0);
  assert.equal(queued.size,0);
  close(shown.at(-1).face.jawOpen,.9);
  show(.5);
  show(.6,.05,'2D');
  assert.equal(queued.size,0);
  show(0,.05,'2D');
  screen.reset();
  const size=shown.length;
  tick(500);
  assert.equal(shown.length,size);
});

test('mapped morph weights interpolate without touching the model tracks or body',()=>{
  const track=(name,values)=>({name,values:Float32Array.from(values)});
  const a=track('Face.morphTargetInfluences',[0,1,.4]);
  const b=track('Face.morphTargetInfluences',[1,0,.8]);
  const arm=track('Arm.quaternion',[0,0,0,1]);
  const [pose,mixed]=blendMorphs([a],[arm,b],.25);
  assert.equal(pose,arm);
  close(mixed.values[0],.25);
  close(mixed.values[1],.75);
  close(mixed.values[2],.5);
  assert.equal(a.values[0],0);
  assert.equal(b.values[0],1);
});

test('recorded face interpolates at video time, not by frame number',()=>{
  const frames=[input(0,0),input(.03,.25,-.2),input(.13,1,.2)];
  const flat=frames.map(f=>({face:{jawOpen:f.face.browDownLeft}}));
  const inBetween=playbackFace(frames,flat,2,.105);
  close(inBetween.face.jawOpen,.8125);
  close(inBetween.roll,.1);
  close(playbackFace(frames,flat,1,.055).face.jawOpen,.4375);
  close(playbackFace(frames,flat,2,1).face.jawOpen,1);
  assert.equal(flat[1].face.jawOpen,.25);
});
