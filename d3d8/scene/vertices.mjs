// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Direct3D 8 vertices, indices and kinds of drawing, turned into one plain list of triangles.
export const NORMALS = 1, FIRST = 2, SECOND = 4, COORDS = 16;
export const corners = (kind, n) => (kind === 1 ? n : kind === 2 ? n * 2 : kind === 3 ? n + 1 : kind === 4 ? n * 3 : n + 2);
// A quick print of some bytes, to know them again.
export function print(b, from, n) { let a = 0x811c9dc5, c = 0x1b873593; const at = b.byteOffset + from; if (at & 3 || n & 3) { for (let i = from; i < from + n; i++) { a = Math.imul(a ^ b[i], 0x01000193); c = Math.imul(c + b[i], 0x85ebca6b) ^ (c >>> 13); } } else { const w = new Uint32Array(b.buffer, at, n >> 2); for (let i = 0; i < w.length; i++) { const v = w[i]; a = Math.imul(a ^ v, 0x01000193) ^ (a >>> 15); c = Math.imul(c + v, 0x85ebca6b) ^ (c >>> 13); } } return (a >>> 0) + '.' + (c >>> 0) + '.' + n; }
const layouts = new Map();
export const arrange = (key, l) => layouts.set(key, l); // for vertices that no format describes
export function layout(fvf) {
  let o = layouts.get(fvf); if (o) return o; const where = fvf & 14, place = [0, 3, 4, 4, 5, 6, 7, 8][where >> 1]; let at = place * 4; o = { rhw: where === 4, normal: -1, color: -1, shine: -1, uv: [], wide: [] };
  if (fvf & 16) { o.normal = at; at += 12; } if (fvf & 32) at += 4; if (fvf & 64) { o.color = at; at += 4; } if (fvf & 128) { o.shine = at; at += 4; }
  for (let i = 0; i < (fvf >> 8 & 15); i++) { const n = [2, 3, 4, 1][fvf >> (16 + i * 2) & 3]; o.uv.push(at); o.wide.push(n); at += n * 4; } o.size = at; layouts.set(fvf, o); return o;
}
const power = v => Math.ceil(Math.log2(Math.max(v, 1e-9)));
// As coarse as the numbers allow, and never finer than `least`.
export function fit(a, n, k, bits, least) { let most = 0; for (let i = 0; i < n * k; i++) { const v = Math.abs(a[i]); if (v > most) most = v; } let e = Math.max(power(most) - bits, least); for (let up = e + bits; up > e; up--) { const q = 2 ** up; let i = 0; for (; i < n * k && Number.isInteger(a[i] / q); i++); if (i === n * k) return up; } return e; }
// For what moves: no finer than can be seen, and between 7 and 14 bits for its size.
export function able(a, step) { let most = 0; for (const v of a) { const q = Math.abs(v); if (q > most) most = q; } const e = power(most); return Math.max(e - 14, Math.min(e - 7, step ? Math.floor(Math.log2(step(a))) : e - 13)); }
export function parse({ src, stride, base, idx, wide, least, many, count, kind, fvf, want, smooth, coarse, exp, uvexp, quads, step }) {
  const L = layout(fvf), d = new DataView(src.buffer, src.byteOffset, src.byteLength), order = [], notes = []; if (L.size > stride) return null;
  const at = i => { if (!idx) return i; const k = idx.at + i * wide; return wide === 2 ? idx.b[k] | idx.b[k + 1] << 8 : (idx.b[k] | idx.b[k + 1] << 8 | idx.b[k + 2] << 16 | idx.b[k + 3] << 24) >>> 0; };
  for (let t = 0; t < count; t++) { const q = kind === 4 ? [t * 3, t * 3 + 1, t * 3 + 2] : kind === 5 ? (t & 1 ? [t, t + 2, t + 1] : [t, t + 1, t + 2]) : [t + 1, t + 2, 0], v = q.map(at); if (v[0] !== v[1] && v[1] !== v[2] && v[0] !== v[2]) order.push(v[0], v[1], v[2]); else if (coarse || exp !== undefined) order.push(v[0], v[1], v[2]); }
  let squares = null; if (quads) { squares = square(order, v => (base + v) * stride, src, L.size, !!idx); if (!squares) return null; }
  // Only corners that are used, and equal ones once. A model that will change keeps every corner, so its triangles stay the same.
  const moving = coarse || exp !== undefined, place = new Map(), pick = [], tris = new Uint32Array(order.length), flat = !smooth && L.color >= 0, text = new Map(); let bad = false;
  if (squares) { squares.corners.forEach(v => pick.push([(base + v) * stride, (base + v) * stride])); for (const [o] of pick) if (o < 0 || o + L.size > src.byteLength) return null; for (let i = 0; i < tris.length; i++) tris[i] = (i / 6 | 0) * 4 + squares.turn[i % 6]; }
  else order.forEach((v, i) => { const first = flat ? order[i - i % 3] : v, key = flat ? v * 65536 + first : v; let n = place.get(key); if (n === undefined) { const o = (base + v) * stride; if (o < 0 || o + L.size > src.byteLength) { bad = true; return; } if (!idx && !moving) { const s = Buffer.from(src.buffer, src.byteOffset + o, L.size).toString('latin1') + (flat ? first : ''); n = text.get(s); if (n === undefined) text.set(s, n = pick.push([o, (base + first) * stride]) - 1); } else n = pick.push([o, (base + first) * stride]) - 1; place.set(key, n); } tris[i] = n; }); if (bad || !pick.length) return null;
  const n = pick.length, P = new Float64Array(n * 3); let warped = null;
  if (L.rhw) {
    let same = true; const w = pick.map(([o]) => 1 / (d.getFloat32(o + 12, true) || 1)); for (const v of w) if (Math.abs(v / w[0] - 1) > 1e-4) same = false; const z = pick.map(([o]) => d.getFloat32(o + 8, true));
    if (same) pick.forEach(([o], i) => { P[i * 3] = d.getFloat32(o, true); P[i * 3 + 1] = d.getFloat32(o + 4, true); P[i * 3 + 2] = Math.round(Math.max(0, Math.min(1, z[i])) * 65535) / 16; });
    else { // z = a + b / w, as perspective makes it
      let sx = 0, sz = 0, xx = 0, xz = 0; w.forEach((v, i) => { const x = 1 / v; sx += x; sz += z[i]; xx += x * x; xz += x * z[i]; }); const b = (n * xz - sx * sz) / (n * xx - sx * sx || 1), a = (sz - b * sx) / n; warped = [a, b].map(v => Math.round(v * 65536) / 65536); pick.forEach(([o], i) => { P[i * 3] = d.getFloat32(o, true) * w[i]; P[i * 3 + 1] = d.getFloat32(o + 4, true) * w[i]; P[i * 3 + 2] = w[i]; }); }
  } else pick.forEach(([o], i) => { for (let c = 0; c < 3; c++) P[i * 3 + c] = d.getFloat32(o + c * 4, true); });
  for (const v of P) if (!Number.isFinite(v)) return null;
  const e = exp ?? (L.rhw && !warped ? -4 : coarse ? able(P, step) : fit(P, n, 3, 17, -40)), m = { n, has: 0, exp: e, pos: Int32Array.from(P, v => Math.round(v / 2 ** e)), normal: null, colors: [null, null], node: null, uvexp: [], coords: [], tris, notes, warped };
  if (want & NORMALS) { m.has |= 1; m.normal = new Int8Array(n * 3); if (L.normal >= 0) pick.forEach(([o], i) => { const v = [0, 4, 8].map(c => d.getFloat32(o + L.normal + c, true)), k = Math.hypot(...v) || 1; for (let c = 0; c < 3; c++) m.normal[i * 3 + c] = moving ? Math.round(v[c] / k * 31) * 4 : Math.round(v[c] / k * 127); }); }
  for (const [bit, from, j] of [[FIRST, L.color, 0], [SECOND, L.shine, 1]]) if (want & bit && from >= 0) { m.has |= bit; const a = m.colors[j] = new Uint8Array(n * 4); pick.forEach((q, i) => { const o = q[flat ? 1 : 0] + from; a[i * 4] = src[o + 2]; a[i * 4 + 1] = src[o + 1]; a[i * 4 + 2] = src[o]; a[i * 4 + 3] = src[o + 3]; }); }
  for (let j = 0; j < 8; j++) if (want & (COORDS << j)) { m.has |= COORDS << j; const U = new Float64Array(n * 2); if (j < L.uv.length) pick.forEach(([o], i) => { U[i * 2] = d.getFloat32(o + L.uv[j], true); U[i * 2 + 1] = L.wide[j] > 1 ? d.getFloat32(o + L.uv[j] + 4, true) : 0; }); for (let i = 0; i < U.length; i++) if (!Number.isFinite(U[i])) U[i] = 0; const q = m.uvexp[j] = uvexp?.[j] ?? fit(U, n, 2, 20, -13); m.coords[j] = Int32Array.from(U, v => Math.round(v / 2 ** q)); }
  m.print = hash([m.pos, m.normal, m.colors[0], m.colors[1], ...m.coords.filter(Boolean), m.tris], e + '/' + m.uvexp.join() + '/' + (warped ?? '')); return m;
}
function hash(lists, more) { let a = 0x811c9dc5, b = 0x1b873593; for (const l of lists) if (l) for (let i = 0; i < l.length; i++) { a = Math.imul(a ^ l[i], 0x01000193); b = Math.imul(b ^ l[i], 0x85ebca6b) ^ (b >>> 13); } return (a >>> 0) + '.' + (b >>> 0) + '/' + more; }
// Pairs of triangles that share two corners, and share none with other pairs. Gives four corners for each, or null if it is not all like that.
function square(order, at, src, size, indexed) {
  if (order.length % 6 || order.length < 12) return null; const corners = [], seen = new Set(); let turn = null; const alike = (a, b) => { if (a === b) return true; if (indexed) return false; const p = at(a), q = at(b); for (let i = 0; i < size; i += 4) if (src[p + i] !== src[q + i] || src[p + i + 1] !== src[q + i + 1] || src[p + i + 2] !== src[q + i + 2] || src[p + i + 3] !== src[q + i + 3]) return false; return true; };
  for (let i = 0; i < order.length; i += 6) {
    const four = [order[i], order[i + 1], order[i + 2]], way = [0, 1, 2]; for (let j = 3; j < 6; j++) { let k = four.findIndex(v => alike(v, order[i + j])); if (k < 0) { if (four.length === 4) return null; k = four.push(order[i + j]) - 1; } way.push(k); } if (four.length !== 4) return null;
    if (!turn) turn = way; else for (let j = 3; j < 6; j++) if (way[j] !== turn[j]) return null; for (const v of four) { if (seen.has(v)) return null; seen.add(v); corners.push(v); }
  } return { corners, turn };
}
// Many programs give each triangle corners of its own. Equal ones become one, by a map that is kept, so that the model stays the same while it moves. Null if the map no longer holds.
export function weld(m, map) {
  const fields = [[m.pos, 3], [m.normal, 3], [m.colors[0], 4], [m.colors[1], 4], ...m.coords.filter(Boolean).map(c => [c, 2])].filter(f => f[0]);
  if (!map) { const seen = new Map(), to = new Uint32Array(m.n), from = []; for (let i = 0; i < m.n; i++) { let k = ''; for (const [a, w] of fields) for (let c = 0; c < w; c++) k += a[i * w + c] + ','; let n = seen.get(k); if (n === undefined) { seen.set(k, n = from.length); from.push(i); } to[i] = n; } map = { to, from }; }
  const { to, from } = map; if (to.length !== m.n) return null; if (from.length === m.n) return { model: m, map };
  for (const [a, w] of fields) for (let i = 0; i < to.length; i++) { const f = from[to[i]]; if (f !== i) for (let c = 0; c < w; c++) if (a[i * w + c] !== a[f * w + c]) return null; }
  const pick = (a, w) => { if (!a) return a; const o = new a.constructor(from.length * w); from.forEach((f, i) => { for (let c = 0; c < w; c++) o[i * w + c] = a[f * w + c]; }); return o; };
  return { map, model: { ...m, n: from.length, pos: pick(m.pos, 3), normal: pick(m.normal, 3), colors: m.colors.map(c => pick(c, 4)), coords: m.coords.map(c => pick(c, 2)), tris: m.tris.map(t => to[t]) } };
}
