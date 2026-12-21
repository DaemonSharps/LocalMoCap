import {makeRig} from './rig.js';
import {makeModel} from './export.js';
import {FACE_NAMES} from './face.js';
import {autoMap} from './automap.js';
import {boneView} from './bone-view.js';
import {bakeCharacter} from './retarget.js';
import {probeMotion} from './probe.js';
import {link,sources,validateProfile,optionsFor,chainBones,fromSuggestions} from './profiles.js';

const $=id=>document.getElementById(id);
const colors={selected:'#55e6bd',suggested:'#fbbf55',free:'#fc8587',off:'#8c99a7'};
const axes=['X','Y','Z'];
const controls=['invert','offset','min','max'];
const labels=['Инверсия','Смещение','Минимум','Максимум'];
const reserved=['Shoulder','ToeBase'];
const driven=name=>!reserved.some(suffix=>name.endsWith(suffix));
function angleControls() {
  if($('offset0')) return;
  axes.forEach((axis,i)=>{
    const label=document.createElement('span');
    label.textContent=axis;
    $('linkAngles').append(label);
    controls.forEach((key,j)=>{
      const input=document.createElement('input');
      input.id=key+i;
      input.type=j?'number':'checkbox';
      if(j) {input.min=-180;input.max=180;input.step='any'}
      input.title=labels[j]+' '+axis;
      input.setAttribute('aria-label',input.title);
      $('linkAngles').append(input);
    });
  });
}

function choices(select,values,empty='') {
  select.replaceChildren();
  if(empty) select.add(new Option(empty,''));
  for(const name of values) select.add(new Option(name,name));
}

