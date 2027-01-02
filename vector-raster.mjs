// Draws VECTOR1 calls on surfaces. Shapes, pens, paints and blending come from Carrier's canvas, unchanged,
// so the two can be compared pixel by pixel. Every call says all it needs: there is no current state.
// SPDX-License-Identifier: MIT
const SUB = 4;
export const identity = [1, 0, 0, 1, 0, 0];
export const times = (m,n)=>[m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]];
export const invert = m=>{ const d = m[0]*m[3]-m[1]*m[2]; return d ? [m[3]/d,-m[1]/d,-m[2]/d,m[0]/d,(m[2]*m[5]-m[3]*m[4])/d,(m[1]*m[4]-m[0]*m[5])/d] : undefined; };
const finite = a=>a.every(Number.isFinite);
const byte = v=>v < 0 ? 0 : v > 255 ? 255 : v;

// Turn path commands into straight pieces, already in canvas pixels.
function flatten(path,m) {
  const out = [];
  let line, x = 0, y = 0, sx = 0, sy = 0, count = 0;
  const at = (px,py)=>[m[0]*px+m[2]*py+m[4],m[1]*px+m[3]*py+m[5]];
  const scale = Math.sqrt(Math.abs(m[0]*m[3]-m[1]*m[2])) || 1;
  const move = (px,py)=>{ line = [at(px,py)]; line.closed = false; out.push(line); x = sx = px; y = sy = py; };
  const to = (px,py)=>{ if (!line) move(px,py); else if (++count < 200000) line.push(at(px,py)); x = px; y = py; };
  const arc = (cx,cy,rx,ry,turn,a,b,back)=>{
    let sweep = b-a;
    const full = Math.PI*2;
    if (!back) { if (sweep >= full) sweep = full; else { sweep %= full; if (sweep < 0) sweep += full; } } else if (-sweep >= full) sweep = -full; else { sweep %= full; if (sweep > 0) sweep -= full; }
    const n = Math.max(2,Math.min(200,Math.ceil(Math.abs(sweep)*Math.sqrt(Math.max(rx,ry)*scale)*1.2)+1)), c = Math.cos(turn), s = Math.sin(turn);
    for (let i = 0; i <= n; i++) { const t = a+sweep*i/n, px = rx*Math.cos(t), py = ry*Math.sin(t); to(cx+px*c-py*s,cy+px*s+py*c); }
  };
  const base = m;
  for (const p of path) {
    const [op,...v] = p;
    // Points keep the transform that was in force when the page added them.
    if (op === 'M') { if (!finite(v)) continue; const px = m[0]*x+m[2]*y+m[4], py = m[1]*x+m[3]*y+m[5]; m = times(base,v); const b = invert(m); if (b) { x = b[0]*px+b[2]*py+b[4]; y = b[1]*px+b[3]*py+b[5]; } continue; }
    if (op === 'z') { if (line) { line.closed = true; const [a,b] = [sx,sy]; line = undefined; x = a; y = b; } continue; }
    if (!finite(v)) continue;
    if (!line && op !== 'm' && op !== 'r' && (op === 'l' || op === 'q' || op === 'c') && out.length) move(sx,sy);
    if (op === 'm') move(v[0],v[1]);
    else if (op === 'l') to(v[0],v[1]);
    else if (op === 'q') { const [ax,ay,bx,by] = v, x0 = x, y0 = y, n = Math.max(2,Math.min(60,Math.ceil(Math.sqrt((Math.hypot(ax-x0,ay-y0)+Math.hypot(bx-ax,by-ay))*scale)))); for (let i = 1; i <= n; i++) { const t = i/n, u = 1-t; to(u*u*x0+2*u*t*ax+t*t*bx,u*u*y0+2*u*t*ay+t*t*by); } }
    else if (op === 'c') { const [ax,ay,bx,by,cx,cy] = v, x0 = x, y0 = y, n = Math.max(2,Math.min(80,Math.ceil(Math.sqrt((Math.hypot(ax-x0,ay-y0)+Math.hypot(bx-ax,by-ay)+Math.hypot(cx-bx,cy-by))*scale)*1.2))); for (let i = 1; i <= n; i++) { const t = i/n, u = 1-t; to(u*u*u*x0+3*u*u*t*ax+3*u*t*t*bx+t*t*t*cx,u*u*u*y0+3*u*u*t*ay+3*u*t*t*by+t*t*t*cy); } }
    else if (op === 'a') arc(v[0],v[1],Math.abs(v[2]),Math.abs(v[3]),v[4],v[5],v[6],v[7]);
    else if (op === 'r') { const [px,py,w,h] = v; move(px,py); to(px+w,py); to(px+w,py+h); to(px,py+h); line.closed = true; line = undefined; x = sx = px; y = sy = py; }
    else if (op === 't') {
      const [ax,ay,bx,by,r] = v;
      if (!line) { move(ax,ay); continue; }
      const d0 = Math.hypot(x-ax,y-ay), d1 = Math.hypot(bx-ax,by-ay);
      if (!d0 || !d1 || !r) { to(ax,ay); continue; }
      const ux = (x-ax)/d0, uy = (y-ay)/d0, vx = (bx-ax)/d1, vy = (by-ay)/d1, cross = ux*vy-uy*vx, half = Math.acos(Math.max(-1,Math.min(1,ux*vx+uy*vy)))/2;
      if (Math.abs(cross) < 1e-9 || !half) { to(ax,ay); continue; }
      const near = r/Math.tan(half), k = r/Math.sin(half), mx = ux+vx, my = uy+vy, ml = Math.hypot(mx,my), cx = ax+mx/ml*k, cy = ay+my/ml*k;
      arc(cx,cy,r,r,0,Math.atan2(ay+uy*near-cy,ax+ux*near-cx),Math.atan2(ay+vy*near-cy,ax+vx*near-cx),cross > 0);
    }
  }
  return out;
}

