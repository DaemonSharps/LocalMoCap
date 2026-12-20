// A WebGL2 context alone can be backed by software (e.g. SwiftShader).
let adapter;
export function getAdapter() {
  if (adapter) return adapter;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2',{powerPreference:'high-performance'});
  if(!gl) return {available:false,name:'Нет WebGL 2'};
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'WebGL 2';
  adapter = {name, available:!/(swiftshader|llvmpipe|lavapipe|software rasterizer|microsoft basic render)/i.test(name)};
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return adapter;
}

export async function withDelegate(mode, device, operation, report) {
  const preferred = mode==='CPU' || (mode==='auto' && !device.available) ? 'CPU':'GPU';
  const fallback = mode==='auto' && preferred==='CPU';
  report(preferred, fallback?'Аппаратный WebGL 2 недоступен':'');
  try {
    return await operation(preferred);
  } catch(e) {
    if(preferred==='CPU' || e.name==='AbortError' || !e.inference) throw e;
    if(mode!=='auto') throw new Error('Сбой GPU. Выберите «Авто» или CPU. '+e.message);
    console.warn('MediaPipe GPU',e);
    report('CPU','Сбой GPU. Повтор на CPU');
    return operation('CPU');
  }
}
