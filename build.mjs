import { build } from 'esbuild';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

const models = {
  face: ['face_landmarker/face_landmarker', '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'],
  pose: ['pose_landmarker/pose_landmarker_full', '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1'],
  hand: ['hand_landmarker/hand_landmarker', 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1']
};
await fs.mkdir('assets', {recursive:true});
await fs.mkdir('dist', {recursive:true});
const assets = {};
for (const [name,[target,hash]] of Object.entries(models)) {
  const path = 'assets/'+name+'.task';
  let data;
  try { data = await fs.readFile(path); }
  catch(e) {
    if(e.code !== 'ENOENT') throw e;
    const r = await fetch('https://storage.googleapis.com/mediapipe-models/'+target+'/float16/1/'+target.split('/')[1]+'.task');
    if(!r.ok) throw new Error(String(r.status));
    data = Buffer.from(await r.arrayBuffer());
  }
  if(createHash('sha256').update(data).digest('hex') !== hash) throw new Error('Unexpected file content: '+path);
  await fs.writeFile(path, data);
  assets[name] = data.toString('base64');
}
for (const ext of ['wasm','js']) {
  assets[ext] = await fs.readFile('node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.'+ext,'base64');
}
// Classic worker: MediaPipe loads its embedded WASM loader via importScripts.
// Inlining the source also keeps file:// use independent of local CORS rules.
const js = {format:'iife',bundle:true,write:false,target:'es2022',minify:true,legalComments:'inline'};
const worker = await build({...js,entryPoints:['src/detect-worker.js']});
const bundle = await build({...js,entryPoints:['src/app.js'],
  define:{__LIVE_WORKER__:JSON.stringify(worker.outputFiles[0].text)}});
const read = f => fs.readFile(f,'utf8');
const page = (await read('src/template.html'))
  .replace('<!--EDITOR-->',await read('src/editor.html'))
  .replace('/*DATA*/',()=>JSON.stringify(assets))
  .replace('/*JS*/',()=>bundle.outputFiles[0].text.replaceAll(/<\/script/gi,'<\\/script'));
const styles = await read('src/style.css') + await read('src/editor.css');
const notices = await Promise.all(['licenses/three.txt','licenses/Apache-2.0.txt'].map(read));
await fs.writeFile('dist/LocalMoCap.html', page.replace('/*CSS*/',()=>styles)
  .replace('<!--LICENSES-->',()=>notices.join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;')));
console.log('Built dist/LocalMoCap.html');