// Widen lines into shapes. Works in path space so a skewed pen stays skewed.
function outline(lines,s,m) {
  const back = invert(m), out = [];
  if (!back) return out;
  const half = Math.max(s.width,.0001)/2, put = pts=>out.push(pts.map(([x,y])=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]]));
  const disc = (x,y)=>{ const n = Math.max(8,Math.min(40,Math.ceil(half*2))), p = []; for (let i = 0; i < n; i++) p.push([x+half*Math.cos(i*2*Math.PI/n),y+half*Math.sin(i*2*Math.PI/n)]); put(p); };
  for (const line of lines) {
    let pts = [];
    for (const [px,py] of line) { const x = back[0]*px+back[2]*py+back[4], y = back[1]*px+back[3]*py+back[5], last = pts.at(-1); if (!last || Math.hypot(x-last[0],y-last[1]) > 1e-6) pts.push([x,y]); }
    let closed = line.closed;
    if (closed && pts.length > 1) { const a = pts[0], b = pts.at(-1); if (Math.hypot(a[0]-b[0],a[1]-b[1]) > 1e-6) pts.push([...a]); }
    if (pts.length < 2) { if (pts.length && s.cap !== 'butt') { if (s.cap === 'round') disc(...pts[0]); else { const [x,y] = pts[0]; put([[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half]]); } } continue; }
    let runs = [pts];
    const total = s.dash.reduce((a,b)=>a+b,0);
    if (total > 0) {
      runs = [];
      let at = ((s.dashAt%total)+total)%total, i = 0;
      while (at >= s.dash[i]) { at -= s.dash[i]; i = (i+1)%s.dash.length; }
      let left = s.dash[i]-at, on = i%2 === 0, run = on ? [pts[0]] : undefined;
      for (let k = 1; k < pts.length && runs.length < 20000; k++) {
        let [x0,y0] = pts[k-1];
        const [x1,y1] = pts[k];
        let d = Math.hypot(x1-x0,y1-y0);
        while (d > left && runs.length < 20000) { const t = left/d; x0 += (x1-x0)*t; y0 += (y1-y0)*t; d -= left; if (on) { run.push([x0,y0]); runs.push(run); run = undefined; } else run = [[x0,y0]]; on = !on; i = (i+1)%s.dash.length; left = Math.max(s.dash[i],1e-4); }
        left -= d;
        if (on) run.push([x1,y1]);
      }
      if (run?.length > 1) runs.push(run);
      closed = false;
    }
    for (const p of runs) {
      for (let k = 1; k < p.length; k++) {
        let [x0,y0] = p[k-1], [x1,y1] = p[k];
        const d = Math.hypot(x1-x0,y1-y0) || 1, dx = (x1-x0)/d*half, dy = (y1-y0)/d*half;
        if (s.cap === 'square' && !closed) { if (k === 1) { x0 -= dx; y0 -= dy; } if (k === p.length-1) { x1 += dx; y1 += dy; } }
        put([[x0-dy,y0+dx],[x1-dy,y1+dx],[x1+dy,y1-dx],[x0+dy,y0-dx]]);
        const next = p[k+1] ?? (closed && k === p.length-1 ? p[1] : undefined);
        if (next && half > .6) {
          const [ax,ay] = p[k], e = Math.hypot(next[0]-ax,next[1]-ay) || 1, ex = (next[0]-ax)/e*half, ey = (next[1]-ay)/e*half, cross = dx*ey-dy*ex;
          if (s.join === 'round') disc(ax,ay);
          else if (Math.abs(cross) > 1e-9) {
            const side = cross > 0 ? 1 : -1, a = [ax+dy*side,ay-dx*side], b = [ax+ey*side,ay-ex*side];
            const mx = a[0]+b[0]-2*ax, my = a[1]+b[1]-2*ay, ml = mx*mx+my*my, reach = ml ? 2*half*half/ml : Infinity;
            put(s.join === 'miter' && reach*Math.sqrt(ml) <= s.miter*half ? [[ax,ay],a,[ax+mx*reach,ay+my*reach],b] : [[ax,ay],a,b]);
          }
        }
      }
      if (s.cap === 'round' && !closed) { disc(...p[0]); disc(...p.at(-1)); }
    }
  }
  // One direction for every piece, so overlaps add up instead of cancelling.
  for (const p of out) { let area = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i+1)%p.length]; area += a[0]*b[1]-b[0]*a[1]; } if (area < 0) p.reverse(); }
  return out;
}

