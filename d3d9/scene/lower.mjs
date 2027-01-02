// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// A pixel's color as a formula, turned into SCENE3 shading steps.
// The formula is multiplied out. Each part is then a product of pictures, perhaps one color carried from the corners, and a constant, and the steps add those up.
// What follows from a single sum of what corners bring, such as how much a surface faces a sun, becomes a strip: a picture one texel high, sent once. Only the rest is worked out at the corners and sent as colors.
import { num, plus, times, text, plain } from './symbols.mjs';
const SAME = 0xe4, WIDE = 256, trim = (v, n = 18) => { if (!v || !Number.isFinite(v)) return 0; const k = 2 ** (n - 1 - Math.floor(Math.log2(Math.abs(v)))); return Math.round(v * k) / k; };
const strips = new Map(); let named = 0;
// A strip for a formula of one sum: where it starts and ends, and how strong it is at most.
export function strip(S, p, one) {
  const at = t => S.along(p, t, one); let lo = -1, hi = 1; const far = one.usage === 0 || one.usage === 5; if (far) { // places and coordinates have no end, so look for where nothing changes any more
    let r = 2 ** -10, good = false; for (; r < 2 ** 20; r *= 2) { const a = [r, r * 1.5, r * 4, r * 64].map(at), b = [-r, -r * 1.5, -r * 4, -r * 64].map(at), flat = q => Math.max(...q) - Math.min(...q) < 0.002; if (flat(a) && flat(b)) { good = true; break; } } if (!good) return null; lo = -r; hi = r; const A = at(hi), B = at(lo); for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (Math.abs(at(m) - B) < 0.002 && Math.abs(at((lo + m) / 2) - B) < 0.002) lo = m; else break; } for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (Math.abs(at(m) - A) < 0.002 && Math.abs(at((hi + m) / 2) - A) < 0.002) hi = m; else break; } }
  else { const most = Math.min(1.001, Math.hypot(...one.raw.map(r => r[0]))); lo = -Math.hypot(...one.raw.map(r => r[0])); hi = -lo; void most; }
  const v = new Float64Array(WIDE); let top = 0; for (let i = 0; i < WIDE; i++) { v[i] = at(lo + (hi - lo) * i / (WIDE - 1)); if (!Number.isFinite(v[i]) || v[i] < -0.004) return null; top = Math.max(top, v[i]); } if (!top) return { zero: true }; const scale = top <= 1.002 ? 1 : 2 ** Math.ceil(Math.log2(top)), px = new Uint8Array(WIDE * 4); for (let i = 0; i < WIDE; i++) px.fill(Math.max(0, Math.min(255, Math.round(v[i] / scale * 255))), i * 4, i * 4 + 4);
  const k = Buffer.from(px.buffer).toString('latin1'); let t = strips.get(k); if (!t) { if (strips.size > 4000) strips.clear(); strips.set(k, t = { id: 'strip' + named++, w: WIDE, h: 1, px, levels: 1 }); } return { lo, hi, scale, picture: t };
}
// C: { S, color(j): is corner color j plain bytes, run(p): numbers at the corners, maps: most pictures, art(fam): picture settings }
// Gives steps, pictures with their coordinates, colors to bake and constants.
export function lower(S, color, C) {
  // What does not fit is done again with the longest middle part worked out from averages.
  const gone = new Set(); for (let tries = 0; ; tries++) { // the one with the most steps goes first
    const said = [], o = once(S, tries ? color.map(p => S.without(p, gone)) : color, { ...C, note: k => said.push(k), baked: new Map() }), much = o.long && o.parts.length && tries < 4; if (!much) { said.forEach(C.note); if (o.long) C.note('more than 16 steps'); if (tries) C.note('shading made simpler to fit'); for (let i = 0; i < o.cost; i++) C.cost(); return o; } gone.add(o.parts.sort((a, b) => b.steps - a.steps || b.f.id - a.f.id)[0].f); }
}
function once(S, color, C) {
  let cost = 0; C.cost = () => cost++;
  let dead = false; const made = []; const notes = C.note, maps = [], steps = [], fixed = [], fixedA = [], start = new Array(16).fill(0), lanes = [null, null], phases = [], regs = new Map(); let free = 2;
  const mapOf = f => { let i = maps.indexOf(f); if (i < 0) { if (maps.length >= 8) { notes('more than eight pictures'); return null; } i = maps.push(f) - 1; } return i; };
  // Every term as pictures and the rest.
  const split = p => { const m = new Map(), put = (px, k, s) => { const key = px.join('.'); let g = m.get(key); if (!g) m.set(key, g = { px, v: num(0) }); g.v = plus(g.v, s.length ? { c: 0, t: [[k, s, s.join('.')]] } : num(k)); }; if (p.c) put([], p.c, []); for (const [k, s] of p.t) put(s.filter(i => S.defs[i].px), k, s.filter(i => !S.defs[i].px)); return [...m.values()]; };
  // Products of things that are known at the corners, multiplied out where each part is a corner's own color or can be a strip.
  const cheap = i => { const d = S.defs[i]; return d.op === 'in' ? d.usage === 10 && C.color(d.index) : !!S.single({ c: 0, t: [[1, [i], String(i)]] }); };
  const ease = p => { let o = num(p.c); for (const [k, s] of p.t) { let q = num(k); for (const i of s) { const d = S.defs[i]; let v = { c: 0, t: [[1, [i], String(i)]] }; if (d.op === 'mul' && !S.single(v)) { const a = ease(d.a), b = ease(d.b); if (a && b && a.t.length * b.t.length <= 24) v = S.spread(a, b); else return null; } else if (!cheap(i)) return null; q = S.spread(q, v); } o = plus(o, q); } return o; };
  const ramps = new Map(), ramp = (p, key) => { let r = ramps.get(key); if (r === undefined) { const one = S.single(p), s = one && strip(S, p, one); if (s && !s.zero) { const f = S.family({ kind: 'strip', one, ...s }); f.high = 1; r = f; } else r = s ?? null; ramps.set(key, r); } return r; };
  // A term of corner things: a constant times at most one corner color, and strips.
  const even = v => { const top = Math.max(Math.abs(v.c), ...v.t.map(q => Math.abs(q[0]))) || 1; return { top, v: times(v, 1 / top) }; }, near = v => v.c.toFixed(4) + v.t.map(q => q[2] + '*' + q[0].toFixed(4)).sort().join();
  const parts = (v, whole) => {
    if (whole && !plain(v) && S.single(v)) { const e = even(v), r = ramp(e.v, near(e.v)); if (r?.zero) return []; if (r) return [{ k: r.scale * e.top, strips: [r], own: null }]; }
    const e = ease(v); if (!e) return null; const o = e.c ? [{ k: e.c, strips: [], own: null }] : [];
    for (const [k, s] of e.t) { let own = null, f = k; const list = [], by = new Map(); for (const i of s) { const d = S.defs[i]; if (d.op === 'in' && d.usage === 10) { if (own) return null; own = d; } else { const one = S.single({ c: 0, t: [[1, [i], String(i)]] }); by.set(one.name, [...(by.get(one.name) ?? []), i]); } } for (const ids of by.values()) { const r = ramp({ c: 0, t: [[1, ids, ids.join('.')]] }, ids.join('.')); if (!r) return null; if (r.zero) { f = 0; break; } f *= r.scale; list.push(r); } if (f) o.push({ k: f, strips: list, own }); }
    return o;
  };
  const count = f => new Set([...maps, ...f]).size;
  // Colors worked out here and sent with the corners.
  const bake = (v, alone) => { // v: one formula for each color. Gives the places in the two colors a corner has, and how to read them
    const one = alone || v.every(p => near(p) === near(v[0])), list = one ? [v[0]] : v, key = list.map(near).join('/'), had = C.baked.get(key); if (had) return had; const q = list.map(p => C.run(p)); let lo = Infinity, hi = -Infinity; for (const a of q) for (const x of a) { if (x < lo) lo = x; if (x > hi) hi = x; } if (hi < 1.02 && hi > 1) hi = 1; if (lo > -0.01 && lo < 0) lo = 0; const size = Math.max(Math.abs(lo), Math.abs(hi)), s = size <= 1 ? 1 : 2 ** Math.ceil(Math.log2(size)), sign = lo < 0;
    const open = n => !lanes[n]?.own && (lanes[n] || !C.wants(n)); let lane = -1, at = null; for (const n of [1, 0]) { if (!open(n) || at) continue; const l = lanes[n]?.c ?? []; if (one) { const c = [3, 0, 1, 2].find(c => !l[c]); if (c !== undefined) { lane = n; at = [c, c, c]; } } else if (!l[0] && !l[1] && !l[2]) { lane = n; at = [0, 1, 2]; } } // One strength for all three, when there is no room for three.
    if (!at && !one) { const top = new Float64Array(q[0].length), k = [0, 0, 0]; let all = 0; for (let i = 0; i < top.length; i++) { top[i] = Math.max(...q.map(a => Math.abs(a[i]))); all += top[i] * top[i]; q.forEach((a, c) => { k[c] += a[i] * top[i]; }); } const name = 'one/' + key; let r = C.baked.get(name); if (r === undefined) { r = spare(top, hi, all ? k.map(v => v / all) : k); C.baked.set(name, r); if (r) notes('colors from the corners as one strength'); } if (r) return r; }
    if (!at) { dead = true; notes('more colors from the corners than fit'); return null; }
    const l = (lanes[lane] ??= { c: [] }); q.forEach((a, i) => { l.c[at[i]] = { q: a, s, sign }; }); const r = { lane, comps: at, s, sign }; C.baked.set(key, r); C.cost(); return r;
  };
  const spare = (q, hi, tint) => { const s = hi <= 1 ? 1 : 2 ** Math.ceil(Math.log2(hi)); for (const n of [1, 0]) { if (lanes[n]?.own || (!lanes[n] && C.wants(n))) continue; const l = lanes[n]?.c ?? [], c = [3, 0, 1, 2].find(c => !l[c]); if (c === undefined) continue; (lanes[n] ??= { c: [] }).c[c] = { q, s, sign: false }; cost++; return { lane: n, comps: [c, c, c], s, sign: false, tint }; } return null; };
  const own = (d, comps) => { const lane = d.index; lanes[lane] ??= { own: true, index: d.index }; return { lane, comps }; };
  // A formula for red, green and blue, or for one number, as a list of products.
  const terms = (P, alone) => {
    const sets = P.map(split), out = [], n = P.length, zero = num(0), used = sets.map(() => new Set()), groups = [];
    const fam = g => g.px.map(i => S.defs[i].f.id).join(), comp = g => g.px.map(i => S.defs[i].c);
    for (let i = 0; i < n; i++) for (const g of sets[i]) { if (used[i].has(g)) continue; used[i].add(g); const members = new Array(n).fill(null); members[i] = g; for (let j = i + 1; j < n; j++) { const may = sets[j].filter(h => !used[j].has(h) && fam(h) === fam(g)); if (!may.length) continue; const was = comp(g), score = h => comp(h).reduce((a, c, x) => a + (c === was[x] && sets.every(s => s.some(q => fam(q) === fam(g) && comp(q)[x] === c)) ? 4 : was[x] === i && c === j ? 2 : c === was[x] ? 1 : 0), 0), h = may.sort((a, b) => score(b) - score(a))[0]; used[j].add(h); members[j] = h; } groups.push(members); }
    for (const m of groups) {
      const g = m.find(Boolean), px = g.px.map((id, x) => ({ f: S.defs[id].f, comps: m.map(h => (h ? S.defs[h.px[x]].c : 0)) })), v = m.map(h => h?.v ?? zero), share = v.map(even).map(e => near(e.v)).filter((k, i) => !plain(v[i])), eased = v.map(p => parts(p, new Set(share).size < 2)), ok = eased.every(Boolean) && count([...px.map(q => q.f), ...eased.flat().flatMap(q => q.strips)].filter(f => f.kind === 'tex' || f.kind === 'strip')) <= 8 && (eased.every(e => e.length <= 4) || px.length > 2);
      if (ok) { const by = new Map(), base = q => q.strips.map(f => f.id).sort().join() + '/' + (q.own ? q.own.index : ''), every = q => q.own && eased.every(l => l.some(o => base(o) === base(q) && o.own.c === q.own.c)); eased.forEach((list, i) => list.forEach(q => { const k = base(q) + (q.own ? (every(q) ? 'x' + q.own.c : q.own.c === i || n === 1 ? 's' : 'y' + q.own.c) : ''); let e = by.get(k); if (!e) by.set(k, e = { strips: q.strips, k: new Array(n).fill(0), own: new Array(n).fill(null) }); e.k[i] += q.k; e.own[i] = q.own; })); for (const e of by.values()) { const d = e.own.find(Boolean); out.push({ k: e.k, px: [...px, ...e.strips.map(f => ({ f, comps: new Array(n).fill(3) }))], lit: d ? own(d, e.own.map((q, i) => q?.c ?? (d.c === 3 ? 3 : i))) : null }); for (const f of e.strips) mapOf(f); } }
      else { const b = bake(v, alone); if (!b) { out.push({ k: v.map(p => { const a = C.run(p); let s = 0; for (const x of a) s += x; return s / (a.length || 1); }), px, lit: null }); continue; } if (b.sign) { out.push({ k: new Array(n).fill(2 * b.s), px, lit: b }, { k: new Array(n).fill(-b.s), px, lit: null }); } else out.push({ k: b.tint ? b.tint.map(v => v * b.s) : new Array(n).fill(b.s), px, lit: b }); }
      for (const q of px) if (q.f.kind === 'tex') mapOf(q.f);
    }
    return out;
  };
  // Pictures come before what is made from them: a part that must be held between 0 and 1 gets a register first.
  const settle = f => { let r = regs.get(f); if (r !== undefined) return r; const live = [...Array(4).keys()].filter(c => f.args[c]), even = live.every(c => text(f.args[c]) === text(f.args[live[0]])) || live.length === 1, P = [0, 1, 2].map(c => f.args[even ? live[0] : c] ?? num(0)), A = f.args[even ? live[0] : 3] ?? num(0); gather([...P, A]); if (free > 3) { dead = true; notes('more steps held in mind than fit'); regs.set(f, null); return null; } r = { n: free++, even }; regs.set(f, r); phase(P, A, r.n, f); made.push({ f, steps: Math.max(phases.at(-1)[0].length, phases.at(-1)[1].length) }); return r; };
  const gather = list => { for (const p of list) for (const [, s] of p.t) for (const i of s) { const d = S.defs[i]; if (d.px && d.f.kind !== 'tex') settle(d.f); } };
  const code = c => c[0] | c[1] << 2 | c[2] << 4, rgbCode = c => (c[0] === 0 && c[1] === 1 && c[2] === 2 ? 0x24 : code(c));
  const emit = (list, n, acc, half, f) => { // n: 3 for colors and 1 for alpha
    const ops = [], src = (q, only) => { if (q.t === 'eighth') return n === 3 ? { v: 14, kc: q.n } : { v: 6, ka: q.n }; if (q.t === 'one') return { v: n === 3 ? 12 : 6, ka: n === 3 ? undefined : 0 }; if (q.t === 'fix') return n === 3 ? { v: 14, kc: 12 + q.n } : { v: 6, ka: 28 + q.n }; if (q.t === 'reg') return { v: n === 3 ? q.n * 2 + (q.a ? 1 : 0) : q.n }; if (q.t === 'map') return n === 3 ? (q.comps.every(c => c === 3) ? { v: 9, map: q.n, swA: 3 } : { v: 8, map: q.n, sw: rgbCode(q.comps) }) : { v: 4, map: q.n, swA: q.comps[0] }; return n === 3 ? (q.comps.every(c => c === 3) ? { v: 11, lit: q.n, lsA: 3 } : { v: 10, lit: q.n, ls: rgbCode(q.comps) }) : { v: 5, lit: q.n, lsA: q.comps[0] }; };
    const nil = { v: n === 3 ? 15 : 7 }, step = (b, c, d, o = {}) => { const s = [nil, src(b), src(c), d ?? nil], r = { half, src: s.map(q => q.v), bias: o.bias ?? 0, sub: o.sub ? 1 : 0, clamp: o.clamp ?? 1, scale: 0, to: o.to }; for (const q of s) for (const k of ['kc', 'ka', 'map', 'sw', 'swA', 'lit', 'ls', 'lsA']) if (q[k] !== undefined) { if (r[k] !== undefined && r[k] !== q[k]) r.clash = true; r[k] = q[k]; } return r; };
    const self = { v: n === 3 ? acc * 2 : acc }; let sum = new Array(n).fill(0); const jobs = [];
    for (const t of list) { const F = []; let dead = false; for (const q of t.px) { if (q.f.kind === 'tex' || q.f.kind === 'strip') { const m = mapOf(q.f); if (m === null) { dead = true; break; } F.push({ t: 'map', n: m, comps: q.comps }); } else { const r = regs.get(q.f); if (!r) { t.k = t.k.map(v => v * 0.5); continue; } F.push({ t: 'reg', n: r.n, a: n === 3 && !r.even && q.comps.every(c => c === 3) }); } } if (dead) continue; if (t.lit) F.push({ t: 'lit', n: t.lit.lane, comps: t.lit.comps });
      if (!F.length) { sum = sum.map((v, i) => v + t.k[i]); continue; } for (const sign of [1, -1]) { const k = t.k.map(v => Math.max(0, v * sign)), top = Math.max(...k); if (top < 0.002) continue; const times = Math.max(1, Math.ceil(top - 0.004)), part = k.map(v => Math.min(1, v / times)), same = part.every(v => v > 0.998); void times; void part; void same; jobs.push({ F: F.slice(), k, top, sub: sign < 0 }); } }
    // Everything may be counted in halves or quarters and made larger at the end, which saves adding things many times over.
    const turns = (j, z) => Math.max(1, Math.ceil(j.top / z - 0.004)), total = z => jobs.reduce((a, j) => a + turns(j, z), 0), zoom = jobs.length && f !== 'above' ? [1, 2, 4].reduce((a, z) => (total(z) + z < total(a) + a ? z : a)) : 1; for (const j of jobs) { j.times = Math.min(8, turns(j, zoom)); const part = j.k.map(v => Math.min(1, v / j.times / zoom)); j.part = part.every(v => v > 0.998) ? null : part; } sum = sum.map(v => v / zoom);
    jobs.sort((a, b) => a.sub - b.sub); for (const j of jobs) {
      const e8 = j.part && j.part.every(v => Math.abs(v - j.part[0]) < 0.001) ? j.part[0] * 8 : 0; if (e8 > 0.5 && Math.abs(e8 - Math.round(e8)) < 0.01) j.F.push({ t: 'eighth', n: 8 - Math.round(e8) }); else if (j.part) { const store = n === 3 ? fixed : fixedA, v = j.part.map(x => Math.round(x * 255)), key = v.join(); let i = store.findIndex(q => q.join() === key); if (i < 0) { if (store.length < 4) i = store.push(v) - 1; else { notes('more than four constants'); i = store.map((q, x) => [q.reduce((a, b, c) => a + Math.abs(b - v[c]), 0), x]).sort((a, b) => a[0] - b[0])[0][1]; } } j.F.push({ t: 'fix', n: i }); }
      const F = j.F; while (F.length > 2) { const a = F.shift(), x = F.findIndex(q => { const s = step(a, q); return !s.clash; }), b = x < 0 ? { t: 'one' } : F.splice(x, 1)[0]; ops.push(step(a, b, null, { to: 1 })); F.unshift({ t: 'reg', n: 1 }); }
      let [a, b = { t: 'one' }] = F; if (step(a, b).clash) { ops.push(step(a, { t: 'one' }, null, { to: 1 })); a = { t: 'reg', n: 1 }; } for (let i = 0; i < j.times; i++) ops.push(step(a, b, self, { to: acc, clamp: 0, sub: j.sub }));
    }
    sum.forEach((v, i) => { start[acc * 4 + (n === 3 ? i : 3)] = Math.max(-1024, Math.min(1023, Math.round(v * 255))); }); if (!ops.length) ops.push(step({ t: 'one' }, { t: 'one' }, self, { to: acc })), ops[0].src = [nil.v, nil.v, nil.v, self.v], delete ops[0].ka; ops.at(-1).clamp = 1; ops.at(-1).scale = { 1: 0, 2: 1, 4: 2 }[zoom]; return ops;
  };
  const phase = (P, A, acc, f) => {
    const c = emit(terms(P, false), 3, acc, 'c'), a = emit(terms([A], true), 1, acc, 'a');
    if (f?.kind === 'above') for (const [l, n] of [[c, 3], [a, 1]]) { const z = n === 3 ? 15 : 7, me = n === 3 ? acc * 2 : acc; for (let i = 0; i < 1; i++) l.push({ half: l[0].half, src: [me, z, n === 3 ? 12 : 6, z], bias: 3, sub: 0, clamp: 1, scale: 3, to: acc, ...(n === 1 ? { ka: 0 } : {}) }); } // one where it is above nothing at all
    if (f?.kind === 'square') for (let i = 0; i < f.m; i++) for (const [l, n] of [[c, 3], [a, 1]]) { const z = n === 3 ? 15 : 7, me = n === 3 ? acc * 2 : acc; l.push({ half: l[0].half, src: [z, me, me, z], bias: 0, sub: 0, clamp: 1, scale: 0, to: acc }); }
    phases.push([c, a, acc]);
  };
  gather(color); phase(color.slice(0, 3), color[3], 0, null);
  // Color and alpha share a step where they ask for the same picture and corner color.
  for (const [c, a, acc] of phases) { let i = 0, j = 0; const agree = (x, y) => ['map', 'lit'].every(k => x[k] === undefined || y[k] === undefined || x[k] === y[k]) && (x.swA === undefined || y.swA === undefined || x.swA === y.swA) && (x.lsA === undefined || y.lsA === undefined || x.lsA === y.lsA), idle = half => (half === 'c' ? { src: [15, 15, 15, acc * 2], bias: 0, sub: 0, clamp: 0, scale: 0, to: acc } : { src: [7, 7, 7, acc], bias: 0, sub: 0, clamp: 0, scale: 0, to: acc });
    while (i < c.length || j < a.length) { let x = c[i], y = a[j]; if (x && y && !agree(x, y)) { const ahead = a.length - j > c.length - i; if (ahead) x = null; else y = null; } if (x) i++; if (y) j++; x ??= idle('c'); y ??= idle('a'); const map = x.map ?? y.map, lit = x.lit ?? y.lit; steps.push([...x.src, ...y.src, x.bias, x.sub, x.clamp, x.scale, x.to, y.bias, y.sub, y.clamp, y.scale, y.to, x.kc ?? 0, y.ka ?? 0, map ?? -1, map ?? 0, lit ?? 7, lit === undefined ? SAME : (x.ls ?? 0x24) | (y.lsA ?? x.lsA ?? 3) << 6, map === undefined ? SAME : (x.sw ?? 0x24) | (y.swA ?? x.swA ?? 3) << 6]); } }
  const long = steps.length > 16 || dead || new Set(steps.filter(q => q[20] >= 0).map(q => q[20] + '/' + q[24])).size > 8; if (steps.length > 16) steps.splice(15, steps.length - 16);
  const colors = new Array(32).fill(0); start.forEach((v, i) => { colors[i] = v; }); fixed.forEach((v, i) => v.forEach((x, c) => { colors[16 + i * 4 + c] = x; })); fixedA.forEach((v, i) => { colors[16 + i * 4 + 3] = v[0]; });
  return { steps, maps, lanes, colors, long, parts: made, cost };
}
export { trim };
