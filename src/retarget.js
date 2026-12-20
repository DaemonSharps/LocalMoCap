import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeRig } from './rig.js';
import { FACE_NAMES } from './face.js';

const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const v = () => new T.Vector3(), q = () => new T.Quaternion();
const wp = b => b.getWorldPosition(v()), wq = b => b.getWorldQuaternion(q());
const indexBy = objects => new Map(objects.map(o => [o.name, o]));
const normalized = names => new Map(names.map(n => [norm(n), n]));
const original = new WeakMap();

// Godot SkeletonProfileHumanoid uses proximal/intermediate/distal names,
// except for the thumb which starts at the metacarpal.
function boneMap(names) {
  const keys = new Map(names.map(name => [norm(name).replace(/^.*mixamorig\d*/, ''), name]));
  const aliases = { Hips:'Pelvis', Spine1:'Chest', Spine2:'UpperChest', UpLeg:'UpperLeg',
    Leg:'LowerLeg', ToeBase:'Toes', Arm:'UpperArm', ForeArm:'LowerArm' };
  const mapping = {};
  for (const {name} of makeRig()) {
    const [,side='',part] = name.match(/^(Left|Right)?(.+)$/);
    const finger = part.match(/^Hand(Thumb|Index|Middle|Ring|Pinky)([123])$/);
    const candidates = [name];
    if (aliases[part]) candidates.push(side + aliases[part]);
    if (finger) {
      const [,digit,num] = finger;
      const segments = digit === 'Thumb' ? ['Metacarpal','Proximal','Distal']
        : ['Proximal','Intermediate','Distal'];
      candidates.push(side + (digit === 'Pinky' ? 'Little' : digit) + segments[num-1]);
    }
    const match = candidates.map(n => keys.get(norm(n))).find(Boolean);
    if (match) mapping[name] = match;
  }
  return mapping;
}

const padded = size => Math.ceil(size / 4) * 4;
function binaryGLTF(json, bin) {
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  const len = padded(bytes.length);
  const out = new Uint8Array(20 + len + (bin?.length ? 8 + padded(bin.length) : 0));
  const header = new DataView(out.buffer);
  [0x46546c67,2,out.length,len,0x4e4f534a].forEach((n,i) => header.setUint32(4*i,n,true));
  out.fill(32,20,20+len);
  out.set(bytes,20);
  if (bin?.length) {
    header.setUint32(20+len,padded(bin.length),true);
    header.setUint32(24+len,0x004e4942,true);
    out.set(bin,28+len);
  }
  return out.buffer;
}