// How much of each pixel a shape covers, row by row.
function cover(shapes,w,h,even,row) {
  const edges = [];
  let top = h, bottom = 0;
  for (const s of shapes) for (let i = 0; i < s.length; i++) {
    let [x0,y0] = s[i], [x1,y1] = s[(i+1)%s.length], dir = 1;
    if (y0 === y1 || !finite([x0,y0,x1,y1])) continue;
    if (y0 > y1) { [x0,y0,x1,y1] = [x1,y1,x0,y0]; dir = -1; }
    if (y1 <= 0 || y0 >= h) continue;
    edges.push({y0,y1,x:x0,k:(x1-x0)/(y1-y0),dir});
    top = Math.min(top,Math.floor(Math.max(0,y0))); bottom = Math.max(bottom,Math.ceil(Math.min(h,y1)));
  }
  if (!edges.length) return;
  edges.sort((a,b)=>a.y0-b.y0);
  const acc = new Float32Array(w+2);
  let next = 0, live = [];
  for (let y = top; y < bottom; y++) {
    let lo = w, hi = 0;
    while (next < edges.length && edges[next].y0 < y+1) live.push(edges[next++]);
    live = live.filter(e=>e.y1 > y);
    for (let j = 0; j < SUB; j++) {
      const sy = y+(j+.5)/SUB, hits = [];
      for (const e of live) if (sy >= e.y0 && sy < e.y1) hits.push([e.x+(sy-e.y0)*e.k,e.dir]);
      if (hits.length < 2) continue;
      hits.sort((a,b)=>a[0]-b[0]);
      let wind = 0;
      for (let i = 0; i < hits.length-1; i++) {
        wind += even ? 1 : hits[i][1];
        if (even ? !(wind&1) : !wind) continue;
        const a = Math.max(0,Math.min(w,hits[i][0])), b = Math.max(0,Math.min(w,hits[i+1][0]));
        if (b <= a) continue;
        const ia = Math.floor(a), ib = Math.floor(b);
        lo = Math.min(lo,ia); hi = Math.max(hi,Math.min(w,ib+1));
        // Difference array: whole pixels by range, the two ends by fraction.
        if (ia === ib) { acc[ia] += b-a; acc[ia+1] -= b-a; }
        else { acc[ia] += ia+1-a; acc[ia+1] += 1-(ia+1-a); acc[ib] -= 1-(b-ib); acc[ib+1] -= b-ib; }
      }
    }
    if (hi > lo) {
      let sum = 0;
      for (let x = lo; x < hi; x++) { sum += acc[x]; acc[x] = Math.min(1,sum/SUB); }
      row(y,lo,hi,acc);
    }
    acc.fill(0,Math.max(0,lo),Math.min(w+2,hi+2));
  }
}

