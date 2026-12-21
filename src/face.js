// MediaPipe Face Landmarker returns 52 categories including _neutral.
export const FACE_NAMES = [
  'browDownLeft','browDownRight','browInnerUp','browOuterUpLeft','browOuterUpRight',
  'cheekPuff','cheekSquintLeft','cheekSquintRight','eyeBlinkLeft','eyeBlinkRight',
  'eyeLookDownLeft','eyeLookDownRight','eyeLookInLeft','eyeLookInRight',
  'eyeLookOutLeft','eyeLookOutRight','eyeLookUpLeft','eyeLookUpRight',
  'eyeSquintLeft','eyeSquintRight','eyeWideLeft','eyeWideRight',
  'jawForward','jawLeft','jawOpen','jawRight','mouthClose','mouthDimpleLeft','mouthDimpleRight',
  'mouthFrownLeft','mouthFrownRight','mouthFunnel','mouthLeft','mouthLowerDownLeft',
  'mouthLowerDownRight','mouthPressLeft','mouthPressRight','mouthPucker','mouthRight',
  'mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper','mouthSmileLeft',
  'mouthSmileRight','mouthStretchLeft','mouthStretchRight','mouthUpperUpLeft','mouthUpperUpRight',
  'noseSneerLeft','noseSneerRight'
];

// Time-based low pass. Suppress small landmark fluctuations even at webcam
// rates, but shorten the response to large, fast changes (speech and blinks).
// Input and output use the same units: 0..1 for morphs, radians for head roll.
export function smoothFaceValue(key,previous,value,dt,strength) {
  if(!(strength>0) || dt>=.25 || previous==null) return value;
  const blink=key.startsWith('eyeBlink');
  const speech=key.startsWith('jaw') || key.startsWith('mouth');
  const span=blink ? .24 : speech ? .26 : key==='roll' ? .14 : .36;
  const slow=blink ? .17 : speech ? .21 : .27;
  const fast=blink ? .015 : speech ? .035 : .075;
  const delta=Math.abs(value-previous);
  const motion=Math.min(1,Math.max(0,(delta-.04)/span));
  const tau=strength*(slow+(fast-slow)*motion);
  return value+(previous-value)*Math.exp(-dt/tau);
}

export function faceTracks(frames, smoothing=.35) {
  const valid = [];
  frames.forEach((f,i)=>{ if (f.face) valid.push(i) });
  const times = frames.map(f=>f.time);
  const channels = {};
  if (!valid.length) return {times,channels};
  for (const key of FACE_NAMES) {
    let next=0;
    const values=times.map((time,i)=>{
      if(frames[i].face) {
        next++;
        return frames[i].face[key] ?? 0;
      }
      const a=valid[next-1], b=valid[next];
      const before=a===undefined ? Infinity : time-times[a];
      const after=b===undefined ? Infinity : times[b]-time;
      const left=frames[a]?.face[key]??0, right=frames[b]?.face[key]??0;
      if (before+after<.25) return (left*after+right*before)/(before+after);
      return (before<after ? left : right)*Math.max(0,1-Math.min(before,after)/.12);
    });
    // Both passes use the live response curve, without a persistent delay.
    if(smoothing>0) for(const d of [1,-1]) {
      for(let i=d>0?1:values.length-2; i>=0&&i<values.length; i+=d) {
        const dt=Math.abs(times[i]-times[i-d]);
        values[i]=smoothFaceValue(key,values[i-d],values[i],dt,smoothing);
      }
    }
    channels[key]=values;
  }
  return {times,channels};
}

const limit = n=>Math.min(1,Math.max(0,n));
// A softer response near the extreme makes small brow and lip changes
// legible on a small puppet without changing the recorded coefficients.
const bend = x=>x*(1.7-.7*x);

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
  const lift=bend(f.browInnerUp);
  const halves=['Right','Left'].map((side,i)=>{
    const v=name=>f[name+side];
    const smile=bend(v('mouthSmile'));
    const frown=bend(v('mouthFrown'))*(1-.7*smile);
    const press=bend(v('mouthPress'));
    const outer=bend(v('browOuterUp'));
    // Separate drawing the brows together from lifting their inner ends.
    // Lifting both ends together (surprise) should leave the lids level.
    const pull=bend(v('browDown'))*(1-.85*lift);
    const arch=limit(lift*(1-outer)+.38*frown*(1-pull));
    const slant=pull-arch;
    const cheek=limit(v('cheekSquint')+.26*smile);
    const squint=limit(v('eyeSquint')+.36*cheek);
    const blink=limit(1.13*v('eyeBlink'));
    const open=(1-blink)*Math.max(.16,1+.54*v('eyeWide')-.63*squint-.2*pull-.15*arch);
    return {
      sign:i===0?-1:1, open, blink, squint, pull, arch, slant,
      gazeX:13*(v('eyeLookOut')-v('eyeLookIn')),
      gazeY:9*(v('eyeLookDown')-v('eyeLookUp')),
      browInner:102-20*lift+19*pull-4*arch,
      browOuter:102-20*outer-10*pull+11*arch,
      browStart:16-7*pull-3*arch,
      browCurve:15-12*pull-10*arch+2*outer,
      cheek, nose:limit(v('noseSneer')+.26*pull*squint),
      width:37-23*round+12*v('mouthStretch')+6*v('mouthDimple')+8*smile+4*press,
      corner:2+23*frown-25*smile-5*v('mouthDimple')+4*pull*press,
      upper:6*v('mouthUpperUp')+4*f.mouthShrugUpper-3*f.mouthRollUpper,
      lower:8*v('mouthLowerDown')-4*f.mouthShrugLower-3*f.mouthRollLower,
      press, frown, smile
    };
  });
  return {values,jawX,jawY,mouthX,mouthY,round,gap,halves};
}
