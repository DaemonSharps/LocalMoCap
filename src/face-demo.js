import { FACE_NAMES, facePose } from './face.js';
import {eyeLine} from './face-mesh.js';
export {facePose};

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
  ['mouthSmileLeft','Уголок губ Л ↑',['mouthFrownLeft','Уголок губ Л ↓']],
  ['mouthSmileRight','Уголок губ П ↑',['mouthFrownRight','Уголок губ П ↓']],
  ['jawOpen','Открытие рта'],
  ['browInnerUp','Подъём бровей',['browDownLeft','Бровь Л ↓'],['browDownRight','Бровь П ↓']]
];
// Only the idle face monitor uses these blends. They never enter tracking,
// neutral calibration, recorded frames or exports.
const both=channels=>Object.fromEntries(Object.entries(channels)
  .flatMap(([key,value])=>['Left','Right'].map(side=>[key+side,value])));
export const examples=[
  ['Покой',{}],
  ['Злость',both({browDown:.76,eyeSquint:.39,noseSneer:.36,mouthPress:.73,mouthFrown:.14})],
  ['Грусть',{browInnerUp:.68,mouthShrugLower:.33,...both({mouthFrown:.62,eyeLookDown:.32,eyeSquint:.12})}],
  ['Улыбка',{jawOpen:.28,...both({mouthSmile:.74,cheekSquint:.55,eyeSquint:.22})}],
  ['Удивление',{browInnerUp:.69,jawOpen:.63,mouthFunnel:.51,...both({eyeWide:.7,browOuterUp:.67})}]
];
function drawHead(ctx,w,h,pose,roll) {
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
    paint('M46 276 Q52 265 71 269 L100 282 L88 312 L59 316 Z',titanium,ink,2);
    paint('M66 281 L78 287 M63 288 L75 294',null,slate,3);
    ctx.restore();
  }
  ctx.translate(0,148);
  ctx.rotate(roll);
  ctx.translate(0,-148);
  for(const s of [-1,1]) {
    ctx.save();ctx.scale(s,1);
    paint('M80 139 L108 112 Q124 117 124 144 L124 162 Q124 190 96 190Z',titanium,ink,4);
    paint('M114 126 Q120 131 118 159 L114 176',null,ink,8);
    paint('M116 134 L116 156',null,jade,3);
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
    const {sign,open,blink,squint,gazeX,gazeY,browInner,browOuter,browStart,browCurve,nose,pull,arch,slant}=half;
    ctx.save();ctx.scale(sign,1);
    // Tilt both corners of the eyelid. The two curves meet exactly at full
    // blink, even with a raised cheek or a steep inner brow.
    const ey=136+6*blink-3*squint;
    const inner=ey+1+8*slant, outer=ey-2-8*slant;
    const mid=ey+4*blink+4*arch-5*half.cheek;
    const top=mid-open*(23-5*pull), base=mid+open*(19-7*squint);
    const lid=`M15 ${inner} C29 ${top+6*slant} 59 ${top-6*slant} 73 ${outer}`;
    const eye=lid+` C59 ${base-6*slant} 29 ${base+6*slant} 15 ${inner}Z`;
    const edge=paint(eye,gradient(0,top,0,base+1,'#96b7cf','#fff','#f6fcff'));
    ctx.save();ctx.clip(edge);
    const x=43+gazeX,y=134+gazeY;
    oval(x,y,15,16,ink);
    oval(x,y,12,13,gradient(0,y-12,0,y+12,'#075361','#17bda6','#8cffdf'));
    oval(x,y,7.8,9,ink);
    oval(x-4*sign,y-5,3.8,3.8,'#fff');
    oval(x+5*sign,y+4,1.6,1.6,ice);
    ctx.restore();
    paint(lid,null,ink,4.7+pull);
    paint(`M21 ${inner+5} Q43 ${base+9+4*arch} 68 ${outer+6}`,null,'#5b839966',1.8);
    const crown=(browInner+browOuter)/2-browCurve;
    const brow=paint(`M${browStart} ${browInner} Q43 ${crown} 75 ${browOuter}
      Q44 ${crown+12} ${browStart+2} ${browInner+9+2*pull}Z`,ink,ink,2);
    // Follow the same quadratic for the subtle inlay on the brow.
    ctx.save();
    ctx.clip(brow);
    ctx.globalAlpha=.72;
    paint(`M${browStart+3} ${browInner+3} Q43 ${crown+4} 68 ${browOuter+1}`,null,slate,1.4);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha=.62*pull;
    paint(`M5 111 Q6 102 ${8+4*pull} 98`,null,slate,1.8);
    ctx.globalAlpha=.5*arch;
    paint(`M11 77 Q26 72 44 82`,null,slate,1.6);
    ctx.restore();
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
  const press=(l.press+r.press)*.5;
  const frown=(l.frown+r.frown)*.5;
  // Share the centreline between lips so a closed mouth can curve, pull
  // sideways and compress without a permanent gap or a sliver of teeth.
  function lip(side) {
    const centre=2-5*side.frown+4*side.smile-2*side.press;
    const space=1-.86*side.press;
    const up=Math.max(0,gap*.47+side.upper*(1-f.mouthClose))*space;
    const down=Math.max(0,gap*.53+side.lower*(1-f.mouthClose))*space;
    return {top:centre-up,base:centre+down};
  }
  const a=lip(l), b=lip(r);
  const x=l.width*.54, u=r.width*.54;
  const upper=`M${-l.width} ${l.corner} C${-x} ${a.top} ${u} ${b.top} ${r.width} ${r.corner}`;
  const lips=upper+` C${u} ${b.base} ${-x} ${a.base} ${-l.width} ${l.corner}Z`;
  const aperture=paint(lips,ink,slate,4+4*round);
  ctx.save();ctx.clip(aperture);
  paint(`M${-l.width} ${a.top-9} L${r.width} ${b.top-9} L${u} ${b.top+7} Q0 ${(a.top+b.top)/2+12} ${-x} ${a.top+7}Z`,ice);
  oval(0,(a.base+b.base)/2+4,21,10,'#4e8d9f');
  ctx.restore();
  paint(upper,null,ink,3.8+2.2*press);
  // A tense mouth has short folds at the corners. The lower lip lifts
  // against the chin as the corners fall, independently of jaw opening.
  ctx.save();
  ctx.globalAlpha=.6*Math.min(1,press+frown+f.mouthShrugLower);
  const lower=(a.base+b.base)*.38+(l.corner+r.corner)*.12+14;
  paint(`M-13 ${lower} Q0 ${lower+5-6*frown} 13 ${lower}`,null,slate,2.4);
  for(const side of halves) {
    ctx.globalAlpha=.65*Math.min(1,side.press+side.frown*.5);
    const x=side.width*side.sign, y=side.corner;
    paint(`M${x} ${y-3} q${5*side.sign} 3 ${3*side.sign} 8`,null,slate,2);
  }
  ctx.restore();
  ctx.restore();ctx.restore();
}

