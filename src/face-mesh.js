import {FACE_NAMES} from './face.js';

const clamp=n=>Math.min(1,Math.max(0,n));
const sides=['Right','Left'];

// Screen-space orientation from the two outer eye corners. Available even
// in a face-only shot where Pose Landmarker cannot see the ears or torso.
export function eyeLine(xy) {
  const a=2*33, b=2*263;
  if(!xy || xy.length<=b+1) return;
  const x=xy[b]-xy[a], y=xy[b+1]-xy[a+1];
  const span=Math.hypot(x,y);
  if(span>1) return {span,roll:Math.atan2(y,x)};
}

// Keep screen coordinates compact for long takes. MediaPipe z has the same
// scale as x, and is only needed while measuring the face in the detector.
export function readMesh(frame,points,x,y,width,height) {
  if(!points?.length) return;
  const xy=new Float32Array(2*points.length);
  for(let i=0;i<points.length;i++) {
    xy[2*i]=x+points[i].x*width;
    xy[2*i+1]=y+points[i].y*height;
  }
  if(!xy.every(Number.isFinite)) return;
  frame.faceXY=xy;
  frame.features=measure(points,height/width);
}

// Distances in a head-local basis, in units of outer eye-corner spacing.
// Decouple a smile from the jaw by referencing the upper inner lip, and
// measure each lid from three opposing pairs instead of one centre sample.
function measure(p,aspect) {
  if(p.length<468) return;
  const delta=(i,j)=>[p[i].x-p[j].x,(p[i].y-p[j].y)*aspect,(p[i].z??0)-(p[j].z??0)];
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const across=delta(263,33), down=delta(152,10);
  const span=Math.hypot(...across);
  if(!(span>.005)) return;
  const u=across.map(a=>a/span);
  const skew=dot(down,u);
  const vertical=down.map((a,i)=>a-skew*u[i]);
  const length=Math.hypot(...vertical);
  if(!(length>span*.8 && length<span*3)) return;
  const v=vertical.map(a=>a/length);
  const dx=(i,j)=>dot(delta(i,j),u)/span;
  const dy=(i,j)=>dot(delta(i,j),v)/span;
  const f={
    gap:(dy(14,13)+dy(87,82)+dy(317,312))/3,
    width:dx(291,61),
    shift:(dx(291,2)+dx(61,2))/2,
    upperLeft:dy(312,2), upperRight:dy(82,2),
    lowerLeft:dy(317,2), lowerRight:dy(87,2),
    centre:dy(13,2), seam:(dy(13,2)+dy(14,2))/2,
    cornerRight:dy(61,2), cornerLeft:dy(291,2),
    // Measure brow contraction independently of eye closure and head scale.
    browSpan:(dx(336,107)+dx(285,55))/2,
    lipRight:dy(84,37), lipLeft:dy(314,267)
  };
  if(!(f.width>.16 && f.width<1 && f.gap>-.04 && f.gap<.8)) return;
  function eye(side,a,b,aperture,inner,outer,iris) {
    const w=dx(b,a);
    if(!(w>.13 && w<.45)) return;
    f['lid'+side]=aperture/w;
    f['inner'+side]=inner;
    f['outer'+side]=outer;
    if(p[iris]) {
      f['irisX'+side]=dx(iris,a)/w;
      f['irisY'+side]=(dy(iris,a)+dy(iris,b))/(2*w);
    }
  }
  eye('Right',33,133,(dy(144,160)+dy(145,159)+dy(153,158))/3,
    (dy(133,107)+dy(133,66))/2,(dy(33,105)+dy(33,63))/2,468);
  eye('Left',362,263,(dy(380,385)+dy(374,386)+dy(373,387))/3,
    (dy(362,336)+dy(362,296))/2,(dy(263,334)+dy(263,293))/2,473);
  if(Object.values(f).every(Number.isFinite)) return f;
}

// Median over a short preview window rejects a stray blink. A paused
// recording supplies just the chosen frame. Never retain video or mesh data.
export function neutralFace(samples) {
  function median(key) {
    const rows=samples.map(s=>s[key]).filter(Boolean);
    if(!rows.length) return;
    const values={};
    for(const k of Object.keys(rows[0])) {
      const sorted=rows.map(row=>row[k]).filter(Number.isFinite).sort((a,b)=>a-b);
      if(sorted.length) values[k]=sorted[Math.floor(sorted.length/2)];
    }
    return values;
  }
  const face=median('face');
  return face ? {face,features:median('features')} : null;
}