function exportProfile(profile) {
  const blob=new Blob([JSON.stringify(profile,null,2)],{type:'application/json'});
  const a=document.createElement('a');
  a.download=$('actorTitle').textContent.replace(/\.[^.]+$/,'')+'.rig.json';
  a.href=URL.createObjectURL(blob);
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

export function editProfile(actor,initial,options,apply) {
  const modal=$('mapping'), log=[], bindings=new AbortController();
  const on=(id,fn,event='click')=>$(id).addEventListener(event,fn,{signal:bindings.signal});
  let draft=structuredClone(initial), source=draft.links[0]?.source || 'Hips';
  let active=draft.links[0] || null, faceOnly=false, playing=false, conflict;
  let left,right,mannequin;
  const selection=()=>draft.links.filter(l=>l.source===source);
  const info=(text='',error=false)=>{
    $('mapError').textContent=text;
    $('mapError').classList.toggle('error',error);
    $('replaceLink').hidden=!conflict;
  };
  function stop() {
    if(playing) {
      left?.play(null);
      right?.play(null);
    }
    playing=false;
    $('testMap').ariaPressed='false';
    $('testMap').querySelector('span').textContent='Проба движения';
  }

  function paint() {
    const src={}, dst=Object.fromEntries(actor.boneNames.map(n=>[n,colors.off]));
    for(const n of sources) src[n]=draft.ignored.includes(n)?colors.off:colors.free;
    for(const l of draft.links) {
      const color=l.suggested?colors.suggested:colors.selected;
      src[l.source]=color;
      for(const name of chainBones(actor,l)) dst[name]=color;
    }
    const opacity=+$('mapOpacity').value/100;
    $('mapOpacity').style.setProperty('--fill',opacity*100+'%');
    left?.update({selected:source,colors:src,opacity});
    right?.update({selected:active?.target || '',colors:dst,opacity});
  }

  function ends(target) {
    const names=[];
    actor.scene.getObjectByName(target)?.traverse(n=>{
      if(n.isBone && n.name!==target) names.push(n.name);
    });
    return names;
  }
  function render() {
    stop();
    conflict=null;
    info();
    $('mapActor').textContent=$('actorTitle').textContent+' · Связи '+draft.links.length+
      ' · Морфы '+Object.values(draft.faceMap).filter(Boolean).length;
    $('undoMap').disabled=!log.length;
    $('srcName').textContent=source;
    $('dstName').textContent=active?.target || 'Выберите кость';
    $('mapSource').value=source;
    for(const option of $('mapSource').options) {
      const n=option.value, list=draft.links.filter(l=>l.source===n);
      option.textContent=(draft.ignored.includes(n)?'– ':list.some(l=>l.suggested)?'◇ ':list.length?'✓ ':'○ ')+n+
        (list.length>1?' ×'+list.length:'');
    }
    const ignored=draft.ignored.includes(source);
    $('skipSource').textContent=ignored?'Вернуть':'Пропустить';
    $('mapTarget').value=active?.target || '';
    $('delLink').disabled=!active;
    $('addLink').disabled=!active;
    const siblings=selection(), multi=siblings.length>1 || (siblings.length && !active);
    $('linkTabs').replaceChildren();
    if(multi) for(const l of siblings) {
      const tab=document.createElement('button');
      tab.textContent=l.target;
      tab.ariaPressed=String(l===active);
      tab.onclick=()=>{active=l;render()};
      $('linkTabs').append(tab);
    }
    $('linkDetails').hidden=!active;
    const help=$('linkHelp');
    help.textContent=ignored?'Источник пропущен. Для новой связи выберите цель.':
      !active?'Нажмите на кость справа или выберите её из списка.':
      active.mode==='ik'?'Начало цепи следует за целью через повороты суставов. Для руки выберите кисть слева, плечо и кисть справа.':
      active.mode==='chain'?'Поворот делится между всеми костями до конца цепи включительно.':
      !driven(source)?'Ориентир скелета. Отдельный поворот этого сустава не измеряется.':
      active.suggested?'Предложено по расположению. Проверьте стороны и оси в пробе движения.':
      'Выберите кости слева и справа. Для второй связи нажмите «+ Ещё цель».';
    if(active) {
      const children=ends(active.target);
      $('linkMode').value=active.mode;
      $('linkMode').options[1].disabled=!children.length;
      $('linkMode').options[2].disabled=!children.length || source==='Hips';
      $('endLabel').hidden=active.mode==='direct';
      choices($('linkEnd'),children);
      $('linkEnd').value=active.end;
      $('linkWeight').value=Math.round(active.weight*10000)/100;
      $('linkDelay').value=active.delay;
      $('linkMirror').checked=active.mirror;
      $('liftLabel').hidden=active.mode==='ik' || !draft.links.some(l=>l.source==='Hips' && l.mode==='direct');
      $('linkLift').value=active.lift;
      for(const name of controls) for(let i=0;i<3;i++)
        $(name+i)[name==='invert'?'checked':'value']=active[name][i];
    }
    for(const input of $('pairs').querySelectorAll('select')) input.value=draft.faceMap[input.name];
    paint();
  }

  function select(name) {
    source=name;
    active=selection()[0] || null;
    render();
  }

  function accept(next,idx) {
    log.push({draft,source,index:draft.links.indexOf(active)});
    if(log.length>40) log.shift();
    draft=next;
    active=idx===undefined?selection()[0]:draft.links[idx];
    render();
  }
  function change(mutator,idx) {
    const next=structuredClone(draft);
    mutator(next);
    try { accept(validateProfile(actor,next),idx) }
    catch(e) {render();info(e.message,true)}
  }

  // Never silently steal a bone that another link (including a chain) uses.
  function setLink(l,replace=false) {
    let drivenBones;
    try {drivenBones=chainBones(actor,l)}
    catch(e) {render();info(e.message,true);return}
    const conflicts=draft.links.filter(other=>other!==active &&
      chainBones(actor,other).some(n=>drivenBones.includes(n)));
    if(conflicts.length && !replace) {
      render();
      conflict=l;
      info('Будут сняты связи '+conflicts.map(c=>c.source+' → '+c.target).join(', ')+'.',true);
      return;
    }
    const filtered=draft.links.filter(n=>!conflicts.includes(n));
    const i=active?filtered.indexOf(active):filtered.length;
    filtered[i]={...l,suggested:false};
    change(next=>{
      next.links=filtered;
      next.ignored=next.ignored.filter(s=>s!==source);
    },i);
  }
  function drop() {
    if(active) change(next=>next.links.splice(draft.links.indexOf(active),1));
  }
  function pick(name) {
    if(!name) return drop();
    const existing=selection().find(l=>l.target===name);
    if(existing && existing!==active) {active=existing;render();return}
    setLink(active?.target===name?active:link(source,name));
  }

  function adjust() {
    if(!active) return;
    const l=structuredClone(active);
    l.weight=$('linkWeight').valueAsNumber/100;
    l.delay=$('linkDelay').valueAsNumber;
    l.mirror=$('linkMirror').checked;
    for(const key of controls) l[key]=axes.map((_,i)=>$(key+i)[key==='invert'?'checked':'valueAsNumber']);
    l.mode=$('linkMode').value;
    l.lift=l.mode==='ik'?0:$('linkLift').valueAsNumber;
    if(l.mode==='direct') l.end='';
    else if(!l.end) {
      const children=ends(l.target);
      const next=actor.scene.getObjectByName(children[0]);
      const tip=next?.children.find(n=>n.isBone);
      l.end=l.mode==='ik' && tip?tip.name:children[0];
    } else l.end=$('linkEnd').value;
    setLink(l);
  }

  function showFace(value) {
    faceOnly=value;
    $('mapContent').hidden=faceOnly;
    $('faceSettings').hidden=!faceOnly;
    for(const id of ['alphaLabel','resetMap','testMap']) $(id).hidden=faceOnly;
    modal.querySelector('.mapLegend').hidden=faceOnly;
    $('mapFace').ariaPressed=String(faceOnly);
    $('mapBody').ariaPressed=String(!faceOnly);
    render();
  }
  function test() {
    if(playing) {stop();info();return}
    try {
      const motion=probeMotion();
      const clip=bakeCharacter(actor,motion,{...options,...optionsFor(draft)});
      left.play(motion.clip);
      right.play(clip);
      playing=true;
      $('testMap').ariaPressed='true';
      $('testMap').querySelector('span').textContent='Остановить';
      info('Демонстрация с текущим слоем и весом.');
    } catch(e) {
      left?.play(null);
      right?.play(null);
      info(e.message,true);
    }
  }

  angleControls();
  choices($('mapSource'),sources);
  choices($('mapTarget'),actor.boneNames,'Выберите цель');
  $('mapBody').disabled=!actor.boneNames.length;
  $('mapFace').disabled=!actor.morphNames.length;
  $('pairs').replaceChildren();
  if(actor.morphNames.length) {
    const template=document.createElement('select');
    choices(template,actor.morphNames,'—');
    for(const name of FACE_NAMES) {
      const label=document.createElement('label');
      const select=template.cloneNode(true);
      select.name=name;
      label.append(name,select);
      $('pairs').append(label);
    }
  }
  on('pairs',e=>change(next=>{next.faceMap[e.target.name]=e.target.value},draft.links.indexOf(active)),'change');
  on('mapSource',e=>select(e.target.value),'change');
  on('mapTarget',e=>pick(e.target.value),'change');
  on('linkDetails',adjust,'change');
  on('mapOpacity',paint,'input');
  on('addLink',()=>{active=null;render()});
  on('delLink',drop);
  on('replaceLink',()=>{if(conflict) setLink(conflict,true)});
  on('resetLink',()=>setLink(link(source,active.target)));
  on('skipSource',()=>change(next=>{
    const i=next.ignored.indexOf(source);
    if(i===-1) {
      next.ignored.push(source);
      next.links=next.links.filter(l=>l.source!==source);
    } else next.ignored.splice(i,1);
  }));
  on('undoMap',()=>{
    const old=log.pop();
    if(!old) return;
    draft=old.draft;
    source=old.source;
    active=draft.links[old.index];
    render();
  });
  on('autoMap',()=>accept(fromSuggestions(actor,autoMap(actor))));
  on('mapBody',()=>showFace(false));
  on('mapFace',()=>showFace(true));
  on('importMap',()=>$('mapFile').click());
  on('mapFile',async e=>{
    const file=e.target.files[0];
    e.target.value='';
    if(!file) return;
    try {
      if(file.size>2e6) throw new Error('Файл профиля больше 2 МБ.');
      const text=await file.text();
      if(bindings.signal.aborted) return;
      const next=validateProfile(actor,JSON.parse(text));
      accept(next);
      select(next.links[0]?.source || 'Hips');
      info('Профиль загружен. Проверьте и примените его.');
    } catch(err) {
      if(!bindings.signal.aborted) info(err instanceof SyntaxError?'Не удалось прочитать JSON.':err.message,true);
    }
  },'change');
  on('saveMap',()=>exportProfile(draft));
  on('resetMap',()=>{left?.reset();right?.reset()});
  on('testMap',test);
  on('applyMap',()=>{
    if(conflict) {info('Сначала подтвердите переназначение или выберите другую кость.',true);return}
    try {
      const valid=validateProfile(actor,draft);
      for(const l of valid.links) l.suggested=false;
      apply(valid);
      modal.close();
    } catch(e) {info(e.message,true)}
  });
  on('closeMap',()=>modal.close());
  on('mapping',()=>{
    bindings.abort();
    left?.dispose();
    right?.dispose();
    mannequin?.traverse(n=>{n.geometry?.dispose();n.skeleton?.dispose();n.material?.dispose()});
    $('pairs').replaceChildren();
    $('linkTabs').replaceChildren();
  },'close');
  modal.showModal();
  showFace(!actor.boneNames.length);
  if(actor.boneNames.length) {
    mannequin=makeModel(makeRig());
    left=boneView($('srcView'),mannequin,name=>{
      const n=name.replace(/4$/,'3').replace('HeadTop_End','Head').replace('Toe_End','ToeBase');
      if(sources.includes(n)) select(n);
    });
    right=boneView($('dstView'),actor.scene,pick);
    paint();
  }
}
