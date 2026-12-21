import {makeRig} from './rig.js';
import {FACE_NAMES} from './face.js';

export const sources=makeRig().map(b=>b.name).filter(n=>!n.endsWith('_End') && !n.endsWith('4'));
const kind='LocalMoCap.rig';
const fail=message=>{throw new Error(message)};
const emptyFace=()=>Object.fromEntries(FACE_NAMES.map(name=>[name,'']));
const cache=new Map();

// Use the joint graph rather than the filename, node order or world scale.
// A renamed file with the same rig and morph channels can reuse a profile.
export function skeletonID(actor) {
  const edges=[];
  actor.scene.traverse(b=>{
    if(!b.isBone) return;
    let parent=b.parent;
    while(parent && !parent.isBone) parent=parent.parent;
    edges.push([b.name,parent?.name || '']);
  });
  return JSON.stringify([edges.sort(([a],[b])=>a<b?-1:a>b?1:0),[...actor.morphNames].sort()]);
}

export function link(source,target) {
  return {source,target,mode:'direct',end:'',weight:1,delay:0,mirror:false,lift:0,
    invert:[false,false,false],offset:[0,0,0],min:[-180,-180,-180],max:[180,180,180]};
}

export function fromSuggestions(actor,{mapping,confidence}) {
  const links=sources.filter(s=>mapping[s]).map(s=>({
    ...link(s,mapping[s]),suggested:confidence[s]==='geometry'
  }));
  return {type:kind,version:1,skeleton:skeletonID(actor),links,ignored:[],
    faceMap:{...emptyFace(),...actor.faceMap}};
}

export function chainBones(actor,l) {
  if(l.mode==='direct') return [l.target];
  let bone=actor.scene.getObjectByName(l.end);
  const names=[];
  while(bone && bone.name!==l.target) {
    if(bone.isBone && (l.mode!=='ik' || bone.name!==l.end)) names.push(bone.name);
    bone=bone.parent;
  }
  if(!bone || !bone.isBone || l.end===l.target)
    fail('Конец цепи должен находиться ниже «'+l.target+'» в иерархии.');
  return [l.target,...names.reverse()];
}

export function validateProfile(actor,data) {
  if(data?.type!==kind || data.version!==1) fail('Нужен профиль скелета LocalMoCap версии 1.');
  if(data.skeleton!==skeletonID(actor)) fail('Профиль другого скелета. Проверьте имена костей, их иерархию и морфы.');
  if(!Array.isArray(data.links) || data.links.length>actor.boneNames.length ||
      !Array.isArray(data.ignored) || data.ignored.some(n=>!sources.includes(n)) ||
      !data.faceMap || typeof data.faceMap!=='object' || Array.isArray(data.faceMap))
    fail('Некорректная структура профиля.');
  const used=new Set();
  const links=data.links.map(raw=>{
    if(!sources.includes(raw?.source) || !actor.boneNames.includes(raw?.target) ||
        data.ignored.includes(raw.source)) fail('Неизвестная или отключённая кость.');
    const l=link(raw.source,raw.target);
    for(const k of Object.keys(l)) if(Object.hasOwn(raw,k)) l[k]=raw[k];
    l.suggested=raw.suggested===true;
    const validAngle=a=>Number.isFinite(a) && Math.abs(a)<=180;
    const xyz=(v,ok)=>Array.isArray(v) && v.length===3 && v.every(ok);
    if(l.mode==='ik' && l.source==='Hips') fail('Для IK выберите кисть, стопу или другую кость ниже таза.');
    if(!['direct','chain','ik'].includes(l.mode) ||
       (l.mode==='direct'?l.end!=='':!actor.boneNames.includes(l.end)) ||
       !Number.isFinite(l.weight) || l.weight<0 || l.weight>1 ||
       !Number.isFinite(l.delay) || l.delay<0 || l.delay>2000 ||
       !Number.isFinite(l.lift) || Math.abs(l.lift)>50 || (l.mode==='ik' && l.lift!==0) ||
       typeof l.mirror!=='boolean' || !xyz(l.invert,x=>typeof x==='boolean') ||
       ![l.offset,l.min,l.max].every(a=>xyz(a,validAngle)) || l.min.some((v,i)=>v>l.max[i]))
      fail('Проверьте режим, вес, задержку и диапазоны углов для «'+l.target+'».');
    for(const name of chainBones(actor,l)) {
      if(used.has(name)) fail('Кость «'+name+'» назначена дважды. Удалите лишнюю связь.');
      used.add(name);
    }
    return l;
  });
  const faceMap=emptyFace();
  const assigned=new Set();
  for(const [name,value] of Object.entries(data.faceMap)) {
    if(!FACE_NAMES.includes(name) || (value!=='' && !actor.morphNames.includes(value)))
      fail('Неизвестный канал лица.');
    if(value && assigned.has(value)) fail('Морф «'+value+'» назначен дважды.');
    faceMap[name]=value;
    if(value) assigned.add(value);
  }
  return {type:kind,version:1,skeleton:data.skeleton,links,ignored:[...new Set(data.ignored)],faceMap};
}

// Explicit empty entries also suppress any default mappings that were removed.
export function optionsFor(profile) {
  const mapping=Object.fromEntries(sources.map(s=>[s,'']));
  for(const l of profile.links) {
    if(l.mode==='direct' && !mapping[l.source]) mapping[l.source]=l.target;
  }
  return {mapping,faceMap:profile.faceMap,links:profile.links};
}

const key=id=>'LocalMoCap.rig.v1/'+id;
export function remember(profile) {
  const text=JSON.stringify(profile);
  cache.set(profile.skeleton,text);
  try {
    localStorage.setItem(key(profile.skeleton),text);
    return true;
  } catch {return false}
}

export function recall(actor) {
  const id=skeletonID(actor);
  try {
    const text=cache.get(id) ?? localStorage.getItem(key(id));
    return text && validateProfile(actor,JSON.parse(text));
  } catch {return null}
}