const MODES = {
  multiply:(s,d)=>s*d/255,screen:(s,d)=>s+d-s*d/255,overlay:(s,d)=>d < 128 ? 2*s*d/255 : 255-2*(255-s)*(255-d)/255,darken:Math.min,lighten:Math.max,difference:(s,d)=>Math.abs(s-d),exclusion:(s,d)=>s+d-2*s*d/255,
  'color-dodge':(s,d)=>!d ? 0 : s >= 255 ? 255 : Math.min(255,d*255/(255-s)),'color-burn':(s,d)=>d >= 255 ? 255 : !s ? 0 : 255-Math.min(255,(255-d)*255/s),'hard-light':(s,d)=>s < 128 ? 2*s*d/255 : 255-2*(255-s)*(255-d)/255,'soft-light':(s,d)=>{ const a = s/255, b = d/255; return 255*((1-2*a)*b*b+2*a*b); },
};
// How much of the source and of what is there already survives.
const KEEP = {'source-over':(s,d)=>[1,1-s],'destination-over':(s,d)=>[1-d,1],'source-in':(s,d)=>[d,0],'destination-in':(s)=>[0,s],'source-out':(s,d)=>[1-d,0],'destination-out':(s)=>[0,1-s],'source-atop':(s,d)=>[d,1-s],'destination-atop':(s,d)=>[1-d,s],xor:(s,d)=>[1-d,1-s],copy:()=>[1,0],lighter:()=>[1,1]};

export const MODE_NAMES = ['source-over','destination-over','source-in','destination-in','source-out','destination-out','source-atop','destination-atop','xor','copy','lighter',...Object.keys(MODES)];
const WHOLE = new Set(['source-in','source-out','destination-in','destination-atop','copy']);

export class Surface {
  constructor(w,h) { this.w = w; this.h = h; this.data = new Uint8ClampedArray(w*h*4); this.words = []; }
}

// A picture with a color table keeps its full pixels beside it, made when first needed.
export function pixels(p) {
  if (p.data) return p.data;
  const out = new Uint32Array(p.w*p.h), {table,index} = p;
  for (let i = 0; i < out.length; i++) out[i] = table[index[i]];
  return p.data = new Uint8ClampedArray(out.buffer);
}

