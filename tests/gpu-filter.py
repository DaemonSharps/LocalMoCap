"""Optional standalone WebGPU test. From the project root run python tests/gpu-filter.py."""
import argparse
import subprocess
from playwright.sync_api import sync_playwright


test = """async mode => {
    const gpu = navigator.gpu;
    const adapter = await gpu.requestAdapter({forceFallbackAdapter:true});
    if (!adapter) throw new Error('No software WebGPU adapter on this test system');
    // Keep the software adapter guard enabled in production. Expose a
    // hardware-like interface in this test only to run the real shader.
    const requestAdapter = async () => {
      if (mode === 'fallback') return adapter;
      if (mode === 'lost') return {requestDevice:async()=>{ throw new Error('GPU lost'); }};
      return {requestDevice:()=>adapter.requestDevice()};
    };
    Object.defineProperty(navigator,'gpu',{value:{requestAdapter}});
    if (mode === 'readback')
      GPUBuffer.prototype.mapAsync = async () => { throw new Error('Readback failed'); };
    const frames = Array.from({length:301}, (_,i) => {
        const pose = Array(33).fill(null), t=i/30+(i%3)*.0005;
        const yaw = t*1.1;
        const add = (idx,x,y,z) => pose[idx] = {
          x:x*Math.cos(yaw)-z*Math.sin(yaw), y, z:z*Math.cos(yaw)+x*Math.sin(yaw)
        };
        for (const j of [0,1]) {
          const s = j ? -1 : 1;
          add(11+j,.18*s,-.5,0);
          add(13+j,.34*s,-.3,Math.sin(t*7)*.2);
          add(15+j,.49*s,-.1,Math.cos(t*9)*.3);
          add(23+j,.1*s,0,0);
          add(25+j,.1*s,.3,-.25*Math.sin(t*3));
          add(27+j,.1*s,.7,0);
          add(29+j,.1*s,.75,.05);
          add(31+j,.1*s,.75,-.15);
        }
        return i%7 ? {pose, time:t, root:[.04*i, .1,0]} : {time:t};
    });
    let worst = 0;
    for (const ground of [true,false]) {
      const options = {travel:true,ground,smoothing:ground ? .85 : .22};
      const cpu = rig.solve(frames,options).clip.tracks;
      const {filteredOnGPU,clip} = await rig.solveAccelerated(frames,options);
      if (filteredOnGPU !== (mode === 'compute')) throw new Error('Wrong backend: '+mode);
      if (clip.tracks.length !== cpu.length) throw new Error('Wrong track count');
      for (let i=0; i<cpu.length; ++i) {
        const a = cpu[i], b = clip.tracks[i];
        if (a.name !== b.name) throw new Error('Wrong track name');
        const stride = a.name.endsWith('quaternion') ? 4 : 3;
        for (let j=0; j<a.values.length; j+=stride) {
          let dot = 0;
          for (let k=j; k<j+stride; ++k) dot += a.values[k]*b.values[k];
          const sign = stride===4 && dot < 0 ? -1 : 1;
          for (let k=j; k<j+stride; ++k)
            worst = Math.max(worst,Math.abs(a.values[k]-sign*b.values[k]));
        }
      }
    }
    return worst;
}"""


def run(chromium):
    bundle = subprocess.check_output(
        ["node", "-e", """require('esbuild').buildSync({
          entryPoints:['src/rig.js'], bundle:true, globalName:'rig'
        })"""], text=True
    )
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=chromium,
            args=["--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        for mode in ("fallback", "lost", "readback", "compute"):
            page = browser.new_page(offline=True)
            page.on("console", lambda msg: print(msg.text))
            page.route("https://localhost/", lambda route: route.fulfill(
                content_type="text/html", body="<title>WebGPU test</title>"))
            page.goto("https://localhost/")
            page.add_script_tag(content=bundle)
            error = page.evaluate(test, mode)
            print(mode, "maximum absolute error:", error)
            assert error < .00025 if mode == "compute" else error == 0
            page.close()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium")
    run(parser.parse_args().chromium)