const styles = `
.lm-face {
  position:absolute; inset:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto auto;
  container:facial / size; overflow:hidden; background:radial-gradient(ellipse at 50% 40%,#2b4654,#192431 58%,#131a23)
}
.lm-face-top {display:flex;align-items:center;justify-content:space-between;padding:11px 15px;gap:7px}
.lm-face-status {font-size:13px;color:#dcfff5;display:flex;align-items:center;gap:8px}
.lm-face-count {color:#9edbff;font-size:12px;margin-right:auto}
.lm-examples {display:flex;flex-wrap:wrap;justify-content:center;gap:6px;padding:12px 9px;border-top:1px solid #364553;background:#121b25dd}
.lm-examples button {height:29px;font-size:12px;padding:0 9px;border-radius:7px}
.lm-examples button[aria-pressed=true] {color:var(--accent);border-color:#3f8474;background:#22433f}
.lm-face.is-example .lm-face-status::before {background:#9edbff;box-shadow:0 0 0 4px #9edbff1a}
.lm-face.is-example #neutral {display:none}
.lm-face-tune {grid-row:4;display:flex;gap:18px;align-items:center;padding:10px 16px;border-top:1px solid #364553;background:#151e28}
.lm-face-tune label {flex:1;min-width:0;margin:0;gap:10px;font-size:13px}
.lm-face-tune input[type=range] {flex:1}
.lm-face-tune output {min-width:4ch;color:var(--accent)}
.lm-face-tune button {font-size:12px;padding:0 10px;height:30px}
.lm-face-tune button[aria-pressed=true] {color:var(--accent);background:#22433f}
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
@container facial (max-width:420px) {
  .lm-face-top{flex-wrap:wrap}.lm-face-count{font-size:11px}
  .lm-face-tune{padding:7px 10px;gap:10px}.lm-face-tune label{font-size:12px;gap:7px}
  .lm-face-tune button{padding-inline:7px;font-size:11px}
  .lm-face-top{padding-inline:10px}.lm-face-status{font-size:12px;gap:6px}
  .lm-face-top button{padding-inline:8px;font-size:11px}
  .lm-face-main{column-gap:13px;padding-inline:10px}
  .lm-face-main .lm-face-metric,.lm-face-main output{font-size:11px;column-gap:2px}
  .lm-face-all{padding-inline:10px}.lm-face-list .lm-face-metric{font-size:12px}
}
@container facial (max-width:330px) {
  .lm-face-status {font-size:11px}
  .lm-face:not(.is-off,.is-example) .lm-face-status {font-size:0;gap:0}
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
      <span class="lm-face-count"></span>
      <button type="button" aria-expanded="false">Все каналы · ${FACE_NAMES.length}</button>
    </div>
    <div class="lm-face-art"><canvas role="img" aria-label="Движения глаз, бровей, губ и челюсти"></canvas></div>
    <div class="lm-face-main" aria-label="Основные показатели мимики"></div>
    <div class="lm-examples" role="group" aria-label="Примеры мимики без камеры" hidden></div>
    <div class="lm-face-all" hidden>
      <input type="search" aria-label="Найти канал мимики" placeholder="Поиск по названию или коду">
      <div class="lm-face-list" tabindex="0" aria-label="Все коэффициенты мимики">
        <p hidden>Совпадений нет</p>
      </div>
    </div>
    <div class="lm-face-tune">
      <label>Сила<input id="faceGain" aria-label="Сила мимики" type="range" min="50" max="200" step="5" value="120"><output id="gainValue" for="faceGain"></output></label>
      <button id="neutral" type="button" aria-pressed="false" disabled>Задать нейтраль</button>
    </div>`;
  container.append(panel);
  const el=selector=>panel.querySelector(selector);
  const canvas=el('canvas'), ctx=canvas.getContext('2d');
  const status=el('.lm-face-status'), toggle=el('button');
  const count=el('.lm-face-count');
  const primary=el('.lm-face-main'), art=el('.lm-face-art');
  const choices=el('.lm-examples');
  const all=el('.lm-face-all'), search=el('input'), list=el('.lm-face-list');
  function metric(parent,key,caption,...alternatives) {
    const row=document.createElement('div');
    row.className='lm-face-metric';
    row.title=faceChannelLabel(key)+' · '+key;
    row.innerHTML=`<span>${caption}${parent===list?'<small>'+key+'</small>':''}</span>
      <output aria-live="off">—</output><div class="lm-face-meter"></div>`;
    parent.append(row);
    const value=row.querySelector('output');
    const meter=row.querySelector('.lm-face-meter');
    const text=row.querySelector('span');
    let active=key;
    return {row,render(values,found){
      // Avoid flickering between opposite movements on noisy samples.
      if(alternatives.length) {
        let next=key, label=caption;
        for(const [name,title] of alternatives) {
          if(values[name]>values[next] && values[name]>.04) {
            next=name;
            label=title;
          }
        }
        if(active!==next && (values[active]<.04 || values[next]>values[active]+.04)) {
          active=next;
          text.textContent=label;
          row.title=faceChannelLabel(active)+' · '+active;
        }
      }
      const amount=values[active];
      const next=found ? Math.round(amount*100)+'%' : '—';
      if(value.textContent===next) return;
      value.textContent=next;
      meter.style.setProperty('--amount',found?amount:0);
    }};
  }
  const quick=main.map(item=>metric(primary,...item));
  const rows=FACE_NAMES.map(key=>metric(list,key,faceChannelLabel(key)));
  let found=false, pose=facePose(null), disposed=false, roll=0;
  let gain=0, selected=0, animation;
  function showExample(animate=false) {
    cancelAnimationFrame(animation);
    const [name,values]=examples[selected];
    status.textContent='Пример · '+name;
    count.textContent='';
    roll=0;
    [...choices.children].forEach((button,i)=>button.ariaPressed=String(i===selected));
    const from=pose.values;
    const to=facePose(Object.fromEntries(Object.entries(values).map(([key,v])=>[key,v*gain])));
    const start=performance.now();
    const duration=animate && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 260 : 0;
    function transition(now) {
      if(now-start>=duration) pose=to;
      else {
        const t=Math.max(0,(now-start)/duration), s=t*t*(3-2*t);
        const blend={};
        for(const key of FACE_NAMES) blend[key]=from[key]+(to.values[key]-from[key])*s;
        pose=facePose(blend);
        animation=requestAnimationFrame(transition);
      }
      refresh();
    }
    transition(start);
  }
  examples.forEach(([name],i)=>{
    const button=document.createElement('button');
    button.type='button';
    button.textContent=name;
    button.onclick=()=>{selected=i;showExample(true)};
    choices.append(button);
  });
  function paint() {
    if(disposed || !all.hidden || !ctx || container.hidden) return;
    const rect=art.getBoundingClientRect();
    const dpr=Math.min(2,window.devicePixelRatio || 1);
    const w=Math.round(rect.width*dpr), h=Math.round(rect.height*dpr);
    if(!w || !h) return;
    if(canvas.width!==w || canvas.height!==h) {
      canvas.width=w; canvas.height=h;
    }
    drawHead(ctx,w,h,pose,roll);
  }
  function refresh() {
    if(disposed || container.hidden) return;
    for(const entry of all.hidden?quick:rows) {
      if(!entry.row.hidden) entry.render(pose.values,found || gain>0);
    }
    paint();
  }
  function expand(show) {
    all.hidden=!show;
    primary.hidden=show || gain>0;
    choices.hidden=show || !gain;
    art.hidden=show;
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
    examples(strength) {
      if(strength===gain) return;
      gain=strength;
      panel.classList.toggle('is-example',gain>0);
      panel.classList.toggle('is-off',!gain);
      choices.hidden=!all.hidden || !gain;
      primary.hidden=!all.hidden || gain>0;
      found=false;
      if(gain) showExample();
      else {
        cancelAnimationFrame(animation);
        status.textContent='Лицо не найдено';
        pose=facePose(null);
        refresh();
      }
    },
    update(face,xy,filteredRoll,detected=!!face) {
      if(disposed) return;
      if(gain) return refresh();
      const active=!!face && FACE_NAMES.some(key=>Number.isFinite(face[key]));
      const text=active && xy ? xy.length/2+' точек' : '';
      roll=active ? filteredRoll ?? Math.max(-.55,Math.min(.55,eyeLine(xy)?.roll??0)) : 0;
      if(count.textContent!==text) count.textContent=text;
      found=active && detected;
      const state=found?'Лицо в кадре':active?'Удержание позы':'Лицо не найдено';
      if(status.textContent!==state) status.textContent=state;
      panel.classList.toggle('is-off',!active);
      pose=facePose(face);
      refresh();
    },
    dispose() {
      disposed=true;
      cancelAnimationFrame(animation);
      observer.disconnect();
      panel.remove();
    }
  };
}