// A gradient or pattern becomes a function of position. m carries its own space to the surface.
function painter(call) {
  const p = call.paint;
  if (!p) return {solid:[...call.color,call.alpha]};
  const none = {solid:[0,0,0,0]}, back = invert(call.paintM);
  if (!back) return none;
  const k = call.alpha;
  if (p.kind === 'pattern') {
    const src = p.from, w = src?.w, h = src?.h;
    if (!src) return none;
    const data = pixels(src), inner = p.m ? invert(p.m) : undefined;
    return {at(x,y,out) {
      let px = back[0]*x+back[2]*y+back[4], py = back[1]*x+back[3]*y+back[5];
      if (inner) [px,py] = [inner[0]*px+inner[2]*py+inner[4],inner[1]*px+inner[3]*py+inner[5]];
      const u = px/w, v = py/h;
      if (((p.repeat&1) === 0 && (u < 0 || u >= 1)) || ((p.repeat&2) === 0 && (v < 0 || v >= 1))) { out[3] = 0; return; }
      const i = (Math.min(h-1,(v-Math.floor(v))*h|0)*w+Math.min(w-1,(u-Math.floor(u))*w|0))*4;
      out[0] = data[i]; out[1] = data[i+1]; out[2] = data[i+2]; out[3] = data[i+3]/255*k;
    }};
  }
  if (!p.stops.length) return none;
  if (!p.ramp) {
    const {stops} = p;
    p.ramp = new Float32Array(1025*4);
    for (let i = 0; i <= 1024; i++) {
      const t = i/1024;
      let n = stops.findIndex(v=>v[0] > t);
      if (n < 0) n = stops.length;
      const a = stops[Math.max(0,n-1)], b = stops[Math.min(stops.length-1,n)], f = b[0] > a[0] ? Math.max(0,Math.min(1,(t-a[0])/(b[0]-a[0]))) : 0;
      for (let c = 0; c < 4; c++) p.ramp[i*4+c] = a[1][c]+(b[1][c]-a[1][c])*f;
    }
  }
  const [x0,y0,a,b,d,e] = p.v, ramp = p.ramp;
  const pick = (t,out)=>{ if (!(t >= 0)) t = 0; else if (t > 1) t = 1; const i = (t*1024|0)*4; out[0] = ramp[i]; out[1] = ramp[i+1]; out[2] = ramp[i+2]; out[3] = ramp[i+3]*k; };
  const place = f=>({at(x,y,out) { f(back[0]*x+back[2]*y+back[4],back[1]*x+back[3]*y+back[5],out); }});
  if (p.kind === 'linear') { const dx = a-x0, dy = b-y0, l = dx*dx+dy*dy; return place((px,py,out)=>{ if (l) pick(((px-x0)*dx+(py-y0)*dy)/l,out); else out[3] = 0; }); }
  if (p.kind === 'conic') return place((px,py,out)=>{ let t = (Math.atan2(py-y0,px-x0)-a)/(2*Math.PI); t -= Math.floor(t); pick(t,out); });
  // radial: x0 y0 r0 x1 y1 r1
  const r0 = a, cx = b-x0, cy = d-y0, dr = e-r0, A = cx*cx+cy*cy-dr*dr;
  return place((qx,qy,out)=>{
    const px = qx-x0, py = qy-y0, B = px*cx+py*cy+r0*dr, C = px*px+py*py-r0*r0;
    let t;
    if (Math.abs(A) < 1e-9) t = B ? C/(2*B) : NaN;
    else { const q = B*B-A*C; if (q < 0) { out[3] = 0; return; } const r = Math.sqrt(q); t = Math.max((B+r)/A,(B-r)/A); if (r0+t*dr < 0) t = Math.min((B+r)/A,(B-r)/A); }
    if (Number.isNaN(t) || r0+t*dr < 0) { out[3] = 0; return; }
    pick(t,out);
  });
}

function mix(d,mode,o,r,g,b,a) {
  if (a <= 0 && (mode === 'source-over' || !(mode in KEEP) || mode === 'lighter')) return;
  if (mode === 'source-over' && a >= .999) { d[o] = r; d[o+1] = g; d[o+2] = b; d[o+3] = 255; return; }
  const da = d[o+3]/255, blend = MODES[mode];
  if (blend) { r = (1-da)*r+da*blend(r,d[o]); g = (1-da)*g+da*blend(g,d[o+1]); b = (1-da)*b+da*blend(b,d[o+2]); }
  const [fs,fd] = (KEEP[mode] ?? KEEP['source-over'])(a,da), sa = a*fs, ka = da*fd, all = Math.min(1,sa+ka);
  if (all <= 0) { d[o] = d[o+1] = d[o+2] = d[o+3] = 0; return; }
  d[o] = byte((r*sa+d[o]*ka)/all); d[o+1] = byte((g*sa+d[o+1]*ka)/all); d[o+2] = byte((b*sa+d[o+2]*ka)/all); d[o+3] = all*255;
}

