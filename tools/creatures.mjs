// Original sample rigs for incomplete and one-to-many motion mapping.
// Run from the repository root with: node tools/creatures.mjs
import * as T from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {mkdir, writeFile} from 'node:fs/promises';
import {makeRig} from '../src/rig.js';
import {addExpressionTracks,visorMorphs} from '../src/export.js';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const sides = [['Left',1],['Right',-1]];
const pi = Math.PI;
const v = (...args) => new T.Vector3(...args);
const up = v(0,1,0), front = v(0,0,1);
const white = 0xe7fbff, ice = 0xa2c8e8, suit = 0x334363, ink = 0x071433;
const mint = 0x61ffdc, gold = 0xffb547, orange = 0xf67442, lilac = 0x967af6;
const model = 'Mannequin'; // Shared facial channels with the built-in mannequin.

function skeleton(ghost) {
  const root = makeRig()[0];
  const bone = name => root.getObjectByName(name);
  function join(parent,name,x,y,z) {
    const b = new T.Bone();
    b.name = name;
    b.position.set(x,y,z);
    bone(parent).add(b);
  }
  bone('Head').clear();
  for (const [side,s] of sides) {
    bone(side+'Hand').clear();
    bone(side+'Arm').position.x = s*(ghost ? .17 : .16);
    if (ghost) {
      root.remove(bone(side+'UpLeg'));
      bone(side+'ForeArm').position.x = s*.244;
      bone(side+'Hand').position.x = s*.215;
    } else {
      bone(side+'ToeBase').clear();
      const arm = 'Extra'+side;
      join('Spine1',arm+'Arm',s*.20,-.025,-.091);
      join(arm+'Arm',arm+'ForeArm',s*.24,0,0);
      join(arm+'ForeArm',arm+'Hand',s*.22,0,0);
    }
  }
  if (ghost) {
    join('Hips','Tail1',0,-.12,0);
    join('Tail1','Tail2',0,-.20,-.02);
    join('Tail2','Tail3',0,-.20,-.06);
  }
  root.updateMatrixWorld(true);
  const bones=[];
  root.traverse(b=>bones.push(b));
  return bones;
}

