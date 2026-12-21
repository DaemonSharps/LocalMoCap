import {facePose} from './face.js';
import {eyeLine} from './face-mesh.js';

// Orthographic 2D motion. All rotations are local deltas from a T-pose,
// clockwise in screen coordinates. Left is the performer's anatomical left.
const sides = ['Left', 'Right'];
const fingers = ['Thumb','Index','Middle','Ring','Pinky'];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
const mid = (a,b) => a && b && {x:(a.x+b.x)/2, y:(a.y+b.y)/2};
const distance = (a,b) => a && b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
const valid = p => p && Number.isFinite(p.x + p.y) && (p.visibility ?? 1) >= .35;
const axis = (a,b,rest=0,min=1) => distance(a,b)>min
  ? wrap(Math.atan2(b.y-a.y,b.x-a.x)-rest) : null;

// A left/right pair can reverse on a turn. In 2D, tilting the whole
// character upside down is less useful than treating this as an axis.
function tilt(a,b,min) {
  const rad = axis(a,b,0,min);
  return rad == null ? null : wrap(2*rad)/2;
}

function measure(frame) {
  const p = (frame.points ?? []).map(point=>valid(point) ? point : null);
  const waist=mid(p[23],p[24]), chest=mid(p[11],p[12]);
  const torso=distance(waist,chest);
  const threshold=Math.max(1,torso*.06);
  const angles={};
  const hips=tilt(p[24],p[23],threshold);
  const lean=axis(waist,chest,-Math.PI/2,threshold) ?? tilt(p[12],p[11],threshold);
  if (hips!=null) angles.Hips=hips;
  if (lean!=null) angles.Spine=angles.Spine1=angles.Spine2=wrap(lean-(hips??0))/3;
  const gaze=eyeLine(frame.faceXY)?.roll ?? tilt(p[8],p[7],threshold) ?? tilt(p[5],p[2],threshold/2);
  if (gaze!=null) angles.Neck=angles.Head=wrap(gaze-(lean??0))/2;
  const relative=(name,a,parent)=>{
    if (a!=null && parent!=null) angles[name]=wrap(a-parent);
  };
  sides.forEach((side,i)=>{
    const outward=i ? Math.PI : 0;
    const thigh=axis(p[23+i],p[25+i],Math.PI/2,threshold);
    const shin=axis(p[25+i],p[27+i],Math.PI/2,threshold);
    relative(side+'UpLeg',thigh,hips??0);
    relative(side+'Leg',shin,thigh);
    const foot=tilt(p[29+i],p[31+i],threshold);
    if (foot!=null) relative(side+'Foot',clamp(foot,-.8,.8),shin);

    const arm=axis(p[11+i],p[13+i],outward,threshold);
    const forearm=axis(p[13+i],p[15+i],outward,threshold);
    relative(side+'Arm',arm,lean??0);
    relative(side+'ForeArm',forearm,arm);
    const h=frame[side.toLowerCase()+'XY'];
    const wrist=axis(h?.[0],h?.[9],outward) ??
      axis(p[15+i],mid(p[17+i],p[19+i]),outward,threshold*.4);
    relative(side+'Hand',wrist,forearm);
    if (!h) return;
    fingers.forEach((finger,f)=>{
      let parent=wrist;
      for(let j=1;j<=3;j++) {
        const k=f*4+j;
        const segment=axis(h[k],h[k+1],outward,.3);
        relative(side+'Hand'+finger+j,segment,parent);
        parent=segment;
      }
    });
  });
  return {angles,waist,torso};
}

// Fill hidden joints on their shortest arc, then apply a two-pass
// exponential filter in seconds so the smoothing stays consistent across FPS.
function filter(samples,times,smoothing,angular) {
  let prev=-1;
  for(let i=0;i<samples.length;i++) {
    if(!Number.isFinite(samples[i])) continue;
    if(prev<0) samples.fill(samples[i],0,i);
    else {
      const start=samples[prev], delta=samples[i]-start;
      const diff=angular ? wrap(delta) : delta;
      samples[i]=start+diff;
      for(let j=prev+1;j<i;j++)
        samples[j]=start+diff*(times[j]-times[prev])/(times[i]-times[prev]);
    }
    prev=i;
  }
  samples.fill(prev<0 ? 0 : samples[prev],prev+1);
  if(smoothing>0) {
    for(const step of [1,-1]) {
      for(let i=step>0 ? 1 : samples.length-2; i>=0 && i<samples.length; i+=step) {
        const t=Math.exp(-Math.abs(times[i]-times[i-step])/(.11*smoothing));
        samples[i]+=t*(samples[i-step]-samples[i]);
      }
    }
  }
  return samples;
}

export function update2DFace(frames,face) {
  const channels=Object.entries(face?.channels??{});
  frames.forEach((frame,i)=>{
    frame.face=Object.fromEntries(channels.map(([name,values])=>[name,values[i]??0]));
  });
}

export function to2D(frames, solution, {smoothing=.35, travel=false}={}) {
  const raw=frames.map(measure);
  const times=frames.map(f=>f.time);
  const result=times.map(time=>({time,angles:{},root:[0,0]}));
  update2DFace(result,solution?.face);
  // Unobserved channels stay absent so the destination can keep its own clip.
  const keys=new Set(raw.flatMap(f=>Object.keys(f.angles)));
  for(const name of keys) {
    const values=filter(raw.map(f=>f.angles[name]),times,smoothing,true);
    result.forEach((item,i)=>{ item.angles[name]=wrap(values[i]) });
  }
  if(travel) {
    const start=raw.find(f=>f.torso>1);
    for(const [j,key] of ['x','y'].entries()) {
      const values=filter(raw.map((sample,i)=>{
        if(start && sample.waist) return (sample.waist[key]-start.waist[key])/start.torso;
        return frames[i].root?.[j] * (j ? -1 : 1)/.47;
      }),times,smoothing,false);
      result.forEach((item,i)=>{ item.root[j]=values[i]-values[0] });
    }
  }
  return {version:1,duration:times.at(-1)??0,frames:result};
}

