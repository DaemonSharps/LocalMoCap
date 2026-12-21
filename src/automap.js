import {Vector3} from 'three';
import {makeRig} from './rig.js';

const sources=makeRig().map(b=>b.name).filter(n=>!/(?:_End|4)$/.test(n));
const sides=['Left','Right'];
const fingers=['Thumb','Index','Middle','Ring','Pinky'];
const partNames={
  Shoulder:['shoulder','clavicle','collar','collarbone'],
  Arm:['arm','upperarm','uparm','humerus'],
  ForeArm:['forearm','lowerarm','elbow'], Hand:['hand','wrist'],
  UpLeg:['upleg','upperleg','thigh','femur'], Leg:['leg','lowerleg','calf','shin','knee'],
  Foot:['foot','ankle'], ToeBase:['toebase','toes','toe','ball','toe0']
};
const key=name=>name.split(/[:|/]/).pop().toLowerCase().replace(/[^a-z0-9]/g,'')
  .replace(/^(?:armature|skeleton|rigify|jbip|bip\d*|def|mixamorig\d*)+/,'');
const sided=(side,words)=>words.flatMap(word=>[side.toLowerCase(),side[0].toLowerCase()]
  .flatMap(s=>[s+word,word+s]));

function namedMatches(names,mapping,bind) {
  const keys=new Map();
  for(const name of names) {
    const k=key(name);
    // Ignore ambiguous normalized names unless the original loader resolved one.
    keys.set(k,keys.has(k) ? null : name);
  }
  const first=words=>words.map(word=>keys.get(word)).find(Boolean);
  const unityThumb=side=>first(sided(side,['thumbintermediate'])) &&
    !first(sided(side,['thumbmetacarpal']));
  const assigned=sources.map(src=>mapping[src]).filter(Boolean);
  for(const src of sources) {
    // Let explicit aliases resolve contradictory entries in an old map.
    const dst=mapping[src];
    if(!dst || assigned.indexOf(dst)!==assigned.lastIndexOf(dst)) continue;
    // Older Godot-style lookup puts Unity's first thumb joint in slot 2.
    if(src.endsWith('Thumb2') && unityThumb(src.split('Hand')[0]) &&
       key(dst).includes('thumbproximal')) continue;
    bind(src,dst);
  }
  const match=(src,...words)=>bind(src,first(words));
  const rigify=keys.has('spine006') && keys.has('spine001');
  const ue5=keys.has('spine05');
  match('Hips','hips','pelvis',...(rigify?['spine']:[]));
  match('Spine',rigify?'spine001':'spine','spine01','spine0');
  match('Spine1','chest','spine1',rigify?'spine002':ue5?'spine03':'spine02');
  match('Spine2','upperchest','spine2',rigify?'spine003':ue5?'spine05':'spine03');
  match('Neck','neck','neck01','neck1',...(rigify?['spine004']:[]));
  match('Head','head','head01',...(rigify?['spine006']:[]));
  for (const side of sides) {
    for(const [part,aliases] of Object.entries(partNames))
      match(side+part,...sided(side,aliases));
    for (const digit of fingers) {
      const names=digit==='Pinky'?['pinky','little']: [digit.toLowerCase()];
      const parts=digit==='Thumb' && !unityThumb(side)
        ? ['metacarpal','proximal','distal'] : ['proximal','intermediate','distal'];
      for(let j=1;j<=3;j++) {
        const words=names.flatMap(n=>[n,'hand'+n,'f'+n].flatMap(stem=>
          [stem+j,stem+'0'+j,stem+'00'+j,stem+parts[j-1]]));
        match(side+'Hand'+digit+j,...sided(side,words));
      }
    }
  }
}

const diff=(a,b)=>a.p.clone().sub(b.p);
const distance=(a,b)=>a.p.distanceTo(b.p);
const similar=(a,b,min)=>a>0 && b>0 && Math.min(a,b)>=min*Math.max(a,b);

// A graph of actual joints in rest space. Bridge extra twist bones and
// non-bone scene nodes. Never change transforms or bind the animator's controls.
function skeleton(scene,targets,known) {
  scene.updateWorldMatrix(true,true);
  const nodes=new Map();
  scene.traverse(b=>{
    if(!b.isBone || !targets.has(b.name)) return;
    if(!known.has(b.name) && (/twist|roll|helper|pole|target|socket|control|weapon|fingerend/i.test(b.name)
      || /(^|[_. -])(ik|fk|ctrl|end|mch|org|root)([_. -]|$)/i.test(b.name))) return;
    let parent=b.parent;
    while(parent && !nodes.has(parent)) parent=parent.parent;
    const node={name:b.name,p:new Vector3().setFromMatrixPosition(b.matrixWorld),
      parent:nodes.get(parent),children:[]};
    node.parent?.children.push(node);
    nodes.set(b,node);
  });
  return [...nodes.values()];
}

