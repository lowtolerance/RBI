// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Corners that stay put, drawn with a different choice of triangles from one picture to the next. Programs do this to skip what is out of view.
// The client is given each triangle once. One that the program leaves out is hidden only if it would otherwise be seen.
import { parse } from './vertices.mjs';
const MANY = 8;
export class Walls {
  constructor(name) { this.name = name; this.at = new Map(); this.parts = []; }
  next(q, set) {
    const n = q.count, look = new Map(), I = q.idx, get = i => { const k = I.at + i * q.wide; return q.wide === 2 ? I.b[k] | I.b[k + 1] << 8 : (I.b[k] | I.b[k + 1] << 8 | I.b[k + 2] << 16) >>> 0; }; if (q.kind !== 4) return null;
    // Which triangle is which, by its corners. The index list may name them in any order.
    const fresh = []; for (let t = 0; t < n; t++) { const a = get(t * 3), b = get(t * 3 + 1), c = get(t * 3 + 2); if (a === b || b === c || a === c) continue; const k = a * 4294967296 + b * 65536 + c, had = this.at.get(k); if (had) look.set(k, had); else if (!look.has(k)) { look.set(k, null); fresh.push([a, b, c, k]); } }
    if (fresh.length) { this.add(q, fresh); if (this.parts.length > MANY) this.join(q); }
    for (const p of this.parts) p.shown.fill(0); for (const k of look.keys()) { const h = this.at.get(k); h.part.shown[h.n] = 1; }
    const out = []; for (const p of this.parts) { let some = false; for (const v of p.shown) if (v) { some = true; break; } if (!some) continue; out.push({ model: p.model, hide: this.hidden(p, set) }); } return out;
  }
  build(q, list) { const wide = 4, b = new Uint8Array(list.length * 12), d = new DataView(b.buffer); list.forEach((t, i) => { for (let j = 0; j < 3; j++) d.setUint32(i * 12 + j * 4, t[j], true); }); const m = parse({ ...q, idx: { b, at: 0, n: list.length * 3 }, wide, count: list.length }); return { model: { ...m, id: this.name(), rev: 0 }, list, shown: new Uint8Array(list.length) }; }
  add(q, list) { const part = this.build(q, list); this.parts.push(part); list.forEach((t, n) => this.at.set(t[3], { part, n })); }
  // Too many pieces make for long drawing lists, so the smallest become one.
  join(q) { this.parts.sort((a, b) => b.list.length - a.list.length); const small = this.parts.splice(3); this.add(q, small.flatMap(p => p.list)); }
  hidden(p, set) {
    const hide = [], m = p.model, n = p.list.length; let end = 0, from = -1; const put = (a, b) => { hide.push(a - end, b - a); end = b; };
    let place = null; for (let i = 0; i <= n; i++) { let off = false; if (i < n && !p.shown[i]) { place ??= project(m, set); off = seen(m.tris, i, place, set.cull); } if (off && from < 0) from = i; else if (!off && from >= 0) { put(from, i); from = -1; } } return hide;
  }
}
// Where corners land: x, y, w and which sides of the view they are beyond.
function project(m, set) { const M = set.mats[0], P = set.eye.P, T = new Array(16), k = 2 ** m.exp, o = new Float64Array(m.n * 4); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) T[r + c] = M[r] * P[c] + M[r + 1] * P[4 + c] + M[r + 2] * P[8 + c] + M[r + 3] * P[12 + c];
  for (let i = 0; i < m.n; i++) { const x = m.pos[i * 3] * k, y = m.pos[i * 3 + 1] * k, z = m.pos[i * 3 + 2] * k, X = x * T[0] + y * T[4] + z * T[8] + T[12], Y = x * T[1] + y * T[5] + z * T[9] + T[13], D = x * T[2] + y * T[6] + z * T[10] + T[14], W = x * T[3] + y * T[7] + z * T[11] + T[15]; o[i * 4] = X; o[i * 4 + 1] = Y; o[i * 4 + 2] = W; o[i * 4 + 3] = (X > W ? 1 : 0) | (X < -W ? 2 : 0) | (Y > W ? 4 : 0) | (Y < -W ? 8 : 0) | (D < -W ? 16 : 0) | (D > 0 ? 32 : 0); } return o; }
function seen(tris, t, o, cull) { const a = tris[t * 3] * 4, b = tris[t * 3 + 1] * 4, c = tris[t * 3 + 2] * 4; if (o[a + 3] & o[b + 3] & o[c + 3]) return false; if (cull < 2) return true;
  // Which way round, without dividing, so that it holds for corners behind the eye as well. Here y points up.
  const s = o[a] * (o[b + 1] * o[c + 2] - o[c + 1] * o[b + 2]) - o[a + 1] * (o[b] * o[c + 2] - o[c] * o[b + 2]) + o[a + 2] * (o[b] * o[c + 1] - o[c] * o[b + 1]); return cull === 3 ? s < 0 : s > 0; }
