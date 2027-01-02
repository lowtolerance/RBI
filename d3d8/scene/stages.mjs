// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Direct3D's texture stages and lighting, as SCENE3 shading steps.
// A step gives d ± (a + (b - a) x c), so each Direct3D operation is a choice of a, b, c and d. Registers: 0 current, 1 temp, 2 and 3 for odds and ends.
import { layout } from './vertices.mjs';
const SAME = 0xe4, reg = n => ({ reg: n }), one = { one: true }, zero = { zero: true };
const COLOR = q => (q.reg !== undefined ? q.reg * 2 + (q.a ? 1 : 0) : q.tex ? (q.a ? 9 : 8) : q.ras !== undefined ? (q.a ? 11 : 10) : q.one ? 12 : q.fix !== undefined ? 14 : 15), ALPHA = q => (q.reg !== undefined ? q.reg : q.tex ? 4 : q.ras !== undefined ? 5 : q.one || q.fix !== undefined ? 6 : 7);
// What each operation is, given its arguments. x is the third. Alpha versions of an argument carry a: true.
const al = q => (q.one || q.zero ? q : { ...q, a: true }), OPS = {
  2: (p, q) => ({ d: p }), 3: (p, q) => ({ d: q }), 4: (p, q) => ({ b: p, c: q }), 5: (p, q) => ({ b: p, c: q, scale: 1 }), 6: (p, q) => ({ b: p, c: q, scale: 2 }), 7: (p, q) => ({ a: q, d: p }), 8: (p, q) => ({ a: q, d: p, bias: 2 }), 9: (p, q) => ({ a: q, d: p, bias: 2, scale: 1 }), 10: (p, q) => ({ a: q, d: p, sub: 1 }), 11: (p, q) => ({ a: q, c: p, d: p }),
  12: (p, q, x, k) => ({ a: q, b: p, c: k.diffuse }), 13: (p, q, x, k) => ({ a: q, b: p, c: k.texture }), 14: (p, q, x, k) => ({ a: q, b: p, c: k.factor }), 15: (p, q, x, k) => ({ a: q, c: k.texture, d: p }), 16: (p, q, x, k) => ({ a: q, b: p, c: k.current }),
  18: (p, q) => ({ b: q, c: al(p), d: p }), 19: (p, q) => ({ b: q, c: p, d: al(p) }), 20: (p, q) => ({ a: q, c: al(p), d: p }), 21: (p, q) => ({ a: q, c: p, d: al(p) }), 25: (p, q, x) => ({ b: p, c: q, d: x }), 26: (p, q, x) => ({ a: q, b: p, c: x }) };