export function draw2D(canvas, frame) {
  const ctx=canvas.getContext('2d');
  const {width:w,height:h}=canvas;
  ctx.clearRect(0,0,w,h);
  const {angles:a={},face={},root=[0,0]}=frame??{};
  const angle=name=>a[name]??0;
  const scale=Math.min(w/440,h/455);
  const navy='#102432', steel='#4d7490', mint='#53ecbf', ice='#d4eaf5';
  const limb=(x,y,u,v,width,color)=>{
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(u,v);
    ctx.strokeStyle=color; ctx.lineWidth=width; ctx.stroke();
  };
  const oval=(x,y,rx,ry,color)=>{
    ctx.beginPath(); ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2); ctx.fillStyle=color; ctx.fill();
  };
  const joint=(x,y,r)=>{
    oval(x,y,r,r,navy);
    oval(x,y,r*.58,r*.58,mint);
  };
  const move=(x,y,rotation)=>{
    ctx.translate(x,y);
    ctx.rotate(rotation);
  };
  ctx.save();
  ctx.lineCap=ctx.lineJoin='round';
  ctx.translate(w/2,h/2);
  ctx.scale(scale,scale);
  oval(0,187,94,7,'#0e1c2a80');
  move(root[0]*100,root[1]*100,angle('Hips'));
  for(const side of sides) {
    const s=side==='Left'?1:-1;
    ctx.save();
    move(s*18,3,angle(side+'UpLeg'));
    limb(0,0,0,83,27,steel);
    move(0,83,angle(side+'Leg'));
    limb(0,0,0,83,21,ice);
    joint(0,0,13);
    move(0,83,angle(side+'Foot'));
    limb(0,4,s*17,8,18,navy);
    limb(-s*5,13,s*21,13,6,mint);
    ctx.restore();
  }
  limb(-18,0,18,0,34,navy);
  for(const name of ['Spine','Spine1','Spine2']) {
    move(0,0,angle(name));
    limb(0,0,0,-33,45,name==='Spine2'?ice:steel);
    ctx.translate(0,-33);
  }
  limb(-30,4,30,4,31,ice);
  oval(0,12,10,10,navy);
  oval(0,12,5,5,mint);

  // The head is slightly oversized to make expression changes legible.
  ctx.save();
  ctx.rotate(angle('Neck'));
  limb(0,0,0,-23,18,navy);
  move(0,-21,angle('Head'));
  oval(0,-31,39,39,ice);
  oval(0,-30,35,31,navy);
  const {halves,mouthX,gap}=facePose(face);
  const [right,left]=halves;
  const lipX=half=>.26*(mouthX+half.sign*half.width);
  const lipY=half=>-18+.30*half.corner;
  const centre=-17-2*(left.frown+right.frown)+left.smile+right.smile;
  const press=(left.press+right.press)*.5;
  ctx.beginPath();
  ctx.moveTo(lipX(right),lipY(right));
  ctx.quadraticCurveTo(.26*mouthX,centre,lipX(left),lipY(left));
  ctx.quadraticCurveTo(.26*mouthX,centre+gap*.45*(1-.82*press),lipX(right),lipY(right));
  ctx.fillStyle=ctx.strokeStyle=mint;
  ctx.lineWidth=2.6+1.4*press;
  ctx.fill(); ctx.stroke();
  for(const {sign,open,gazeX,gazeY,browInner,browOuter,browStart,slant,pull} of halves) {
    ctx.save();
    ctx.scale(sign,1);
    // The top edge follows the brow; a rounded lower lid flattens in a blink.
    const cy=-33+gazeY*.18, cx=14+gazeX*.2;
    const inner=cy+2.7*slant, outer=cy-2.7*slant;
    ctx.beginPath();
    ctx.moveTo(cx-5.3,inner);
    const top=cy-open*(8-4*Math.abs(slant));
    ctx.bezierCurveTo(cx-5,top+2*slant,cx+5,top-2*slant,cx+5.3,outer);
    ctx.bezierCurveTo(cx+5,cy+open*8-2*slant,cx-5,cy+open*8+2*slant,cx-5.3,inner);
    ctx.lineWidth=1.5;
    ctx.fill();ctx.stroke();
    limb(browStart*.44,-46+(browInner-102)*.32,22,-46+(browOuter-102)*.32,2.8+pull,ice);
    ctx.restore();
  }
  ctx.restore();

  for(const side of sides) {
    const s=side==='Left'?1:-1;
    ctx.save();
    move(s*38,0,angle(side+'Arm'));
    limb(0,0,s*58,0,19,steel);
    joint(0,0,13);
    move(s*58,0,angle(side+'ForeArm'));
    limb(0,0,s*52,0,16,ice);
    joint(0,0,10);
    move(s*52,0,angle(side+'Hand'));
    limb(0,0,s*15,0,16,steel);
    joint(0,0,7);
    fingers.forEach((finger,f)=>{
      ctx.save();
      ctx.translate(s*(f?14:7),f*3.4-7);
      for(let j=1;j<=3;j++) {
        const len=s*(f===2?6:f===4?4:5);
        ctx.rotate(angle(side+'Hand'+finger+j));
        limb(0,0,len,0,2.6,j===3?mint:ice);
        ctx.translate(len,0);
      }
      ctx.restore();
    });
    ctx.restore();
  }
  ctx.restore();
}
