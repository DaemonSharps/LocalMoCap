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
    // Short symmetric filter to preserve quick blinks and speech.
    if(smoothing>0) for(const d of [1,-1]) {
      for(let i=d>0?1:values.length-2; i>=0&&i<values.length; i+=d) {
        const dt=Math.abs(times[i]-times[i-d]);
        values[i]+=(values[i-d]-values[i])*Math.exp(-dt/(.045*smoothing));
      }
    }
    channels[key]=values;
  }
  return {times,channels};
}
