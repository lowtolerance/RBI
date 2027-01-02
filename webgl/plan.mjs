// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// A shader pair run once, with its uniforms unknown. What is left is a list of the steps that matter to the result, without
// the loops, calls and branches around them. Filling in numbers for one drawing call then takes a small part of the time.
import { Symbols, num, plain, plus, times, text, ZERO, ONE } from '../d3d9/scene/symbols.mjs';
import { within } from './glsl.mjs';
export const PART = 200; // attributes, as kinds of input
class Recorder extends Symbols {
  recording = true;
  mul(a, b) { return super.mul(a, b, false); }
  fn(op, p, at, k) { const n = this.defs.length, r = super.fn(op, p, at, k); if (this.defs.length > n) this.defs.at(-1).where = at; return r; }
  redo(f, args, n, c) { return this.make(`redo${n}.${c}(${args.map(text)})`, { op: 'redo', f, args, n, c, low: -Infinity, high: Infinity }); }
  free(op, i) { return this.make(op + i, { op, i, low: -Infinity, high: Infinity }); }
}
export class Plan {
  // fixed: whether a uniform's numbers are known already, because they steer the shader.
  constructor(p, { fixed, front, size, points }) {
    const S = this.S = new Recorder(), rest = (i, v) => (v ? num(v) : ZERO); S.corners = true; let taken = 0; const world = { slope: (a, axis) => a.map(v => (plain(v) ? ZERO : S.make(`slope${axis}(${text(v)})`, { op: 'slope', axis, args: [v], low: -Infinity, high: Infinity }))), size, sample: (unit, o) => { const args = [...o.at, ...(o.by ? [o.by] : []), ...(o.lod ? [o.lod] : [])], k = `tex${unit}.${o.kind}.${o.whole}.${o.px}(${args.map(text)})/${o.by ? 1 : 0}${o.lod ? 1 : 0}`; let f = S.ids.get(k); if (f === undefined) { S.ids.set(k, f = { id: taken++, unit, o, n: o.at.length }); } return [0, 1, 2, 3].map(c => S.make(k + c, { op: 'tex', f, c, args, low: -Infinity, high: Infinity })); } };
    const given = stage => [...p.vars[stage].map(q => [q.v, Array.from({ length: q.n }, (_, i) => (fixed(q.at + i) ? rest(i, p.values[q.at + i]) : S.free('uni', q.at + i)))]), ...(stage ? p.f : p.v).blocks.map(b => { const i = p.blocks.findIndex(x => x.name === b.name); return [b.v, Array.from({ length: b.v.t.size }, (_, j) => S.make(`blk${i}.${j}`, { op: 'blk', block: i, i: j, low: -Infinity, high: Infinity }))]; })], view = i => S.free('view', i);
    const ins = p.attrs.map((a, i) => [a.v, Array.from({ length: a.wide * a.n }, (_, k) => S.input(PART + i, k / a.n | 0, k % a.n))]), v = p.v.run(S, { ...world, special: { gl_VertexID: [S.input(97, 0, 0)], gl_InstanceID: [view(4)] } }, [...given(0), ...ins]); this.clip = v.gl('gl_Position'); this.point = v.gl('gl_PointSize')?.[0] ?? null; this.corners = S.defs.length; S.corners = false;
    const clip = this.clip, pairs = p.pairs.map(([i, o]) => [i, o ? v.get(o) : new Array(i.t.size).fill(ZERO)]), frag = () => { const q = S.fn('rcp', clip[3], { n: 'fc', c: 3 }); return [0, 1].map(c => plus(S.mul(S.mul(clip[c], q), view(c + 2)), view(c))).concat([plus(times(S.mul(clip[2], q), 0.5), num(0.5)), q]); };
    const f = clip ? p.f.run(S, { ...world, special: { gl_FragCoord: p.f.uses.has('gl_FragCoord') ? frag() : [ZERO, ZERO, ZERO, ONE], gl_FrontFacing: [front ? ONE : ZERO], gl_PointCoord: points ? [plus(times(S.input(5, 15, 0), 0.5), num(0.5)), plus(times(S.input(5, 15, 1), 0.5), num(0.5))] : [ZERO, ZERO] } }, [...given(1), ...pairs]) : null;
    if (f) { const c = f.gl('gl_FragColor') ?? (p.out ? f.get(p.out).slice(0, 4) : f.gl('gl_FragData')?.slice(0, 4)) ?? [ZERO, ZERO, ZERO, ONE]; while (c.length < 4) c.push(c.length === 3 ? ONE : ZERO); this.color = c; this.kill = f.kill; } this.notes = [...S.notes]; this.first = this.reach([...(clip ?? []), ...(this.point ? [this.point] : [])]); this.second = f ? this.reach([...this.color, ...this.kill]).filter(i => !this.first.includes(i)) : [];
  }
  get slopes() { return (this.slope ??= [...this.first, ...this.second].some(i => this.S.defs[i].op === 'slope')); }
  // Whether an attribute matters to what is seen.
  uses(i) { return (this.used ??= new Set([...this.first, ...this.second].map(j => this.S.defs[j]).filter(d => d.op === 'in' && d.usage >= PART).map(d => d.usage - PART))).has(i); }
  // How many different pictures it may read for one pixel.
  get units() { return (this.unit ??= new Set(this.second.map(i => this.S.defs[i]).filter(d => d.op === 'tex' && d.f.o.px).map(d => d.f.unit)).size); }
  // Which steps some results need, in order.
  reach(list) { const met = new Set(), look = p => { for (const [, s] of p.t) for (const i of s) { if (met.has(i)) continue; met.add(i); const d = this.S.defs[i]; if (d.a) look(d.a); if (d.b) look(d.b); if (d.args) d.args.forEach(look); } }; list.forEach(look); return [...met].sort((a, b) => a - b); }
  // How directly each attribute decides where corners go.
  places() { const o = new Map(), met = new Set(), look = (p, k) => { for (const [, s] of p.t) for (const i of s) { const d = this.S.defs[i]; if (d.op === 'in' && d.usage >= PART) o.set(d.usage - PART, (o.get(d.usage - PART) ?? 0) + k); if (met.has(i)) continue; met.add(i); for (const v of [d.a, d.b, ...(d.args ?? [])]) if (v) look(v, k * 0.7); } }; for (const q of this.clip) look(q, 1); return o; }
  // Fills in one call's numbers. env: { input(d), values, blocks, view, world }
  start(S, env) { return { S, env, known: [], seen: new Map() }; }
  fill(run, list, px) {
    const { S, env, known, seen } = run, defs = this.S.defs, go = p => { if (!p.t.length) return p; let o = null; for (const [k, s] of p.t) { const q = known[s[0]]; o = o ? plus(o, q, k) : times(q, k); } return p.c ? plus(o, num(p.c)) : o; };
    within(S, env.world, px, () => { for (const i of list) { const d = defs[i]; S.corners = i < this.corners; if (d.dull > 0) { d.dull--; S.dull = true; } switch (d.op) {
      case 'in': known[i] = env.input(d); break; case 'uni': { const v = env.values[d.i]; known[i] = v ? num(v) : ZERO; break; } case 'blk': known[i] = env.blocks[d.block][d.i]; break; case 'view': known[i] = num(env.view[d.i]); break;
      case 'mul': known[i] = S.mul(go(d.a), go(d.b), true); break; case 'redo': known[i] = d.f(...d.args.map(go), d.n, d.c); break; case 'slope': known[i] = env.world.slope(d.args.map(go), d.axis)[0]; break;
      case 'tex': { let t = seen.get(d.f.id); if (!t) { const a = d.args.map(go), o = { ...d.f.o, at: a.slice(0, d.f.n), by: null, lod: null }; let j = d.f.n; if (d.f.o.by) o.by = a[j++]; if (d.f.o.lod) o.lod = a[j]; seen.set(d.f.id, t = env.world.sample(d.f.unit, o)); } known[i] = t[d.c]; break; }
      case 'pick': { const a = go(d.args[0]), { base, step, len, c } = d, at = v => base + Math.max(0, Math.min(len - 1, Math.round(v))) * step + c; known[i] = plain(a) ? num(env.values[at(a.c)]) : S.make(`pick${base}.${step}.${c}(${text(a)})`, { op: 'calc', args: [a], low: -Infinity, high: Infinity, run: (g, n) => { const x = g(a), r = new Float64Array(n); for (let j = 0; j < n; j++) r[j] = env.values[at(x[j])]; return r; } }); break; }
      case 'calc': { const a = d.args.map(go); known[i] = a.every(plain) ? num(d.run(v => new Float64Array(1).fill(v.c), 1, a)[0]) : S.make(`${d.name}(${a.map(text)})`, { ...d, args: a }); break; } default: known[i] = S.fn(d.op, go(d.a), d.where, d.k);
    }
      // A length that turned out to vary most likely varies again. Finding out takes a while, so it is tried only now and then.
      if (S.dull) S.dull = false; else if ((d.op === 'rsq' || d.op === 'redo') && !plain(known[i])) d.dull = 60;
    } }); S.corners = false; run.go = go; return go;
  }
}
