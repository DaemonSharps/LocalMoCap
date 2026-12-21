import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeRig } from './rig.js';
import { FACE_NAMES } from './face.js';
import { linkInputs } from './link-time.js';
import { makeIK } from './ik.js';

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

function chainFor(first,last) {
  const path=[];
  for(let b=last;b;b=b.parent) {
    if (b.isBone) path.push(b);
    if (b===first) return path.reverse();
  }
  return [];
}

// Mirror a rotation across the YZ plane by reflecting its axial vector.
// Leave neutral links in quaternion space to avoid Euler discontinuities.
function adjuster(link) {
  const {invert=[],offset=[],min=[],max=[]}=link;
  const edited=[0,1,2].some(i=>invert[i] || offset[i] || min[i]>-180 || max[i]<180);
  const euler=new T.Euler();
  const axis=(r,i)=>T.MathUtils.clamp((invert[i]?-r:r)+T.MathUtils.degToRad(offset[i]??0),
    T.MathUtils.degToRad(min[i]??-180),T.MathUtils.degToRad(max[i]??180));
  return rotation=>{
    if (link.mirror && link.mode!=='ik')
      rotation.set(rotation.x,-rotation.y,-rotation.z,rotation.w);
    if (edited) {
      euler.setFromQuaternion(rotation,'XYZ');
      euler.set(axis(euler.x,0),axis(euler.y,1),axis(euler.z,2));
      rotation.setFromEuler(euler);
    }
    return rotation;
  };
}

function rootMotion(bone,read,times,source,target,frame,output,travel,weight,mirror) {
  const name=bone.name+'.position', base=output.get(name)?.createInterpolant();
  const values=new Float32Array(3*times.length);
  const ref=['LeftFoot','RightFoot','Head'].find(key=>target[key]);
  const scale=ref && target.Hips ? wp(target.Hips).distanceTo(wp(target[ref])) /
    wp(source).distanceTo(wp(source.getObjectByName(ref))) : 1;
  const inv=new T.Matrix3().setFromMatrix4(bone.parent.matrixWorld).invert();
  const a=v(),b=v();
  times.forEach((time,i)=>{
    base ? a.fromArray(base.evaluate(time)) : a.copy(bone.position);
    b.fromArray(read(time)).sub(source.position);
    if (!travel) b.set(0,b.y,0);
    if (mirror) b.x*=-1;
    b.multiplyScalar(scale).applyQuaternion(frame).applyMatrix3(inv).add(bone.position);
    a.lerp(b,weight).toArray(values,3*i);
  });
  output.set(name,new T.VectorKeyframeTrack(name,times,values));
}

// Sum the delayed bends on top of the existing root animation. Position
// tracks use the parent's local units, including the scale of imported rigs.
function addLift(hips,bones,lifts,output) {
  let low=Infinity, high=-Infinity;
  for (const bone of bones.values()) {
    const y=wp(bone).y;
    low=Math.min(low,y);
    high=Math.max(high,y);
  }
  if (!(high>low)) return;
  const up=v().set(0,high-low,0)
    .applyMatrix3(new T.Matrix3().setFromMatrix4(hips.parent.matrixWorld).invert());
  const name=hips.name+'.position', base=output.get(name);
  const initial=base?.createInterpolant();
  const grid=new Set(base?.times);
  const rotation=q();
  const amount=(lift,t)=>Math.min(1,rotation.fromArray(lift.read(t)).normalize()
    .angleTo(lift.rest)/(Math.PI/2));
  for (const lift of lifts) {
    // On sparse clips a bend can reach 90 degrees between keys, or cross
    // through zero. Add keys where linear interpolation misses the bend.
    function refine(a,b,left,right) {
      if (b-a<=1/60) return;
      const mid=Math.fround((a+b)/2);
      if (mid<=a || mid>=b) return;
      const value=amount(lift,mid);
      if (Math.abs(value-(left+right)/2)<.001) return;
      grid.add(mid);
      refine(a,mid,left,value);
      refine(mid,b,value,right);
    }
    const {times}=lift;
    times.forEach((time,i)=>{
      grid.add(time);
      if (i && time-times[i-1]>1/60)
        refine(times[i-1],time,amount(lift,times[i-1]),amount(lift,time));
    });
  }
  const times=Float32Array.from([...grid].sort((a,b)=>a-b));
  const values=new Float32Array(3*times.length), position=v();
  times.forEach((time,i)=>{
    initial ? position.fromArray(initial.evaluate(time)) : position.copy(hips.position);
    let distance=0;
    for (const lift of lifts) distance+=lift.scale*amount(lift,time);
    position.addScaledVector(up,distance).toArray(values,i*3);
  });
  output.set(name,new T.VectorKeyframeTrack(name,times,values));
}

// Keep the original rest axes (including twist). Correct T/A-pose offsets
// only when the corresponding child actually descends from this target.
function bindOffset(bone,source,target,frame,mirror) {
  const child=source.children[0], correction=q();
  if (source.children.length!==1 || !/(Arm|Leg|Hand|Foot)/.test(source.name)) return correction;
  const next=target[child.name];
  if (!next || !chainFor(bone,next).length) return correction;
  const from=wp(next).sub(wp(bone));
  const to=wp(child).sub(wp(source));
  if (mirror && from.dot(to.clone().applyQuaternion(frame))<0) to.x*=-1;
  to.applyQuaternion(frame);
  if (from.lengthSq()>1e-10 && to.lengthSq()>1e-10)
    correction.setFromUnitVectors(from.normalize(),to.normalize());
  return correction;
}

