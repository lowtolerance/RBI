// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Loose quads that a program rebuilds for every picture: particles, letters, marks. Each one is followed from picture to picture and keeps its place in the model,
// so that only how it strays from steady movement is sent. Places of quads that are gone are hidden until a new one needs them.
import { parse } from './vertices.mjs';
const FAR = 2 ** 24;
export class Flock {
  constructor(name) { this.name = name; this.order = []; this.size = 0; }
  next(q, step) {
    const fit = this.model ? { exp: this.model.exp, uvexp: this.model.uvexp } : { coarse: true, step }, m = parse({ ...q, ...fit, quads: true }); if (!m || m.warped) return null; const n = m.n >> 2, now = [];
    for (let j = 0; j < n; j++) { const c = [0, 0, 0]; let wide = 0; for (let k = 0; k < 4; k++) for (let a = 0; a < 3; a++) c[a] += m.pos[(j * 4 + k) * 3 + a] / 4; for (let a = 0; a < 3; a++) wide = Math.max(wide, Math.abs(m.pos[j * 12 + a] - c[a])); now.push({ j, c, wide, slot: -1 }); }
    // Programs keep their lists in order and take out the dead, so the same quad is found a little further on.
    const old = this.order, mark = (i, j) => { if (!m.coords.length) return true; for (const a of m.coords) if (a) { const b = this.model.coords[m.coords.indexOf(a)]; for (let k = 0; k < 8; k++) if (a[j * 8 + k] !== b[i * 8 + k]) return false; } return true; };
    let i = 0; for (const d of now) { for (let k = i; k < Math.min(old.length, i + 200); k++) { const o = old[k], reach = d.wide * 0.8 + Math.hypot(...o.v) * 0.7 + 2; if (Math.abs(d.c[0] - o.c[0] - o.v[0]) < reach && Math.abs(d.c[1] - o.c[1] - o.v[1]) < reach && Math.abs(d.c[2] - o.c[2] - o.v[2]) < reach && mark(o.slot, d.j)) { d.slot = o.slot; d.v = d.c.map((v, a) => v - o.c[a]); i = k + 1; break; } } }
    const taken = new Uint8Array(Math.max(this.size, n)); for (const d of now) if (d.slot >= 0) taken[d.slot] = 1; const need = now.filter(d => d.slot < 0);
    // No room, or another build of quad: a new model.
    if (!this.model || now.length > this.size || m.has !== this.model.has || m.tris.slice(0, 6).some((v, k) => v !== this.turn[k])) { this.size = Math.max(16, Math.ceil(now.length * 1.5)); this.turn = m.tris.slice(0, 6); this.model = this.room(m); now.forEach((d, k) => { d.slot = k; d.v ??= [0, 0, 0]; this.fill(this.model, m, d.j, k); }); this.before = null; return this.done(now, m); }
    let free = 0; for (const d of need) { while (taken[free]) free++; taken[free] = 1; d.slot = free; d.v = [0, 0, 0]; }
    // Everything goes on as it went, and then what is still here is put right.
    const M = this.model, was = M.pos, past = this.before ?? was, pos = new Int32Array(was.length); for (let k = 0; k < pos.length; k++) { const v = 2 * was[k] - past[k]; pos[k] = Math.abs(v) > FAR ? was[k] : v; }
    const next = { ...M, pos, colors: M.colors.map(c => c && c.slice()), coords: M.coords.map(c => c && c.slice()), normal: M.normal && M.normal.slice(), rev: M.rev + 1 }; for (const d of now) this.fill(next, m, d.j, d.slot);
    let moved = false; for (let k = 0; k < pos.length; k++) if (pos[k] !== was[k]) { moved = true; break; } if (moved) this.before = was; this.model = next; return this.done(now, m);
  }
  room(m) { const n = this.size * 4, tris = new Uint32Array(this.size * 6); for (let i = 0; i < tris.length; i++) tris[i] = (i / 6 | 0) * 4 + this.turn[i % 6]; return { id: this.name(), n, has: m.has, exp: m.exp, uvexp: m.uvexp, pos: new Int32Array(n * 3), normal: m.normal && new Int8Array(n * 3), colors: m.colors.map(c => c && new Uint8Array(n * 4)), coords: m.coords.map(c => c && new Int32Array(n * 2)), node: null, tris, rev: 0 }; }
  fill(to, m, j, slot) { const put = (a, b, k) => { if (a) a.set(b.subarray(j * 4 * k, j * 4 * k + 4 * k), slot * 4 * k); }; put(to.pos, m.pos, 3); put(to.normal, m.normal, 3); to.colors.forEach((c, k) => put(c, m.colors[k], 4)); to.coords.forEach((c, k) => put(c, m.coords[k], 2)); }
  done(now, m) {
    this.order = now; const live = new Uint8Array(this.size); for (const d of now) live[d.slot] = 1; const hide = []; let end = 0, from = -1; for (let s = 0; s <= this.size; s++) { const off = s < this.size && !live[s]; if (off && from < 0) from = s; else if (!off && from >= 0) { hide.push((from - end) * 2, (s - from) * 2); end = s; from = -1; } }
    const lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30], k = 2 ** m.exp; for (let i = 0; i < m.pos.length; i++) { const v = m.pos[i] * k, c = i % 3; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } this.model.bounds = [lo, hi]; return { model: this.model, hide };
  }
}
