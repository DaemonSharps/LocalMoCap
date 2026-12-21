import {FaceLandmarker as Face} from '@mediapipe/tasks-vision';
import {eyeLine} from './face-mesh.js';

const outlines=[
  ['#8dd7ffaa',Face.FACE_LANDMARKS_FACE_OVAL],
  ['#8dd7ff',[
    ...Face.FACE_LANDMARKS_LEFT_EYE,...Face.FACE_LANDMARKS_RIGHT_EYE,
    ...Face.FACE_LANDMARKS_LEFT_EYEBROW,...Face.FACE_LANDMARKS_RIGHT_EYEBROW,
    ...Face.FACE_LANDMARKS_LIPS
  ]],
  ['#6bffdf',[...Face.FACE_LANDMARKS_LEFT_IRIS,...Face.FACE_LANDMARKS_RIGHT_IRIS]],
  ['#8dd7ffaa',[[168,6],[6,197],[197,195],[195,5],[5,4],[4,1],
    [98,97],[97,2],[2,326],[326,327]].map(([start,end])=>({start,end}))]
];

export function drawFace(ctx,xy,r) {
  if(!xy?.length) return;
  const span=eyeLine(xy)?.span??0;
  const unit=Math.min(r,Math.max(.5,span/105));
  ctx.save();
  ctx.lineWidth=unit*.86;
  ctx.lineCap='round';
  for(const [color,edges] of outlines) {
    ctx.strokeStyle=color;
    ctx.beginPath();
    for(const {start,end} of edges) {
      if(2*Math.max(start,end)>=xy.length) continue;
      ctx.moveTo(xy[2*start],xy[2*start+1]);
      ctx.lineTo(xy[2*end],xy[2*end+1]);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  const radius=unit*1.14;
  for(let i=0;i<xy.length;i+=2) {
    ctx.moveTo(xy[i]+radius,xy[i+1]);
    ctx.arc(xy[i],xy[i+1],radius,0,Math.PI*2);
  }
  ctx.fillStyle='#beebffb8';
  ctx.fill();
  ctx.restore();
}