// How much a clip lets through, one number a pixel. Kept until the clip itself goes.
function mask(clip,s) {
  if (!clip) return undefined;
  const key = s.w+'x'+s.h;
  if (clip.mask?.key === key) return clip.mask.data;
  const old = mask(clip.parent,s), data = new Float32Array(s.w*s.h);
  cover(flatten(clip.shape,clip.m),s.w,s.h,clip.even,(y,lo,hi,acc)=>{ for (let x = lo; x < hi; x++) data[y*s.w+x] = acc[x]*(old ? old[y*s.w+x] : 1); });
  clip.mask = {key,data};
  return data;
}

const box = (w,h)=>[['r',0,0,w,h]];
const bounds = shapes=>{ let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const s of shapes) for (const [x,y] of s) { a = Math.min(a,x); b = Math.min(b,y); c = Math.max(c,x); d = Math.max(d,y); } return [a,b,c,d]; };
// Words go when something solid is drawn over them, and all of them when it covers the surface.
const wipe = (s,[a,b,x,y])=>{ if (a <= 0 && b <= 0 && x >= s.w && y >= s.h) s.words = []; else if (s.words.length) s.words = s.words.filter(w=>!(w.x >= a-1 && w.x <= x+1 && w.y >= b-1 && w.y <= y+1)); };
const opaque = c=>c.alpha > .6;

function paint(s,shapes,c,even) {
  const {mode} = c.style, p = painter(c), v = p.solid ?? [0,0,0,0], {w,h,data} = s, clip = mask(c.clip,s);
  const seen = WHOLE.has(mode) ? new Float32Array(w*h) : undefined;
  cover(shapes,w,h,even,(y,lo,hi,acc)=>{
    for (let x = lo; x < hi; x++) {
      let a = acc[x];
      if (a <= .003) continue;
      const i = y*w+x;
      if (clip) a *= clip[i];
      if (seen) seen[i] = a;
      if (!p.solid) p.at(x+.5,y+.5,v);
      mix(data,mode,i*4,v[0],v[1],v[2],v[3]*a);
    }
  });
  // These modes also change what the shape does not touch.
  if (seen) for (let i = 0; i < seen.length; i++) if (seen[i] <= .003 && (!clip || clip[i] > 0)) mix(data,mode,i*4,0,0,0,0);
}

