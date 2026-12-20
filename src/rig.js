import * as THREE from 'three';
import { getFilter, smoothTracks } from './gpu-filter.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const q = () => new THREE.Quaternion();
const timeConstant = strength => .11*strength;
const sides = ['Left', 'Right'];
const fingers = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

// Rest offsets in metres, relative to each parent. All joint axes are
// parallel at bind time. Subject's left hand extends in camera +X.
export function makeRig() {
  const bones = [];
  function bone(parent, name, x, y, z) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    bones.push(b);
    return b;
  }
  const hips = bone(null, 'Hips', 0, .96, 0);
  const low = bone(hips, 'Spine', 0, .12, 0);
  const mid = bone(low, 'Spine1', 0, .16, 0);
  const chest = bone(mid, 'Spine2', 0, .18, 0);
  const neck = bone(chest, 'Neck', 0, .06, 0);
  const head = bone(neck, 'Head', 0, .11, 0);
  bone(head, 'HeadTop_End', 0, .18, 0);

  sides.forEach((side, i) => {
    const s = i ? -1 : 1;
    const add = (parent, name, x, y, z) => bone(parent, side + name, s*x, y, z);
    const thigh = add(hips, 'UpLeg', .095, -.04, 0);
    const calf = add(thigh, 'Leg', 0, -.43, 0);
    const foot = add(calf, 'Foot', 0, -.42, 0);
    const toe = add(foot, 'ToeBase', 0, -.05, .14);
    add(toe, 'Toe_End', 0, 0, .06);
    const shoulder = add(chest, 'Shoulder', .07, .01, 0);
    const arm = add(shoulder, 'Arm', .12, 0, 0);
    const forearm = add(arm, 'ForeArm', .29, 0, 0);
    const hand = add(forearm, 'Hand', .26, 0, 0);

    const starts = [[.025,.032], [.087,.03], [.09,.01], [.085,-.01], [.076,-.03]];
    const lengths = [[.037,.031,.024], [.041,.024,.019], [.045,.028,.02],
                     [.043,.026,.019], [.034,.02,.017]];
    fingers.forEach((name, f) => {
      const prefix = 'Hand' + name;
      const [x, z] = starts[f];
      let joint = add(hand, prefix+'1', x, 0, z);
      lengths[f].forEach((d, j) => {
        joint = add(joint, prefix+(j+2), f ? d : d*.8, 0, f ? 0 : d*.6);
      });
    });
  });
  hips.updateMatrixWorld(true);
  return bones;
}

const convert = p => p && Number.isFinite(p.x+p.y+p.z) ? v(p.x, -p.y, -p.z) : null;
const dir = (a,b) => a && b ? b.clone().sub(a) : null;
const center = (a,b) => a && b ? a.clone().lerp(b,.5) : null;
const valid = a => a && a.lengthSq() > .000001;
const relative = (parent, target) => parent.clone().invert().multiply(target).normalize();

// Given two measured world axes, construct an orthonormal right-handed basis.
function basis(x, y, z) {
  const [a,b] = [x,y,z].filter(Boolean);
  if (!valid(a) || !valid(b)) return null;
  const cross = v().crossVectors(a.clone().normalize(), b.clone().normalize());
  // Near-parallel hints cannot reliably determine the twist.
  if (cross.lengthSq() < .01) return null;
  if (!z) z = cross;
  else if (!x) x = cross;
  else y = cross.negate();
  x.normalize();
  z.normalize();
  y.crossVectors(z,x).normalize();
  z.crossVectors(x,y).normalize();
  return q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,y,z)).normalize();
}

