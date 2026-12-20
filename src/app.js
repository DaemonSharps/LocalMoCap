import {analyze} from './detect.js';
import {preview} from './preview.js';
import {solve} from './rig.js';
import {exportGLB} from './export.js';

const $ = id=> document.getElementById(id);
const video=$('video'), marks=$('marks'), run=$('run'), timeline=$('time');
const rates=[...$('rates').children];
let view, file, frames, solution, controller, loading=false, saving=false;
let analyzedFps;
const fmt=t=>[Math.floor(t/60),Math.floor(t%60)].map(n=>String(n).padStart(2,'0')).join(':')+'.'+Math.floor(t*10)%10;
const fps=()=>Number(rates.find(el=>el.ariaPressed==='true').textContent);
const bar=el=>el.style.setProperty('--fill',100*el.value/el.max+'%');
const status=(msg,err=false)=>{
  $('status').textContent=msg;
  $('status').classList.toggle('error',err);
};
try {
  view=preview($('stage'));
} catch(e) {
  console.error(e);
  $('hint').textContent='Для просмотра включите WebGL 2';
  $('home').disabled=$('display').disabled=true;
}

function controls() {
  const busy=!!controller || saving || loading;
  for(const el of [...rates,$('open'),$('replace'),$('fingers'),$('travel'),$('ground'),$('smooth')]) el.disabled=busy;
  run.disabled=!file || loading || saving;
  run.querySelector('span').textContent=controller?'Отменить':solution?'Повторить захват':'Начать захват';
  $('export').disabled=!solution || busy;
  $('play').disabled=timeline.disabled=!file || busy;
  $('progress').hidden=!controller;
}

$('info').onclick=()=>$('guide').showModal();
$('home').onclick=()=>view.reset();
$('display').onclick=()=>{$('display').ariaPressed=String(view.toggle())};
$('open').onclick=$('replace').onclick=()=>$('file').click();
$('file').onchange=e=>{
  load(e.target.files[0]);
  e.target.value='';
};
window.ondragover=e=>{e.preventDefault();$('drop').classList.add('hover')};
window.ondragleave=()=>$('drop').classList.remove('hover');
window.ondrop=e=>{
  e.preventDefault();
  $('drop').classList.remove('hover');
  load(e.dataTransfer.files[0]);
};

function clearCapture(){
  frames=solution=null;
  view?.setClip(null);
  marks.hidden=true;
}
function load(input) {
  if(!input || controller || saving || loading) return;
  video.pause();
  loading=true;
  file=input;
  clearCapture();
  controls();
  status('Читаю видео…');
  if(video.src) URL.revokeObjectURL(video.src);
  video.src=URL.createObjectURL(input);
}
function badVideo() {
  loading=false;
  file=null;
  clearCapture();
  $('empty').hidden=false;
  video.hidden=$('replace').hidden=true;
  $('fileInfo').textContent='';
  $('end').textContent=$('current').textContent=fmt(0);
  timeline.value=0;
  bar(timeline);
  status('Не удалось открыть видео. Попробуйте MP4 с кодеком H.264 или WebM.',true);
  controls();
}
video.onerror=badVideo;
video.onloadeddata=()=>{
  if(!loading) return;
  if(!video.videoWidth || !Number.isFinite(video.duration) || video.duration<=0) return badVideo();
  loading=false;
  $('empty').hidden=true;
  video.hidden=$('replace').hidden=false;
  $('fileInfo').textContent=file.name+' · '+video.videoWidth+' × '+video.videoHeight;
  $('end').textContent=fmt(video.duration);
  timeline.max=video.duration;
  marks.width=video.videoWidth;
  marks.height=video.videoHeight;
  status('Видео готово. Нажмите «Начать захват», чтобы рассчитать движение.');
  sync();
  controls();
};

const bodyEdges=[[11,12],[11,13],[12,14],[13,15],[14,16],[11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28],[27,29],[28,30],[29,31],[30,32],[31,27],[32,28],[7,8],[0,7],[0,8]];
const handEdges=[[5,9],[9,13],[13,17]];
for(let base=1;base<21;base+=4) handEdges.push([0,base],[base,base+1],[base+1,base+2],[base+2,base+3]);
function draw(f) {
  marks.hidden=!f?.points;
  if(marks.hidden) return;
  const ctx=marks.getContext('2d');
  ctx.clearRect(0,0,marks.width,marks.height);
  function lines(points,edges,tint,r) {
    if(!points) return;
    ctx.strokeStyle=tint;
    ctx.fillStyle=tint;
    ctx.lineWidth=r;
    ctx.beginPath();
    for(const [a,b] of edges) {
      const l=points[a],m=points[b];
      if(l.visibility<.35 || m.visibility<.35) continue;
      ctx.moveTo(l.x,l.y);
      ctx.lineTo(m.x,m.y);
    }
    ctx.stroke();
    for(const i of new Set(edges.flat())) {
      const p=points[i];
      if(p.visibility<.35) continue;
      ctx.beginPath();
      ctx.arc(p.x,p.y,1.6*r,0,Math.PI*2);
      ctx.fill();
    }
  }
  const r=Math.max(1.5,Math.max(marks.width,marks.height)/520);
  lines(f.points,bodyEdges,'#51ffcf',r);
  lines(f.leftXY,handEdges,'#ffca65',r*.56);
  lines(f.rightXY,handEdges,'#ffca65',r*.56);
}

