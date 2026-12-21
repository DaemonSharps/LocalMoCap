import { FACE_NAMES } from './face.js';

// The performer faces the viewer, so the performer's left appears on the right.
const label = {
  browDown:'Опускание брови', browInnerUp:'Подъём бровей у переносицы',
  browOuterUp:'Подъём края брови', cheekPuff:'Надувание щёк',
  cheekSquint:'Подъём щеки', eyeBlink:'Моргание', eyeLookDown:'Взгляд вниз',
  eyeLookIn:'Взгляд к носу', eyeLookOut:'Взгляд в сторону', eyeLookUp:'Взгляд вверх',
  eyeSquint:'Прищур', eyeWide:'Раскрытие глаза', jawForward:'Челюсть вперёд',
  jawLeft:'Челюсть влево', jawOpen:'Открытие рта', jawRight:'Челюсть вправо',
  mouthClose:'Смыкание губ', mouthDimple:'Ямочка у рта',
  mouthFrown:'Уголок губ вниз', mouthFunnel:'Губы в форме «О»',
  mouthLeft:'Губы влево', mouthLowerDown:'Нижняя губа вниз',
  mouthPress:'Сжатие губ', mouthPucker:'Губы трубочкой', mouthRight:'Губы вправо',
  mouthRollLower:'Подворот нижней губы', mouthRollUpper:'Подворот верхней губы',
  mouthShrugLower:'Подъём нижней губы', mouthShrugUpper:'Подъём верхней губы',
  mouthSmile:'Уголок губ вверх', mouthStretch:'Растягивание губ',
  mouthUpperUp:'Верхняя губа вверх', noseSneer:'Подъём крыла носа'
};
export function faceChannelLabel(key) {
  if (label[key]) return label[key];
  return label[key.replace(/Left$|Right$/,'')] + (key.endsWith('Left')?' · Л':' · П');
}
const main = [
  ['eyeBlinkLeft','Моргание Л'], ['eyeBlinkRight','Моргание П'],
  ['mouthSmileLeft','Уголок губ Л ↑'], ['mouthSmileRight','Уголок губ П ↑'],
  ['jawOpen','Открытие рта'], ['browInnerUp','Подъём бровей']
];
const limit = n=>Math.min(1,Math.max(0,n));

// Convert all coefficients into bounded screen-space controls. The renderer
// never needs a GPU context and can share the camera or timeline sample.
export function facePose(sample) {
  const values={};
  for (const key of FACE_NAMES) {
    const n=sample?.[key];
    values[key]=Number.isFinite(n) ? limit(n) : 0;
  }
  const f=values;
  const jawX=15*(f.jawLeft-f.jawRight);
  const jawY=24*f.jawOpen+5*f.jawForward;
  const round=limit(f.mouthPucker+.7*f.mouthFunnel);
  const mouthX=jawX*.7+12*(f.mouthLeft-f.mouthRight);
  const mouthY=207+jawY*.36-5*(f.mouthShrugLower+f.mouthShrugUpper)+3*f.mouthRollLower;
  const gap=(40*f.jawOpen+12*f.mouthFunnel)*(1-f.mouthClose);
  const halves=['Right','Left'].map((side,i)=>{
    const v=name=>f[name+side];
    const squint=v('eyeSquint')+.36*v('cheekSquint');
    const blink=limit(1.13*v('eyeBlink'));
    const open=(1-blink)*Math.max(.16,1+.54*v('eyeWide')-.74*squint);
    return {
      sign:i===0?-1:1, open, blink, squint,
      gazeX:13*(v('eyeLookOut')-v('eyeLookIn')),
      gazeY:9*(v('eyeLookDown')-v('eyeLookUp')),
      browInner:103-14*f.browInnerUp+11*v('browDown'),
      browOuter:103-18*v('browOuterUp')+6*v('browDown'),
      cheek:v('cheekSquint'), nose:v('noseSneer'),
      width:37-23*round+12*v('mouthStretch')+6*v('mouthDimple')+6*v('mouthSmile'),
      corner:2+11*v('mouthFrown')-21*v('mouthSmile')-4*v('mouthDimple'),
      upper:6*v('mouthUpperUp')+4*f.mouthShrugUpper-3*f.mouthRollUpper,
      lower:8*v('mouthLowerDown')-4*f.mouthShrugLower-3*f.mouthRollLower,
      press:v('mouthPress')
    };
  });
  return {values,jawX,jawY,mouthX,mouthY,round,gap,halves};
}

