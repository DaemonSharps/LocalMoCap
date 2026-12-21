import {openDetector} from './detect.js';
import {MAX_SAMPLES, startTake} from './take.js';

const $ = id => document.getElementById(id);
const maxDuration=300;

export function cameraError(error) {
  const advice={
    NotAllowedError:'Доступ к камере запрещён. Разрешите его в браузере и настройках конфиденциальности Windows.',
    SecurityError:'Браузер заблокировал камеру. Откройте приложение в Edge или Chrome.',
    NotFoundError:'Камера не найдена. Подключите устройство и повторите попытку.',
    NotReadableError:'Камера занята или недоступна. Закройте другие программы, использующие камеру.',
    OverconstrainedError:'Выбранная камера недоступна. Выберите другое устройство.',
    AbortError:'Не удалось запустить камеру. Попробуйте подключиться ещё раз.'
  };
  return advice[error?.name] || error?.message || 'Не удалось включить камеру.';
}

// Camera samples aren't evenly spaced. Nearest-neighbour lookup keeps the
// overlay aligned even if the device or inference pipeline dropped frames.
export function sampleIndex(frames,t) {
  if(!frames?.length) return -1;
  let l=0,r=frames.length-1;
  while(l<r) {
    const m=(l+r)>>>1;
    if(frames[m].time<t) l=m+1;
    else r=m;
  }
  return l && t-frames[l-1].time < frames[l].time-t ? l-1 : l;
}