// A single skin. Each ring has a y coordinate, radius, optional depth radius,
// forward shift and tint. Smooth the soft cloth against adjacent spine bones.
function build(bones,ghost) {
  const indices = new Map(bones.map((b,i)=>[b.name,i]));
  const origin = name=>bones[indices.get(name)].getWorldPosition(v());
  const ids=[], weights=[], xyz=[], rgb=[], faces=[], morphs=[];
  const point=v(), color=new T.Color();
  const spine = ['Tail3','Tail2','Tail1','Hips','Spine','Spine1','Spine2'];
  const anchors = ghost ? spine.map(name=>origin(name).y) : [];
  function vertex(name,tint) {
    xyz.push(...point.toArray());
    rgb.push(...color.setHex(tint).toArray());
    const next = anchors.findIndex(y=>y>point.y);
    if(name==='Cloth' && next>0) {
      const t = (point.y-anchors[next-1])/(anchors[next]-anchors[next-1]);
      ids.push(indices.get(spine[next-1]),indices.get(spine[next]),0,0);
      weights.push(1-t,t,0,0);
    } else {
      const rigid = name==='Cloth' ? (next===0?'Tail3':'Spine2') : name;
      ids.push(indices.get(rigid),0,0,0);
      weights.push(1,0,0,0);
    }
  }

  function loft(name,tint,rings,offset=[0,0,0],axis=up,n=12,shape) {
    const center = origin(name==='Cloth'?'Hips':name).add(v(...offset));
    const turn = new T.Quaternion().setFromUnitVectors(up,axis);
    let last, count;
    for(const [y,rx,rz=rx,z=0,c=tint] of rings) {
      const start = xyz.length/3, size=rx===0 ? 1 : n;
      for(let i=0;i<size;i++) {
        const a=i*2*pi/n;
        point.set(rx*Math.cos(a),y,z+rz*Math.sin(a));
        shape?.(point,a);
        point.applyQuaternion(turn).add(center);
        vertex(name,c);
      }
      if(last!==undefined) for(let i=0;i<n;i++) {
        const j=(i+1)%n;
        if(count>1) faces.push(last+i,start+i%size,last+j);
        if(size>1) faces.push(start+i,start+j,last+j%count);
      }
      last=start;
      count=size;
    }
  }
  function oval(name,tint,offset,w,h=w,d=w,n=12) {
    loft(name,tint,[[-h,0],[-.81*h,.59*w,.59*d],[-.42*h,.91*w,.91*d],
      [0,w,d],[.42*h,.91*w,.91*d],[.81*h,.59*w,.59*d],[h,0]],offset,up,n);
  }
  function disc(name,tint,offset,r,h,axis=front,n=12) {
    loft(name,tint,[[-h,0],[-h*.75,r*.90],[0,r],[h*.75,r*.90],[h,0]],offset,axis,n);
  }

  // A rounded screen with curved light strips, each controlled by its own Y deltas.
  function face(scale) {
    const z=ghost ? .198 : .116;
    const h=ghost ? .058 : .052;
    oval('Head',ink,[0,h,z-.04*scale],.14*scale,.094*scale,.077*scale,24);
    function strip(x,y,r,profile,tint=mint,raise=0) {
      for(let i=0;i<=12;i++) {
        const u=i/6-1, dx=x+r*u;
        const start=xyz.length/3;
        for(const edge of [-1,1]) {
          const [dy,deltas]=profile(u,edge);
          morphs.push({index:xyz.length+1,deltas});
          point.copy(origin('Head')).add(v(dx*scale,h+(y+dy)*scale,z+(.041-2*dx*dx+raise)*scale));
          vertex('Head',tint);
        }
        if(i) faces.push(start-2,start,start-1,start,start+1,start-1);
      }
    }
    for(const [side,s] of sides) {
      strip(s*.055,.008,.016,(u,e)=>{
        const dy=e*.024*Math.sqrt(1-.94*u*u);
        return [dy,{['eyeBlink'+side]:-.94*dy-.005,
          ['eyeWide'+side]:.31*dy,['eyeSquint'+side]:.009*(1-u*u)-.05*dy}];
      });
      strip(s*.055-.004,.008,.006,(u,e)=>{
        const dy=.011+e*.006*Math.sqrt(1-.99*u*u);
        return [dy,{['eyeBlink'+side]:-dy-.005,
          ['eyeWide'+side]:.31*dy,['eyeSquint'+side]:.007}];
      },white,.002);
      strip(s*.055,.047,.025,(u,e)=>[
        .0038*e+.002*(1-u*u),{browInnerUp:.009*(1-u*s),['browOuterUp'+side]:.009*(1+u*s),
          ['browDown'+side]:-.007+.004*u*s}
      ]);
    }
    strip(0,-.032,.034,(u,e)=>[
      .0035*e+.01*u*u,{jawOpen:(e===1 ? .005 : -.024)*(1-.9*u*u),
        [u>0?'mouthSmileLeft':'mouthSmileRight']:.014*u*u,
        [u>0?'mouthFrownLeft':'mouthFrownRight']:-.025*u*u}
    ]);
  }

  if(ghost) {
    // Comet tail and the scalloped lower edge of the cloak.
    loft('Cloth',mint,[[-.63,0,0,-.27],[-.61,.026,.037,-.247],[-.57,.057,.068,-.19],
      [-.50,.083,.086,-.113],[-.38,.118,.098,-.047],[-.22,.175,.149,-.009,ice],
      [-.05,.187,.162],[.055,0]],undefined,up,20);
    loft('Cloth',white,[[-.16,0,0,0,lilac],[-.159,.27,.198,0,lilac],[-.147,.294,.212,0,ice],
      [-.118,.294,.213,0,mint],[-.089,.285,.207,0,white],[.014,.263,.20],
      [.18,.213,.16],[.39,.208,.151],[.46,.17,.13],[.53,.125,.11],[.55,0]],undefined,up,40,
      (p,a)=>{if(p.y<0) p.y+=.05*Math.cos(8*a)*Math.min(1,-p.y/.09)});
    loft('Spine2',lilac,[[-.125,0],[-.10,.195,.16],[-.045,.24,.184],[.025,.245,.173],
      [.08,.17,.14],[.10,0]],undefined,up,24);
    disc('Spine2',gold,[0,-.077,.17],.064,.023,front,4);
    disc('Spine2',mint,[0,-.077,.191],.036,.01,front,4);
    loft('Head',white,[[-.155,0],[-.144,.103,.111],[-.10,.175,.164],
      [-.037,.222,.201],[.045,.246,.21],[.109,.239,.208],[.18,.212,.183],
      [.247,.161,.14],[.286,.096,.084],[.301,.043,.039],[.305,0]],undefined,up,24);
    face(1.38);
    for(const [side,s] of sides) {
      oval('Head',0xff92ae,[s*.133,.029,.225],.018,.009,.005);
      const axis=v(s,0,0);
      oval(side+'Shoulder',white,[s*.125,0,0],.105,.10,.10);
      loft(side+'Arm',white,[[-.065,0],[-.048,.081],[.06,.105],[.173,.072],[.245,.054],[.28,0]],undefined,axis);
      loft(side+'ForeArm',white,[[-.04,0],[0,.055],[.098,.088],[.164,.103,undefined,0,ice],
        [.19,.105,undefined,0,mint],[.198,0]],undefined,axis);
      oval(side+'Hand',mint,[s*.042,0,0],.089,.057,.062);
      oval(side+'Hand',mint,[s*.028,0,.053],.048,.036,.038);
    }
    // Closed circular halo, slightly tilted.
    const halo = new T.TorusGeometry(.165,.013,6,36);
    halo.rotateX(pi*.54).translate(0,.35,0);
    const start=xyz.length/3;
    for(let i=0;i<halo.attributes.position.count;i++) {
      point.fromBufferAttribute(halo.attributes.position,i).add(origin('Head'));
      vertex('Head',gold);
    }
    for(const index of halo.index.array) faces.push(start+index);
  } else {
    loft('Hips',suit,[[-.10,0],[-.065,.125,.098],[.026,.18,.12],[.08,.12,.09],[.096,0]]);
    loft('Spine',ink,[[-.07,0],[-.048,.104,.09],[.115,.12,.10],[.18,0]]);
    for(const y of [-.038,.017,.072]) disc('Spine',suit,[0,y,0],.124,.024,up);
    loft('Spine1',suit,[[-.07,0],[-.036,.148,.108],[.012,.194,.126],[.13,.185,.126],[.16,0]]);
    loft('Spine2',orange,[[-.165,0],[-.133,.138,.119],[-.065,.213,.146],[.011,.21,.122],
      [.061,.138,.098],[.075,0]]);
    disc('Spine2',ink,[0,-.07,.136],.087,.024,front,16);
    disc('Spine2',gold,[0,-.07,.157],.058,.01,front,16);
    disc('Spine2',mint,[0,-.07,.166],.04,.01,front,6);
    disc('Neck',suit,[0,.031,0],.069,.103,up);
    loft('Head',white,[[-.075,0],[-.065,.087,.09],[-.031,.15,.125],
      [.085,.153,.127],[.139,.132,.105],[.182,.072,.062],[.192,0]],undefined,up,18);
    face(.96);
    for(const [side,s] of sides) {
      const outward=v(s,0,0);
      disc('Head',suit,[s*.148,.053,0],.064,.021,outward);
      disc('Head',gold,[s*.168,.053,0],.044,.012,outward);
      disc(side+'Shoulder',suit,[s*.076,0,0],.068,.112,outward);
      for(const extra of [false,true]) {
        const link=(extra?'Extra':'')+side;
        const upper=link+'Arm', lower=link+'ForeArm', hand=link+'Hand';
        const u=extra ? .24 : .29, l=extra ? .22 : .26;
        const panel=extra ? gold : white;
        oval(upper,suit,[0,0,0],.077,.077,.077,10);
        disc(upper,panel,[s*.038,0,0],.10,.066,outward);
        loft(upper,ink,[[.048,0],[.072,.053],[u-.03,.042],[u,0]],undefined,outward,10);
        disc(upper,panel,[s*u*.56,0,0],.061,.066,outward,10);
        oval(lower,suit,[0,0,0],.053,.053,.053,10);
        disc(lower,mint,[0,0,.049],.031,.009,front,8);
        loft(lower,panel,[[.017,0],[.043,.065],[.081,.078],[l-.014,.052],[l,0]],undefined,outward,10);
        disc(lower,orange,[s*(l-.052),0,0],.064,.019,outward,10);
        disc(hand,suit,[s*.018,0,0],.052,.049,outward,10);
        disc(hand,mint,[s*.025,0,0],.054,.008,outward,10);
        for(const z of [-1,1]) {
          loft(hand,ice,[[.044,0],[.05,.029,.026,z*.026],[.105,.024,.021,z*.044],
            [.141,.018,.014,z*.026],[.15,0,0,z*.023]],undefined,outward,6,
            p=>p.applyAxisAngle(up,s*.92));
        }
      }
      const thigh=side+'UpLeg', shin=side+'Leg', foot=side+'Foot';
      loft(thigh,suit,[[-.43,0],[-.398,.064],[-.27,.079],[-.101,.086],[.019,.063],[.04,0]]);
      disc(thigh,orange,[0,-.31,0],.08,.034,up);
      oval(shin,ink,[0,0,0],.07);
      disc(shin,gold,[0,0,.062],.054,.019);
      loft(shin,white,[[-.413,0],[-.377,.054],[-.225,.078],[-.105,.091],[-.045,.069],[-.025,0]]);
      disc(shin,suit,[0,-.345,0],.07,.03,up);
      loft(foot,suit,[[-.07,0],[-.062,.081,.142,.054],[-.028,.085,.141,.054],[.042,.058,.069],[.06,0]]);
      oval(side+'ToeBase',orange,[0,.012,.019],.073,.03,.067);
    }
  }

  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  // Godot generates tangents for the morphs, even on a vertex-coloured mesh.
  const uv=[];
  for(let i=0;i<xyz.length;i+=3) uv.push(.5+.45*xyz[i],.45*xyz[i+1]);
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(ids,4));
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  geo.morphTargetsRelative=true;
  geo.morphAttributes.position=visorMorphs.map(key=>{
    const values=new Float32Array(xyz.length);
    for(const {index,deltas} of morphs) values[index]=deltas[key]??0;
    const attr=new T.BufferAttribute(values,3);
    attr.name=key;
    return attr;
  });
  const result=new T.SkinnedMesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness:.58,metalness:.08}));
  result.name=model;
  result.bind(new T.Skeleton(bones));
  return result;
}

