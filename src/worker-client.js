// One request at a time, including the bitmap capture itself. Never enqueue
// old camera frames while the worker is still processing the previous one.
export async function openWorker(source,video,options,device) {
  const {mode='auto',fingers,face,markers,signal,report}=options;
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  let worker, pending, failure, timer;
  let busy=false, reset=false;

  function stop(error) {
    if(failure) return;
    failure=error;
    signal?.removeEventListener('abort',close);
    clearTimeout(timer);
    worker?.terminate();
    pending?.reject(error);
    pending=null;
  }
  function close() {
    stop(new DOMException('Захват остановлен.','AbortError'));
  }

  function send(message) {
    if(failure) throw failure;
    return new Promise((resolve,reject)=>{
      // Register before capture, so abort/timeout can also cancel the wait for
      // a bitmap from a camera that has stopped delivering frames.
      pending={resolve,reject};
      createImageBitmap(video).then(bitmap=>{
        try {
          if(!failure) worker.postMessage({...message,bitmap},[bitmap]);
        } finally {
          // Failed or cancelled transfers still own the bitmap.
          bitmap.close();
        }
      }).catch(reject);
    });
  }

  try {
    worker=new Worker(url,{name:'LocalMoCap live'});
    signal?.addEventListener('abort',close,{once:true});
    worker.onerror=e=>{
      e.preventDefault();
      stop(new Error(e.message || 'Ошибка обработки кадров в фоновом потоке.'));
    };
    worker.onmessageerror=()=>stop(new Error('Ошибка передачи данных кадра.'));
    worker.onmessage=({data})=>{
      if(failure) return;
      if(data.type==='report') {
        try { report?.(data.mode,data.reason) } catch(e) { stop(e) }
      } else if(data.type==='error') stop(new Error(data.message));
      else {
        pending.resolve(data.frame);
        pending=null;
      }
    };
    timer=setTimeout(()=>stop(new Error('Истекло время запуска фонового потока.')),25000);
    // Send a Blob so that the large JSON/base64 payload is decoded in the worker.
    const assets=new Blob([document.getElementById('assets').textContent]);
    await send({type:'init',options:{mode,fingers,face,markers},device,assets});
  } catch(e) {
    stop(e);
    throw e;
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }

  async function sample(time) {
    if(busy) throw new Error('Дождитесь обработки предыдущего кадра.');
    busy=true;
    // Latch the reset before awaiting capture: a recording may start while
    // this preview frame is in flight. Its reset belongs to the next sample.
    const message={type:'sample',time,reset};
    reset=false;
    try {
      return await send(message);
    } catch(e) {
      stop(e);
      throw e;
    } finally {
      busy=false;
    }
  }
  return {sample,close,resetOrigin(){reset=true}};
}