function chain(first,limit) {
  const result=[];
  for(let n=first; n && result.length<limit; n=n.children.length===1 ? n.children[0] : null)
    result.push(n);
  return result;
}

// In both T and A poses, the two long links of the arm are similar in
// length, roughly straight and much longer than the optional clavicle.
function arm(chest,start) {
  const path=chain(start,5);
  for(const i of [1,0]) {
    const [upper,elbow,wrist]=path.slice(i);
    if(!wrist) continue;
    const a=distance(upper,elbow), b=distance(elbow,wrist);
    if(!similar(a,b,.62) || diff(elbow,upper).dot(diff(wrist,elbow))<.55*a*b) continue;
    const size=(a+b)/2;
    const spread=distance(upper,chest)/size;
    if(spread<.22 || spread>1.45 || (i && distance(upper,start)>.9*size)) continue;
    return {start,upper,elbow,wrist,size};
  }
}

function leg(start,hip,up,lateral,size) {
  const [thigh,knee,foot,toe]=chain(start,4);
  if(!foot) return;
  const offset=diff(thigh,hip);
  const sign=offset.dot(lateral);
  if(Math.abs(sign)<.08*size || offset.length()>.95*size) return;
  const a=diff(thigh,knee), b=diff(knee,foot);
  if(!similar(a.length(),b.length(),.65) || !similar(a.length(),1.5*size,.52) ||
     a.dot(up)<.7*a.length() || b.dot(up)<.7*b.length()) return;
  const step=toe && diff(toe,foot);
  const hasToe=step && step.length()>.17*size && step.length()<1.2*size &&
    Math.abs(step.dot(up))<.7*step.length();
  return {thigh,knee,foot,toe:hasToe ? toe:null,sign};
}

function torso(chest,a,b) {
  if(!similar(a.size,b.size,.77)) return;
  const size=(a.size+b.size)/2;
  const spine=[chest];
  for(let n=chest.parent;n && spine.length<9;n=n.parent) {
    if(distance(n,chest)>2.8*size) break;
    spine.unshift(n);
  }
  const rest=chest.children.filter(c=>c!==a.start && c!==b.start);
  const up=spine.length>1 ? diff(chest,spine[0]) :
    rest.length===1 && rest[0].children.length ? diff(rest[0],chest) : null;
  if(!up || up.length()<.075*size) return;
  up.normalize();
  const x=diff(a.upper,b.upper).projectOnPlane(up);
  if(x.length()<.55*size) return;
  x.normalize();
  // Require bilateral symmetry at the shoulders, elbows and wrists.
  for(const [part,min] of [['upper',.21],['elbow',.68],['wrist',1.14]]) {
    const l=diff(a[part],chest), r=diff(b[part],chest);
    if(l.dot(x)<min*size || -r.dot(x)<min*size) return;
    if(l.addScaledVector(x,-2*l.dot(x)).distanceTo(r)>.55*size) return;
  }
  const headward=rest.filter(c=>diff(c,chest).normalize().dot(up)>.78);
  const neck=headward.length===1 ? chain(headward[0],2):[];
  let legs=[], hips;
  for(const n of spine) {
    if(distance(n,chest)<.95*size) continue;
    const pair=n.children.map(c=>leg(c,n,up,x,size)).filter(Boolean);
    if(pair.length!==2 || pair[0].sign*pair[1].sign>=0) continue;
    if(!similar(Math.abs(pair[0].sign),Math.abs(pair[1].sign),.6)) continue;
    legs=pair;
    hips=n;
    break;
  }
  if(!hips && neck.length<2 && (spine.length<3 || distance(spine[0],chest)<.85*size)) return;
  if(!hips && spine.length>=4 && distance(spine[0],chest)>1.25*size) hips=spine[0];
  return {arms:[a,b],legs,spine,neck,hips,x,up,size};
}

