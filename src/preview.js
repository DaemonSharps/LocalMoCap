import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {makeRig} from './rig.js';
import {makeModel} from './export.js';

export function preview(stage) {
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true});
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

  const model = makeModel(makeRig());
  const mixer = new T.AnimationMixer(model);
  const bones = new T.SkeletonHelper(model);
  bones.material.depthTest=false;
  bones.renderOrder=10;
  bones.visible=false;
  const mesh = model.getObjectByName('Mannequin');
  const colors = bones.geometry.getAttribute('color');
  for(let i=0;i<colors.count;i++) colors.setXYZ(i,.22,1,.77);
  scene.add(model,bones);
  let clip;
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
  return {
    reset,
    toggle(){
      bones.visible=!bones.visible;
      mesh.material.transparent=bones.visible;
      mesh.material.opacity=bones.visible?.32:1;
      mesh.material.needsUpdate=true;
      render();
      return bones.visible;
    },
    setClip(next){
      if(clip) {
        mixer.stopAllAction();
        mixer.uncacheClip(clip);
      }
      clip=next;
      if(clip) mixer.clipAction(clip).play();
      render();
    },
    seek(t){
      if(!clip) return;
      mixer.setTime(Math.min(t,clip.duration-1e-6));
      render();
    }
  };
}