export function webcam({onState,onFrame,onResult,onReset,onStart,options,report,status,fmt}) {
  const feed=$('cameraFeed'), select=$('camSelect');
  let phase='file', session=null, deviceRevision=0;
  let firstError='';
  const idleText='Разрешите доступ к камере для просмотра. Микрофон останется выключенным.';
  const stopTracks=stream=>stream?.getTracks().forEach(track=>track.stop());

  // Refresh labels only in camera mode. Unauthorised browsers may expose
  // a single anonymous device until the first getUserMedia succeeds.
  async function devices(selected) {
    const revision=++deviceRevision;
    try {
      const list=await navigator.mediaDevices?.enumerateDevices();
      if(revision!==deviceRevision || phase==='file' || !list) return;
      const cameras=list.filter(d=>d.kind==='videoinput' && d.deviceId);
      const id=selected ?? select.value;
      select.replaceChildren(new Option('Камера по умолчанию',''));
      cameras.forEach((d,i)=>select.add(new Option(d.label || 'Камера '+(i+1),d.deviceId)));
      if(cameras.some(d=>d.deviceId===id)) select.value=id;
    } catch { /* The default device can still be opened. */ }
  }

  function state(next) {
    phase=next;
    const file=next==='file', setup=next==='setup', opening=next==='opening';
    const preview=next==='preview', counting=next==='countdown', recording=next==='recording';
    const finishing=next==='finishing';
    const visible=preview || counting || recording;
    $('camSetup').hidden=!(setup || opening || finishing);
    $('camTitle').textContent=opening?'Подключение…':finishing?'Обработка записи…':'Захват с камеры';
    $('camNote').textContent=opening?'Разрешите доступ к камере и дождитесь запуска моделей.':
      finishing?'Подготавливаем анимацию для просмотра и экспорта.':firstError || idleText;
    $('camNote').classList.toggle('error',setup && !!firstError);
    $('connectCamera').hidden=!setup;
    $('disconnect').hidden=!(opening || preview);
    $('disconnect').textContent=opening?'Отмена':'Отключить';
    $('fileMode').ariaPressed=String(file);
    $('cameraMode').ariaPressed=String(!file);
    $('camTools').hidden=file;
    $('playback').hidden=!file;
    select.disabled=!(preview || setup);
    $('delay').disabled=!(preview || setup);
    $('drop').classList.toggle('mirrored',!file && $('mirror').checked);
    feed.hidden=$('camBadge').hidden=$('camFPS').hidden=!visible;
    $('countdown').hidden=!counting;
    $('camBadge').classList.toggle('recording',recording);
    $('camPhase').textContent=recording?'Запись':'Просмотр';
    $('camClock').textContent=recording?fmt(0):'';
    $('record').hidden=file || counting || recording || finishing;
    $('record').disabled=!preview;
    $('stopRecord').hidden=!(counting || recording);
    $('stopRecord').querySelector('span').textContent=counting?'Отменить отсчёт':'Завершить запись';
    onState(phase);
  }

  function release() {
    const prev=session;
    session=null;
    if(!prev) return;
    clearTimeout(prev.limit);
    clearInterval(prev.timer);
    clearInterval(prev.watch);
    if(prev.callback!=null) {
      if(feed.cancelVideoFrameCallback) feed.cancelVideoFrameCallback(prev.callback);
      else cancelAnimationFrame(prev.callback);
    }
    stopTracks(prev.stream);
    feed.pause();
    feed.srcObject=null;
    prev.controller.abort();
    prev.detector?.close();
    onReset();
  }

  function setup(message='') {
    release();
    firstError=message;
    state('setup');
    status(message || 'Настройте захват и включите камеру. Запись начнётся только по вашей команде.',!!message);
    devices();
  }

  function interrupted(current,message) {
    if(current!==session || phase==='finishing') return;
    if(phase==='recording') finish(message);
    else setup(message);
  }

  function schedule(current) {
    if(session!==current || phase==='finishing') return;
    // At most one inference in flight. Work on the latest camera image,
    // never a growing queue of stale frames.
    const tick=()=>sample(current).catch(e=>interrupted(current,cameraError(e)));
    current.callback=feed.requestVideoFrameCallback?.(tick) ?? requestAnimationFrame(tick);
  }

  async function sample(current) {
    if(current!==session || phase==='finishing') return;
    const now=performance.now();
    current.callback=null;
    if(feed.readyState<2 || current.lastTime===feed.currentTime || now<current.next-1) {
      schedule(current);
      return;
    }
    current.lastTime=feed.currentTime;
    current.next=Math.max(current.next+current.period,now+current.period*.5);
    const take=current.take;
    const frame=await current.detector.sample((now-current.begin)/1000);
    if(session!==current || phase==='finishing') return;
    current.lastGood=performance.now();
    if(take===current.take) {
      if(take) take.push(frame);
      if(phase==='opening') {
        state('preview');
        $('camFPS').textContent='… FPS';
      }
      onFrame(frame,feed.videoWidth,feed.videoHeight);
      current.times.push(now);
      while(current.times.length>2 && current.times[0]<now-1250) current.times.shift();
      if(now-current.stats>=350 || current.times.length===1) {
        const times=current.times;
        if(times.length>1) $('camFPS').textContent=((times.length-1)*1000/(now-times[0])).toFixed(1)+' FPS';
        const seen=[frame.pose && 'Тело',frame.left && 'Л',frame.right && 'П',frame.face && 'Лицо'].filter(Boolean);
        const info=seen.length?seen.join(' · '):'Встаньте перед камерой';
        status((take?'Идёт запись · '+take.count+' кадров':'Камера включена · '+feed.videoWidth+' × '+feed.videoHeight)+
          '\n'+info+(current.reason?'\n'+current.reason:''));
        current.stats=now;
      }
      if(take) {
        $('camClock').textContent=fmt(frame.time);
        if(take.count>=MAX_SAMPLES) return finish('Достигнут предел кадров.');
      }
    }
    schedule(current);
  }

  async function connect() {
    if(phase!=='setup' && phase!=='preview') return;
    const id=select.value;
    release();
    firstError='';
    const config=options();
    const current=session={controller:new AbortController(),times:[],period:1000/config.fps};
    const signal=current.controller.signal;
    state('opening');
    status('Ожидание камеры…');
    try {
      if(!navigator.mediaDevices?.getUserMedia)
        throw new Error('Камера недоступна. Откройте распакованный HTML в Edge или Chrome либо используйте localhost.');
      const stream=await navigator.mediaDevices.getUserMedia({
        audio:false,
        video:{...(id?{deviceId:{exact:id}}:{}),width:{ideal:1280},height:{ideal:720},frameRate:{ideal:Math.max(30,config.fps)}}
      });
      if(session!==current) {stopTracks(stream);return}
      current.stream=stream;
      const track=stream.getVideoTracks()[0];
      if(!track || track.readyState==='ended') throw new Error('Камера не передаёт изображение.');
      track.addEventListener('ended',()=>interrupted(current,'Камера отключена.'),{signal});
      feed.srcObject=stream;
      devices(track.getSettings().deviceId);
      current.lastGood=performance.now();
      current.watch=setInterval(()=>{
        const timeout=phase==='opening'?60000:12000;
        if(performance.now()-current.lastGood>timeout) interrupted(current,'Камера перестала передавать кадры.');
      },2000);
      await feed.play();
      signal.throwIfAborted();
      current.detector=await openDetector(feed,{...config,signal,report(mode,reason){
        if(session!==current) return;
        current.reason=reason;
        report(mode,reason);
        status('Запуск моделей · '+mode);
      }});
      signal.throwIfAborted();
      current.stats=current.next=current.begin=performance.now();
      await sample(current);
    } catch(e) {interrupted(current,cameraError(e))}
  }

  function start() {
    const current=session;
    if(!current || (phase!=='countdown' && phase!=='preview')) return;
    clearInterval(current.timer);
    current.detector.resetOrigin();
    onReset();
    current.stats=current.next=current.begin=performance.now();
    current.times=[];
    current.take=startTake(current.stream,current.begin);
    current.limit=setTimeout(()=>finish('Достигнут предел времени.'),maxDuration*1000);
    state('recording');
    status('Идёт запись движения…');
  }

  async function finish(reason='') {
    if(phase!=='recording') return;
    const current=session;
    clearTimeout(current.limit);
    const result=current.take.finish(performance.now());
    state('finishing');
    status('Готовим запись…');
    try {
      const take=await result;
      if(session!==current) return;
      release();
      await onResult(take,current.take.count,reason);
      state('file');
    } catch(e) {setup(cameraError(e))}
  }

  $('cameraMode').onclick=()=>{
    if(phase!=='file') return;
    onStart();
    setup();
  };
  $('fileMode').onclick=()=>{
    if(phase==='file' || phase==='finishing' || phase==='recording') return;
    release();
    state('file');
  };
  $('mirror').onchange=()=>$('drop').classList.toggle('mirrored',$('mirror').checked);
  $('connectCamera').onclick=connect;
  select.onchange=()=>{if(phase==='preview') connect()};
  $('record').onclick=()=>{
    if(phase!=='preview') return;
    if(!$('delay').checked) return start();
    const current=session;
    const end=performance.now()+3000;
    state('countdown');
    $('countdown').value='3';
    current.timer=setInterval(()=>{
      const left=Math.ceil((end-performance.now())/1000);
      if(left<=0) start();
      else $('countdown').value=String(left);
    },100);
  };
  $('stopRecord').onclick=()=>{
    if(phase==='countdown') {
      clearInterval(session.timer);
      state('preview');
    } else finish();
  };
  $('disconnect').onclick=()=>setup();
  navigator.mediaDevices?.addEventListener?.('devicechange',()=>{
    if(phase!=='file') devices();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && session) interrupted(session,'Вкладка скрыта. Камера выключена.');
  });
  window.addEventListener('pagehide',()=>{
    if(!session) return;
    session?.take?.discard();
    release();
    state('setup');
  });
}
