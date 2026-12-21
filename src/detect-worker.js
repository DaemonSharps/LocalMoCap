import {openInference} from './detect.js';

let engine;
self.onmessage = async ({data}) => {
  const {bitmap}=data;
  try {
    if(data.type==='init') {
      // Validate the same transfer and canvas path that live samples will use.
      const probe = new OffscreenCanvas(1,1);
      probe.getContext('2d').drawImage(bitmap,0,0,1,1);
      const report=(mode,reason)=>self.postMessage({type:'report',mode,reason});
      engine=await openInference({...data.options,report},data.device,await data.assets.text());
      self.postMessage({type:'ready'});
    } else {
      if(data.reset) engine.resetOrigin();
      const frame=await engine.sample(bitmap,data.time);
      self.postMessage({type:'frame',frame},frame.faceXY ? [frame.faceXY.buffer] : []);
    }
  } catch(e) {
    engine?.close();
    self.postMessage({type:'error',message:e?.message || String(e)});
  } finally {
    bitmap.close();
  }
};
