import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const up = new THREE.Vector3(0, 1, 0);
const suit = 0x426078, shell = 0xc3dae0, accent = 0x3cdebd, joint = 0x243b51;
export const visorMorphs = [
  'eyeBlinkLeft', 'eyeBlinkRight', 'browOuterUpLeft', 'browOuterUpRight',
  'browInnerUp', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight',
  'eyeWideLeft','eyeWideRight','eyeSquintLeft','eyeSquintRight',
  'browDownLeft','browDownRight','mouthFrownLeft','mouthFrownRight'
];

export function addExpressionTracks(clip, face) {
  if (!face?.times?.length || !visorMorphs.some(key => face.channels?.[key])) return clip;
  const {times, channels} = face;
  const values = new Float32Array(times.length * visorMorphs.length);
  times.forEach((_, i) => {
    visorMorphs.forEach((key, j) => {
      values[i * visorMorphs.length + j] = THREE.MathUtils.clamp(channels[key]?.[i] ?? 0, 0, 1);
    });
  });
  const name = 'Mannequin.morphTargetInfluences';
  clip.tracks = clip.tracks.filter(t => t.name !== name);
  clip.tracks.push(new THREE.NumberKeyframeTrack(name, times, values));
  clip.resetDuration();
  return clip;
}

// A single mesh with rigid segments. Its skin is useful in importers that
// discard a hierarchy of empty nodes without a skinned character.
function mannequin(bones) {
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const at = name => bones[index.get(name)].getWorldPosition(new THREE.Vector3());
  const xyz = [], rgb = [], ids = [], triangles = [];
  const color = new THREE.Color();
  const point = new THREE.Vector3();

  // Cross-sections in metres along the bone: offset, width radius,
  // depth radius, optional forward offset. Zero radii close the caps.
  function loft(name, tint, sections, axis = up, sides = 12) {
    const origin = at(name);
    const q = new THREE.Quaternion().setFromUnitVectors(up, axis);
    color.setHex(tint);
    let prev, lastCount;
    for (const [y, rx, rz = rx, z = 0] of sections) {
      const first = xyz.length / 3;
      const count = rx === 0 ? 1 : sides;
      for (let i = 0; i < count; ++i) {
        const a = i * (2 * Math.PI / sides);
        point.set(rx * Math.cos(a), y, z + rz * Math.sin(a)).applyQuaternion(q).add(origin);
        xyz.push(point.x, point.y, point.z);
        rgb.push(color.r, color.g, color.b);
        ids.push(index.get(name), 0, 0, 0);
      }
      if (prev !== undefined) {
        for (let i = 0; i < sides; ++i) {
          const j = (i + 1) % sides;
          if (lastCount > 1) triangles.push(prev + i, first + i % count, prev + j);
          if (count > 1) triangles.push(first + i, first + j, prev + j % lastCount);
        }
      }
      prev = first;
      lastCount = count;
    }
  }

  function bearing(name, r, tint = joint, sides = 10) {
    loft(name, tint, [[-r, 0], [-.72*r, .72*r], [0, r], [.72*r, .72*r], [r, 0]], up, sides);
  }
  function link(name, end, r, tint, finger = false) {
    const axis = at(end).sub(at(name));
    const length = axis.length();
    const profile = finger
      ? [[-.6*r, 0], [0, r], [length, r*.8], [length+.65*r, 0]]
      : [[0, 0], [r*.47, r*.81], [length*.27, r], [length*.75, r*.76],
        [length-r*.35, r*.66], [length, 0]];
    loft(name, tint, profile, axis.normalize(), finger ? 7 : 12);
    if (!finger) {
      loft(name, accent, [[.72*length, 0], [.72*length, .8*r], [.77*length, .78*r],
        [.77*length, 0]], axis);
    }
  }

  loft('Hips', suit, [[-.099, 0], [-.075, .109, .075], [-.02, .153, .104],
    [.071, .129, .097], [.106, .103, .077], [.113, 0]]);
  loft('Spine', joint, [[-.071, 0], [-.053, .111, .078], [.055, .106, .083],
    [.14, .101, .074], [.17, 0]]);
  loft('Spine', accent, [[-.026, 0], [-.013, .118, .092], [.004, .116, .092], [.015, 0]]);
  loft('Spine1', shell, [[-.088, 0], [-.061, .115, .087], [.022, .14, .096],
    [.103, .146, .095], [.143, .129, .085], [.163, 0]]);
  loft('Spine2', suit, [[-.125, 0], [-.097, .159, .109], [-.035, .174, .108],
    [.018, .155, .09], [.065, .065, .06], [.074, 0]]);
  loft('Spine2', accent, [[-.07, 0, 0, .107], [-.057, .045, .009, .108],
    [-.043, .048, .009, .107], [-.041, 0, 0, .106]]);
  loft('Neck', joint, [[-.035, 0], [-.012, .051], [.098, .046], [.125, 0]]);
  loft('Head', shell, [[-.057, 0], [-.035, .055, .075, .02], [.03, .088, .102, .009],
    [.104, .084, .097], [.14, .06, .076], [.16, 0]]);
  loft('Head', 0x102338, [[-.031, 0, 0, .076], [-.022, .064, .059, .067],
    [.013, .078, .064, .067], [.077, .081, .064, .067],
    [.093, .065, .053, .067], [.102, 0, 0, .076]], up, 20);

  // Thin strips follow the curved visor. Each morph only changes Y in head
  // space, keeping the lights attached even when several expressions overlap.
  const lights = [];
  const head = at('Head');
  function strip(cx, cy, halfWidth, sample, segments = 16) {
    color.setHex(0x64ffdf);
    for (let i=0; i<=segments; ++i) {
      const u = 2*i/segments-1;
      const x = cx + u*halfWidth;
      const start = xyz.length/3;
      for (const edge of [-1, 1]) {
        const {y, deltas} = sample(u, edge);
        lights.push({index:xyz.length + 1, deltas});
        xyz.push(head.x+x, head.y+cy+y, head.z+.133-5*x*x);
        rgb.push(color.r, color.g, color.b);
        ids.push(index.get('Head'), 0, 0, 0);
      }
      if (i) triangles.push(start-2, start, start-1, start, start+1, start-1);
    }
  }
  for (const [side, sign] of [['Left',1], ['Right',-1]]) {
    strip(sign*.032, .046, .011, (u, edge) => {
      const y = edge*.014*Math.sqrt(1-.96*u*u);
      return {y, deltas:{['eyeBlink'+side]:-.87*y-.004,
        ['eyeWide'+side]:.32*y,['eyeSquint'+side]:.007*(1-u*u)-.12*y}};
    });
    strip(sign*.032, .071, .018, (u, edge) => {
      const outer = (1 + sign*u)/2;
      return {
        y:edge*.002-.002*sign*u,
        deltas:{browInnerUp:.012*(1-outer), ['browOuterUp'+side]:.012*outer,
          ['browDown'+side]:-.008*(1-.65*outer)}
      };
    });
  }
  strip(0, .011, .026, (u, edge) => ({
    y:.0026*edge+.002*u*u,
    deltas:{
      jawOpen:(edge===1 ? .003 : -.026)*(1-.9*u*u),
      [u>0 ? 'mouthSmileLeft' : 'mouthSmileRight']:.016*u*u,
      [u>0 ? 'mouthFrownLeft' : 'mouthFrownRight']:-.015*u*u
    }
  }));

  for (const side of ['Left', 'Right']) {
    const arm = side + 'Arm', elbow = side + 'ForeArm', hand = side + 'Hand';
    link(side + 'Shoulder', arm, .05, suit);
    bearing(arm, .062, accent);
    link(arm, elbow, .049, shell);
    bearing(elbow, .037);
    link(elbow, hand, .043, shell);
    bearing(hand, .025);
    const palm = at(hand + 'Middle1').sub(at(hand)).setZ(0);
    const reach = palm.length();
    loft(hand, suit, [[0, 0], [.02, .02, .033], [.9*reach, .016, .045],
      [reach, .011, .041], [reach+.006, 0]], palm.normalize(), 10);
    for (const digit of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      const base = hand + digit;
      const radius = digit === 'Thumb' ? .011 : digit === 'Pinky' ? .008 : .009;
      for (let k = 1; k <= 3; ++k) {
        bearing(base + k, radius, suit, 6);
        link(base + k, base + (k+1), radius, k === 3 ? accent : shell, true);
      }
    }

    const thigh = side + 'UpLeg', shin = side + 'Leg', foot = side + 'Foot';
    bearing(thigh, .061);
    link(thigh, shin, .079, suit);
    bearing(shin, .051);
    link(shin, foot, .058, shell);
    bearing(foot, .039);
    loft(foot, suit, [[-.07, 0], [-.068, .057, .104, .047],
      [-.046, .059, .115, .051], [.011, .046, .066], [.028, 0]]);
    loft(side + 'ToeBase', accent, [[-.02, 0], [-.018, .053, .052, .017],
      [.004, .055, .054, .015], [.024, 0]]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(ids, 4));
  const weights = new Float32Array(ids.length);
  for (let i = 0; i < ids.length; i += 4) weights[i] = 1;
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = visorMorphs.map(key => {
    const delta = new Float32Array(xyz.length);
    for (const {index, deltas} of lights) delta[index] = deltas[key] ?? 0;
    const attr = new THREE.BufferAttribute(delta, 3);
    attr.name = key;
    return attr;
  });
  return geo;
}

// Clone the rest hierarchy so scrubbing the preview cannot change the
// inverse bind matrices of a later export.
export function makeModel(bones) {
  const rest = bones.map(b => b.clone(false));
  const copies = new Map(bones.map((b, i) => [b, rest[i]]));
  const group = new THREE.Group();
  for (const b of bones) (copies.get(b.parent) ?? group).add(copies.get(b));
  group.updateMatrixWorld(true);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .66, metalness: .05
  });
  const mesh = new THREE.SkinnedMesh(mannequin(rest), material);
  mesh.name = 'Mannequin';
  mesh.frustumCulled = false;
  mesh.bind(new THREE.Skeleton(rest));
  group.add(mesh);
  return group;
}

export async function exportGLB({ bones, clip }) {
  const scene = new THREE.Scene();
  scene.add(...makeModel(bones).children);
  return new GLTFExporter().parseAsync(scene, {
    binary: true, trs: true, animations: [clip]
  });
}
