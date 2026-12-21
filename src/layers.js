import {makeRig} from './rig.js';
import {FACE_NAMES} from './face.js';
import {bakeCharacter,loadCharacter,exportCharacter} from './retarget.js';

const $ = id=> document.getElementById(id);
const names = makeRig().map(b=>b.name).filter(n=>!n.endsWith('_End') && !n.endsWith('4'));
const count = m=>Object.values(m).filter(Boolean).length;

export function layers(view, refresh, setLoading, status) {
  let actor, mapping, faceMap, baked, pairs;
  function showPanel(layer) {
    $('layerPanel').hidden=!layer;
    $('capturePanel').hidden=layer;
    $('captureTab').ariaPressed=String(!layer);
    $('layerTab').ariaPressed=String(layer);
  }
  $('captureTab').onclick=()=>showPanel(false);
  $('layerTab').onclick=()=>showPanel(true);
  $('chooseActor').onclick=$('addActor').onclick=()=>$('character').click();
  $('mask').onchange=$('base').onchange=$('weight').onchange=refresh;
  $('weight').oninput=()=>{
    $('weightOut').value=$('weight').value+'%';
    $('weight').style.setProperty('--fill',$('weight').value+'%');
  };
  $('weight').oninput();

  function actorInfo(){
    $('actorInfo').textContent=actor
      ? 'Кости · '+count(mapping)+'   Морфы · '+count(faceMap)+'   Клипы · '+actor.animations.length
      : '65 костей · 8 каналов мимики';
  }
  function change(next,filename) {
    const old=actor;
    view?.setModel(next?.scene);
    actor=next;
    baked=null;
    $('actorTitle').textContent=filename || 'Встроенный манекен';
    $('removeActor').hidden=$('actorOptions').hidden=!actor;
    $('noActor').hidden=!!actor;
    $('base').replaceChildren(new Option('Исходная поза','-1'));
    if(actor) {
      mapping={...actor.mapping};
      faceMap={...actor.faceMap};
      actor.animations.forEach((clip,i)=>$('base').add(new Option(clip.name || 'Клип '+(i+1),i)));
      $('base').value=actor.animations.length?'0':'-1';
      $('mask').value=actor.boneNames.length?'all':'face';
    }
    actorInfo();
    old?.scene.traverse(node=>{
      node.geometry?.dispose();
      node.skeleton?.dispose();
      for(const m of [node.material].flat()) if(m) {
        for(const v of Object.values(m)) if(v?.isTexture) v.dispose();
        m.dispose();
      }
    });
    showPanel(!!actor);
    refresh();
  }
  async function load(files) {
    if($('addActor').disabled) return;
    const file=files.find(f=>/\.(glb|gltf)$/i.test(f.name));
    if(!file) return status('Выберите GLB или glTF вместе с его ресурсами.',true);
    setLoading(true);
    try {
      const loaded=await loadCharacter(file,files.filter(f=>f!==file));
      change(loaded,file.name);
      $('mode3').click();
    } catch(e) {status('Не удалось открыть персонажа. '+e.message,true)}
    finally {setLoading(false)}
  }
  $('character').onchange=e=>{
    load([...e.target.files]);
    e.target.value='';
  };
  $('removeActor').onclick=()=>change(null);

  function showMap(auto) {
    pairs=[];
    $('pairs').replaceChildren();
    $('mapError').textContent='';
    function section(title,list,targets,values,type) {
      if(!targets.length) return;
      const node=document.createElement('details');
      const heading=document.createElement('summary');
      heading.textContent=title;
      node.append(heading);
      node.open=!pairs.length;
      const template=document.createElement('select');
      for(const name of ['',...targets]) template.add(new Option(name||'—',name));
      for(const key of list) {
        const label=document.createElement('label');
        const select=template.cloneNode(true);
        select.value=values[key] || '';
        label.append(key,select);
        node.append(label);
        pairs.push({key,select,type});
      }
      $('pairs').append(node);
    }
    const body=auto?actor.mapping:mapping;
    const face=auto?actor.faceMap:faceMap;
    section('Тело', names.filter(n=>!/[123]$/.test(n)||n.startsWith('Spine')),actor.boneNames,body,'body');
    section('Пальцы', names.filter(n=>/Hand.+[123]$/.test(n)),actor.boneNames,body,'body');
    section('Мимика',FACE_NAMES,actor.morphNames,face,'face');
  }
  $('editMap').onclick=()=>{
    showMap(false);
    $('mapping').showModal();
  };
  $('autoMap').onclick=()=>showMap(true);
  $('applyMap').onclick=()=>{
    const result={body:{},face:{}};
    for(const {key,select,type} of pairs) {
      if(select.value && Object.values(result[type]).includes(select.value)){
        $('mapError').textContent='Повторная привязка к '+select.value+'. Выберите один источник.';
        return;
      }
      result[type][key]=select.value;
    }
    mapping=result.body;
    faceMap=result.face;
    $('mapping').close();
    actorInfo();
    refresh();
  };
  return {
    load,
    // The original scene stays at rest. The live preview writes exclusively
    // to the clone managed by preview(), leaving baked export data intact.
    get live() {
      if (!actor) return null;
      return {
        actor, base:actor.animations[Number($('base').value)],
        mapping,faceMap,weight:Number($('weight').value)/100,mask:$('mask').value
      };
    },
    apply(solution,options) {
      baked=null;
      if(!actor) {
        view?.setClip(solution?.clip);
        return;
      }
      const baseIndex=Number($('base').value);
      const base=actor.animations[baseIndex];
      let note=base?'Сохранятся базовый клип и новая анимация.':'Смешивание с исходной позой.';
      if(!count(faceMap)) note+=' У модели нет привязанных морфов лица.';
      if(solution) {
        try {
          baked=bakeCharacter(actor,solution,{
            baseIndex,weight:+$('weight').value/100,mask:$('mask').value,
            mapping,faceMap,travel:options.travel
          });
        } catch(e){
          note=e.message;
        }
      }
      $('layerInfo').textContent=note;
      $('layerInfo').classList.toggle('error',!!solution && !baked);
      view?.setClip(baked || base);
    },
    get ready(){return !actor || !!baked},
    get custom(){return !!actor},
    export(){return exportCharacter(actor,baked)}
  };
}