// Blendshape scores stay available even when the mesh is partial. Geometry
// supplements weak detections and never overwrites the original observation.
export function expressions(frame,neutral,gain=1) {
  if(!frame?.face) return null;
  const out={};
  for(const name of FACE_NAMES) {
    const n=neutral?.face?.[name]??0;
    const score=frame.face[name]??0;
    out[name]=Number.isFinite(score) ? clamp((score-n)/Math.max(.35,1-n)) : 0;
  }
  const f=frame.features, ref=neutral?.features;
  function raise(name,value) {
    if(Number.isFinite(value)) out[name]=Math.max(out[name],clamp(value));
  }
  if(f) {
    const gap=Math.max(0,f.gap-(ref?.gap??.008));
    const shut=1-clamp(gap/.12);
    const pinch=ref ? clamp((ref.browSpan-f.browSpan-.012)/.065) : 0;
    raise('jawOpen',(gap-.008)/.38);
    // A wide visible gap must not be hidden by a spurious mouthClose.
    out.mouthClose*=shut;
    if(ref) {
      const change=f.width-ref.width;
      const shift=f.shift-ref.shift;
      raise('mouthPucker',(-change-.035)/.15);
      raise('mouthLeft',(shift-.012)/.10);
      raise('mouthRight',(-shift-.012)/.10);
    }
    for(const side of sides) {
      const lid=f['lid'+side], rest=ref?.['lid'+side];
      if(lid!=null) {
        const open=rest ?? .26;
        const drop=(open-lid)/Math.max(.1,open-.035);
        const threshold=rest==null ? .30 : .12;
        raise('eyeBlink'+side,(drop-threshold)/(1-threshold));
        if(rest==null) {
          // Use conservative cutoffs before learning the performer's range.
          raise('eyeWide'+side,(lid-.37)/.15);
          raise('browOuterUp'+side,(f['outer'+side]-.28)/.12);
          raise('browDown'+side,(.135-f['inner'+side])/.085);
          const angle=f['outer'+side]-f['inner'+side];
          raise('browDown'+side,(angle-.085)/.09);
          raise('browInnerUp',(-angle-.055)/.10);
        } else {
          raise('eyeWide'+side,(lid-open-.025)/.16);
          raise('eyeSquint'+side,(drop-.12)*.85);
          const inner=f['inner'+side]-ref['inner'+side];
          const outer=f['outer'+side]-ref['outer'+side];
          raise('browOuterUp'+side,(outer-.012)/.085);
          // Contraction alone also occurs with raised brows. Reinforce a
          // furrow only when the inner ends actually move down.
          const angle=clamp((outer-inner-.012)/.065);
          const lowering=clamp((-inner-.007)/.055);
          raise('browDown'+side,lowering*(1+.45*angle)+.55*pinch*clamp(-inner/.025));
          if(lid>.12 && f['irisX'+side]!=null && ref['irisX'+side]!=null) {
            const h=(f['irisX'+side]-ref['irisX'+side])*(side==='Left'?1:-1);
            const v=f['irisY'+side]-ref['irisY'+side];
            raise('eyeLookOut'+side,(h-.025)/.20);
            raise('eyeLookIn'+side,(-h-.025)/.20);
            raise('eyeLookDown'+side,(v-.025)/.15);
            raise('eyeLookUp'+side,(-v-.025)/.15);
          }
        }
      }
      const lift=(ref?.['corner'+side]??f.centre)-f['corner'+side];
      raise('mouthSmile'+side,(lift-(ref ? .012 : .035))/.085);
      // Measure curvature as well as displacement. A translating jaw must
      // not turn a closed mouth into a frown during speech.
      const curve=f['corner'+side]-f.seam;
      const bend=ref ? curve-(ref['corner'+side]-ref.seam) : curve;
      const drop=ref ? Math.min(-lift,bend+.006) : bend;
      raise('mouthFrown'+side,((drop-(ref ? .009 : .035))/.068)*shut);
      if(ref) {
        const thickness=ref['lip'+side]-f['lip'+side]-Math.max(0,ref.gap);
        raise('mouthPress'+side,shut*(thickness-.018)/.06);
        raise('mouthUpperUp'+side,(ref['upper'+side]-f['upper'+side]-.015)/.08);
        // Most vertical travel of the lower lip is already in jawOpen.
        const lower=f['lower'+side]-ref['lower'+side]-.8*gap;
        raise('mouthLowerDown'+side,(lower-.018)/.09);
      }
    }
    const height=(f.innerLeft+f.innerRight)/2;
    if(ref) {
      const rise=height-(ref.innerLeft+ref.innerRight)/2;
      const outer=(f.outerLeft+f.outerRight-ref.outerLeft-ref.outerRight)/2;
      raise('browInnerUp',clamp((rise-.006)/.055)*(1+.5*clamp((rise-outer-.012)/.05)));
    } else raise('browInnerUp',(height-.27)/.12);
  }
  for(const name of FACE_NAMES) out[name]=clamp(out[name]*gain);
  return out;
}
