// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Direct3D 8 without shaders, turned into scenes for the SCENE3 encoder. It knows Direct3D and nothing about any program.
// Direct3D looks along +z and SCENE3's eye along -z, so everything is turned round once, between the view and the lens.
import { parse, corners, print, weld } from './vertices.mjs';
import { Flock } from './flock.mjs';
import { Walls } from './walls.mjs';
import { shade } from './stages.mjs';
export const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], Z = { ZENABLE: 7, FILL: 8, SHADE: 9, ZWRITE: 14, ATEST: 15, SRC: 19, DST: 20, CULL: 22, ZFUNC: 23, AREF: 24, AFUNC: 25, BLEND: 27, FOG: 28, SPECULAR: 29, FOGCOLOR: 34, FOGTABLE: 35, FOGSTART: 36, FOGEND: 37, FOGDENSITY: 38, ZBIAS: 47, RANGEFOG: 48, STENCIL: 52, FACTOR: 60, LIGHTING: 137, AMBIENT: 139, FOGVERTEX: 140, COLORVERTEX: 141, NORMALIZE: 143, DSRC: 145, SSRC: 146, ASRC: 147, ESRC: 148, VBLEND: 151, CLIPPLANES: 152, WRITE: 168, BLENDOP: 171 };
export const mul = (a, b) => { const o = new Array(16); for (let r = 0; r < 16; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + a[r + 3] * b[12 + c]; return o; };
export const turned = m => m.map((v, i) => (i % 4 === 2 ? -v || 0 : v)), trim = (v, n = 16) => { if (!v || !Number.isFinite(v)) return 0; const k = 2 ** (n - 1 - Math.floor(Math.log2(Math.abs(v)))); return Math.round(v * k) / k; };
const byte = v => Math.max(0, Math.min(255, Math.round(v * 255))), float = new DataView(new ArrayBuffer(4)), real = u => { float.setUint32(0, u); return float.getFloat32(0); }, rgb = u => [u >>> 16 & 255, u >>> 8 & 255, u & 255];
const unit = v => { const n = Math.hypot(...v) || 1; return v.map(x => x / n); };
// The inverse, turned on its side, of the part of a matrix that turns: what directions go through.
const upright = m => { const [a, b, c, , d, e, f, , g, h, i] = m, x = e * i - f * h, y = f * g - d * i, z = d * h - e * g, t = a * x + b * y + c * z || 1; return [x, y, z, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d].map(v => v / t); };
export class Reader {
  constructor() { Object.assign(this, { rs: [], ts: Array.from({ length: 16 }, () => []), m: new Map(), lights: [], on: [], material: new Float32Array(17), view: [0, 0, 640, 480, 0, 1], tex: new Array(16).fill(0), pictures: new Map(), buffers: new Map(), streams: [], index: [0, 2, 0], shader: 0, pixels: 0, target: 0, size: [640, 480], notes: new Map(), meshes: new Map(), seen: new Map(), live: [new Map(), new Map()], styles: new Map(), eyes: new Map(), tick: 0, made: 0, changed: 0, loose: new Map(), walls: new Map() }); }
  note(k) { this.notes.set(k, (this.notes.get(k) ?? 0) + 1); }
  matrix(k) { return this.m.get(k) ?? ONE; }
  frame(list) {
    this.tick++; this.draws = []; this.back = null; this.live = [this.live[1], new Map()]; this.turn = new Map();
    for (const { op, u, f, b } of list) switch (op) {
      case 'device': this.size = [u[0], u[1]]; break;
      case 'state': this.rs[u[0]] = u[1]; break; case 'stage': this.ts[u[0]][u[1]] = u[2]; break; case 'matrix': this.m.set(u[0], [...f.subarray(1, 17)]); this.eyeNow = null; break;
      case 'light': this.lights[u[0]] = { kind: u[1], f: f.slice(1) }; break; case 'lighton': this.on[u[0]] = u[1]; break; case 'material': this.material = f; break; case 'viewport': this.view = [u[0], u[1], u[2], u[3], f[4], f[5]]; break;
      case 'texture': this.tex[u[0]] = u[1]; break; case 'shader': this.shader = u[0]; this.fvf = u[1] ?? u[0]; break; case 'pixels': this.pixels = u[0]; break;
      case 'picture': if (u.length === 6) this.pictures.set(u[0], { drawn: true }); else if (u[1]) break; else this.pictures.set(u[0], { id: u[0] + '#' + this.changed++, w: u[2], h: u[3], levels: u[4], px: b.subarray(24) }); break;
      case 'vertices': case 'indices': this.bytes(u, b); break;
      case 'stream': this.streams[u[0]] = [u[1], u[2], u[3] ?? 0]; break; case 'index': this.index = [...u]; break;
      case 'draw': case 'drawindexed': case 'drawup': case 'drawindexedup': this.draw(op, u, b); break;
      case 'clear': this.clear(u, f); break; case 'target': this.target = u[0]; break; case 'copy': this.note('writes to the screen without drawing'); break; default: this.other(op, u, f, b);
    }
    if (this.meshes.size > 12000) { this.meshes.clear(); this.seen.clear(); } if (this.walls.size > 4000) this.walls.clear(); for (const [k, v] of this.loose) if (this.tick - v.used > 600) this.loose.delete(k); if (this.styles.size > 20000) this.styles.clear(); if (this.eyes.size > 4000) this.eyes.clear();
    return { tick: this.tick, back: this.back ?? 255, draws: this.draws, swarms: [] };
  }
  other() {}
  // Buffers remember when each kilobyte last changed, so a drawing call can tell whether its own part did.
  bytes(u, b) { let q = this.buffers.get(u[0]); if (!q) this.buffers.set(u[0], q = { id: u[0], b: new Uint8Array(u[1] + 64), when: new Uint32Array((u[1] >> 10) + 1) }); const from = u[2], n = u[3], now = b.subarray(16, 16 + n); this.changed++; for (let p = from >> 10; p <= (from + n - 1) >> 10; p++) { const s = Math.max(from, p << 10), e = Math.min(from + n, (p + 1) << 10); if (Buffer.compare(q.b.subarray(s, e), now.subarray(s - from, e - from))) q.when[p] = this.changed; } q.b.set(now, from); }
  since(q, from, n) { let w = 0; for (let p = from >> 10; p <= (from + n - 1) >> 10 && p < q.when.length; p++) if (q.when[p] > w) w = q.when[p]; return w; }
  get scale() { return [640 / this.size[0], 480 / this.size[1]]; }
  box() { const [kx, ky] = this.scale, v = this.view; return [v[0] * kx, v[1] * ky, (v[0] + v[2]) * kx, (v[1] + v[3]) * ky].map((q, i) => Math.max(0, Math.min(i & 1 ? 480 : 640, Math.round(q)))); }
  clear(u, f) {
    if (this.target || !(u[0] & 3)) return; const all = this.view, rects = u.length > 4 ? Array.from({ length: (u.length - 4) >> 2 }, (_, i) => [...new Int32Array(u.buffer, 16 + i * 16, 4)]) : [[all[0], all[1], all[0] + all[2], all[1] + all[3]]], full = rects.length === 1 && rects[0][0] <= 0 && rects[0][1] <= 0 && rects[0][2] >= this.size[0] && rects[0][3] >= this.size[1];
    if (full && !this.draws.length && (u[0] & 1)) { this.back = (((u[1] & 0xffffff) << 8) | 255) >>> 0; if (f[2] === 1 || !(u[0] & 2)) return; }
    // SCENE3 clears only at the start. Later, or for part of the picture, a flat sheet does it.
    for (const r of rects) { const c = (v, a, b) => Math.max(a, Math.min(b, v)), box = [c(r[0], all[0], all[0] + all[2]), c(r[1], all[1], all[1] + all[3]), c(r[2], all[0], all[0] + all[2]), c(r[3], all[1], all[1] + all[3])]; if (box[2] > box[0] && box[3] > box[1]) this.sheet(box, u[0], rgb(u[1]), f[2]); }
  }
  sheet(r, flags, color, depth) {
    const [x0, y0, x1, y1] = r.map(v => v * 16), id = 'c' + r; let mesh = this.meshes.get(id); if (!mesh) this.meshes.set(id, mesh = { id, n: 4, has: 0, rev: 0, exp: -4, pos: Int32Array.from([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0]), normal: null, colors: [null, null], node: null, uvexp: [], coords: [], tris: Uint32Array.from([0, 1, 2, 0, 2, 3]) });
    const style = JSON.stringify({ steps: [[15, 15, 15, 14, 7, 7, 7, 6, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 12, 0, -1, 0, 7, 228, 228]], art: [], paths: [], light: [null, null], cut: null, blend: [1, 0, 0], write: [flags & 1, 0], alpha: -1, depth: [7, flags & 2 ? 1 : 0], cull: 0, fog: null, box: [0, 0, 640, 480] });
    const [kx, ky] = this.scale; this.draws.push({ mesh, style, art: [], colors: [...new Array(16).fill(0), ...color], eye: this.eye([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, depth - 1, 1], [kx, ky, 0, 0, 1, 1]), mats: [ONE], lamps: [], paths: [], hide: [] });
  }
  eye(P, view) { const k = P.join() + '/' + view.join(); let e = this.eyes.get(k); if (!e) this.eyes.set(k, e = { P, view, k }); return e; }

  draw(op, u, b) {
    const rs = this.rs, kind = u[0]; if (this.target) { this.note('drawing into a picture'); return; } if (this.shader & 1 || this.pixels) { this.note('shaders'); return; } if (kind < 4) { this.note('points and lines'); return; }
    const fvf = this.shader, where = fvf & 14, flat = where === 4; if (rs[Z.VBLEND] || where > 4) { this.note('vertex blending'); if (where > 4 && rs[Z.VBLEND] > 3 && rs[Z.VBLEND] !== 256) return; } if (rs[Z.STENCIL]) this.note('stencil'); if (rs[Z.CLIPPLANES]) this.note('clip planes'); if (rs[Z.FILL] !== 3) this.note('wireframe');
    const at = this.source(op, u, b); if (!at) return; const { up, src, stride, base, idx, wide, least, many, count, start } = at; let key;
    const look = this.look(fvf, flat); if (!look) return; if (look.art.some(t => t?.drawn)) { this.note('a picture the program drew'); return; }
    const want = look.needs, sig = [kind, count, many, fvf, stride, want, look.smooth].join();
    if (!up) { const q = this.buffers.get(this.streams[0][0]), i = idx && this.buffers.get(this.index[0]); key = [sig, q.id, base, least, this.since(q, start + (base + least) * stride, many * stride), i ? i.id + ',' + u[3] + ',' + this.since(i, idx.at, idx.n * wide) : ''].join('/'); }
    else if ((base + least + many) * stride > src.length) return; else key = [sig, 'up', print(src, (base + least) * stride, many * stride), idx ? print(idx.b, idx.at, idx.n * wide) : ''].join('/');
    const q = { src, stride, base, idx, wide, least, many, count, kind, fvf, want, smooth: look.smooth }, slot = [kind, look.style.id, this.tex[0], up ? 'up' : this.streams[0][0]].join(), set = this.place(look, flat); if (!set) return;
    for (const { model, hide } of this.models(key, sig, q, slot, set)) { const paths = look.style.paths.map(p => this.path(p, set.N, look.art[p.stage])), e = model.warped ? this.flat(model.warped) : set.eye; this.draws.push({ mesh: model, style: look.style.text, art: look.art, colors: set.colors, eye: e, mats: model.warped ? [ONE] : set.mats, lamps: set.lamps, paths, hide: hide ?? [] }); }
  }
  // Where the vertices and indices are.
  source(op, u, b) {
    let src, stride, base = 0, idx = null, wide = 2, least = 0, many, count, s0 = null; const kind = u[0], up = op.endsWith('up');
    if (op === 'draw') { const s = (s0 = this.streams[0]), q = this.buffers.get(s?.[0]); if (!q || !s[1]) return null; count = u[2]; many = corners(kind, count); src = s[2] ? q.b.subarray(s[2]) : q.b; stride = s[1]; base = u[1]; }
    else if (op === 'drawindexed') { const s = (s0 = this.streams[0]), q = this.buffers.get(s?.[0]), i = this.buffers.get(this.index[0]); if (!q || !i || !s[1]) return null; count = u[4]; least = u[1]; many = u[2]; src = s[2] ? q.b.subarray(s[2]) : q.b; stride = s[1]; base = this.index[2]; wide = this.index[1]; idx = { b: i.b, at: u[3] * wide, n: corners(kind, count) }; }
    else if (op === 'drawup') { count = u[1]; stride = u[2]; src = b.subarray(12); many = corners(kind, count); }
    else { count = u[3]; least = u[1]; many = u[2]; wide = u[4]; stride = u[5]; src = b.subarray(28 + u[6] * 4); idx = { b: b.subarray(28), at: 0, n: corners(kind, count) }; }
    if (!count || (base + least + many) * stride > src.length + stride) return null; return { up, src, stride, base, idx, wide, least, many, count, start: s0 ? s0[2] : 0 };
  }
  // How far something can move at its nearest before it is a third of a pixel off.
  finest(a, set) { const M = set.mats[0], lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30]; a.forEach((v, i) => { const c = i % 3; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }); const c = lo.map((v, i) => (v + hi[i]) / 2), k = Math.hypot(M[0], M[1], M[2]) || 1, r = Math.hypot(...lo.map((v, i) => (hi[i] - v) / 2)) * k, far = -(c[0] * M[2] + c[1] * M[6] + c[2] * M[10] + M[14]), P = set.eye.P; return 0.35 * (P[11] ? Math.max(far - r, far * 0.3, r * 0.25) : 1) / (Math.abs(P[0] * set.eye.view[0]) || 1) / k; }
  // What to draw for these corners: one model, or several with parts left out.
  models(key, sig, q, slot, set) {
    const step = a => this.finest(a, set);
    const had = this.meshes.get(key); if (had?.key === key) { this.stay(had, sig + '/' + slot); had.used = this.tick; return [{ model: had.model }]; }
    // Loose quads that changed since the last picture: particles and letters.
    if (q.kind === 4 && q.count >= 4 && !(q.count & 1)) {
      const at = slot + '/' + q.want, n = this.turn.get(at) ?? 0, k = at + '/' + n; this.turn.set(at, n + 1); let f = this.loose.get(k);
      if (!f) this.loose.set(k, f = { key, used: this.tick, flock: null, never: false }); f.used = this.tick;
      if (!f.never && (f.flock || f.key !== key)) { f.key = key; f.flock ??= new Flock(() => 'f' + this.made++); const m = f.flock.next(q, step); if (m) return [m]; f.never = true; f.flock = null; }
    }
    // The same corners with other triangles than before: walls, of which only some are in view.
    if (q.idx && q.smooth) {
      const k = [sig.replace(/^(\d+),\d+/, '$1'), print(q.src, (q.base + q.least) * q.stride, q.many * q.stride)].join('/'); let w = this.walls.get(k);
      if (!w) this.walls.set(k, w = { key, walls: null }); else if (w.walls || w.key !== key) { w.walls ??= new Walls(() => 'w' + this.made++); const l = w.walls.next(q, set); if (l) return l; }
    }
    const m = this.mesh(key, sig, q, slot, step); return m ? [{ model: m }] : [];
  }
  // A changing model that did not change this time is still the one to change next.
  stay(m, s) {
    if (m.used === this.tick) return; const b = this.live[0].get(s); let i = b?.indexOf(m) ?? -1; if (!m.coarse) { i = b?.findIndex(o => o.coarse) ?? -1; if (i < 0) return; m = b[i]; } const list = this.live[1].get(s); if (i >= 0) b.splice(i, 1); if (list) list.push(m); else this.live[1].set(s, [m]);
  }
  drop(m) { this.seen.delete(m.print); if (this.meshes.get(m.key) === m) this.meshes.delete(m.key); }
  // A model for these corners. One that keeps its shape and place in the picture but not its corners is changed, not sent again.
  mesh(key, sig, q, slot, step) {
    let m; const model = parse(q); if (!model) return null; for (const k of model.notes) this.note(k); const print = model.print + '/' + sig; m = this.seen.get(print);
    if (!m || m.print !== print) {
      const s = sig + '/' + slot, before = this.live[0].get(s), old = before?.shift(); let now;
      if (old && old.used < this.tick && !model.warped && !old.model.warped) {
        const fresh = () => { const w = weld(parse({ ...q, coarse: true, step })); return { model: { ...w.model, id: 'm' + this.made++, rev: 0 }, map: w.map, coarse: true }; }; this.drop(old);
        if (!old.coarse) now = fresh(); else { const w = weld(parse({ ...q, exp: old.model.exp, uvexp: old.model.uvexp }), old.map), o = old.model; now = w && w.model.n === o.n && w.model.tris.length === o.tris.length && w.model.tris.every((v, i) => v === o.tris[i]) ? { model: { ...w.model, id: o.id, rev: o.rev + 1 }, map: w.map, coarse: true } : fresh(); }
      } else now = { model: { ...model, id: 'm' + this.made++, rev: 0 }, coarse: false };
      m = { ...now, print, used: 0 }; this.seen.set(print, m); const list = this.live[1].get(s); if (list) list.push(m); else this.live[1].set(s, [m]);
    } else this.stay(m, sig + '/' + slot);
    m.used = this.tick; if (key) { m.key = key; this.meshes.set(key, m); } return m.model;
  }
  // All that decides how pixels are made, kept by the settings that matter.
  look(fvf, flat) {
    const rs = this.rs, lit = rs[Z.LIGHTING] && !flat, lamps = []; if (lit) this.on.forEach((v, n) => { if (v && this.lights[n] && lamps.length < 8) lamps.push(n); });
    const proj = this.matrix(3), box = this.box(); if (box[2] <= box[0] || box[3] <= box[1]) return null; const M = this.material, L = lamps.map(n => this.lights[n].kind), has = t => !!this.tex[t] && this.pictures.has(this.tex[t]); has.levels = t => this.pictures.get(this.tex[t])?.levels ?? 1;
    const sum = i => M[i] || M[i + 1] || M[i + 2] ? 1 : 0, k = [fvf, flat, lit, L, sum(12) | sum(4) << 1, rs[Z.FOG] ? [rs[Z.FOGTABLE], rs[Z.FOGVERTEX], rs[Z.FOGCOLOR], rs[Z.FOGSTART], rs[Z.FOGEND], rs[Z.FOGDENSITY], proj[10], proj[14], proj[11], this.view[4], this.view[5]] : 0, box, [7, 9, 14, 15, 19, 20, 22, 23, 24, 25, 27, 29, 139, 141, 145, 146, 147, 148, 168, 171].map(s => rs[s])].join() + this.ts.slice(0, 8).map((s, n) => (n && s[1] === 1 ? '' : [s[1], s[2], s[3], s[4], s[5], s[6], s[11], s[13], s[14], s[16], s[17], s[18], s[19], s[24], s[26], s[27], s[28], has(n), this.pictures.get(this.tex[n])?.levels > 1].join())).join('|');
    let s = this.styles.get(k); if (!s) { s = this.style(fvf, flat, lit, lamps, box, has); s.id = this.styles.size; this.styles.set(k, s); } for (const n of s.notes) this.note(n);
    return { style: s, needs: s.needs, smooth: s.smooth, lamps, lit, art: s.stages.map(n => this.pictures.get(this.tex[n])) };
  }
  style(fvf, flat, lit, lamps, box, has) {
    const rs = this.rs, notes = [], s = shade({ rs, ts: this.ts, fvf, lit, has, Z, material: this.material, lamps: lamps.map(n => this.lights[n].kind), note: k => notes.push(k) });
    return { ...s, text: this.finish(s, flat, box, notes, this.matrix(3)), notes, smooth: rs[Z.SHADE] !== 1 };
  }
  // The settings that count after a pixel has its color. `given` has fog or a cut that a shader worked out.
  finish(s, flat, box, notes, P, given = {}) {
    const rs = this.rs, on = rs[Z.BLEND], codes = [0, 0, 1, 2, 3, 4, 5, 1, 0, 2, 3, 1], from = rs[Z.SRC], to = rs[Z.DST]; let blend = [1, 0, 0]; // the screen's own alpha counts as solid
    if (on) { let a = codes[from], b = codes[to]; if (from === 3 || from === 4) { notes.push('a picture times itself'); a = 1; } if (to === 9 || to === 10) { notes.push('the screen times itself'); b = 1; } if (from === 12 || from === 13) { a = from === 12 ? 4 : 5; b = from === 12 ? 5 : 4; } blend = [a, b, 0]; const how = rs[Z.BLENDOP]; if (how === 3) { if (a !== 1 || b !== 1) notes.push('weighted subtraction'); blend = [1, 1, 1]; } else if (how !== 1) notes.push('unusual blending'); }
    const [, , , , near, far] = this.view, span = far - near, kind = given.fog ? 3 : rs[Z.FOGTABLE] || rs[Z.FOGVERTEX]; let fog = null;
    if (rs[Z.FOG] && kind && !flat) { const Q = P[10], k = -P[14], c = rgb(rs[Z.FOGCOLOR]), [start, end] = given.fog ?? [real(rs[Z.FOGSTART]), real(rs[Z.FOGEND])], d = real(rs[Z.FOGDENSITY]); if (!P[11]) notes.push('fog without perspective'); else { const a = k * span, b = Q * span + near, w = kind === 3 ? 1 / (end - start || 1e-6) : kind === 1 ? d * Math.LOG2E / 8 : d * Math.sqrt(Math.LOG2E / 8); fog = [kind === 3 ? 2 : kind === 1 ? 4 : 5, 0, trim(a * w, 22), trim(b, 24), kind === 3 ? trim(start * w, 20) : 0, ...c]; } if (rs[Z.RANGEFOG] && !rs[Z.FOGTABLE]) notes.push('fog by distance'); } else if (rs[Z.FOG] && flat) notes.push('fog worked out by the program');
    if (rs[Z.ZFUNC] === 1 && rs[Z.ZENABLE]) notes.push('drawn never'); if (rs[Z.WRITE] !== 15 && rs[Z.WRITE] & 7 && (rs[Z.WRITE] & 7) !== 7) notes.push('single colors kept back');
    return JSON.stringify({ steps: s.steps, art: s.art, paths: s.paths.map(p => p.kind), light: s.light, cut: given.cut ?? (rs[Z.ATEST] && rs[Z.AFUNC] !== 8 ? [rs[Z.AFUNC] - 1, rs[Z.AREF] & 255, 7, 0, 0] : null), blend, write: [rs[Z.WRITE] & 7 ? 1 : 0, 0], alpha: -1, depth: rs[Z.ZENABLE] ? [rs[Z.ZFUNC] - 1, rs[Z.ZWRITE] ? 1 : 0] : [7, 0], cull: [0, 0, 2, 1][rs[Z.CULL]] ?? 0, fog, box });
  }
  // For corners the program placed on the screen itself. With warp, how deep follows from how far.
  flat(warp) { const [kx, ky] = this.scale, [a, b] = warp ?? [1, 0]; return this.eye(warp ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, a - 1, 1, 0, 0, b, 0] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 1], [kx, ky, kx / 2, ky / 2, 1, 1]); }
  lens(P) { const [kx, ky] = this.scale, v = this.view, bias = this.bias(), p = P.map((x, i) => (i >= 8 && i < 12 ? -x || 0 : x)); for (let r = 0; r < 16; r += 4) p[r + 2] -= p[r + 3]; return this.eye(p, [v[2] / 2 * kx, -v[3] / 2 * ky, (v[0] + v[2] / 2 + 0.5) * kx, (v[1] + v[3] / 2 + 0.5) * ky, v[5] - v[4], v[5] - bias]); }
  bias() { return this.rs[Z.ZBIAS] ? this.rs[Z.ZBIAS] * 2 ** -16 : 0; }
  place(look, flat) {
    const s = look.style; let eye, mats, N = null;
    if (flat) { mats = [[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 / 4096, 0, 0, 0, 0, 1]]; eye = this.flat(null); }
    else {
      N = mul(this.matrix(256), this.matrix(2)); mats = [turned(N)]; if (!N.every(Number.isFinite) || N[3] || N[7] || N[11]) { this.note('a matrix with perspective of its own'); return null; }
      eye = this.lens(this.matrix(3));
    }
    const colors = s.colors({ rs: this.rs, M: this.material, lights: look.lamps.map(n => this.lights[n]), byte, rgb }); while (colors.length && !colors.at(-1)) colors.pop();
    return { eye, mats, N, colors, lamps: look.lit ? this.shine(look, s) : [], cull: this.rs[Z.CULL] };
  }
  // Lamps as the eye sees them. The material is folded into their color when nothing on the corners varies.
  shine(look, s) {
    const V = turned(this.matrix(2)), M = this.material, to = (p, w) => [0, 1, 2].map(c => p[0] * V[c] + p[1] * V[4 + c] + p[2] * V[8 + c] + w * V[12 + c]), out = [];
    for (const n of look.lamps) {
      const { kind, f } = this.lights[n], way = unit(to([f[16], f[17], f[18]], 0)), at = to([f[13], f[14], f[15]], 1), one = (c, m, more) => [0, 1, 2].map(i => trim(c[i] * m[i] * 255, 12)).concat([0], more); // f: diffuse 1, specular 5, ambient 9, place 13, direction 16, range 19, falloff 20, attenuation 21, inner 24, outer 25
      const far = kind === 3 ? [1, 0, 0] : [f[21], f[22], f[23]], place = kind === 3 ? way.map(v => trim(-v * 1e6, 14)) : at.map(v => trim(v, 18)); let cone = [1, 0, 0]; if (kind === 2) { const a = Math.cos(f[24] / 2), b = Math.cos(f[25] / 2), w = 1 / (a - b || 1e-6); cone = [-b * w, w, 0]; }
      if (!(far[0] || far[1] || far[2])) far[0] = 1e-6; out.push(one([f[1], f[2], f[3]], s.own ? [1, 1, 1] : [M[0], M[1], M[2]], [...cone, ...far.map(v => trim(v)), ...place, ...(kind === 2 ? way.map(v => trim(-v, 14)) : [0, 0, 0])]));
      if (s.shiny && kind === 3) { const h = unit([-way[0], -way[1], 1 - way[2]]), p = Math.max(1, M[16]) / 2; out.push(one([f[5], f[6], f[7]], s.ownShine ? [1, 1, 1] : [M[8], M[9], M[10]], [0, 0, 1, p, 0, 1 - p, ...place, ...h.map(v => trim(v, 14))])); }
    }
    return out.slice(0, 8);
  }
  // Texture coordinates to texels, in one matrix.
  path(p, N, t) {
    const S = this.ts[p.stage], w = t?.w ?? 1, h = t?.h ?? 1, flags = S[24] ?? 0, n = flags & 255, T = this.matrix(16 + p.stage), size = [w, h]; let o;
    if (!p.from) { if (!n) return [w, 0, 0, 0, 0, h, 0, 0, 0, 0, 0, 1]; const c = flags & 256 ? n - 1 : -1; o = [T[0], T[4], T[8], 0, T[1], T[5], T[9], 0, ...(c > 0 ? [T[c], T[4 + c], T[8 + c], 0] : [0, 0, 0, 1])]; if (p.wide >= 3) this.note('three texture coordinates'); }
    else {
      const A = n ? T : ONE, c = flags & 256 && n ? n - 1 : -1; let R, add = [0, 0, 0, 1]; if (p.from === 2) { R = [N[0], N[1], N[2], N[4], N[5], N[6], N[8], N[9], N[10]]; add = [N[12], N[13], N[14], 1]; } else { R = upright(N); if (this.rs[Z.NORMALIZE]) { const k = Math.hypot(R[0], R[1], R[2]) || 1; R = R.map(v => v / k); } if (p.from === 3) { this.note('reflections, roughly'); R = R.map((v, i) => (i % 3 === 2 ? v : v * 1.2)); } }
      const row = k => [0, 1, 2].map(j => R[j * 3] * A[k] + R[j * 3 + 1] * A[4 + k] + R[j * 3 + 2] * A[8 + k]).concat(add[0] * A[k] + add[1] * A[4 + k] + add[2] * A[8 + k] + A[12 + k]); o = [...row(0), ...row(1), ...(c > 0 ? row(c) : [0, 0, 0, 1])];
    }
    return o.map((v, i) => trim(v * (i < 8 ? size[i >> 2] : 1), 18));
  }
}
export { real, byte, rgb, upright };