function drawHead(ctx,w,h,pose) {
  const {jawX,jawY,mouthX,mouthY,round,gap,halves,values:f}=pose;
  const ice='#e6f4f9', ink='#122839', jade='#63f7d0', slate='#4a697f';
  const scale=Math.min(w/336,h/318);
  ctx.save();
  ctx.clearRect(0,0,w,h);
  ctx.translate(w/2,h-318*scale);
  ctx.scale(scale,scale);
  ctx.lineJoin=ctx.lineCap='round';
  function gradient(x,y,u,v,...colors) {
    const g=ctx.createLinearGradient(x,y,u,v);
    colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c));
    return g;
  }
  function paint(path,fill,stroke,width=1) {
    const shape=new Path2D(path);
    if(fill) {ctx.fillStyle=fill;ctx.fill(shape)}
    if(stroke) {ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke(shape)}
    return shape;
  }
  function oval(x,y,rx,ry,c) {
    ctx.beginPath();
    ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    ctx.fillStyle=c;
    ctx.fill();
  }
  const titanium=gradient(-108,0,108,0,'#52758e','#add0de','#d4e4ed','#9eb7ca','#3e5e76');
  const suit=gradient(-90,240,100,330,'#7292ac','#2d4d65','#132939');
  // Collar, neck and segmented ear housings.
  paint('M-159 327 Q-150 293 -99 285 L-50 269 H50 L99 285 Q150 293 159 327',suit,ink,3);
  paint('M-82 282 Q0 248 82 282 L57 318 H-57Z',ink,'#416177',3);
  paint('M-66 288 Q0 318 66 288',null,jade,5);
  paint('M-47 214 L-48 279 Q0 311 48 279 L47 214',suit,ink,4);
  for(const s of [-1,1]) {
    ctx.save();ctx.scale(s,1);
    paint('M80 139 L108 112 Q124 117 124 144 L124 162 Q124 190 96 190Z',titanium,ink,4);
    paint('M114 126 Q120 131 118 159 L114 176',null,ink,8);
    paint('M116 134 L116 156',null,jade,3);
    paint('M46 276 Q52 265 71 269 L100 282 L88 312 L59 316 Z',titanium,ink,2);
    paint('M66 281 L78 287 M63 288 L75 294',null,slate,3);
    ctx.restore();
  }

  const chin=263+jawY;
  const cheek=99+9*f.cheekPuff;
  const shell=paint(`M0 10 Q109 8 109 118 L${cheek} 171 Q${cheek-4} 211 ${jawX+61} ${chin-30}
    Q${jawX} ${chin+34} ${jawX-61} ${chin-30} Q${-cheek+4} 211 ${-cheek} 171 L-109 118 Q-109 8 0 10`,titanium,ink,4);
  ctx.save();
  ctx.clip(shell);
  const skin=ctx.createRadialGradient(-23,105,4,0,143,142);
  skin.addColorStop(0,'#fff');skin.addColorStop(.57,'#dbeaf2');skin.addColorStop(1,'#83a3b8');
  paint(`M0 44 Q76 44 95 107 L${cheek-8} 170 Q81 217 ${jawX+25} ${chin-11}
    Q${jawX} ${chin} ${jawX-25} ${chin-11} Q-81 217 ${8-cheek} 170 L-95 107 Q-76 44 0 44`,skin);
  // Brushed crown with a recessed centre strip.
  paint('M-110 133 Q-89 51 0 70 Q89 51 110 133 L130 0 H-130 Z',suit);
  paint('M-110 100 Q-76 47 -16 61 L0 64 L16 61 Q76 47 110 100 L112 5 H-112 Z',titanium);
  paint('M-30 4 L-19 42 L0 52 L19 42 L30 4',suit);
  paint('M-14 35 L0 42 L14 35',null,jade,4);
  paint('M-86 73 Q-64 45 -33 46 M86 73 Q64 45 33 46',null,ice,2);

  for(const half of halves) {
    const {sign,open,blink,squint,gazeX,gazeY,browInner,browOuter,nose}=half;
    ctx.save();ctx.scale(sign,1);
    // The lid path clips the entire eyeball including the pupil and reflections.
    const ey=136+6*blink-4*squint;
    const top=ey-23*open, base=ey+19*open;
    const eye=`M15 ${ey+1} C25 ${top} 58 ${top} 73 ${ey-3} C62 ${base} 30 ${base} 15 ${ey+1}Z`;
    const edge=paint(eye,gradient(0,top,0,base+1,'#96b7cf','#fff','#f6fcff'));
    ctx.save();ctx.clip(edge);
    const x=43+gazeX,y=ey+gazeY-2;
    oval(x,y,15,16,ink);
    oval(x,y,12,13,gradient(0,y-12,0,y+12,'#075361','#17bda6','#8cffdf'));
    oval(x,y,7.8,9,ink);
    oval(x-4*sign,y-5,3.8,3.8,'#fff');
    oval(x+5*sign,y+4,1.6,1.6,ice);
    ctx.restore();
    paint(`M15 ${ey+1} C25 ${top} 58 ${top} 73 ${ey-3}`,null,ink,4.7);
    paint(`M21 ${ey+5} Q43 ${base+8} 66 ${ey+4}`,null,'#5b839955',1.8);
    paint(`M16 ${browInner} Q43 ${browOuter-17} 75 ${browOuter} Q44 ${browOuter-3} 19 ${browInner+9}Z`,ink,ink,2);
    paint(`M26 ${browInner+2} Q41 ${browOuter-7} 55 ${browOuter-4}`,null,slate,1.7);
    const cheekY=169-half.cheek*10;
    oval(63,cheekY,17+f.cheekPuff*4,5+f.cheekPuff*3,'#58aab743');
    paint(`M55 ${cheekY} l5 -2 m4 2 l5 -2`,null,'#5d97a6',2);
    paint(`M6 139 Q7 159 16 ${171-nose*9} L6 178`, '#8eafbe66');
    paint(`M4 178 Q11 ${172-nose*9} 15 ${175-nose*8}`, null,slate,2.4);
    paint('M91 109 L88 129 M87 135 L86 141',null,'#6e94ae',2.4);
    ctx.restore();
  }
  // Individually driven lip corners, upper lip, lower lip and jaw.
  ctx.translate(mouthX,mouthY);
  const [l,r]=halves;
  const halfGap=gap*.5;
  const lift=side=>-(halfGap+side.upper)*(1-.8*side.press);
  const drop=side=>(halfGap+side.lower)*(1-.8*side.press);
  const upper=`M${-l.width} ${l.corner} C${-l.width*.55} ${lift(l)} ${r.width*.55} ${lift(r)} ${r.width} ${r.corner}`;
  const lips=upper+` C${r.width*.55} ${drop(r)+4} ${-l.width*.55} ${drop(l)+4} ${-l.width} ${l.corner}Z`;
  const aperture=paint(lips,ink,slate,4+4*round);
  ctx.save();ctx.clip(aperture);
  paint(`M-38 ${lift(l)-6} L38 ${lift(r)-6} L31 ${lift(r)+6} Q0 ${-halfGap+13} -31 ${lift(l)+6}Z`,ice);
  oval(0,halfGap+4,21,10,'#4e8d9f');
  ctx.restore();
  paint(upper,null,ink,3);
  ctx.restore();ctx.restore();
}

