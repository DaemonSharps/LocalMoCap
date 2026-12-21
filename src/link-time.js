import {MathUtils,Quaternion} from 'three';

export const delayOf=link=>MathUtils.clamp(Number(link.delay)||0,0,2000);

// Only a delayed link needs history. Keep two seconds and the interpolation
// neighbour before that boundary, capped independently of camera frame rate.
export function linkHistory() {
  const frames=[];
  return (time,tracks,links)=>{
    if (!links?.some(delayOf)) {
      frames.length=0;
      return;
    }
    frames.push({time,keys:new Map(tracks.map(t=>[t.name,t.values]))});
    while(frames.length>512 || (frames.length>2 && frames[1].time<=time-2)) frames.shift();
    return (delay,name)=>{
      const sample=time-delay/1000;
      let i=frames.length-1;
      while(i>0 && frames[i].time>sample) i--;
      const left=frames[i], right=frames[i+1];
      const a=left.keys.get(name), b=right?.keys.get(name);
      if (!a || !b || sample<=left.time) return a;
      const t=(sample-left.time)/(right.time-left.time);
      const values=new Float32Array(a.length);
      if (a.length===4) Quaternion.slerpFlat(values,0,a,0,b,0,t);
      else for(let j=0;j<a.length;j++) values[j]=MathUtils.lerp(a[j],b[j],t);
      return values;
    };
  };
}

// A delayed link gets its own timestamps, including the end of the initial
// hold. This matters for sparse source clips. Other links keep their own grid.
export function linkInputs(clip,times,history) {
  const tracks=new Map(clip.tracks.map(t=>[t.name,t]));
  const inputs=new Map();
  return link=>{
    const delay=delayOf(link);
    if (inputs.has(delay)) return inputs.get(delay);
    const seconds=delay/1000;
    let grid=times;
    if (delay && !history && times.length>1) {
      const shifts=new Set(times);
      for(const t of times) {
        const shifted=Math.fround(t+seconds);
        if(shifted<times.at(-1)) shifts.add(shifted);
      }
      grid=Float32Array.from([...shifts].sort((a,b)=>a-b));
    }
    const input={times:grid,read(name) {
      if (delay && history) {
        const value=history(delay,name);
        return value && (()=>value);
      }
      const interp=tracks.get(name)?.createInterpolant();
      return interp && (time=>interp.evaluate(Math.max(0,time-seconds)));
    }};
    inputs.set(delay,input);
    return input;
  };
}