export function shade({ rs, ts, fvf, lit, has, Z, material, lamps, note }) {
  const L = layout(fvf), first = L.color >= 0, second = L.shine >= 0, steps = [], art = [], stages = [], paths = []; let needs = 0;
  // Lighting. Channel 0 is the diffuse color and channel 1 the shine. Each has one color of its own, so what does not fit is added in a step.
  const source = s => (!rs[Z.COLORVERTEX] ? 0 : rs[s] === 1 && first ? 1 : rs[s] === 2 && second ? 2 : 0), D = lit ? source(Z.DSRC) : 0, A = lit ? source(Z.ASRC) : 0, E = lit ? source(Z.ESRC) : 0, S = lit ? source(Z.SSRC) : 0, shiny = lit && rs[Z.SPECULAR] && lamps.includes(3) && (S || material[8] || material[9] || material[10]);
  let light = [null, null], extra = false, bit = 0; const main = [], gloss = []; for (const k of lamps) { main.push(bit++); if (k === 2) note('spot lamps, roughly'); if (shiny && k === 3) gloss.push(bit++); } const mask = a => a.reduce((m, b) => (b < 8 ? m | 1 << b : m), 0); if (lit && rs[Z.SPECULAR] && lamps.some(k => k !== 3)) note('shine from near lamps'); if (bit > 8) note('more than eight lamps');
  if (lit) {
    if (D === 2 || A === 2 || E === 2) note('lighting from the second color'); const own = D === 1 ? 1 : 0; extra = !!own && ((!E && (material[12] || material[13] || material[14])) || (!A && (rs[Z.AMBIENT] & 0xffffff || lamps.length))); needs |= 1 | (own ? 2 : 0);
    light[0] = [[own, 1, 0, 2, lamps.includes(2) || lamps.includes(1) ? 3 : 0, mask(main)], [own, 0, 0, 0, 0, 0]]; if (shiny) { light[1] = [[S ? 1 : 0, 1, 0, 0, 1, mask(gloss)], [0, 0, 0, 0, 0, 0]]; if (S) needs |= 4; }
    if (lamps.includes(3) && light[0][0][4] === 3) light[0][0][4] = 3; // a sun is a lamp far off, whose cone and distance are 1
  }
  const white = !lit && !first, ras = n => ({ ras: n }); let diffuse = white ? one : ras(0), spare = [2, 3]; const shine = lit ? (shiny ? ras(1) : zero) : second ? ras(1) : zero, use = q => { if (q.ras === 0 && !lit) needs |= 2; if (q.ras === 1 && !lit) needs |= 4; return q; };
  const push = (c, a, { to = 0, toA = to, map = -1, path = 0 } = {}) => {
    const all = [c.a, c.b, c.c, c.d], alls = [a.a, a.b, a.c, a.d], R = new Set([...all, ...alls].filter(q => q?.ras !== undefined).map(q => q.ras)), K = new Set(all.filter(q => q?.fix !== undefined).map(q => (q.a ? 28 + q.fix : 12 + q.fix))), KA = new Set(alls.filter(q => q && (q.fix !== undefined || q.one)).map(q => (q.one ? 0 : 28 + q.fix))); [...all, ...alls].forEach(q => q && use(q)); if (R.size > 1) note('two vertex colors in one step'); if (K.size > 1 || KA.size > 1) note('two constants in one step');
    steps.push([...all.map(q => COLOR(q ?? zero)), ...alls.map(q => ALPHA(q ?? zero)), c.bias ?? 0, c.sub ?? 0, 1, c.scale ?? 0, to, a.bias ?? 0, a.sub ?? 0, 1, a.scale ?? 0, toA, [...K][0] ?? 0, [...KA][0] ?? 0, [...all, ...alls].some(q => q?.tex) ? map : -1, path, [...R][0] ?? 7, SAME, SAME]);
  };
  if (extra) { push({ a: ras(0), d: { fix: 1 } }, { d: ras(0) }, { to: 3 }); diffuse = reg(3); spare = [2]; }
  let current = diffuse, temp = zero;
  for (let n = 0; n < 8 && ts[n][1] !== 1; n++) {
    const t = ts[n], op = t[1], real = has(n), pic = real ? { tex: true } : one, K = { diffuse: al(diffuse), texture: al(pic), factor: { fix: 0, a: true }, current: al(current) }; let map = -1, path = 0; const free = spare.slice();
    const arg = (v, color) => { const q = [diffuse, current, pic, { fix: 0 }, shine, temp][v & 15] ?? zero, out = color ? (v & 32 ? al(q) : q) : al(q); if (!(v & 16)) return out; if (q.one) return zero; if (q.zero) return one; const r = free.shift(); if (r === undefined) { note('too many inverted arguments'); return out; } color ? push({ a: one, c: out }, { d: reg(r) }, { to: r, map, path }) : push({ d: reg(r) }, { a: one, c: out }, { to: r, map, path }); return color ? reg(r) : { reg: r, a: true }; };
    const aop = t[4], uses = [[op, t[2], t[3], t[26]], [aop, t[5], t[6], t[27]]].some(([o, a, b, c]) => o > 1 && ([a, b, ...(o > 24 ? [c] : [])].some(v => (v & 15) === 2) || o === 13 || o === 15));
    if (real && uses) {
      const tci = (t[11] ?? n) >>> 16, set = (t[11] ?? n) & 7; if (tci !== 1 && tci !== 3 && !tci) needs |= 16 << set; if (tci === 1 || tci === 3) needs |= 1; map = art.length; const wrap = v => { if (v === 4) note('texture borders'); return v === 1 ? 1 : v === 2 ? 2 : 0; }, mip = t[18] && has.levels(n) > 1 ? Math.min(2, t[18]) : 0, lean = new DataView(new ArrayBuffer(4)); lean.setUint32(0, t[19] ?? 0);
      art.push([wrap(t[13]), wrap(t[14]), t[16] > 1 ? 1 : 0, t[17] > 1 ? 1 : 0, mip, Math.round(Math.max(-4, Math.min(3.9, lean.getFloat32(0))) * 32) / 32]); stages.push(n); path = paths.push({ stage: n, from: tci, wide: L.wide[set] ?? 2, kind: [tci === 0 ? 4 + set : tci === 2 ? 0 : 1, t[24] & 256 && (t[24] & 255) > 2 ? 1 : 0] }) - 1;
    }
    const make = (o, a, b, c, color) => { const f = OPS[o]; if (!f) { note({ 17: 'premodulation', 22: 'bump mapping', 23: 'bump mapping', 24: 'bumps by dot product' }[o] ?? 'operation ' + o); return { d: arg(a, color) }; } const needA = o !== 3, needB = o !== 2, r = f(needA ? arg(a, color) : zero, needB ? arg(b, color) : zero, o > 24 ? arg(c, color) : zero, K); return r; };
    const C = make(op, t[2], t[3], t[26], true); let B = aop > 1 ? make(aop, t[5], t[6], t[27], false) : { d: al(current) }; for (const k of ['a', 'b', 'c', 'd']) if (B[k]) B[k] = al(B[k]);
    const into = t[28] === 5 ? 1 : 0; push(C, B, { to: into, map, path }); if (into) { temp = reg(1); if (aop <= 1) temp = reg(1); } else current = reg(0);
  }
  if (shiny || (!lit && second && rs[Z.SPECULAR])) { push({ a: shine, d: current }, { d: al(current) }); current = reg(0); } if (current.reg !== 0 || !steps.length) push({ d: current }, { d: al(current) });
  if (steps.length > 16) note('more than 16 steps'); steps.length = Math.min(16, steps.length);
  const own = D === 1;
  return { steps, art, stages, paths, light, needs, own, ownShine: !!S, shiny: !!shiny,
    colors: ({ rs, M, lights, byte, rgb }) => {
      const o = new Array(48).fill(0), F = rs[Z.FACTOR], put = (i, a) => a.forEach((v, k) => { o[i + k] = v; }); if (steps.some(s => s.slice(0, 4).includes(14) || s.slice(4, 8).includes(6))) put(16, [...rgb(F), F >>> 24]); if (!lit) return o;
      const a = rgb(rs[Z.AMBIENT]).map(v => v / 255); for (const l of lights) if (l.kind === 3) for (let c = 0; c < 3; c++) a[c] += l.f[9 + c]; const glow = [0, 1, 2].map(c => (E ? 0 : M[12 + c]) + (A ? 0 : a[c] * M[4 + c]));
      if (own) { put(32, [0, 1, 2].map(c => byte((A ? a[c] : 0) + (E ? 1 : 0)))); if (extra) put(20, glow.map(byte)); } else { put(32, glow.map(byte)); put(36, [255, 255, 255]); } o[39] = byte(M[3]); if (shiny) put(44, [255, 255, 255, 255]); return o;
    } };
}