function poseFrame(frame, offsets) {
  // HandLandmarker may report visibility=0 for every point. Only PoseLandmarker
  // supplies meaningful per-joint confidence.
  const p = (frame.pose || []).map(m => (m?.visibility ?? 1) >= .35 ? convert(m) : null);
  const rot = {};
  const up = dir(center(p[23],p[24]), center(p[11],p[12]));
  const pelvis = basis(dir(p[24], p[23]), up, null);
  // An upright chest reference keeps the arms usable for a waist-up shot.
  const chest = basis(dir(p[12], p[11]), up || v(0,1,0), null);
  const hips = pelvis || chest;
  const torso = chest || pelvis;
  if (!hips) return rot;
  rot.Hips = hips;
  const bend = q().slerp(relative(hips, torso), 1/3);
  rot.Spine = rot.Spine1 = rot.Spine2 = bend;
  const face = basis(dir(p[8],p[7]), null, dir(center(p[7],p[8]),p[0]));
  if (face) rot.Neck = rot.Head = q().slerp(relative(torso,face), .5);

  // The target direction is measured in world space. Apply its swing to
  // the rest direction expressed in parent space to avoid inherited turns.
  function aim(name, child, worldParent, direction) {
    if (!worldParent || !valid(direction)) return null;
    const localDir = direction.normalize().applyQuaternion(worldParent.clone().invert());
    rot[name] = q().setFromUnitVectors(offsets[child], localDir);
    return worldParent.clone().multiply(rot[name]);
  }

  sides.forEach((side, i) => {
    const thigh = aim(side+'UpLeg', side+'Leg', hips, dir(p[23+i], p[25+i]));
    const shin = aim(side+'Leg', side+'Foot', thigh, dir(p[25+i], p[27+i]));
    const heel = dir(p[29+i], p[31+i]);
    const foot = basis(null, dir(p[27+i],p[25+i]), heel);
    if (shin && foot) rot[side+'Foot'] = relative(shin, foot);

    const arm = aim(side+'Arm', side+'ForeArm', torso, dir(p[11+i], p[13+i]));
    const forearm = aim(side+'ForeArm', side+'Hand', arm, dir(p[13+i], p[15+i]));
    const h = (frame[side.toLowerCase()] || []).map(convert);
    if (!forearm || !h[0]) return;
    const along = dir(h[0], center(h[5],h[17]));
    const palm = basis(along?.multiplyScalar(i ? -1 : 1), null, dir(h[17],h[5]));
    if (!palm) return;
    rot[side+'Hand'] = relative(forearm,palm);
    fingers.forEach((digit,f) => {
      const name = side+'Hand'+digit;
      let parent = palm;
      for (let j=1; j<=3; ++j) {
        const k = f*4 + j;
        parent = aim(name+j, name+(j+1), parent, dir(h[k],h[k+1]));
      }
    });
  });
  return rot;
}

// Interpolate missing measurements in time. Keep body posture through gaps,
// but ease an occluded hand back to rest after the short hold interval.
function filter(samples, times, smoothing, relax=false) {
  const blend = (a,b,t) => a.isQuaternion ? a.clone().slerp(b,t) : a.clone().lerp(b,t);
  const first = samples.findIndex(Boolean);
  if (first < 0) return null;
  let left = -1;
  for (let right = first; right <= times.length; ++right) {
    if (right < times.length && !samples[right]) continue;
    const a = samples[left], b = samples[right];
    for (let j = left+1; j < right; ++j) {
      const past = a ? times[j]-times[left] : Infinity;
      const future = b ? times[right]-times[j] : Infinity;
      if (relax && past+future > .5) {
        samples[j] = blend(past < future ? a : b, q(), Math.min(1, Math.min(past, future)/.25));
      } else {
        samples[j] = a && b ? blend(a,b,past/(past+future)) : (a || b).clone();
      }
    }
    left = right;
  }
  // Opposite passes reduce jitter without introducing a persistent time lag.
  if (smoothing > 0) {
    const tau = timeConstant(smoothing);
    for (const step of [1,-1]) {
      const start = step > 0 ? 1 : times.length-2;
      for (let j=start; j >= 0 && j < times.length; j+=step) {
        const dt = Math.abs(times[j]-times[j-step]);
        samples[j] = blend(samples[j], samples[j-step], Math.exp(-dt/tau));
      }
    }
  }
  return samples;
}

