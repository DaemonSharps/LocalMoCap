import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correctMarkers } from '../src/markers.js';

const pink = [255,0,153], cyan = [0,255,255];
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+' != '+b);

function fixture() {
  const width = 400, height = 300;
  const data = new Uint8ClampedArray(width*height*4);
  const p = [], pose = [];
  let reads = 0;
  const config = {width:800,height:600,left:'#ff0099',right:'#00ffff',strength:.6};
  const ctx = {
    canvas:{width,height},
    getImageData(...args) {
      assert.deepEqual(args,[0,0,width,height]);
      assert.equal(++reads,1);
      return {data};
    }
  };
  function joint(index,x,y,visibility=1) {
    p[index] = {x:x*2, y:y*2, visibility};
    pose[index] = {x:(x-200)/200,y:(y-150)/200,z:-.3,visibility};
  }
  function tape(x,y,rgb,size=6) {
    for(let i=x-size/2;i<x+size/2;i++) for(let j=y-size/2;j<y+size/2;j++)
      data.set([...rgb,255], 4*(i+j*width));
  }
  // 200 px / metre on analysis canvas, 400 px / metre in original file.
  joint(11,240,40);
  joint(12,160,40);
  joint(23,220,140);
  joint(24,180,140);
  return {p,pose,joint,tape,config,track:()=>correctMarkers(ctx,p,pose,config)};
}

test('updates both sides in video pixels and metres without changing Z',()=>{
  const {p,pose,joint,tape,track} = fixture();
  joint(15,300,100);
  joint(14,100,100);
  tape(304,106,[160,15,100]); // darker magenta under warmer light
  tape(96,96,cyan);
  const hits = track().sort((a,b)=>a.index-b.index);
  assert.deepEqual(hits,[
    {x:192,y:192,index:14,color:'#00ffff'},
    {x:608,y:212,index:15,color:'#ff0099'}
  ]);
  near(p[15].x,604.8);
  near(p[15].y,207.2);
  near(pose[15].x,.512);
  near(pose[15].y,-.232);
  near(pose[14].y,-.262);
  assert.equal(pose[15].z,-.3);
  assert.equal(pose[14].visibility,1);
});

test('wrong side, noise, occlusion, large background, and distant tape are ignored',()=>{
  const {p,pose,joint,tape,track} = fixture();
  joint(25,240,200);
  joint(26,160,200);
  joint(27,240,260);
  joint(28,160,260,.2);
  tape(240,200,cyan);
  tape(232,200,pink,2);
  tape(160,200,cyan,36);
  tape(265,260,pink);
  tape(240,260,[128,120,125]);
  tape(160,260,cyan);
  const before = JSON.stringify([p,pose]);
  assert.deepEqual(track(),[]);
  assert.equal(JSON.stringify([p,pose]),before);
});

test('joint correction is capped at five centimetres under a custom color',()=>{
  const {pose,joint,tape,config,track} = fixture();
  joint(27,240,260);
  config.left='#ff0000';
  config.strength=1;
  tape(252,272,[245,0,16]); // wraps around hue zero
  const start = {...pose[27]};
  assert.equal(track()[0].index,27);
  near(Math.hypot(pose[27].x-start.x,pose[27].y-start.y),.05);
});

test('a shared tape patch in overlapping windows goes to one joint only',()=>{
  const {joint,tape,track} = fixture();
  joint(13,300,110);
  joint(15,300,100);
  tape(300,102,pink);
  assert.deepEqual(track().map(p=>p.index),[15]);
});

test('missing pose and disabled configuration need no canvas read',()=>{
  assert.deepEqual(correctMarkers(null,null,null,{}),[]);
  assert.deepEqual(correctMarkers(null,[],[],null),[]);
});