const styles = `
.lm-face {
  position:absolute; inset:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto;
  container:facial / size; overflow:hidden; background:radial-gradient(ellipse at 50% 40%,#2b4654,#192431 58%,#131a23)
}
.lm-face-top {display:flex;align-items:center;justify-content:space-between;padding:11px 15px;gap:7px}
.lm-face-status {font-size:13px;color:#dcfff5;display:flex;align-items:center;gap:8px}
.lm-face-status::before {content:'';width:7px;height:7px;background:#60e9c3;border-radius:50%;box-shadow:0 0 0 4px #60e9c31a}
.lm-face.is-off .lm-face-status {color:#ced9e1}
.lm-face.is-off .lm-face-status::before {background:#9eafbf;box-shadow:none}
.lm-face-top button {height:31px;padding-inline:11px;font-size:12px;border-radius:7px;background:#25323f;color:#e3edf6}
.lm-face-top button[aria-expanded=true] {background:#22433f;color:#60e9c3}
.lm-face-top button::after{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.lm-face-top button[aria-expanded=true]::after{transform:translateY(2px) rotate(225deg)}
.lm-face-art {position:relative;min-height:0;background:radial-gradient(#8ebcdc27 .8px,transparent 1px) 50% 50%/16px 16px}
.lm-face-art canvas {position:absolute;inset:0;width:100%;height:100%;display:block}
.lm-face.is-off canvas {filter:brightness(.75) saturate(.55)}
.lm-face-main {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 24px;padding:13px 18px 17px;border-top:1px solid #364553;background:#121b25dd}
.lm-face-metric {display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:5px;align-items:center;position:relative;padding-bottom:7px;font:13px/1.3 "Segoe UI",Arial,sans-serif;color:#d4e4ed}
.lm-face-metric>span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.lm-face-metric>span small{display:block;color:#9eb0c4;line-height:1.55;font-size:12px}
.lm-face-metric>output {color:#6eeecb;font:13px/1 Consolas,monospace}
.lm-face.is-off output {color:#91a4b9}
.lm-face-meter {position:absolute;left:0;right:0;bottom:0;background:#334553;border-radius:3px;height:3px;overflow:hidden}
.lm-face-meter::before {content:'';display:block;height:100%;background:#60e9c3;transform-origin:left;transform:scaleX(var(--amount,0))}
.lm-face-all {grid-row:2/4;display:grid;grid-template-rows:auto minmax(0,1fr);gap:10px;padding:4px 15px 14px;min-height:0;background:#16202b}
.lm-face-all input {width:100%;border:1px solid #425565;border-radius:7px;padding:9px 10px;background:#0e151d;color:#eef6fa;font:13px "Segoe UI",Arial,sans-serif}
.lm-face-all input::placeholder {color:#a7bacb}
.lm-face-list {overflow:auto;overscroll-behavior:contain;display:grid;align-content:start;scrollbar-color:#506674 transparent;scrollbar-width:thin;padding:5px 8px 10px 2px;gap:14px}
.lm-face-list p {font-size:13px}
@container facial (max-width:385px) {
  .lm-face-top{padding-inline:10px}.lm-face-status{font-size:12px;gap:6px}
  .lm-face-top button{padding-inline:8px;font-size:11px}
  .lm-face-main{column-gap:13px;padding-inline:10px}
  .lm-face-main .lm-face-metric,.lm-face-main output{font-size:11px;column-gap:2px}
  .lm-face-all{padding-inline:10px}.lm-face-list .lm-face-metric{font-size:12px}
}
@container facial (max-height:405px) {
  .lm-face-top{padding-block:6px}.lm-face-main{padding-block:8px;row-gap:6px}
  .lm-face-metric{padding-bottom:5px}.lm-face-meter{height:2px}
}
@container facial (min-height:620px) {
  .lm-face-main{padding:21px 16px 26px;row-gap:18px}
  .lm-face-top{padding-block:18px}
}
`;

