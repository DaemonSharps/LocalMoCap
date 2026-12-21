import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {makeRig} from './rig.js';
import {makeModel} from './export.js';

// Live samples contain one key per active track. Reuse bindings directly
// instead of building and caching a new AnimationAction on every update.
export function liveBindings(model) {
  const active=new Map();
  function apply(tracks) {
    for (const track of tracks) {
      let entry=active.get(track.name);
      if (!entry) {
        const binding=T.PropertyBinding.create(model,track.name);
        const rest=new Array(track.values.length);
        binding.getValue(rest,0);
        entry={binding,rest};
        active.set(track.name,entry);
      }
      entry.binding.setValue(track.values,0);
      entry.updated=true;
    }
    for (const [name,entry] of active) {
      if (!entry.updated) {
        entry.binding.setValue(entry.rest,0);
        entry.binding.unbind();
        active.delete(name);
      }
      entry.updated=false;
    }
  }
  return apply;
}

export function preview(stage) {
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:"high-performance"});
  renderer.setPixelRatio(Math.min(2,window.devicePixelRatio));
  stage.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(40,1,.015,76);
  const controls = new OrbitControls(camera,renderer.domElement);
  controls.minDistance=.2;
  controls.maxDistance=15;
  const grid = new T.GridHelper(16,64,0x71879f,0x495969);
  grid.material.transparent=true;
  grid.material.opacity=.45;
  scene.fog = new T.Fog(0x1e2833,4,10);
  const key = new T.DirectionalLight(0xfffcf4,2.1);
  key.position.set(1,2,2);
  const rim = new T.DirectionalLight(0x5bffd5,2);
  rim.position.set(-1,1,-2);
  scene.add(grid,key,rim,new T.HemisphereLight(0xffffff,0xc0daff,1.7));

  let model, bones, mixer, clip, group, applyLive, showing=false;
  function stop() {
    if (clip) {
      mixer.stopAllAction();
      mixer.uncacheClip(clip);
      clip=null;
    }
  }
  const builtIn = makeModel(makeRig());
  function setModel(source) {
    if (model) {
      stop();
      applyLive([]);
      scene.remove(group,bones);
      bones.dispose();
    }
    clip=null;
    model=source ? clone(source) : builtIn;
    applyLive=liveBindings(model);
    group=new T.Group();
    group.add(model);
    if(source) {
      // Fit a preview wrapper only. Keep the GLB and its animation in native units.
      model.updateWorldMatrix(true,true);
      const box=new T.Box3().setFromObject(model);
      if(!box.isEmpty()){
        const center=box.getCenter(new T.Vector3());
        const size=box.getSize(new T.Vector3());
        const scale=1.8/Math.max(size.y,size.x*.92,.0001);
        group.scale.setScalar(scale);
        group.position.set(-center.x*scale,.9-center.y*scale,-center.z*scale);
      }
    }
    mixer=new T.AnimationMixer(model);
    bones=new T.SkeletonHelper(model);
    bones.material.depthTest=false;
    bones.renderOrder=10;
    const colors=bones.geometry.getAttribute('color');
    for(let i=0;i<colors.count;i++) colors.setXYZ(i,.22,1,.77);
    bones.visible=showing;
    scene.add(group,bones);
    reset();
  }
  const render = () => renderer.render(scene,camera);
  function reset() {
    controls.target.set(0,.88,0);
    const d = Math.max(3.2,3.05/camera.aspect);
    camera.position.set(d*.29,.88+d*.18,d*.94);
    controls.update();
    render();
  }
  controls.addEventListener('change',render);
  new ResizeObserver(()=>{
    const {clientWidth:w,clientHeight:h}=stage;
    if(!w||!h) return;
    renderer.setSize(w,h);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    reset();
  }).observe(stage);
  setModel(null);
  return {
    reset, setModel,
    toggle(){
      bones.visible=showing=!showing;
      const mesh=builtIn.getObjectByName('Mannequin');
      mesh.material.transparent=showing;
      mesh.material.opacity=showing ? .32 : 1;
      mesh.material.needsUpdate=true;
      render();
      return bones.visible;
    },
    setClip(next){
      stop();
      applyLive([]);
      clip=next;
      if(clip) mixer.clipAction(clip).play();
      render();
    },
    live(tracks) {
      stop();
      applyLive(tracks);
      render();
    },
    seek(t){
      if(!clip) return;
      mixer.setTime(Math.min(t,clip.duration-1e-6));
      render();
    }
  };
}