function sync(sample){
  const t=video.currentTime;
  timeline.value=t;
  bar(timeline);
  $('current').textContent=fmt(t);
  draw(sample || frames?.[Math.min(frames.length-1,Math.round(t*analyzedFps))]);
  view?.seek(t);
}
function tick(){
  if(!video.paused) {sync(); requestAnimationFrame(tick)}
}
video.onplay=()=>{
  $('play').querySelector('use').setAttribute('href','#pauseIcon');
  tick();
};
video.onpause=()=>{
  $('play').querySelector('use').setAttribute('href','#playIcon');
  sync();
};
video.onseeked=()=>{if(!controller) sync()};
timeline.oninput=()=>{
  video.pause();
  video.currentTime=+timeline.value;
  sync();
};
$('play').onclick=async()=>{
  if(!video.paused) return video.pause();
  try {await video.play()} catch(e){if(e.name!=='AbortError') status(e.message,true)}
};
window.onkeydown=e=>{
  if(e.code==='Space' && !$('guide').open && !e.repeat && !['INPUT','SUMMARY'].includes(e.target.tagName)){
    e.preventDefault();
    $('play').click();
  }
};

function rebuild() {
  if(!frames) return;
  const result=solve(frames,{smoothing:$('smooth').value/100, travel:$('travel').checked,ground:$('ground').checked});
  solution=result;
  view?.setClip(result.clip);
  sync();
}
function changedAnalysis() {
  if(solution) status('Новые параметры применятся при повторном захвате. Для скачивания пока доступна предыдущая запись.');
}
for(const button of rates) button.onclick=()=>{
  for(const el of rates) el.ariaPressed=String(el===button);
  changedAnalysis();
};
$('fingers').onchange=changedAnalysis;
$('travel').onchange=$('ground').onchange=rebuild;
$('smooth').oninput=()=>{
  bar($('smooth'));
  $('value').textContent=$('smooth').value+'%';
};
$('smooth').onchange=rebuild;
$('smooth').oninput();

run.onclick=async()=>{
  if(controller){controller.abort();return}
  controller=new AbortController();
  video.pause();
  controls();
  $('progress').value=0;
  status('Подготовка моделей MediaPipe…');
  const fingers=$('fingers').checked;
  const rate=fps();
  let poses=0,left=0,right=0,legs=0,n=0;
  const old=frames,oldRate=analyzedFps;
  view?.setClip(null);
  try{
    await new Promise(resolve=>setTimeout(resolve,30));
    frames=await analyze(video,{
      fps:rate,fingers,signal:controller.signal,
      progress(f,i,total) {
        poses+=!!f.pose; legs+=!!f.pose && [23,24,25,26,27,28].every(j=>f.pose[j]?.visibility>.35); left+=!!f.left; right+=!!f.right; n=i;
        $('progress').value=i/total;
        status('Захват движения · '+Math.floor(100*i/total)+'%\nКадр '+i+' из '+total);
        sync(f);
      }
    });
    analyzedFps=rate;
    rebuild();
    const pct=k=>Math.round(100*k/n)+'%';
    status('Готово · '+n+' кадров при '+rate+' FPS\nТело в '+pct(poses)+' кадров'+
      (fingers?'\nЛевая кисть · '+pct(left)+'   Правая · '+pct(right):'')+
      (legs<n/2?'\nНоги часто вне кадра. Проверьте позу.':'')+
      (fingers && !(left+right)?'\nКисти не найдены. Снимите руки крупнее.':''));
  } catch(e) {
    frames=file?old:null;
    analyzedFps=oldRate;
    view?.setClip(solution?.clip);
    if(e.name==='AbortError') status('Захват отменён.');
    else {
      console.error(e);
      status('Не удалось записать движение. '+e.message,true);
    }
  } finally {
    controller=null;
    if(file){video.currentTime=0; sync()}
    controls();
  }
};

$('export').onclick=async()=>{
  saving=true;
  controls();
  try {
    const data=await exportGLB(solution);
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([data],{type:'model/gltf-binary'}));
    a.download=file.name.replace(/\.[^.]+$/,'')+'-mocap.glb';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  } catch(e) {status('Ошибка экспорта. '+e.message,true)}
  finally {saving=false;controls()}
};
