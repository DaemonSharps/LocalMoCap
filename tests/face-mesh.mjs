import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readMesh,neutralFace,expressions} from '../src/face-mesh.js';
import {FACE_NAMES} from '../src/face.js';
import {drawFace} from '../src/face-overlay.js';
import {to2D} from '../src/screen.js';
import {facePose} from '../src/face.js';

function mesh() {
  const p=Array.from({length:478},()=>({x:0,y:0,z:0}));
  function put(indices,x,y) {
    for(const i of indices) p[i]={x,y,z:0};
  }
  put([10],0,-.6);
  put([152],0,1.1);
  put([33],-.5,0);
  put([133],-.2,0);
  put([362],.2,0);
  put([263],.5,0);
  put([468],-.35,0);
  put([473],.35,0);
  put([159,160,158,385,386,387],0,-.045);
  put([145,144,153,380,374,373],0,.045);
  put([107,66,105,63,336,296,334,293],0,-.19);
  put([55,107],-.12,-.19);
  put([285,336],.12,-.19);
  put([37,267],0,.44);
  put([84,314],0,.56);
  put([2],0,.3);
  put([13,14,82,87,312,317],0,.5);
  put([291],.25,.5);
  put([61],-.25,.5);
  return p;
}

function read(p,face={},angle=0,scale=90,aspect=1) {
  const frame={face};
  const points=p.map(({x,y,z})=>{
    const a=x*Math.cos(.41)-z*Math.sin(.41);
    return {
      x:.5+scale*(a*Math.cos(angle)-y*Math.sin(angle))/400,
      y:.5+scale*(a*Math.sin(angle)+y*Math.cos(angle))/(400*aspect),
      z:scale*(x*Math.sin(.41)+z*Math.cos(.41))/400
    };
  });
  readMesh(frame,points,30,20,400,400*aspect);
  return frame;
}

test('478 point overlay includes both iris centres and accurate source crop offsets',()=>{
  const {faceXY}=read(mesh());
  assert.equal(faceXY.byteLength,478*2*4);
  assert.deepEqual([...faceXY.slice(0,2)],[230,220]);
  let dots=0,edges=0;
  const ctx={save(){},restore(){},beginPath(){},stroke(){},fill(){},
    moveTo(){},lineTo(x,y){assert.ok(Number.isFinite(x+y));edges++},
    arc(x,y,r){assert.ok(Number.isFinite(x+y+r));dots++}};
  drawFace(ctx,faceXY,2);
  assert.equal(dots,478);
  assert.ok(edges>100);
  assert.ok(faceXY[2*468]<230 && faceXY[2*473]>230);
});

test('weak raw blink and jaw scores are corrected from lids and inner lips in head space',()=>{
  const p=mesh();
  for(const i of [385,386,387,380,374,373]) p[i].y=0;
  for(const i of [14,87,317]) p[i].y+=.27;
  const raw={eyeBlinkLeft:.11,eyeBlinkRight:.14,jawOpen:.04,mouthClose:.74};
  const close=expressions(read(p,raw));
  const tilted=expressions(read(p,raw,.57,175,.6));
  assert.equal(close.eyeBlinkLeft,1);
  assert.equal(close.eyeBlinkRight,.14);
  assert.ok(close.jawOpen>.6 && close.mouthClose===0);
  for(const name of FACE_NAMES) assert.ok(Math.abs(tilted[name]-close[name])<1e-6);
  assert.equal(raw.jawOpen,.04);
});

test('2D head follows a face-only shot even without pose landmarks',()=>{
  const frame={...read(mesh(),{},-.24),time:0};
  const {angles}=to2D([frame],null).frames[0];
  assert.ok(Math.abs(angles.Neck+angles.Head+.24)<1e-6);
});

test('a raised upper lip moves independently of the mouth corners',()=>{
  const p=mesh(), neutral=neutralFace([read(p)]);
  p[312].y-=.07;
  p[13].y-=.05;
  const face=expressions(read(p),neutral);
  assert.ok(face.mouthUpperUpLeft>.6);
  assert.equal(face.mouthUpperUpRight,0);
  assert.equal(face.mouthFrownLeft,0);
  assert.equal(face.mouthFrownRight,0);
});

