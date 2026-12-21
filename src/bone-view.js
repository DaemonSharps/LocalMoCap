import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';

// Use a separate geometry owner per WebGL context. Only the read-only attribute
// data is shared. Bounding boxes, morph weights, bones and materials are local.
function previewGeometry(source) {
  const g = new T.BufferGeometry();
  g.index = source.index;
  g.attributes = {...source.attributes};
  g.morphAttributes = {...source.morphAttributes};
  g.morphTargetsRelative = source.morphTargetsRelative;
  g.setDrawRange(source.drawRange.start, source.drawRange.count);
  return g;
}

function label(parent, accent) {
  const node = document.createElement('span');
  node.style.cssText = 'position:absolute;pointer-events:none;max-width:85%;overflow:hidden;'+
    'white-space:nowrap;text-overflow:ellipsis;border-radius:5px;padding:3px 6px;'+
    'box-shadow:0 2px 6px #0005;font:600 11px/15px "Segoe UI",sans-serif;'+
    (accent ? 'background:#c9fff1;color:#0b2830' : 'background:#080f19ef;color:#eff8ff');
  node.hidden = true;
  parent.append(node);
  return node;
}

const clamp = (x, max) => Math.max(0, Math.min(x, max));

export function boneView(container, scene, onPick) {
  const panel = document.createElement('div');
  panel.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:radial-gradient(#283745,#151d27)';
  container.append(panel);
  const surface = document.createElement('canvas');
  surface.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;cursor:grab';
  surface.setAttribute('aria-label','Выбор кости на модели');
  const ctx = surface.getContext('2d');
  const scene3D = new T.Scene();
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,100);
  const controls = new OrbitControls(camera,surface);
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.65;
  controls.minZoom = .3;
  controls.maxZoom = 100;
  let renderer;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2',{alpha:true,antialias:true});
  if (gl) {
    try {
      renderer = new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
      panel.append(canvas);
    } catch { gl.getExtension('WEBGL_lose_context')?.loseContext() }
  }
  panel.append(surface);
  const caption = label(panel,true);
  const tooltip = label(panel,false);

  // SkinnedMesh nodes can be supplied individually with a sibling armature.
  let root = scene;
  if (scene.isSkinnedMesh) while (root.parent) root = root.parent;
  const model = clone(root);
  // Detached rigs (e.g. a stand-alone mesh bound to a separate Bone tree)
  // have no common ancestor for SkeletonUtils.clone to walk.
  const contents = new T.Group();
  contents.add(model);
  if(scene.isSkinnedMesh && root===scene) {
    const external = new Map();
    function jointCopy(bone) {
      if(!external.has(bone)) {
        const copy=bone.isBone ? bone.clone(false) : new T.Group().copy(bone,false);
        external.set(bone,copy);
        (bone.parent ? jointCopy(bone.parent) : contents).add(copy);
      }
      return external.get(bone);
    }
    model.skeleton.bones=scene.skeleton.bones.map((b,i)=>model.skeleton.bones[i] || jointCopy(b));
  }
  const mixer = new T.AnimationMixer(contents);
  const material = new T.MeshPhongMaterial({
    color:0xb8cdda, specular:0x172839, flatShading:true, transparent:true, opacity:.34
  });
  const lamp = new T.DirectionalLight(0xfffcf4,2.1);
  lamp.position.set(1,2,2);
  scene3D.add(contents,lamp,new T.HemisphereLight(0xf1ffff,0xc0daff,1.3));
  const points = [], byBone = new Map(), geometries = new Set(), skins = new Set();
  contents.traverse(node=>{
    if (node.isBone) {
      const joint = {node,name:node.name,screen:new T.Vector3(),x:0,y:0};
      byBone.set(node,joint);
      points.push(joint);
    }
    if (node.isLight || node.isLine || node.isPoints || node.isSprite) node.visible = false;
    if (!node.isMesh) return;
    if (node.skeleton) skins.add(node.skeleton);
    node.material = material;
    node.geometry = previewGeometry(node.geometry);
    geometries.add(node.geometry);
    node.frustumCulled = false;
  });
  contents.updateMatrixWorld(true);
  const bounds = new T.Box3();
  for (const point of points) {
    let parent = point.node.parent;
    while (parent && !parent.isBone) parent = parent.parent;
    point.parent = byBone.get(parent);
    bounds.expandByPoint(point.screen.setFromMatrixPosition(point.node.matrixWorld));
  }
  if (!points.length) {
    const message = label(panel,false);
    message.textContent = 'У модели нет костей';
    message.hidden = false;
    message.style.cssText += ';top:10px;left:10px';
  }
  // Hands, head and accessories often extend beyond the final joint.
  bounds.expandByObject(model);
  const center=bounds.getCenter(new T.Vector3()), size=bounds.getSize(new T.Vector3());
  const span = Math.max(size.length(),.001);
  const direction = new T.Vector3(.12,.23,1).normalize();
  let selected='', colors={}, hovered, down, w=0, h=0, disposed=false;
  let clip, request=0, start=0;

  function place(node, point, below=false) {
    node.hidden = !point?.visible || !point.name;
    if (node.hidden) return;
    if (node.textContent!==point.name) node.textContent=point.name;
    const x = point.x+12+node.offsetWidth<w ? point.x+12 : point.x-node.offsetWidth-12;
    const y = below ? point.y+12 : point.y-node.offsetHeight-10;
    node.style.left = clamp(x,w-node.offsetWidth)+'px';
    node.style.top = clamp(y,h-node.offsetHeight)+'px';
  }

  function color(p) {
    return Object.hasOwn(colors,p.name) ? colors[p.name] : '#b2c2d3';
  }
  function dot(p,r,fill,border,stroke=1.5) {
    ctx.beginPath();
    ctx.arc(p.x,p.y,r,0,Math.PI*2);
    ctx.fillStyle=fill;
    ctx.fill();
    ctx.strokeStyle=border;
    ctx.lineWidth=stroke;
    ctx.stroke();
  }
  function link(p,stroke,width) {
    ctx.beginPath();
    ctx.moveTo(p.parent.x,p.parent.y);
    ctx.lineTo(p.x,p.y);
    ctx.lineWidth=width;
    ctx.strokeStyle=stroke;
    ctx.stroke();
  }

  function overlay() {
    ctx.clearRect(0,0,w,h);
    ctx.lineCap='round';
    const current=points.find(p=>p.name===selected && selected);
    for(const p of points) if(p.parent) link(p,'#0e1925bc',4);
    for(const p of points) if(p.parent) {
      if(p.parent===current) link(p,'#f1ffff',5);
      link(p,color(p.parent),p.parent===current ? 3 : 1.8);
    }
    for (const p of points) {
      if(!p.visible) continue;
      const gap=p.parent ? Math.hypot(p.x-p.parent.x,p.y-p.parent.y) : 20;
      dot(p,Math.max(1.7,Math.min(4.5,gap*.28)),color(p),'#081925');
    }
    if(hovered?.visible) dot(hovered,6,color(hovered),'#fff');
    if(current?.visible) {
      dot(current,8,'#0b172a','#fff',2);
      dot(current,5.5,color(current),'#0b172a',1);
    }
    place(caption,current);
    place(tooltip,hovered===current ? null : hovered,true);
  }
  function render() {
    if(!w || !h || disposed) return;
    camera.updateMatrixWorld();
    contents.updateMatrixWorld(true);
    renderer?.render(scene3D,camera);
    for (const p of points) {
      const v=p.screen.setFromMatrixPosition(p.node.matrixWorld).project(camera);
      p.x=(1+v.x)*w/2;
      p.y=(1-v.y)*h/2;
      p.visible=Math.abs(v.x)<=1 && Math.abs(v.y)<=1 && Math.abs(v.z)<=1;
    }
    overlay();
  }

  function reset() {
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction,span*3);
    camera.zoom=1;
    camera.near=span*.001;
    camera.far=span*10;
    camera.updateProjectionMatrix();
    controls.update();
    render();
  }

  function sizePanel() {
    w=panel.clientWidth;
    h=panel.clientHeight;
    if (!w || !h) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2);
    surface.width=w*dpr;
    surface.height=h*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    renderer?.setPixelRatio(dpr);
    renderer?.setSize(w,h);
    const half=.58*Math.max(span*.25,(size.x+size.z*.12)*h/w,size.y+size.z*.23);
    camera.top=half;
    camera.bottom=-half;
    camera.right=half*w/h;
    camera.left=-camera.right;
    camera.updateProjectionMatrix();
    render();
  }
  reset();
  sizePanel();
  const resize = new ResizeObserver(sizePanel);
  resize.observe(panel);
  controls.addEventListener('change',render);

  // Work in CSS pixels. Prioritize a joint over nearby segments. Clicking
  // a segment between elbow and wrist selects the forearm, for example.
  function hit(event) {
    const rect=surface.getBoundingClientRect();
    const x=event.clientX-rect.left,y=event.clientY-rect.top;
    let closest, distance=event.pointerType==='touch' ? 14 : 8;
    for (const p of points) {
      if(!p.visible || !p.name) continue;
      const d=Math.hypot(p.x-x,p.y-y);
      if(d<distance) {closest=p;distance=d}
    }
    if (closest) return closest;
    distance=5;
    for(const p of points) {
      const a=p.parent;
      if(!a?.name) continue;
      const dx=p.x-a.x,dy=p.y-a.y;
      const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy),1);
      const d=Math.hypot(a.x+t*dx-x,a.y+t*dy-y);
      if(d<distance) {closest=a;distance=d}
    }
    return closest;
  }
  function hover(point) {
    surface.style.cursor=down ? 'grabbing' : point ? 'pointer' : 'grab';
    if(hovered!==point) {hovered=point;overlay()}
  }
  const events=new AbortController();
  const listen=(name,fn)=>surface.addEventListener(name,fn,{signal:events.signal});
  listen('pointerdown',e=>{
    down=e.button===0 && e.isPrimary ? e : null;
    hover(null);
  });
  listen('pointermove',e=>{
    if(down && Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>4) down=null;
    if(!e.buttons) hover(hit(e));
  });
  listen('pointerup',e=>{
    const pick=down && down.pointerId===e.pointerId &&
      Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)<=4;
    down=null;
    const point=hit(e);
    hover(point);
    if(pick && point) onPick(point.name);
  });
  listen('pointerleave',()=>hover(null));
  listen('pointercancel',()=>{down=null;hover(null)});
  listen('wheel',()=>hover(null));

  function animate(now) {
    if(!clip || disposed) return;
    mixer.setTime((now-start)/1000);
    render();
    request=requestAnimationFrame(animate);
  }
  function stop() {
    cancelAnimationFrame(request);
    if(clip) {
      mixer.stopAllAction();
      mixer.uncacheClip(clip);
      clip=null;
    }
  }
  return {
    reset,
    play(next) {
      stop();
      if(next) {
        clip=next;
        mixer.clipAction(clip).play();
        start=performance.now();
        animate(start);
      } else render();
    },
    update(state) {
      selected=state.selected ?? selected;
      colors=state.colors ?? colors;
      if (state.opacity!=null) material.opacity=clamp(state.opacity,1);
      render();
    },
    dispose() {
      if(disposed) return;
      disposed=true;
      stop();
      resize.disconnect();
      events.abort();
      controls.removeEventListener('change',render);
      controls.dispose();
      for(const skin of skins) skin.dispose();
      for(const geometry of geometries) geometry.dispose();
      material.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
      panel.remove();
    }
  };
}