function digits(hand,side,size,bind) {
  if(hand.children.length!==5) return;
  const paths=hand.children.map(first=>chain(first,4));
  if(paths.some(p=>p.length<3 || distance(p[0],p[2])>.55*size)) return;
  // The thumb branches closest to the wrist. The other four metacarpals
  // form an ordered row; its end nearest the thumb is the index finger.
  paths.sort((a,b)=>distance(a[0],hand)-distance(b[0],hand));
  const thumb=paths.shift();
  if(distance(thumb[0],hand)>.83*distance(paths[0][0],hand)) return;
  const forward=new Vector3();
  for(const [base] of paths) forward.add(diff(base,hand));
  const across=diff(thumb[0],hand).projectOnPlane(forward.normalize());
  if(across.length()<.03*size) return;
  across.normalize();
  paths.sort(([a],[b])=>diff(b,a).dot(across));
  for(let i=1;i<paths.length;i++)
    if(diff(paths[i-1][0],paths[i][0]).dot(across)<.014*size) return;
  [thumb,...paths].forEach((path,i)=>{
    for(let j=0;j<3;j++) bind(side+'Hand'+fingers[i]+(j+1),path[j]);
  });
}

function byShape(scene,names,mapping,bind) {
  const known=new Map(Object.entries(mapping).map(([src,dst])=>[dst,src]));
  const candidates=[];
  for(const node of skeleton(scene,names,known)) {
    if(node.children.length<2 || node.children.length>12) continue;
    const arms=node.children.map(c=>arm(node,c)).filter(Boolean);
    arms.forEach((a,i)=>{
      for(const b of arms.slice(i+1)) {
        const body=torso(node,a,b);
        if(body) candidates.push(body);
      }
    });
  }
  // Multiple bodies in a scene have no unambiguous default actor.
  if(candidates.length!==1) return;
  const {arms,legs,hips,spine,neck,x,up,size}=candidates[0];
  const votes=[];
  function vote(node,sign) {
    const source=known.get(node.name);
    if(source?.startsWith('Left')) votes.push(sign);
    if(source?.startsWith('Right')) votes.push(-sign);
  }
  arms.forEach((a,i)=>[a.upper,a.elbow,a.wrist].forEach(n=>vote(n,i?-1:1)));
  legs.forEach(l=>vote(l.thigh,Math.sign(l.sign)));
  if(votes.some(v=>v!==votes[0])) return;
  const forward=new Vector3().crossVectors(x,up);
  const foot=legs.find(l=>l.toe);
  // Named sides take precedence. Otherwise toes indicate forward, or use
  // the glTF +X left convention in the character's own scene coordinates.
  const sceneLeft=new Vector3(1,0,0).transformDirection(scene.matrixWorld);
  const hint=foot ? diff(foot.toe,foot.foot).normalize().dot(forward) : x.dot(sceneLeft);
  const sign=votes[0] ?? (Math.abs(hint)>.45 ? Math.sign(hint) : 0);

  if(hips) bind('Hips',hips);
  const trunk=spine.slice(hips ? spine.indexOf(hips)+1 : 0);
  if(trunk.length>=2) bind('Spine',trunk[0]);
  if(trunk.length>=3) bind('Spine1',trunk[Math.floor((trunk.length-1)/2)]);
  bind('Spine2',trunk.at(-1));
  if(neck.length===2 && distance(neck[0],neck[1])<size) {
    bind('Neck',neck[0]);
    bind('Head',neck[1]);
  }
  if(!sign) return;
  arms.forEach(({start,upper,elbow,wrist},i)=>{
    const side=sides[sign>0 ? i : 1-i];
    if(start!==upper) bind(side+'Shoulder',start);
    bind(side+'Arm',upper);
    bind(side+'ForeArm',elbow);
    bind(side+'Hand',wrist);
    digits(wrist,side,size,bind);
  });
  for (const l of legs) {
    const side=sides[l.sign*sign>0?0:1];
    bind(side+'UpLeg',l.thigh);
    bind(side+'Leg',l.knee);
    bind(side+'Foot',l.foot);
    if(l.toe) bind(side+'ToeBase',l.toe);
  }
}

export function autoMap(actor) {
  const mapping={}, confidence={}, taken=new Set();
  const names=new Set(), duplicates=new Set();
  for(const name of actor.boneNames) {
    if(!name) continue;
    if(names.has(name)) duplicates.add(name);
    names.add(name);
  }
  for(const name of duplicates) names.delete(name);
  function bind(src,name,kind='name') {
    if(!mapping[src] && names.has(name) && !taken.has(name)) {
      mapping[src]=name;
      confidence[src]=kind;
      taken.add(name);
    }
  }
  namedMatches(names,actor.mapping || {},bind);
  if(actor.scene && taken.size<sources.length) {
    byShape(actor.scene,names,mapping,(src,node)=>bind(src,node.name,'geometry'));
  }
  return {mapping,confidence};
}
