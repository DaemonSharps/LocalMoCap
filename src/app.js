import {faceDemo} from './face-demo.js';
import {webcam, sampleIndex} from './camera.js';
import {livePreview} from './live-preview.js';
import {playbackFace} from './live-face.js';
import {analyze} from './detect.js';
import {preview} from './preview.js';
import {solve,solveAccelerated,makeRig} from './rig.js';
import {AnimationClip} from 'three';
import {getAdapter} from './delegate.js';
import {to2D,draw2D,update2DFace} from './screen.js';
import {layers} from './layers.js';
import {faceTracks} from './face.js';
import {expressions, neutralFace} from './face-mesh.js';
import {drawFace} from './face-overlay.js';
import {exportGLB,addExpressionTracks} from './export.js';

const $ = id=> document.getElementById(id);
const video=$('video'), marks=$('marks'), run=$('run'), timeline=$('time');
const rates=[...$('rates').children];
let view, file, frames, solution, controller, loading=false, saving=false;
let flatMotion, inference, fallback='', computing=false;
let source='file', beforeCamera, recording, cameraResult;
let motionTime=0,motionStart=null,motionRAF;
const motionOnly=()=>recording && !recording.blob;
const flat=$('flat'), facePanel=$('faceDemo');
const demo=faceDemo(facePanel);
const strength=$('faceGain'), neutralButton=$('neutral');
let currentFace=null, currentPoints, neutral=null;
const recent=[];
function solveFace(frame) {
  return expressions(frame,neutral,strength.value/100);
}
function solveFaceTracks(data,smoothing) {
  const gain=strength.value/100;
  return faceTracks(data.map(frame=>({time:frame.time,face:expressions(frame,neutral,gain)})),smoothing);
}
function expression(frame,face=solveFace(frame),roll) {
  currentFace=face;
  currentPoints=frame?.faceXY;
  if(source!=='preview' || !face) recent.length=0;
  if(face) {
    recent.push({time:frame.time,face:frame.face,features:frame.features});
    while(recent[0].time<frame.time-.4) recent.shift();
  }
  neutralButton.disabled=strength.disabled || (!neutral && !face);
  // Live presentation is driven separately from the raw calibration samples.
  if(!facePanel.hidden && (source==='file' || !frame)) demo.update(face,currentPoints,roll);
  return face;
}
function setNeutral(value) {
  neutral=value;
  neutralButton.ariaPressed=String(!!neutral);
  neutralButton.textContent=neutral?'Сбросить нейтраль':'Задать нейтраль';
  neutralButton.title=neutral?'Удалить калибровку лица':'Расслабьте лицо, откройте глаза и смотрите прямо. Для видео выберите кадр с нейтральным выражением.';
  neutralButton.disabled=strength.disabled || (!neutral && !currentFace);
}
function tuneFace() {
  if(source==='file') {
    if(!frames || !solution) return;
    pausePlayback();
    // Keep solved body and finger tracks when tuning just the face.
    solution.face=solveFaceTracks(frames,settings().smoothing);
    addExpressionTracks(solution.clip,solution.face);
    update2DFace(flatMotion.frames,solution.face);
    refresh();
  } else {
    if(beforeCamera) beforeCamera.settingsChanged=true;
    live.reset();
  }
}
neutralButton.onclick=()=>{
  setNeutral(neutral ? null : neutralFace(recent));
  tuneFace();
};
strength.oninput=()=>{
  strength.style.setProperty('--fill',100*(strength.value-strength.min)/(strength.max-strength.min)+'%');
  $('gainValue').value=strength.value+'%';
  if(source==='file' && !file) demo.examples(strength.value/100);
};
strength.onchange=tuneFace;
strength.oninput();
setNeutral(null);
const settings=()=>({smoothing:$('smooth').value/100, travel:$('travel').checked,ground:$('ground').checked});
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

const character=layers(view,refresh,value=>{
  pausePlayback();
  loading=value;
  controls();
},status,pausePlayback);

const live=livePreview(view,character,flat);
function acquisition() {
  const markers=$('tape').checked ? {left:$('leftTape').value,right:$('rightTape').value,strength:.65} : null;
  return {fps:fps(), fingers:$('fingers').checked,face:$('face').checked,mode:$('device').value,markers};
}

