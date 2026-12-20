// Tape is a small, optional correction to a measured joint, not a source
// of depth or a substitute for a missing pose. MediaPipe Y points down.
const joints = [13,14,15,16,25,26,27,28];
const visible = p => p && Number.isFinite(p.x+p.y) && (p.visibility ?? 1) >= .35;
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

// Median projected pixels per metre across reliable, non-foreshortened
// segments. Neither a sideways torso nor one bent arm determines the scale.
function scaleOf(points, pose, dimension) {
  const values = [];
  for (const [a,b] of [[11,12],[23,24],[11,23],[12,24],[11,13],[12,14],
                      [13,15],[14,16],[23,25],[24,26],[25,27],[26,28]]) {
    if (![points[a],points[b],pose[a],pose[b]].every(visible)) continue;
    const metres = distance(pose[a],pose[b]);
    const pixels = distance(points[a],points[b]);
    if (metres > .1 && pixels > 8) values.push(pixels/metres);
  }
  values.sort((a,b)=>a-b);
  const mid = Math.floor(values.length/2);
  const scale = values.length ? (values[mid]+values[values.length-1-mid])/2 : dimension/2.2;
  return clamp(scale,dimension/12,dimension*1.5);
}

// Hue is insensitive to moderate changes in exposure. Reject dark, grey
// and pastel pixels before hue comparison to avoid unstable color estimates.
function hue(r,g,b) {
  const max = Math.max(r,g,b), chroma = max - Math.min(r,g,b);
  if (max < 65 || chroma < max*.42) return NaN;
  const h = max === r ? (g-b)/chroma : max === g ? 2+(b-r)/chroma : 4+(r-g)/chroma;
  return 60*(h<0 ? h+6 : h);
}
function tapeHue(color) {
  if (!/^#[a-f\d]{6}$/i.test(color)) return NaN;
  const rgb = parseInt(color.slice(1),16);
  return hue(rgb >> 16, (rgb >> 8) & 255, rgb & 255);
}
function hueGap(a,b) {
  const diff = Math.abs(a-b);
  return Math.min(diff,360-diff);
}

// Label connected patches in a padded window. The padding allows a tape
// band to extend beyond the search circle without clipping its centroid.
function patches(data,w,h,center,radius,target,other) {
  const pad = Math.ceil(1.65*radius);
  const x0 = Math.max(0,Math.floor(center.x)-pad);
  const y0 = Math.max(0,Math.floor(center.y)-pad);
  const width = Math.min(w,Math.ceil(center.x)+pad+1)-x0;
  const height = Math.min(h,Math.ceil(center.y)+pad+1)-y0;
  if (width < 3 || height < 3) return [];
  const mask = new Uint8Array(width*height);
  const queue = new Int32Array(mask.length);
  for (let y=0; y<height; y++) {
    let k = 4*((y+y0)*w+x0);
    for (let x=0; x<width; ++x,k+=4) {
      if (data[k+3]<128) continue;
      const pixel = hue(data[k],data[k+1],data[k+2]);
      const gap = hueGap(target,pixel);
      if (gap <= 18 && !(hueGap(other,pixel)<gap)) mask[y*width+x] = 1;
    }
  }

  const found = [];
  for (let i=0; i<mask.length; i++) {
    if (!mask[i]) continue;
    queue[0] = i;
    mask[i] = 0;
    let size = 1, totalX = 0, totalY = 0, clipped = false;
    function visit(j) {
      if (mask[j]) { queue[size++] = j; mask[j] = 0; }
    }
    for (let n=0; n<size; n++) {
      const k = queue[n], x = k % width, y = Math.floor(k/width);
      // Sum absolute pixel coordinates so overlapping windows yield
      // identical centroids for the same component, even for irregular tape.
      totalX += x+x0;
      totalY += y+y0;
      if (!x || !y || x===width-1 || y===height-1) clipped = true;
      if (x>0) visit(k-1);
      if (x+1<width) visit(k+1);
      if (y>0) visit(k-width);
      if (y+1<height) visit(k+width);
    }
    if (clipped || size<Math.max(6,.006*radius*radius) || size>radius*radius) continue;
    const point = {x:.5+totalX/size, y:.5+totalY/size};
    const d = distance(point,center);
    if (d<=radius) found.push({...point,d});
  }
  return found;
}

export function correctMarkers(ctx,p,pose,config) {
  if (!p || !pose || !config) return [];
  const {width:w, height:h} = ctx.canvas;
  const {width,height,left,right,strength=.6} = config;
  if (!(w>0 && h>0 && width>0 && height>0 && Number.isFinite(strength))) return [];
  const sx = w/width, sy = h/height;
  const points = p.map(pt=>pt && {...pt,x:pt.x*sx,y:pt.y*sy});
  const scale = scaleOf(points,pose,Math.max(w,h));
  const radius = clamp(.1*scale,7,100);
  const hues = [tapeHue(left),tapeHue(right)];
  const candidates = [];
  let data;
  for (const index of joints) {
    const side = index%2 ? 0 : 1;
    if (!visible(points[index]) || !visible(pose[index]) || !Number.isFinite(hues[side])) continue;
    data ??= ctx.getImageData(0,0,w,h).data;
    for (const patch of patches(data,w,h,points[index],radius,hues[side],hues[1-side])) {
      candidates.push({...patch,index,color:side ? right : left});
    }
  }

  // At crossed limbs or a deeply flexed joint the same patch may be inside
  // several windows. Assign it only to the nearest eligible joint.
  candidates.sort((a,b)=>a.d-b.d);
  const assigned = new Set(), found = [];
  for (const {x,y,index,color,d} of candidates) {
    const key = x+','+y;
    if (assigned.has(index) || assigned.has(key)) continue;
    assigned.add(index);
    assigned.add(key);
    const gain = clamp(strength,0,1)*Math.min(1,.05*scale/(d || 1));
    const dx = (x-points[index].x)*gain, dy = (y-points[index].y)*gain;
    p[index].x += dx/sx;
    p[index].y += dy/sy;
    pose[index].x += dx/scale;
    pose[index].y += dy/scale;
    found.push({x:x/sx,y:y/sy,index,color});
  }
  return found;
}
