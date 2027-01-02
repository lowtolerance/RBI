// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Formulas as WebGL shaders need them. They bend pictures' colors more than Direct3D's did, mostly to lift them for the screen.
// A function of a single picture's color needs no arithmetic for each pixel: the picture is changed once, and sent like that.
import { Symbols, num, plain, plus, times, text, of, ZERO, ONE } from '../d3d9/scene/symbols.mjs';
const clean = v => (Number.isFinite(v) ? v : 0); let made = 0;
// The same picture with every number passed through a function, held between low and high.
export function bend(t, key, f) {
  t.bent ??= new Map(); let b = t.bent.get(key); if (b) return b; const v = Float64Array.from({ length: 256 }, (_, i) => clean(f(i / 255))), px = t.px; const met = new Uint8Array(256); for (let i = 0; i < px.length; i += px.length > 4e6 ? 7 : 1) met[px[i]] = 1; let lo = 0, hi = 0; for (let i = 0; i < 256; i++) if (met[i]) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; } hi = hi > 1 || (hi > 0 && hi < 0.25) ? hi : 1; const k = 255 / (hi - lo), map = Uint8Array.from(v, q => Math.max(0, Math.min(255, Math.round((q - lo) * k))));
  const o = new Uint8Array(px.length); for (let i = 0; i < px.length; i++) o[i] = map[px[i]]; b = { lo, scale: hi - lo, t: { id: t.id + '~' + made++, w: t.w, h: t.h, levels: t.levels, px: o } }; t.bent.set(key, b); return b;
}
export class Glass extends Symbols {
  constructor() { super(); this.bends = new Map(); this.fit = false; }
  member(f, c) { return this.fit ? this.make(`px${f.id}.${c}`, { op: 'in', usage: 99, index: f.id, f, c, low: 0, high: 1 }) : super.member(f, c); }
  single(p) { if (p.one !== undefined) return p.one; const o = super.single(p); return o && o.usage === 99 ? (p.one = null) : o; }
  // A formula that is one number from one picture, times and plus plain numbers.
  pure(p) { if (p.t.length !== 1 || p.t[0][1].length !== 1) return null; const d = this.defs[p.t[0][1][0]]; return d.px && d.f.kind === 'tex' ? { d, k: p.t[0][0], add: p.c } : null; }
  bent(d, key, f) { const k = d.f.id + '/' + key, b = bend(d.f.t, key, f); let g = this.bends.get(k); if (!g) this.bends.set(k, g = this.family({ ...d.f, mean: null, t: b.t })); return plus(num(b.lo), super.member(g, d.c), b.scale); }
  forPixels(op, p, at, k) {
    const one = this.pure(p); if (one && !(op === 'sat' && this.range(p)[0] >= 0 && this.range(p)[1] <= 1)) return this.bent(one.d, `${op}${k ?? ''}(${one.k}*x+${one.add})`, x => of({ op, k }, one.k * x + one.add));
    if (op === 'ge') { const bare = p.t.every(q => q[0] < 0) && p.c < 0.01 && p.c >= 0; if (bare) return ZERO; } // less than next to nothing: the dark end of a color curve
    if (op === 'max0' || op === 'sat' || op === 'min1') { const [lo, hi] = this.range(p); if (op === 'max0' && lo >= -0.06 && hi <= 1.06) return p; if (lo >= -0.06 && hi <= 1.06) return p; if (op === 'max0' && this.glows(p)) return p; }
    if (op === 'pow' && k < 1 || op === 'rcp' || op === 'exp' || op === 'log' || (op === 'pow' && Math.abs(Math.log2(k) - Math.round(Math.log2(k))) > 0.02)) { const q = this.spreadOut(op, p, at, k); if (q) return q; }
    if (op === 'max0' && p.c < 0 && p.t.length > 1 && new Set(p.t.flatMap(q => q[1].map(i => this.defs[i])).filter(d => d.px).map(d => d.c)).size > 1) return this.part('sat', p, at); // a picture of directions, and a sun
    return super.forPixels(op, p, at, k);
  }
  glows(p) { const [lo] = this.range(p); return lo >= -0.06; }
  // f(picture x light + more), with light and more known at the corners. Right where the picture is black and where it is
  // white, and in between as the same function of the picture alone, which is exact without the "more".
  spreadOut(op, p, at, k) {
    const groups = new Map(); let rest = num(p.c); for (const q of p.t) { const px = q[1].filter(i => this.defs[i].px), s = q[1].filter(i => !this.defs[i].px), part = s.length ? { c: 0, t: [[q[0], s, s.join('.')]] } : num(q[0]); if (!px.length) { rest = plus(rest, part); continue; } const key = px.join('.'), g = groups.get(key); if (g) g.v = plus(g.v, part); else groups.set(key, { px, v: part }); }
    const list = [...groups.values()], weight = g => { const [a, b] = this.range(g.v), v = Math.max(Math.abs(a), Math.abs(b)); return Number.isFinite(v) ? v : 1e6; }; if (!list.length || list.some(g => g.px.some(i => this.defs[i].f.kind !== 'tex'))) return null; if (list.length > 1) { if (list.length > 6) return null; list.sort((a, b) => weight(b) - weight(a)); this.note('one curve for several pictures'); for (const g of list.slice(1)) { const mean = g.px.reduce((v, i) => v * this.average(this.defs[i].f)[this.defs[i].c], 1); rest = plus(rest, g.v, mean); } }
    const { px, v } = list[0], F = (q, n) => super.fn(op, q, { n: at.n + n, c: at.c }, k), low = F(rest, '0'), high = F(plus(rest, v), '1'), e = op === 'pow' ? k : 1; let shape = ONE; for (const i of px) { const d = this.defs[i]; shape = this.spread(shape, e === 1 ? { c: 0, t: [[1, [i], String(i)]] } : this.bent(d, `pow${e}(1*x+0)`, x => x ** e)); } const gap = plus(high, low, -1); if (shape.t.length * Math.max(1, gap.t.length) > 60) return null; return plus(low, plain(gap) ? times(shape, gap.c) : this.spread(shape, gap));
  }
  // A formula all the way down, as a short number. Equal ones are equal whatever their steps are numbered.
  deep(p) { let a = 0x811c9dc5, b = 0x1b873593; const add = s => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13); } }; add(String(p.c)); for (const [k, s] of p.t) { add('+' + k); for (const i of s) { const d = this.defs[i]; add(d.deep ??= d.op === 'in' ? `i${d.usage}.${d.index}.${d.c}` : d.op === 'calc' && !d.name ? (d.only = 'x' + Math.random()) : d.op + (d.k ?? '') + (d.name ?? '') + '(' + [d.a, d.b, ...(d.args ?? [])].filter(Boolean).map(q => this.deep(q)) + ')'); } } return (a >>> 0) + '.' + (b >>> 0); }
  // Forgets what was worked out, or only what depends on the color a picture is taken to have.
  forget(all) { for (const d of this.defs) if (all || this.tinted(d)) d.at = undefined; }
  tinted(d) { if (d.tint !== undefined) return d.tint; d.tint = false; const look = p => p.t.some(([, s]) => s.some(i => this.tinted(this.defs[i]))); return (d.tint = d.usage === 99 || !!(d.a && look(d.a)) || !!(d.b && look(d.b)) || !!d.args?.some(look)); }
  length(p) { return this.dull ? 0 : super.length(p); }
}
export const trouble = k => /^".*" of a picture|too long|^powers of pictures|^colors above 1 in|^several|simpler to fit|more than|one curve|more colors|as one strength|held in mind|^negative/.test(k);
void text;