function showDevice() {
  const hardware=getAdapter();
  const mode=$('device').value;
  const device=inference || (mode==='auto'?(hardware.available?'GPU':'CPU'):mode);
  const isSoft=device==='GPU' && !hardware.available;
  $('engine').textContent=(isSoft?'Программный WebGL':device)+(source==='file' && solution?.filteredOnGPU?' + WebGPU':'');
  $('engine').title='Адаптер · '+hardware.name+'\nMediaPipe · '+device+
    (fallback?' · '+fallback:'')+(source==='file' && solution?'\nСглаживание костей · '+(!settings().smoothing?'выкл.':solution.filteredOnGPU?'WebGPU':'CPU'):'');
}
function controls() {
  const camera=source!=='file';
  demo.examples(!camera && !file ? strength.value/100 : 0);
  const active=camera && source!=='setup';
  const busy=!!controller || saving || loading || computing;
  const locked=busy || active;
  strength.disabled=busy || (active && source!=='preview');
  neutralButton.disabled=strength.disabled || (!neutral && !currentFace);
  for(const el of [...rates,$('open'),$('replace'),$('fingers'),$('device'),$('tape'),$('face'),$('leftTape'),$('rightTape'),$('addActor'),$('chooseActor'),$('removeActor')])
    el.disabled=locked;
  for(const id of ['travel','ground','smooth','weight','base','mask','editMap'])
    $(id).disabled=busy || (active && source!=='preview');
  $('connectCamera').disabled=busy;
  $('cameraMode').disabled=busy;
  $('fileMode').disabled=busy || ['recording','finishing'].includes(source);
  run.hidden=camera || !!motionOnly();
  run.disabled=!file || loading || saving || computing || camera;
  run.querySelector('span').textContent=controller?'Отменить':solution?'Повторить захват':'Начать захват';
  $('downloads').hidden=camera;
  $('export').disabled=!solution || busy || !character.ready;
  $('json').disabled=!flatMotion || busy;
  $('saveVideo').hidden=!recording?.blob;
  $('saveVideo').disabled=busy;
  $('play').disabled=timeline.disabled=!file || busy || camera;
  $('progress').hidden=!controller;
  $('empty').hidden=camera || !!file;
  $('replace').hidden=camera || !file;
  $('fileInfo').hidden=camera;
  video.hidden=camera || !file || !!motionOnly();
  $('motionOnly').hidden=camera || !motionOnly();
}

function showSource(phase) {
  source=phase;
  marks.hidden=true;
  if(phase==='file') {
    const saved=cameraResult || beforeCamera;
    if(!cameraResult) setNeutral(beforeCamera.neutral);
    inference=saved.mode;
    fallback=saved.reason;
    status(saved.message,saved.error);
    cameraResult=beforeCamera=null;
    if(file) {
      marks.width=recording?.width || video.videoWidth;
      marks.height=recording?.height || video.videoHeight;
    }
    refresh();
    if(saved.settingsChanged && frames) rebuild();
  } else {
    if(phase==='setup' || phase==='opening') {
      inference=null;
      fallback='';
    }
    controls();
    showDevice();
  }
}