// Evaluate just the two leg chains after filtering. Offset the pelvis so
// the lowest sampled point of the sole lies on y=0. No horizontal foot lock.
function groundedHeight(bones, tracks) {
  const values = new Map(tracks.map(t=>[t.name.split('.')[0],t.values]));
  const chains = sides.map(side=>['Hips',side+'UpLeg',side+'Leg',side+'Foot'].map(name=>({
    offset:bones.find(b=>b.name===name).position,
    rotation:values.get(name)
  })));
  const sole=[v(0,-.069,-.05),v(0,-.069,.14),v(0,-.054,.2)];
  return i=>{
    let lowest=Infinity;
    for(const chain of chains) {
      const pos=v(), world=q();
      for(const {offset,rotation} of chain) {
        pos.add(offset.clone().applyQuaternion(world));
        if(rotation) world.multiply(q().fromArray(rotation,i*4));
      }
      for(const point of sole) lowest=Math.min(lowest,pos.y+point.clone().applyQuaternion(world).y);
    }
    return bones[0].position.y-lowest;
  };
}

function rotationTracks(frames, smoothing) {
  if (!frames.length) throw new Error('В клипе нет кадров.');
  const times = frames.map(f => f.time);
  if (times.some((t,i) => !Number.isFinite(t) || (i && t <= times[i-1])))
    throw new Error('Неверные временные метки видео.');
  const bones = makeRig();
  const offsets = Object.fromEntries(bones.map(b => [b.name, b.position.clone().normalize()]));
  const rotations = frames.map(frame => poseFrame(frame, offsets));
  const tracks = [];
  for (const {name} of bones) {
    const sequence = filter(rotations.map(r => r[name]?.clone()), times, smoothing, name.includes('Hand'));
    if (!sequence) continue;
    const values = new Float32Array(4 * times.length);
    sequence.forEach((r, i) => {
      // Preserve quaternion sign continuity, including across 180 degrees.
      if (i && r.dot(sequence[i-1]) < 0) r.set(-r.x,-r.y,-r.z,-r.w);
      r.toArray(values, i*4);
    });
    tracks.push(new THREE.QuaternionKeyframeTrack(name+'.quaternion', times, values));
  }
  if (!tracks.length) throw new Error('Не удалось определить позу. Проверьте, что оба плеча видны в кадре.');
  return {bones,tracks,times};
}

function finishClip(frames, {bones,tracks,times}, {smoothing=.35, travel=false, ground=false}) {
  const displacement = travel && filter(frames.map(f => f.root?.every(Number.isFinite)
    ? v().fromArray(f.root) : null), times, smoothing);
  const height = ground && tracks.some(t=>t.name.endsWith('Leg.quaternion')) && groundedHeight(bones,tracks);
  const positions = new Float32Array(3*times.length);
  times.forEach((_,i) => {
    const root = bones[0].position.clone();
    if (displacement) root.add(displacement[i]);
    if (height) root.y=height(i);
    root.toArray(positions, i*3);
  });
  tracks.push(new THREE.VectorKeyframeTrack('Hips.position', times, positions));
  return {bones, clip: new THREE.AnimationClip('Capture', -1, tracks)};
}

export function solve(frames, options={}) {
  return finishClip(frames,rotationTracks(frames,options.smoothing ?? .35),options);
}

// Missing measurements are filled before either temporal pass. Root travel
// and foot grounding use the final, smoothed rotations on both paths.
export async function solveAccelerated(frames, options={}) {
  const strength = options.smoothing ?? .35;
  const gpu = strength>0 && frames.length>1 && await getFilter();
  if (gpu) {
    const raw = rotationTracks(frames,0);
    try {
      await smoothTracks(gpu,raw.tracks,raw.times,timeConstant(strength));
    } catch (e) {
      console.warn('WebGPU filtering failed, falling back to CPU',e);
      return {...solve(frames,options),filteredOnGPU:false};
    }
    return {...finishClip(frames,raw,options),filteredOnGPU:true};
  }
  return {...solve(frames,options),filteredOnGPU:false};
}