async function inlineResources(json, files) {
  const lookup = new Map();
  for (const file of files) {
    const key = file.name.toLowerCase();
    lookup.set(key, lookup.has(key) ? null : file);
  }
  for (const resource of [...(json.buffers || []), ...(json.images || [])]) {
    const uri = resource.uri;
    if (uri == null || /^data:/i.test(uri)) continue;
    // A companion file must be explicitly selected. Never resolve a path
    // relative to the page, or ask the browser to fetch a remote resource.
    if (typeof uri !== 'string' || /^(?:[a-z][\w+.-]*:|[/\\])/i.test(uri))
      throw new Error('Внешние ссылки в glTF запрещены. Используйте автономный GLB.');
    const key = decodeURIComponent(uri.split(/[?#]/)[0].split(/[/\\]/).pop()).toLowerCase();
    const file = lookup.get(key);
    if (!file) throw new Error('Выберите вместе с glTF все его файлы .bin и текстуры либо используйте GLB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let data = '';
    for (let i=0; i<bytes.length; i+=24576)
      data += btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
    const mime = resource.mimeType || file.type || 'application/octet-stream';
    resource.uri = 'data:' + mime + ';base64,' + data;
  }
}

export async function loadCharacter(file, extraFiles=[]) {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  let json, bin;
  if (view.getUint32(0,true) === 0x46546c67) {
    const length = view.getUint32(12,true);
    if (view.getUint32(4,true)!==2 || view.getUint32(16,true)!==0x4e4f534a)
      throw new Error('Нужен GLB версии 2.');
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
    if (buffer.byteLength >= 28+length && view.getUint32(24+length,true)===0x004e4942)
      bin = new Uint8Array(buffer,28+length,view.getUint32(20+length,true));
  } else json = JSON.parse(new TextDecoder().decode(buffer));
  await inlineResources(json, extraFiles);
  // Stable names are essential for playback on a clone with different UUIDs.
  json.nodes?.forEach((node,i) => { if (!node.name) node.name = 'Node_' + i; });
  const manager = new T.LoadingManager();
  manager.setURLModifier(url => {
    if (!/^(data:|blob:)/i.test(url)) throw new Error('Внешние ссылки запрещены.');
    return url;
  });
  const {scene,animations,parser} = await new GLTFLoader(manager).parseAsync(binaryGLTF(json,bin),'');
  scene.updateMatrixWorld(true);
  const boneNames = [], morphs = new Set(), nodeIDs = new Map();
  scene.traverse(o => {
    if (o.isBone) boneNames.push(o.name);
    for (const name of Object.keys(o.morphTargetDictionary || {})) morphs.add(name);
    let node = o;
    while (node && parser.associations.get(node)?.nodes == null) node = node.parent;
    if (node) nodeIDs.set(o.name,parser.associations.get(node).nodes);
  });
  if (!boneNames.length && !morphs.size) throw new Error('У модели нет скелета и каналов мимики.');
  const morphNames = [...morphs];
  const keys = normalized(morphNames);
  const faceMap = Object.fromEntries(FACE_NAMES.filter(n => keys.has(norm(n))).map(n => [n,keys.get(norm(n))]));
  const character = {scene, animations, boneNames, morphNames, mapping:boneMap(boneNames), faceMap};
  original.set(character,{json,bin,nodeIDs});
  return character;
}

function included(mask, name) {
  if (mask === 'upper') return !/(Leg|Foot|Toe|Hips)/.test(name);
  if (mask === 'hands') return name.includes('Hand');
  return mask === 'all';
}

function bodyFrame(target) {
  const {LeftArm,RightArm,LeftUpLeg,RightUpLeg,Hips,Head} = target;
  const left = LeftUpLeg || LeftArm, right = RightUpLeg || RightArm;
  if (!left || !right) return q();
  const x = wp(left).sub(wp(right)).normalize();
  const y = Hips && Head ? wp(Head).sub(wp(Hips)).normalize() : v().set(0,1,0);
  const z = v().crossVectors(x,y).normalize();
  if (z.lengthSq()<.5) return q();
  return q().setFromRotationMatrix(new T.Matrix4().makeBasis(x,y.crossVectors(z,x),z));
}

// Match T- and A-pose limbs using the direction to the next joint, while
// keeping the twist encoded by the target's rest axes. No pose is applied
// to the actual scene. Only tracks on the active layer get replaced.
function retarget(solution, target, mask) {
  const frame = bodyFrame(target);
  const src = indexBy(solution.bones);
  const tracks = indexBy(solution.clip.tracks);
  const active = new Map(), offsets = new Map();
  for (const [name,bone] of Object.entries(target)) {
    const source = src.get(name), track = tracks.get(name+'.quaternion');
    if (!source || !track || !included(mask,name)) continue;
    const child = source.children[0];
    const correction = q();
    if (source.children.length===1 && target[child.name] && /(Arm|Leg|Hand|Foot)/.test(name)) {
      const from = wp(target[child.name]).sub(wp(bone));
      const to = wp(child).sub(wp(source)).applyQuaternion(frame);
      if (from.lengthSq()>1e-10 && to.lengthSq()>1e-10)
        correction.setFromUnitVectors(from.normalize(),to.normalize());
    }
    active.set(bone,{track,source});
    offsets.set(bone,correction);
  }
  const rotations = new Map();
  for (const [bone,{track,source}] of active) {
    let a = bone.parent;
    while (a && !offsets.has(a)) a = a.parent;
    const parent = wq(bone.parent).premultiply(offsets.get(a) || q());
    const pre = parent.invert().multiply(frame);
    if (source.parent) pre.multiply(wq(source.parent));
    const post = wq(source).invert().multiply(frame.clone().invert())
      .multiply(offsets.get(bone)).multiply(wq(bone));
    rotations.set(bone,{track,pre,post});
  }
  return {rotations,frame};
}

function sampleTrack(track,times) {
  const interp = track.createInterpolant();
  const stride = track.getValueSize() / (track.createInterpolant.isInterpolantFactoryMethodGLTFCubicSpline ? 3 : 1);
  const values = new Float32Array(stride*times.length);
  times.forEach((time,i)=>values.set(interp.evaluate(time).subarray(0,stride),i*stride));
  return new track.constructor(track.name,times,values,
    track.getInterpolation()===T.InterpolateDiscrete ? T.InterpolateDiscrete : T.InterpolateLinear);
}

export function bakeCharacter(character,solution,options={}) {
  const {scene,animations}=character;
  const {baseIndex=-1,mask='all',travel=false}=options;
  const weight=T.MathUtils.clamp(options.weight ?? 1,0,1);
  const mapping={...character.mapping,...options.mapping};
  const faceMap={...character.faceMap,...options.faceMap};
  const target={};
  for (const [key,name] of Object.entries(mapping)) {
    const bone=name && scene.getObjectByName(name);
    if (bone?.isBone) target[key]=bone;
  }
  const base=animations[baseIndex];
  const duration=Math.fround(solution.clip.duration);
  const grid=new Set([0,duration]);
  for (const track of [...solution.clip.tracks,...(base?.tracks||[])]) {
    for (const t of track.times) if (t<=duration) grid.add(t);
  }
  const times=Float32Array.from([...grid].sort((a,b)=>a-b));
  const output=indexBy((base?.tracks||[]).map(t=>sampleTrack(t,times)));
  let matched=false;
  const {rotations,frame}=retarget(solution,target,mask);
  for (const [bone,{track,pre,post}] of rotations) {
    const name=bone.name+'.quaternion';
    const initial=output.get(name)?.values;
    const values=sampleTrack(track,times).values;
    const a=q(), b=q(), prev=q();
    for(let i=0; i<values.length; i+=4) {
      initial ? a.fromArray(initial,i) : a.copy(bone.quaternion);
      b.fromArray(values,i).premultiply(pre).multiply(post).normalize();
      a.slerp(b,weight).normalize();
      if (i && prev.dot(a)<0) a.set(-a.x,-a.y,-a.z,-a.w);
      a.toArray(values,i);
      prev.copy(a);
    }
    output.set(name,new T.QuaternionKeyframeTrack(name,times,values));
    matched=true;
  }
  const hips=target.Hips, source=indexBy(solution.bones);
  const rootTrack=solution.clip.tracks.find(t=>t.name==='Hips.position');
  if (hips && rootTrack && mask==='all' && (travel || !base)) {
    const name=hips.name+'.position', initial=output.get(name)?.values;
    const values=sampleTrack(rootTrack,times).values;
    const ref=['LeftFoot','RightFoot','Head'].find(key=>target[key]);
    const scale=ref ? wp(hips).distanceTo(wp(target[ref])) /
      wp(source.get('Hips')).distanceTo(wp(source.get(ref))) : 1;
    const inv=new T.Matrix3().setFromMatrix4(hips.parent.matrixWorld).invert();
    const a=v(),b=v();
    for(let i=0;i<values.length;i+=3) {
      initial ? a.fromArray(initial,i) : a.copy(hips.position);
      b.fromArray(values,i).sub(source.get('Hips').position);
      if (!travel) b.set(0,b.y,0);
      b.multiplyScalar(scale).applyQuaternion(frame).applyMatrix3(inv).add(hips.position);
      a.lerp(b,weight).toArray(values,i);
    }
    output.set(name,new T.VectorKeyframeTrack(name,times,values));
    matched=true;
  }
  if (mask!=='hands' && solution.face?.times?.length) {
    const channels=new Map();
    for (const [key,array] of Object.entries(solution.face.channels)) {
      if (faceMap[key]) channels.set(faceMap[key],sampleTrack(
        new T.NumberKeyframeTrack(key,solution.face.times,array),times).values);
    }
    scene.traverse(mesh=>{
      if(!mesh.morphTargetDictionary) return;
      const name=mesh.name+'.morphTargetInfluences';
      const n=mesh.morphTargetInfluences.length;
      const pairs=Object.entries(mesh.morphTargetDictionary).filter(([key])=>channels.has(key));
      if (!pairs.length) return;
      const initial=output.get(name)?.values;
      const values=new Float32Array(n*times.length);
      times.forEach((_,i)=>{
        const k=i*n;
        values.set(initial ? initial.subarray(k,k+n) : mesh.morphTargetInfluences,k);
        for(const [key,j] of pairs)
          values[k+j]=T.MathUtils.lerp(values[k+j],channels.get(key)[i],weight);
      });
      output.set(name,new T.NumberKeyframeTrack(name,times,values));
      matched=true;
    });
  }
  if (!matched) throw new Error('В выбранном слое нет совпадающих каналов. Проверьте привязки и данные захвата.');
  let name='LocalMoCap';
  for(let i=2; animations.some(c=>c.name===name);i++) name='LocalMoCap_'+i;
  return new T.AnimationClip(name,duration,[...output.values()]);
}

// Append the baked channels to the original glTF. This retains source
// animations, texture bytes, skin matrices and custom material properties.
export async function exportCharacter(character,bakedClip) {
  const source=original.get(character);
  if (!source) throw new Error('Сначала загрузите персонажа.');
  const json=structuredClone(source.json);
  json.accessors ||= [];
  json.buffers ||= [];
  json.bufferViews ||= [];
  json.animations ||= [];
  if (!source.bin) {
    // GLB reserves buffer 0 for its embedded BIN chunk.
    json.buffers.unshift({byteLength:0});
    for (const view of json.bufferViews) view.buffer++;
  }
  let end=padded(source.bin?.length || 0);
  const chunks=[];
  function append(values,type,range={}) {
    const view={buffer:0,byteOffset:end,byteLength:values.byteLength};
    chunks.push([new Uint8Array(values.buffer,values.byteOffset,values.byteLength),end]);
    end+=values.byteLength;
    const count=values.length/({SCALAR:1,VEC3:3,VEC4:4}[type]);
    return json.accessors.push({bufferView:json.bufferViews.push(view)-1,
      componentType:5126,type,count,...range})-1;
  }
  const channels=[],samplers=[],seen=new Set(),inputs=new Map();
  for (const t of bakedClip.tracks) {
    const bind=T.PropertyBinding.parseTrackName(t.name);
    const node=source.nodeIDs.get(bind.nodeName);
    const path={quaternion:'rotation',position:'translation',scale:'scale',morphTargetInfluences:'weights'}[bind.propertyName];
    if (node==null || !path || seen.has(node+path)) continue;
    seen.add(node+path);
    const def=json.nodes[node];
    if (def.matrix && path!=='weights') {
      const pos=v(),rot=q(),scale=v();
      new T.Matrix4().fromArray(def.matrix).decompose(pos,rot,scale);
      delete def.matrix;
      Object.assign(def,{translation:pos.toArray(),rotation:rot.toArray(),scale:scale.toArray()});
    }
    if (!inputs.has(t.times)) inputs.set(t.times,append(t.times,'SCALAR',{
      min:[t.times[0]],max:[t.times.at(-1)]}));
    const output=append(t.values,path==='weights'?'SCALAR':path==='rotation'?'VEC4':'VEC3');
    const interpolation=t.getInterpolation()===T.InterpolateDiscrete?'STEP':'LINEAR';
    channels.push({target:{node,path},sampler:samplers.length});
    samplers.push({input:inputs.get(t.times),output,interpolation});
  }
  if (!channels.length) throw new Error('Не найдены узлы для экспорта анимации.');
  json.animations.push({name:bakedClip.name,channels,samplers});
  const bin=new Uint8Array(end);
  if (source.bin) bin.set(source.bin);
  for (const [bytes,offset] of chunks) bin.set(bytes,offset);
  json.buffers[0].byteLength=end;
  return binaryGLTF(json,bin);
}