/** Calls by kind. s is the surface, c a call with its parts already looked up. */
export const draw = {
  rect(s,c) {
    const [w,h] = c.n, {m} = c, shapes = flatten(box(w,h),m), b = bounds(shapes);
    if (!shapes.length) return;
    if (opaque(c)) wipe(s,b);
    const [x0,y0,x1,y1] = b.map(Math.round);
    // Straight, solid and on whole pixels is most of what games draw.
    if (!c.paint && c.alpha >= .999 && c.style.mode === 'source-over' && !c.clip && !m[1] && !m[2] && Math.abs(b[0]-x0)+Math.abs(b[1]-y0)+Math.abs(b[2]-x1)+Math.abs(b[3]-y1) < .01) {
      const word = new Uint32Array(s.data.buffer), px = new Uint32Array(Uint8Array.from([...c.color,255]).buffer)[0], l = Math.max(0,x0), r = Math.min(s.w,x1);
      if (r > l) for (let j = Math.max(0,y0); j < Math.min(s.h,y1); j++) word.fill(px,j*s.w+l,j*s.w+r);
      return;
    }
    paint(s,shapes,c,false);
  },
  clear(s,c) {
    const shapes = flatten(box(...c.n),c.m), d = s.data, clip = mask(c.clip,s);
    if (!shapes.length) return;
    wipe(s,bounds(shapes));
    cover(shapes,s.w,s.h,false,(j,lo,hi,acc)=>{ for (let i = lo; i < hi; i++) { const o = (j*s.w+i)*4, a = acc[i]*(clip ? clip[j*s.w+i] : 1); if (a > .99) d[o] = d[o+1] = d[o+2] = d[o+3] = 0; else if (a > 0) d[o+3] *= 1-a; } });
  },
  fill(s,c) { const shapes = flatten(c.shape,c.m); paint(s,shapes,c,c.style.even); if (c.shape.length <= 6 && opaque(c)) wipe(s,bounds(shapes)); },
  stroke(s,c) { paint(s,outline(flatten(c.shape,c.m),c.style,c.m),c,false); },
  image(s,c) {
    const src = c.from;
    if (!src) return;
    let [sx,sy,sw,sh,dw,dh] = c.n, dx = 0, dy = 0;
    if (sw < 0) { sx += sw; sw = -sw; } if (sh < 0) { sy += sh; sh = -sh; }
    const back = invert(c.m), {mode,smooth} = c.style, clip = mask(c.clip,s);
    if (!sw || !sh || !dw || !dh || !back) return;
    const shapes = flatten(box(dw,dh),c.m), all = pixels(src), data = src === s ? all.slice() : all;
    if (c.alpha > .6 && mode === 'source-over') wipe(s,bounds(shapes));
    const stepX = Math.hypot(back[0]/dw*sw,back[1]/dh*sh), stepY = Math.hypot(back[2]/dw*sw,back[3]/dh*sh), n = smooth ? Math.max(1,Math.min(4,Math.round(Math.max(stepX,stepY)))) : 1;
    cover(shapes,s.w,s.h,false,(y,lo,hi,acc)=>{
      for (let x = lo; x < hi; x++) {
        let a = acc[x];
        if (a <= .003) continue;
        const i = y*s.w+x;
        if (clip) a *= clip[i];
        let r = 0, g = 0, b = 0, t = 0;
        for (let q = 0; q < n; q++) for (let p = 0; p < n; p++) {
          const X = x+(p+.5)/n, Y = y+(q+.5)/n, px = back[0]*X+back[2]*Y+back[4], py = back[1]*X+back[3]*Y+back[5];
          const u = Math.floor(sx+(px-dx)/dw*sw), v = Math.floor(sy+(py-dy)/dh*sh);
          if (u < 0 || v < 0 || u >= src.w || v >= src.h) continue;
          const o = (v*src.w+u)*4, k = data[o+3];
          r += data[o]*k; g += data[o+1]*k; b += data[o+2]*k; t += k;
        }
        if (t) mix(s.data,mode,i*4,r/t,g/t,b/t,t/(n*n*255)*a*c.alpha);
      }
    });
    // Words on a surface arrive with it.
    for (const w of [...(src.words ?? [])]) if (s.words.length < 3000 && w.x >= sx && w.x <= sx+sw && w.y >= sy && w.y <= sy+sh) {
      const x = (w.x-sx)/sw*dw, y = (w.y-sy)/sh*dh, {m} = c;
      s.words.push({...w,x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5],size:w.size*Math.abs(dh/sh)*Math.hypot(m[2],m[3])});
    }
  },
  /** Words stay words. A terminal has better letters than any canvas. */
  text(s,c) {
    const {m} = c, font = c.n[0], p = painter(c);
    let v = p.solid;
    if (!v) { v = [0,0,0,0]; p.at(m[4],m[5],v); }
    if (v[3] < .1) return;
    const {align,base} = c.style, lift = {top:.5,hanging:.4,middle:0,alphabetic:-.35,ideographic:-.4,bottom:-.5}[base]*font;
    s.words.push({text:c.text,x:m[2]*lift+m[4],y:m[3]*lift+m[5],size:font*Math.hypot(m[2],m[3]),align:{end:'right',right:'right',center:'center'}[align] ?? 'left',color:v.slice(0,3).map(Math.round)});
    if (s.words.length > 3000) s.words.shift();
  },
  /** Pixels as they are, without blending. */
  put(s,c) {
    const p = c.from, [sx,sy,w,h] = c.n, x = Math.round(c.m[4]), y = Math.round(c.m[5]);
    if (!p) return;
    const from = new Uint32Array(pixels(p).buffer), to = new Uint32Array(s.data.buffer);
    wipe(s,[x+sx,y+sy,x+sx+w,y+sy+h]);
    const l = Math.max(0,sx,-x), r = Math.min(p.w,sx+w,s.w-x);
    if (r > l) for (let j = Math.max(0,sy,-y); j < Math.min(p.h,sy+h,s.h-y); j++) to.set(from.subarray(j*p.w+l,j*p.w+r),(y+j)*s.w+x+l);
  },
};