test('lowered and converging brows, pressure and lip curvature reach the face even with weak scores',()=>{
  const p=mesh(), neutral=neutralFace([read(p)]);
  for(const i of [107,66,296,336]) p[i].y+=.028;
  for(const i of [55,107,285,336]) p[i].x*=.75;
  for(const i of [84,314]) p[i].y-=.052;
  const angry=expressions(read(p,{browDownLeft:.04},-.21,112,1.7),neutral);
  assert.ok(angry.mouthPressLeft>.5 && angry.mouthPressRight>.5);
  assert.ok(angry.browDownRight>.7 && angry.browDownLeft>.7);
  assert.equal(angry.browInnerUp,0);
  assert.ok(facePose(angry).halves.every(h=>h.browInner>h.browOuter+20 && h.slant>.7));
  for(const i of [107,66,296,336]) p[i].y=-.245;
  for(const i of [61,291]) p[i].y+=.068;
  const sad=expressions(read(p),neutral);
  assert.ok(sad.browInnerUp>.8 && sad.browDownLeft===0 && sad.browDownRight===0);
  assert.ok(sad.mouthFrownRight>.8 && sad.mouthFrownLeft>.8);
  assert.ok(facePose(sad).halves.every(h=>h.browInner<h.browOuter-20 && h.slant<-.7 && h.corner>18));
  const raw=expressions(read(p));
  assert.ok(raw.mouthFrownRight>.4 && raw.mouthFrownLeft>.4);
});

test('whole mouth translation and speech do not produce a false frown',()=>{
  const p=mesh(), neutral=neutralFace([read(p)]);
  for(const i of [61,291,13,14,82,87,312,317]) p[i].y+=.08;
  const shifted=expressions(read(p),neutral);
  assert.equal(shifted.mouthFrownLeft,0);
  for(const i of [14,87,317]) p[i].y+=.22;
  const speech=expressions(read(p),neutral);
  assert.ok(speech.jawOpen>.5 && speech.mouthFrownRight===0 && speech.mouthPressLeft===0);
});

test('personal rest cancels bias, keeps asymmetric brows, lips and gaze independent',()=>{
  const bias={eyeBlinkLeft:.31,mouthSmileLeft:.13,browDownLeft:.25};
  const rest=read(mesh(),bias);
  const neutral=neutralFace([rest,read(mesh(),{...bias,eyeBlinkLeft:1}),rest]);
  const start=expressions(rest,neutral);
  assert.ok(Object.values(start).every(x=>x===0));
  const p=mesh();
  p[291].y-=.09;
  p[61].y+=.08;
  p[473].x+=.05;
  for(const i of [107,66,296,336,334,293]) p[i].y-=.08;
  const moved=read(p,bias,.29,170,.8);
  const face=expressions(moved,neutral);
  assert.ok(face.mouthSmileLeft>.8 && face.mouthSmileRight===0);
  assert.ok(face.mouthFrownRight>.65 && face.mouthFrownLeft===0);
  assert.ok(face.browInnerUp>.8 && face.browOuterUpLeft>.7 && face.browOuterUpRight===0);
  assert.ok(face.eyeLookOutLeft>.6 && face.eyeLookOutRight===0);
  assert.equal(face.jawOpen,0);
  assert.equal(expressions(moved,neutral,2).mouthSmileLeft,1);
  assert.equal(expressions(moved,neutral,.5).mouthSmileLeft,face.mouthSmileLeft/2);
  assert.deepEqual(expressions(moved,neutral),face);
});

test('missing, corrupt or degenerate mesh falls back to finite blendshapes',()=>{
  assert.equal(expressions({}),null);
  assert.equal(neutralFace([]),null);
  for(const points of [[],mesh().slice(0,13),Array(478).fill({x:.5,y:.5}),Array(478).fill({x:NaN,y:0})]) {
    const frame={face:{jawOpen:.35,eyeBlinkLeft:NaN,_neutral:.3}};
    readMesh(frame,points,0,0,500,500);
    assert.equal(frame.features,undefined);
    const out=expressions(frame);
    assert.deepEqual(Object.keys(out),FACE_NAMES);
    assert.ok(Object.values(out).every(Number.isFinite));
    assert.equal(out.jawOpen,.35);
  }
});
