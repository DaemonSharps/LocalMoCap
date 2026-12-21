import {Vector3,Quaternion} from 'three';

const v=()=>new Vector3(), q=()=>new Quaternion();
const world=bone=>bone.getWorldPosition(v());
const eps=1e-8;

function sourceChain(tip,count) {
  // A wrist follows its shoulder and elbow even if the actor has extra
  // twist/helper bones. Other chains use the same depth as the destination.
  const proximal=tip.name.match(/^(Left|Right)(Hand|Foot)$/);
  const anchor=proximal && proximal[1]+(proximal[2]==='Hand'?'Arm':'UpLeg');
  const path=[tip];
  let b=tip;
  while (b.parent?.isBone && (anchor ? b.name!==anchor : path.length<count)) {
    b=b.parent;
    path.unshift(b);
  }
  return path;
}

function lengths(points) {
  const values=[0];
  for(let i=1;i<points.length;i++) values.push(values.at(-1)+points[i].distanceTo(points[i-1]));
  return values;
}

// Fit a chain with fixed lengths. The source elbow/knee serves as a bend
// guide, so the two possible sides of the plane don't alternate on playback.
function fabrik(points,lengths,goal) {
  const n=points.length-1, span=lengths[n], temp=v();
  if (goal.length()>=span-eps) {
    temp.copy(goal).normalize();
    points.forEach((p,i)=>p.copy(temp).multiplyScalar(lengths[i]));
    return;
  }
  // An exactly collinear, partially retracted chain has no bend normal.
  if (n>1 && points.every(p=>temp.crossVectors(p,goal).lengthSq()<1e-14)) {
    temp.set(0,0,1).cross(goal);
    if (temp.lengthSq()<eps) temp.set(1,0,0);
    temp.normalize();
    for(let i=1;i<n;i++) points[i].addScaledVector(temp,span*.1*Math.sin(Math.PI*i/n));
  }
  function place(i,j) {
    const d=Math.abs(lengths[i]-lengths[j]);
    temp.subVectors(points[i],points[j]);
    if (temp.lengthSq()<eps*eps) temp.set(0,0,1);
    points[i].copy(points[j]).addScaledVector(temp.normalize(),d);
  }
  for (let pass=0;pass<24;pass++) {
    points[n].copy(goal);
    for(let i=n-1;i>=0;i--) place(i,i+1);
    points[0].set(0,0,0);
    for(let i=1;i<=n;i++) place(i,i-1);
    if (points[n].distanceToSquared(goal)<span*span*1e-10) break;
  }
}

// Build a solver in the parent's rest coordinate frame. Upstream motion is
// inherited normally: neither hip travel nor torso turns are applied twice.
export function makeIK(source,chain,input,frame,mirror) {
  const path=sourceChain(source,chain.length);
  const drivers=path.slice(0,-1).map(b=>input.read(b.name+'.quaternion'));
  if (!drivers.some(Boolean)) return null;
  const src=path.map(world), dst=chain.map(world);
  const srcDistance=lengths(src), dstDistance=lengths(dst);
  const span=dstDistance.at(-1), reach=srcDistance.at(-1);
  if (span<eps || reach<eps) return null;
  const scale=span/reach;
  const reflect=p=>{ if(mirror) p.x=-p.x; return p };
  const neutral=reflect(v().subVectors(src.at(-1),src[0])).applyQuaternion(frame);
  const end=v().subVectors(dst.at(-1),dst[0]);
  const align=frame.clone();
  if (neutral.lengthSq()>eps && end.lengthSq()>eps)
    align.premultiply(q().setFromUnitVectors(neutral.normalize(),end.normalize()));
  const offsets=src.map(p=>p.clone().sub(src[0]));
  const rest=dst.map(p=>p.clone().sub(dst[0]));
  const posed=path.map(v), points=chain.map(v);
  // Sample the source polyline at the relative arc lengths of the target.
  // Transfer displacements around the bind pose, not absolute coordinates.
  const guides=dstDistance.map(distance=>{
    const d=distance/scale;
    let j=1;
    while(j<path.length-1 && srcDistance[j]<d) j++;
    const f=(d-srcDistance[j-1])/Math.max(eps,srcDistance[j]-srcDistance[j-1]);
    return {j,f,zero:offsets[j-1].clone().lerp(offsets[j],f)};
  });
  const result=chain.slice(1).map(q);
  const cumulative=q(), local=q(), a=v(), b=v(), goal=v();
  return time=>{
    cumulative.identity();
    for(let i=0;i<drivers.length;i++) {
      const read=drivers[i];
      cumulative.multiply(read?local.fromArray(read(time)):path[i].quaternion);
      posed[i+1].copy(path[i+1].position).applyQuaternion(cumulative).add(posed[i]);
    }
    guides.forEach(({j,f,zero},i)=>{
      const p=points[i].copy(posed[j-1]).lerp(posed[j],f).sub(zero);
      reflect(p).applyQuaternion(align).multiplyScalar(scale).add(rest[i]);
    });
    fabrik(points,dstDistance,goal.copy(points.at(-1)));
    cumulative.identity();
    for(let i=0;i<result.length;i++) {
      a.subVectors(rest[i+1],rest[i]);
      b.subVectors(points[i+1],points[i]).applyQuaternion(local.copy(cumulative).invert());
      if (a.lengthSq()<eps || b.lengthSq()<eps) result[i].identity();
      else result[i].setFromUnitVectors(a.normalize(),b.normalize());
      cumulative.multiply(result[i]);
    }
    return result;
  };
}
