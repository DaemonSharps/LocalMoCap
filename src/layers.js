import {autoMap} from './automap.js';
import {editProfile} from './editor.js';
import {fromSuggestions,optionsFor,recall,remember} from './profiles.js';
import {bakeCharacter,loadCharacter,exportCharacter} from './retarget.js';

const $ = id=> document.getElementById(id);
const count = m=>Object.values(m).filter(Boolean).length;

export function layers(view, refresh, setLoading, status,pause) {
  let actor, profile, bindings, baked;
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
      ? 'Связи · '+profile.links.length+'   Морфы · '+count(profile.faceMap)+'   Клипы · '+actor.animations.length
      : '65 костей · 16 каналов мимики';
  }
  function change(next,filename) {
    const old=actor;
    view?.setModel(next?.scene);
    actor=next;
    profile=bindings=baked=null;
    $('actorTitle').textContent=filename || 'Встроенный манекен';
    $('removeActor').hidden=$('actorOptions').hidden=!actor;
    $('noActor').hidden=!!actor;
    $('base').replaceChildren(new Option('Исходная поза','-1'));
    if(actor) {
      const saved=recall(actor);
      profile=saved || fromSuggestions(actor,autoMap(actor));
      bindings=optionsFor(profile);
      const proposed=profile.links.filter(l=>l.suggested).length;
      $('profileInfo').textContent=saved?'Загружен профиль этого скелета.':
        proposed?'Предложено по расположению · '+proposed+'. Проверьте привязки.':'';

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

  function layerOptions() {
    return {baseIndex:Number($('base').value),weight:+$('weight').value/100,mask:$('mask').value};
  }
  $('editMap').onclick=()=>{
    pause();
    editProfile(actor,profile,layerOptions(),next=>{
      profile=next;
      bindings=optionsFor(profile);
      $('profileInfo').textContent=remember(profile)?'Профиль сохранён в этом браузере.':
        'Профиль доступен до закрытия страницы. Скачайте JSON для повторного использования.';
      actorInfo();
      refresh();
    });
  };
  return {
    load,
    // The original scene stays at rest. The live preview writes exclusively
    // to the clone managed by preview(), leaving baked export data intact.
    get live() {
      if (!actor) return null;
      return {
        actor, base:actor.animations[Number($('base').value)],
        ...bindings,...layerOptions()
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
      if(!count(profile.faceMap)) note+=' У модели нет привязанных морфов лица.';
      if(solution) {
        try {
          baked=bakeCharacter(actor,solution,{
            ...bindings,...layerOptions(),travel:options.travel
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