async function finishCamera(take,count,reason) {
  const {duration,blob}=take;
  if(count<2) throw new Error('В записи меньше двух кадров. Попробуйте более длинный дубль.');
  let result,flat,problem;
  try {
    ({result,flat}=await calculate(take.frames,inference));
  } catch(e) {
    if(!blob) throw e;
    problem=e.message;
  }
  const name='Camera-'+new Date().toISOString().slice(0,19).replace(/[T:]/g,'-')+'.webm';
  const message=[reason,'Камера · '+count+' кадров · '+duration.toFixed(1)+' с · '+(count/duration).toFixed(1)+' FPS',
    problem || (!blob?'Видео недоступно. Движение сохранено.':'Проверьте запись и скачайте нужные файлы.')].filter(Boolean).join('\n');
  cameraResult={mode:inference,reason:fallback,message,error:!!problem};
  recording={blob,duration,width:marks.width,height:marks.height};
  frames=result?take.frames:null;
  solution=result;
  flatMotion=flat;
  file=blob?new File([blob],name,{type:'video/webm'}):{name};
  motionTime=0;
  $('fileInfo').textContent=blob?name:'Запись движения';
  timeline.max=duration;
  $('end').textContent=fmt(duration);
  if(video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute('src');
  video.load();
  if(blob) video.src=URL.createObjectURL(file);
}

webcam({
  onStart(){
    pausePlayback();
    beforeCamera={mode:inference,reason:fallback,message:$('status').textContent,error:$('status').classList.contains('error'),neutral};
    setNeutral(null);
    inference=null;
    fallback='';
    view?.setClip(null);
    expression(null);
    if(!flat.hidden) draw2D(flat);
  },
  onReset(){live.reset();expression(null)},
  onState:showSource,
  onResult:finishCamera,
  options:acquisition,
  report(mode,reason){inference=mode;fallback=reason;showDevice()},
  onFrame(sample,w,h){
    if(marks.width!==w || marks.height!==h) {marks.width=w;marks.height=h}
    draw(sample);
    const face=expression(sample);
    live.update({...sample,face},settings(),facePanel.hidden ? null : demo);
  },
  status,fmt
});

function displayMode(id) {
  live.stopTransition();
  const planar=id==='mode2', face=id==='modeFace';
  $('stage').style.visibility=planar || face?'hidden':'';
  flat.hidden=!planar;
  facePanel.hidden=!face;
  for(const name of ['mode2','mode3','modeFace']) $(name).ariaPressed=String(name===id);
  $('home').hidden=$('display').hidden=planar || face;
  $('hint').hidden=face;
  $('hint').textContent=planar?'Проекция движения · 2D JSON':view?'Вращайте мышью · Колесо для масштаба':'Для просмотра включите WebGL 2';
  if(face) demo.update(currentFace,currentPoints);
  sync();
}
for(const id of ['mode2','mode3','modeFace']) $(id).onclick=()=>displayMode(id);
new ResizeObserver(()=>{
  if(!flat.hidden) {
    flat.width=flat.clientWidth*2;
    flat.height=flat.clientHeight*2;
    sync();
  }
}).observe(flat);
$('info').onclick=()=>$('guide').showModal();
$('home').onclick=()=>view.reset();
$('display').onclick=()=>{$('display').ariaPressed=String(view.toggle())};
$('open').onclick=$('replace').onclick=()=>$('file').click();
$('file').onchange=e=>{
  if(source==='file') load(e.target.files[0]);
  e.target.value='';
};
window.ondragover=e=>{e.preventDefault();$('drop').classList.add('hover')};
window.ondragleave=()=>$('drop').classList.remove('hover');
window.ondrop=e=>{
  e.preventDefault();
  $('drop').classList.remove('hover');
  if(document.querySelector('dialog[open]')) return;
  const files=[...e.dataTransfer.files];
  if(files.some(f=>/\.(glb|gltf)$/i.test(f.name))) character.load(files);
  else if(source==='file') load(files[0]);
};

function clearCapture(){
  recording=frames=solution=flatMotion=inference=null;
  setNeutral(null);
  fallback='';
  refresh();
  marks.hidden=true;
}
function load(input) {
  if(!input || controller || saving || loading || computing) return;
  pausePlayback();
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
video.onerror=()=>{
  if(recording && solution) {
    recording.blob=null;
    status('Видеодорожка недоступна. Движение можно просмотреть и скачать.',true);
    controls();
    sync();
  } else badVideo();
};
video.onloadeddata=()=>{
  if(recording) {sync();return}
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

const bodyEdges=[[11,12],[11,13],[12,14],[13,15],[14,16],[11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28],[27,29],[28,30],[29,31],[30,32],[31,27],[32,28]];
const headEdges=[[7,8],[0,7],[0,8]];
const handEdges=[[5,9],[9,13],[13,17]];
for(let base=1;base<21;base+=4) handEdges.push([0,base],[base,base+1],[base+1,base+2],[base+2,base+3]);
function draw(f) {
  marks.hidden=!f?.points && !f?.faceXY;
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
  if(f.faceXY) drawFace(ctx,f.faceXY,r);
  else lines(f.points,headEdges,'#51ffcf',r);
  for(const marker of f.markers||[]) {
    ctx.strokeStyle=marker.color;
    ctx.lineWidth=r;
    ctx.beginPath();
    ctx.arc(marker.x,marker.y,r*4,0,Math.PI*2);
    ctx.stroke();
  }
}

function sync(sample){
  if(source!=='file') return;
  const t=motionOnly()?motionTime:video.currentTime;
  timeline.value=t;
  bar(timeline);
  $('current').textContent=fmt(t);
  const index=sampleIndex(frames,t);
  draw(motionOnly()?null:sample || frames?.[index]);
  const frame=sample || frames?.[index];
  let planar=flatMotion?.frames[index];
  let roll;
  if(!sample && planar && frame?.face && (!facePanel.hidden || !flat.hidden) &&
      (!video.paused || motionStart!==null)) {
    const pose=playbackFace(frames,flatMotion.frames,index,t);
    planar={...planar,face:pose.face};
    roll=pose.roll;
  }
  expression(frame,frame?.face && !sample ? planar?.face : undefined,roll);
  if(facePanel.hidden && flat.hidden) view?.seek(t);
  if(!flat.hidden) draw2D(flat,planar);
}
function playIcon(playing) {
  $('play').querySelector('use').setAttribute('href',playing?'#pauseIcon':'#playIcon');
}
function tick(){
  if(!video.paused) {sync(); requestAnimationFrame(tick)}
}
function tickMotion(){
  if(motionStart===null) return;
  motionTime=Math.min(recording.duration,(performance.now()-motionStart)/1000);
  sync();
  if(motionTime>=recording.duration) pausePlayback();
  else motionRAF=requestAnimationFrame(tickMotion);
}
function pausePlayback(){
  video.pause();
  cancelAnimationFrame(motionRAF);
  motionStart=null;
  playIcon(false);
}
video.onplay=()=>{playIcon(true);tick()};
video.onpause=()=>{playIcon(false);sync()};
video.onseeked=()=>{if(!controller) sync()};
timeline.oninput=()=>{
  pausePlayback();
  if(motionOnly()) motionTime=+timeline.value;
  else video.currentTime=+timeline.value;
  sync();
};
$('play').onclick=async()=>{
  if(!video.paused || motionStart!==null) return pausePlayback();
  if(motionOnly()) {
    if(motionTime>=recording.duration) motionTime=0;
    motionStart=performance.now()-motionTime*1000;
    playIcon(true);
    tickMotion();
    return;
  }
  try {await video.play()} catch(e){if(e.name!=='AbortError') status(e.message,true)}
};
window.onkeydown=e=>{
  if(document.querySelector('dialog[open]') || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  if(['preview','countdown','recording'].includes(source) && e.code==='KeyR'){
    e.preventDefault();
    (source==='preview'?$('record'):$('stopRecord')).click();
  } else if(e.code==='Space' && source==='file' && !['INPUT','SUMMARY','SELECT'].includes(e.target.tagName)){
    e.preventDefault();
    $('play').click();
  }
};

function refresh() {
  if(source==='preview') {
    live.reset();
    return;
  }
  character.apply(source==='file'?solution:null,settings());
  showDevice();
  sync();
  controls();
}
async function calculate(data,device) {
  const options=settings();
  const face=solveFaceTracks(data,options.smoothing);
  let result;
  try {
    result=device==='GPU' ? await solveAccelerated(data,options) : solve(data,options);
  } catch(e) {
    if(!Object.keys(face.channels).length || !e.message.includes('определить позу')) throw e;
    result={bones:makeRig(),clip:new AnimationClip('Capture',data.at(-1).time,[])};
  }
  result.face=face;
  addExpressionTracks(result.clip,face);
  return {result,flat:to2D(data,result,options)};
}
async function rebuild() {
  if(source!=='file') {
    if(beforeCamera) beforeCamera.settingsChanged=true;
    return;
  }
  if(!frames || computing || controller) return;
  computing=true;
  controls();
  try {
    const {result,flat}=await calculate(frames,inference);
    solution=result;
    flatMotion=flat;
    refresh();
  } catch(e) {status(e.message,true)}
  finally {computing=false;controls()}
}
function changedAnalysis() {
  if(source==='file' && solution) status('Новые параметры применятся при повторном захвате. Для скачивания пока доступна предыдущая запись.');
  else showDevice();
}
for(const button of rates) button.onclick=()=>{
  for(const el of rates) el.ariaPressed=String(el===button);
  changedAnalysis();
};
for(const id of ['device','face','fingers','leftTape','rightTape']) $(id).onchange=changedAnalysis;
$('tape').onchange=()=>{
  $('colors').hidden=!$('tape').checked;
  changedAnalysis();
};
$('travel').onchange=$('ground').onchange=rebuild;
$('smooth').oninput=()=>{
  bar($('smooth'));
  $('value').textContent=$('smooth').value+'%';
};
$('smooth').onchange=rebuild;
$('smooth').oninput();
controls();
showDevice();

run.onclick=async()=>{
  if(controller){controller.abort();return}
  controller=new AbortController();
  video.pause();
  controls();
  $('progress').value=0;
  const {fingers,face,markers,fps:rate}=acquisition();
  let poses,left,right,legs,faces,tape,n;
  const oldMode=inference,oldReason=fallback;
  view?.setClip(null);
  status('Подготовка моделей MediaPipe…');
  try{
    await new Promise(resolve=>setTimeout(resolve,30));
    const data=await analyze(video,{
      fps:rate,fingers,face,markers,mode:$('device').value,signal:controller.signal,
      report(mode,reason){
        inference=mode;
        fallback=reason;
        poses=left=right=legs=faces=tape=n=0;
        showDevice();
        status((reason?reason+' · ':'')+'Подготовка '+mode+'…');
      },
      progress(f,i,total) {
        poses+=!!f.pose;
        legs+=!!f.pose && [23,24,25,26,27,28].every(j=>f.pose[j]?.visibility>.35);
        left+=!!f.left; right+=!!f.right; faces+=!!f.face; tape+=!!f.markers?.length; n=i;
        $('progress').value=i/total;
        status('Захват · '+inference+' · '+Math.floor(100*i/total)+'%\nКадр '+i+' из '+total+(fallback?'\n'+fallback:''));
        sync(f);
      }
    });
    status('Расчёт поворотов костей…');
    const {result,flat}=await calculate(data,inference);
    controller.signal.throwIfAborted();
    solution=result;
    flatMotion=flat;
    frames=data;
    const pct=k=>Math.round(100*k/n)+'%';
    status(n+' кадров · '+rate+' FPS · Тело '+pct(poses)+
      (fingers?'\nКисти Л / П · '+pct(left)+' / '+pct(right):'')+
      (face?'\nЛицо · '+pct(faces):'')+(markers?' · Метки '+pct(tape):'')+
      (legs<n/2?'\nНоги часто вне кадра. Проверьте позу.':'')+
      (face && !faces?'\nСнимите лицо крупнее.':'')+
      (fingers && !(left+right)?'\nКисти не найдены. Снимите руки крупнее.':''));
  } catch(e) {
    inference=oldMode;
    fallback=oldReason;
    if(e.name==='AbortError') status('Захват отменён.');
    else {
      console.error(e);
      status('Не удалось записать движение. '+e.message,true);
    }
  } finally {
    controller=null;
    if(file) video.currentTime=0;
    refresh();
  }
};

function download(data,type,name) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type}));
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
$('saveVideo').onclick=()=>download(recording.blob,'video/webm',file.name);
$('json').onclick=()=>download(JSON.stringify(flatMotion),'application/json','motion.json');
$('export').onclick=async()=>{
  saving=true;
  controls();
  try {
    const data=character.custom?await character.export():await exportGLB(solution);
    download(data,'model/gltf-binary',file.name.replace(/\.[^.]+$/,'')+'-mocap.glb');
  } catch(e) {status('Ошибка экспорта. '+e.message,true)}
  finally {saving=false;controls()}
};