export function faceDemo(container) {
  const panel=document.createElement('div');
  panel.className='lm-face is-off';
  panel.innerHTML=`
    <style>${styles}</style>
    <div class="lm-face-top">
      <span class="lm-face-status" role="status">Лицо не найдено</span>
      <button type="button" aria-expanded="false">Все каналы · ${FACE_NAMES.length}</button>
    </div>
    <div class="lm-face-art"><canvas role="img" aria-label="Движения глаз, бровей, губ и челюсти"></canvas></div>
    <div class="lm-face-main" aria-label="Основные показатели мимики"></div>
    <div class="lm-face-all" hidden>
      <input type="search" aria-label="Найти канал мимики" placeholder="Поиск по названию или коду">
      <div class="lm-face-list" tabindex="0" aria-label="Все коэффициенты мимики">
        <p hidden>Совпадений нет</p>
      </div>
    </div>`;
  container.append(panel);
  const el=selector=>panel.querySelector(selector);
  const canvas=el('canvas'), ctx=canvas.getContext('2d');
  const status=el('.lm-face-status'), toggle=el('button');
  const primary=el('.lm-face-main'), art=el('.lm-face-art');
  const all=el('.lm-face-all'), search=el('input'), list=el('.lm-face-list');
  function metric(parent,key,caption) {
    const row=document.createElement('div');
    row.className='lm-face-metric';
    row.title=faceChannelLabel(key)+' · '+key;
    row.innerHTML=`<span>${caption}${parent===list?'<small>'+key+'</small>':''}</span>
      <output aria-live="off">—</output><div class="lm-face-meter"></div>`;
    parent.append(row);
    const value=row.querySelector('output');
    const meter=row.querySelector('.lm-face-meter');
    return {row,key,render(amount,found){
      const next=found ? Math.round(amount*100)+'%' : '—';
      if(value.textContent===next) return;
      value.textContent=next;
      meter.style.setProperty('--amount',found?amount:0);
    }};
  }
  const quick=main.map(([key,caption])=>metric(primary,key,caption));
  const rows=FACE_NAMES.map(key=>metric(list,key,faceChannelLabel(key)));
  let found=false, pose=facePose(null), disposed=false;
  function paint() {
    if(disposed || !all.hidden || !ctx || container.hidden) return;
    const rect=art.getBoundingClientRect();
    const dpr=Math.min(2,window.devicePixelRatio || 1);
    const w=Math.round(rect.width*dpr), h=Math.round(rect.height*dpr);
    if(!w || !h) return;
    if(canvas.width!==w || canvas.height!==h) {
      canvas.width=w; canvas.height=h;
    }
    drawHead(ctx,w,h,pose);
  }
  function refresh() {
    if(disposed || container.hidden) return;
    for(const entry of all.hidden?quick:rows) {
      if(!entry.row.hidden) entry.render(pose.values[entry.key],found);
    }
    paint();
  }
  function expand(show) {
    all.hidden=!show;
    primary.hidden=art.hidden=show;
    toggle.setAttribute('aria-expanded',String(show));
    toggle.textContent=show?'К лицу':'Все каналы · '+FACE_NAMES.length;
    refresh();
    (show?search:toggle).focus({preventScroll:true});
  }
  toggle.onclick=()=>expand(all.hidden);
  function normalize(s) {return s.trim().toLowerCase().replaceAll('ё','е')}
  search.oninput=()=>{
    const q=normalize(search.value);
    let count=0;
    for(const {row} of rows) {
      row.hidden=!normalize(row.title).includes(q);
      if(!row.hidden) count++;
    }
    el('p').hidden=!!count;
    list.scrollTop=0;
    refresh();
  };
  panel.onkeydown=e=>{
    if(!all.hidden && e.key==='Escape') {
      e.preventDefault();
      expand(false);
    }
    if(e.target===search) e.stopPropagation();
  };
  const observer=new ResizeObserver(paint);
  observer.observe(art);
  paint();
  return {
    update(face) {
      if(disposed) return;
      const active=!!face && FACE_NAMES.some(key=>Number.isFinite(face[key]));
      if(found!==active) {
        found=active;
        status.textContent=found?'Лицо в кадре':'Лицо не найдено';
        panel.classList.toggle('is-off',!found);
      }
      pose=facePose(face);
      refresh();
    },
    dispose() {
      disposed=true;
      observer.disconnect();
      panel.remove();
    }
  };
}