function idle(ghost) {
  const tracks=[];
  const times=Array.from({length:181},(_,i)=>i/12);
  const wave = t=>Math.sin(2*pi*t/3);
  function turn(name,rotation) {
    const values=times.flatMap(t=>new T.Quaternion().setFromEuler(new T.Euler(...rotation(t))).toArray());
    tracks.push(new T.QuaternionKeyframeTrack(name+'.quaternion',times,values));
  }
  if(ghost) {
    tracks.push(new T.VectorKeyframeTrack('Hips.position',times,times.flatMap(t=>[0,.96+.088*wave(t),0])));
    for(let i=1;i<=3;i++) turn('Tail'+i,t=>[.07*wave(t-i*.29),0,.185*wave(t-i*.21)]);
  }
  turn('Spine',t=>[.023*wave(t),.075*wave(t+.5),.03*wave(t)]);
  turn('Head',t=>[-.038*wave(t),.136*wave(t+.35),-.035*wave(t)]);
  for(const [side,s] of sides) {
    turn(side+'Arm',t=>[0,-s*.10,-s*((ghost ? .78 : .72)+.08*wave(t))]);
    turn(side+'ForeArm',t=>[0,-s*(.55+.10*wave(t+.5)),s*.25]);
    if(!ghost) {
      turn('Extra'+side+'Arm',t=>[0,-s*.2,-s*(1.32+.045*wave(t-.35))]);
      turn('Extra'+side+'ForeArm',t=>[0,-s*(.86+.13*wave(t-.7)),s*.12]);
    }
  }
  const blink=times.map(t=>Math.max(0,1-Math.abs(t%3-2)*9));
  const clip=new T.AnimationClip(ghost?'Hover':'Standby',15,tracks);
  return addExpressionTracks(clip,{times,channels:{eyeBlinkLeft:blink,eyeBlinkRight:blink}});
}

await mkdir('dist',{recursive:true});
for(const ghost of [true,false]) {
  const scene=new T.Scene();
  const bones=skeleton(ghost);
  scene.add(bones[0],build(bones,ghost));
  const bytes=await new GLTFExporter().parseAsync(scene,{binary:true,trs:true,animations:[idle(ghost)]});
  const name=ghost?'Ghost':'FourArms';
  await writeFile('dist/'+name+'.glb',new Uint8Array(bytes));
}