function applyLinks(scene,solution,options,output,times,hasBase,weight,mapping) {
  const {mask='all',travel=false}=options;
  const links=options.links ?? Object.entries(mapping).map(([source,target])=>({source,target}));
  const bones=new Map();
  scene.traverse(b=>{ if(b.isBone) bones.set(b.name,b) });
  const primary={};
  for (const [source,target] of Object.entries(mapping))
    if (bones.has(target)) primary[source]=bones.get(target);
  for (const link of links)
    if ((!link.mode || link.mode==='direct') && bones.has(link.target))
      primary[link.source] ??= bones.get(link.target);
  const frame=bodyFrame(primary);
  const sources=indexBy(solution.bones);
  const getInput=linkInputs(solution.clip,times,options.liveSource);
  const active=[], lifts=[], corrections=new Map();
  let matched=false;
  for (const link of links) {
    const source=sources.get(link.source), target=bones.get(link.target);
    if (!source || !target || !included(mask,link.source)) continue;
    const input=getInput(link);
    const strength=weight*T.MathUtils.clamp(link.weight ?? 1,0,1);
    const ik=link.mode==='ik', chain=link.mode==='chain';
    const path=ik || chain ? chainFor(target,bones.get(link.end)) : [target];
    if (!path.length || (ik && path.length<2)) throw new Error('Конец цепи должен быть потомком начальной кости.');
    if (link.source==='Hips' && !ik && (travel || !hasBase)) {
      const read=input.read('Hips.position');
      if (read) {
        rootMotion(target,read,input.times,source,primary,frame,output,travel,strength,link.mirror);
        matched=true;
      }
    }
    const read=ik ? makeIK(source,path,input,frame,link.mirror) : input.read(link.source+'.quaternion');
    if (!read) continue;
    if (!ik && strength && Number.isFinite(link.lift) && link.lift) {
      lifts.push({read,rest:source.quaternion,times:input.times,
        scale:T.MathUtils.clamp(link.lift,-50,50)*strength/100});
    }
    // The IK tip is positional. Its own rotation remains independently bindable.
    const driven=ik ? path.slice(0,-1) : path;
    for (const bone of driven) corrections.set(bone,ik || chain ? q() :
      bindOffset(bone,source,primary,frame,link.mirror));
    active.push({ik,driven,read,adjust:adjuster(link),strength,times:input.times});
  }
  for(const {ik,driven,read,adjust,strength,times:grid} of active) {
    const channels=driven.map(bone=>{
      let ancestor=bone.parent;
      while (ancestor && !corrections.has(ancestor)) ancestor=ancestor.parent;
      const pre=wq(bone.parent).premultiply(corrections.get(ancestor) || q()).invert();
      const post=corrections.get(bone).clone().multiply(wq(bone));
      if (!ik) {
        pre.multiply(frame);
        post.premultiply(frame.clone().invert());
      }
      const name=bone.name+'.quaternion';
      const base=output.get(name)?.createInterpolant();
      const values=new Float32Array(grid.length*4);
      output.set(name,new T.QuaternionKeyframeTrack(name,grid,values));
      return {bone,pre,post,base,values,prev:q()};
    });
    const rotation=q(), blended=q(), delta=q(), identity=q();
    grid.forEach((time,i)=>{
      const sample=read(time);
      if (!ik) {
        adjust(rotation.fromArray(sample));
        // Equal fractional powers multiply back to the requested rotation.
        if (driven.length>1) rotation.slerpQuaternions(identity,delta.copy(rotation),1/driven.length);
      }
      channels.forEach(({bone,pre,post,base,values,prev},j)=>{
        if (ik) adjust(rotation.copy(sample[j]));
        delta.copy(rotation).premultiply(pre).multiply(post).normalize();
        base ? blended.fromArray(base.evaluate(time)) : blended.copy(bone.quaternion);
        blended.slerp(delta,strength).normalize();
        if (i && prev.dot(blended)<0)
          blended.set(-blended.x,-blended.y,-blended.z,-blended.w);
        blended.toArray(values,4*i);
        prev.copy(blended);
      });
    });
    matched=true;
  }
  if (lifts.length && primary.Hips && links.some(link=>link.source==='Hips' &&
    link.target===primary.Hips.name && (!link.mode || link.mode==='direct')))
    addLift(primary.Hips,bones,lifts,output);
  return matched;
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
  const {baseIndex=-1,mask='all'}=options;
  const weight=T.MathUtils.clamp(options.weight ?? 1,0,1);
  const mapping={...character.mapping,...options.mapping};
  const faceMap={...character.faceMap,...options.faceMap};
  const base=animations[baseIndex];
  const duration=Math.fround(solution.clip.duration);
  const grid=new Set([0,duration]);
  for (const track of [...solution.clip.tracks,...(base?.tracks||[])]) {
    for (const t of track.times) if (t<=duration) grid.add(t);
  }
  const times=Float32Array.from([...grid].sort((a,b)=>a-b));
  const output=indexBy((base?.tracks||[]).map(t=>sampleTrack(t,times)));
  let matched=applyLinks(scene,solution,options,output,times,!!base,weight,mapping);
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
