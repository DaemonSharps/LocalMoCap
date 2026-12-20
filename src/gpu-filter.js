// Each invocation processes one joint, in order. Neighboring frames in an
// exponential filter depend on each other, but the joint tracks are independent.
const code = `
@group(0) @binding(0) var<storage, read_write> rotations: array<vec4f>;
@group(0) @binding(1) var<storage, read> weights: array<f32>;

fn slerp(a: vec4f, b: vec4f, t: f32) -> vec4f {
  let cosine = dot(a,b);
  let nearest = select(b,-b,cosine < 0.);
  if (abs(cosine) > 0.99995) {
    return normalize(mix(a,nearest,t));
  }
  let angle = acos(abs(cosine));
  return normalize(sin((1.-t)*angle)*a + sin(t*angle)*nearest);
}

@compute @workgroup_size(8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let count = arrayLength(&weights);
  let start = id.x * count;
  if (start >= arrayLength(&rotations)) { return; }
  var prev = rotations[start];
  for (var i = 1u; i < count; i++) {
    prev = slerp(rotations[start+i],prev,weights[i]);
    rotations[start+i] = prev;
  }
  for (var i = count-1u; i > 0u; i--) {
    let next = slerp(rotations[start+i-1u],prev,weights[i]);
    prev = select(next,-next,dot(next,prev) < 0.);
    rotations[start+i-1u] = prev;
  }
}`;

let pipelinePromise;
async function setup() {
  const adapter = await globalThis.navigator?.gpu?.requestAdapter({powerPreference:'high-performance'});
  if (!adapter) return null;
  const info = adapter.info || {};
  const name = [info.vendor,info.architecture,info.device,info.description].join(' ');
  if (adapter.isFallbackAdapter || info.isFallbackAdapter ||
      /swiftshader|llvmpipe|lavapipe|software|microsoft basic render|\bwarp\b/i.test(name)) return null;
  const device = await adapter.requestDevice();
  device.lost.then(()=>{ pipelinePromise = undefined; });
  try {
    const module = device.createShaderModule({code});
    const pipeline = await device.createComputePipelineAsync({
      layout:'auto', compute:{module,entryPoint:'main'}
    });
    return {device,pipeline};
  } catch (e) {
    device.destroy();
    throw e;
  }
}

export function getFilter() {
  return pipelinePromise ??= setup().catch(e => {
    console.warn('WebGPU unavailable',e);
    return null;
  });
}

export async function smoothTracks({device,pipeline}, tracks, times, tau) {
  const count = times.length;
  const values = new Float32Array(tracks.length*count*4);
  tracks.forEach((t,i)=>values.set(t.values,i*count*4));
  const weights = Float32Array.from(times,(t,i)=>i ? Math.exp(-(t-times[i-1])/tau) : 0);
  const buffers = [];
  function buffer(size,usage) {
    const b = device.createBuffer({size,usage});
    buffers.push(b);
    return b;
  }
  const {STORAGE,COPY_SRC,COPY_DST,MAP_READ} = GPUBufferUsage;
  try {
    const data = buffer(values.byteLength, STORAGE | COPY_SRC | COPY_DST);
    const factors = buffer(weights.byteLength, STORAGE | COPY_DST);
    const result = buffer(values.byteLength, COPY_DST | MAP_READ);
    device.queue.writeBuffer(data,0,values);
    device.queue.writeBuffer(factors,0,weights);
    const group = device.createBindGroup({
      layout:pipeline.getBindGroupLayout(0),
      entries:[data,factors].map((buffer,binding)=>({binding,resource:{buffer}}))
    });
    const commands = device.createCommandEncoder();
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(Math.ceil(tracks.length/8));
    pass.end();
    commands.copyBufferToBuffer(data,0,result,0,values.byteLength);
    device.queue.submit([commands.finish()]);
    await result.mapAsync(GPUMapMode.READ);
    const view = new Float32Array(result.getMappedRange());
    // Discard all tracks on invalid output, including zero-filled buffers.
    for (let j=0; j<view.length; j+=4) {
      const n = view[j]**2+view[j+1]**2+view[j+2]**2+view[j+3]**2;
      if (!(Math.abs(1-n) < .001)) throw new Error('Invalid WebGPU rotation');
    }
    tracks.forEach((track,i)=>track.values.set(view.subarray(i*count*4,(i+1)*count*4)));
    result.unmap();
  } finally {
    for (const b of buffers) b.destroy();
  }
}
