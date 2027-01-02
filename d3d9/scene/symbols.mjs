// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Sums of products of symbols, which is what shader arithmetic is once its constants are known.
// A formula is { c, t }: a number, and terms [factor, symbols, name]. Symbols are numbered, and equal ones are one.
const term = (k, s) => [k, s, s.length === 1 ? String(s[0]) : s.join('.')];
export const num = c => ({ c, t: [] }), ZERO = num(0), ONE = num(1), MANY = 72;
export const plain = p => !p.t.length;
export const text = p => (p.t.length === 0 ? String(p.c) : (p.text ??= p.t.length === 1 ? p.c + '|' + p.t[0][0] + '*' + p.t[0][2] : p.c + p.t.map(q => '|' + q[0] + '*' + q[2]).sort().join('')));
export function plus(a, b, k = 1) { if (!b.t.length) return b.c ? { c: a.c + b.c * k, t: a.t } : a; const t = a.t.slice(), n = t.length; for (const q of b.t) { let i = 0; while (i < n && t[i][2] !== q[2]) i++; if (i < n) t[i] = [t[i][0] + q[0] * k, q[1], q[2]]; else t.push(k === 1 ? q : [q[0] * k, q[1], q[2]]); } return { c: a.c + b.c * k, t: t.some(q => !q[0]) ? t.filter(q => q[0]) : t }; }
export function times(a, k) { return !k ? ZERO : k === 1 ? a : { c: a.c * k, t: a.t.map(q => [q[0] * k, q[1], q[2]]) }; }
const S = { max0: v => Math.max(0, v), min1: v => Math.min(1, v), sat: v => Math.max(0, Math.min(1, v)), rcp: v => 1 / v, rsq: v => 1 / Math.sqrt(Math.abs(v)), exp: v => 2 ** v, log: v => (v ? Math.log2(Math.abs(v)) : -127), frc: v => v - Math.floor(v), ge: v => (v >= 0 ? 1 : 0), sgn: Math.sign, sin: Math.sin, cos: Math.cos, near: Math.round };
const safe = v => (Number.isFinite(v) ? v : v > 0 ? 1e9 : v < 0 ? -1e9 : 0);
export const of = (d, v) => safe(d.op === 'pow' ? Math.abs(v) ** d.k : S[d.op](v));

const ROUGH = new Set(['ge', 'frc', 'sgn', 'near', 'table']); // jumps. A vertex shader's are only looked at in the corners, and a strip would show them in between
export class Symbols {
  constructor() { this.defs = []; this.ids = new Map(); this.families = []; this.notes = new Set(); }
  note(k) { this.notes.add(k); }
  make(key, def) { let i = this.ids.get(key); if (i === undefined) { this.ids.set(key, i = this.defs.length); if (this.corners && ROUGH.has(def.op)) def.rough = true; this.defs.push(def); } return { c: 0, t: [term(1, [i])] }; }
  // What a corner brings. Ranges are known for some.
  input(usage, index, c, low = -Infinity, high = Infinity) { return this.make(`in${usage}.${index}.${c}`, { op: 'in', usage, index, c, low, high }); }
  pixel(p) { return p.t.some(q => q[1].some(i => this.defs[i].px)); }
  // Whether it is worked out for pixels from a picture, or can be known at the corners.
  family(f) { f.id = this.families.length; this.families.push(f); return f; }
  member(f, c) { return this.make(`px${f.id}.${c}`, { op: 'px', px: true, f, c, low: 0, high: f.high ?? 1 }); }
  range(p) { return p.t.length === 0 ? [p.c, p.c] : (p.range ??= this.span(p)); }
  span(p) { let a = p.c, b = p.c; for (const [k, s] of p.t) { let l = 1, h = 1; for (let i = 0; i < s.length; i++) { const d = this.defs[s[i]]; let u = d.low, v = d.high; if (s[i + 1] === s[i]) { i++; const m = Math.max(Math.abs(u), Math.abs(v)); u = u > 0 || v < 0 ? Math.min(u * u, v * v) : 0; v = m * m; } const q = [l * u, l * v, h * u, h * v].map(x => (Number.isNaN(x) ? 0 : x)); l = Math.min(...q); h = Math.max(...q); } a += Math.min(k * l, k * h); b += Math.max(k * l, k * h); } return [Number.isNaN(a) ? -Infinity : a, Number.isNaN(b) ? Infinity : b]; }
  // At corners a product is a symbol of its own, so positions stay sums. With a picture in it, it is multiplied out, since each part may come from another picture.
  mul(a, b, out = false) {
    if (!a.t.length) return times(b, a.c); if (!b.t.length) return times(a, b.c);
    if (out) out = this.pixel(a) || this.pixel(b); if (out && a.t.length * b.t.length <= MANY) return this.spread(a, b);
    if (out) { this.note('a formula too long to multiply out'); return times(this.pixel(a) ? this.middle(a) : a, 1).t.length ? this.mul(this.middle(a), this.middle(b)) : times(b, this.middle(a).c); }
    const [A, B] = text(a) < text(b) ? [a, b] : [b, a], r = this.range(A), q = this.range(B), e = [r[0] * q[0], r[0] * q[1], r[1] * q[0], r[1] * q[1]].map(v => (Number.isNaN(v) ? 0 : v)); return this.make(`mul(${text(A)},${text(B)})`, { op: 'mul', a: A, b: B, low: Math.min(...e), high: Math.max(...e) });
  }
  spread(a, b) { let o = { c: a.c * b.c, t: [] }; const m = new Map(), put = (k, s) => { const q = term(k, s), h = m.get(q[2]); if (h) h[0] += k; else m.set(q[2], q); }; if (b.c) for (const q of a.t) put(q[0] * b.c, q[1]); if (a.c) for (const q of b.t) put(q[0] * a.c, q[1]); for (const q of a.t) for (const r of b.t) put(q[0] * r[0], [...q[1], ...r[1]].sort((x, y) => x - y)); o.t = [...m.values()].filter(q => q[0]); return o; }
  // Pictures are taken to be their average where nothing better can be done.
  middle(p) { let o = num(p.c); for (const [k, s] of p.t) { let f = k; const r = []; for (const i of s) { const d = this.defs[i]; if (d.px) f *= this.average(d.f)[d.c]; else r.push(i); } o = plus(o, r.length ? { c: 0, t: [term(f, r)] } : num(f)); } return o; }
  average(f) { if (f.mean) return f.mean; if (f.kind === 'strip') return (f.mean = [0.5, 0.5, 0.5, 0.5]); if (f.kind !== 'tex') return (f.mean = [0, 1, 2, 3].map(c => { const p = f.args[c] && this.middle(f.args[c]), v = p && plain(p) ? p.c : 0.5; return f.kind === 'above' ? (v > 0 ? 1 : 0) : Math.max(0, Math.min(1, v)) ** (f.kind === 'square' ? 2 ** f.m : 1); })); let m = f.t.mean; if (!m) { const px = f.t.px, step = Math.max(1, px.length >> 14) * 4; m = [0, 0, 0, 0]; let n = 0; for (let i = 0; i < px.length; i += step, n++) for (let c = 0; c < 4; c++) m[c] += px[i + c]; f.t.mean = m = m.map(v => v / n / 255); } return (f.mean = m); }
  // A function of one formula. `at` tells which instruction and part, for those that work on pixels.
  fn(op, p, at, k) {
    if (!p.t.length) return num(of({ op, k }, p.c)); const [lo, hi] = this.range(p), only = p.t.length === 1 && !p.c && p.t[0][0] === 1 && p.t[0][1].length === 1 ? this.defs[p.t[0][1][0]] : null;
    if (op === 'sat') { if (lo >= 0 && hi <= 1) return p; if (hi <= 0) return ZERO; if (lo >= 1) return ONE; if (only?.op === 'max0' || only?.op === 'min1') return this.fn('sat', only.a, at); }
    if (op === 'max0') { if (lo >= 0) return p; if (hi <= 0) return ZERO; if (only?.op === 'min1') return this.fn('sat', only.a, at); if (only?.op === 'sat') return p; }
    if (op === 'min1') { if (hi <= 1) return p; if (lo >= 1) return ONE; if (only?.op === 'max0') return this.fn('sat', only.a, at); }
    if (op === 'ge') { if (lo >= 0) return ONE; if (hi < 0) return ZERO; }
    if (op === 'pow' && k === 1) return p; if (op === 'pow' && k === 0) return ONE;
    if (op === 'exp' && p.t.length === 1 && p.t[0][1].length === 1 && this.defs[p.t[0][1][0]].op === 'log') return times(this.fn('pow', this.defs[p.t[0][1][0]].a, at, p.t[0][0]), 2 ** p.c);
    if (op === 'rsq' || op === 'rcp') { const q = op === 'rsq' ? this.length(p) : 0; if (q) return num(1 / Math.sqrt(q)); }
    if (this.pixel(p)) return this.forPixels(op, p, at, k);
    const low = { max0: Math.max(0, lo), min1: lo, sat: 0, ge: 0, frc: 0, exp: 0, rsq: 0, sgn: -1, sin: -1, cos: -1, pow: 0 }[op] ?? -Infinity, high = { max0: hi, min1: 1, sat: 1, ge: 1, frc: 1, sgn: 1, sin: 1, cos: 1, pow: hi <= 1 && lo >= -1 ? 1 : Infinity }[op] ?? Infinity;
    return this.make(`${op}${k ?? ''}(${text(p)})`, { op, k, a: p, low, high });
  }
  // What the client can do for every pixel: hold between 0 and 1, tell whether something is above 0, and square.
  forPixels(op, p, at, k) {
    if (op === 'max0' || op === 'sat' || op === 'min1') { const [lo, hi] = this.range(p); if (op === 'min1' && lo < 0) this.note('negative colors'); if (op === 'max0' && hi > 1.01) this.note('colors above 1 in the middle of a formula'); return this.part('sat', p, at); }
    if (op === 'ge') return plus(ONE, this.part('above', times(p, -1), at), -1); // at least 0 is not below 0
    if (op === 'pow') { const m = Math.max(0, Math.round(Math.log2(k))); if (Math.abs(2 ** m - k) > 0.01) this.note('powers of pictures, to the nearest that squaring gives'); return m ? this.part('square', p, at, m) : p; }
    if (op === 'rsq') return num(1 / Math.sqrt(Math.max(1e-4, this.usual(p)))); // a picture of directions is taken to hold directions of one length, which is its usual one
    this.note(`"${op}" of a picture`); return this.fn(op, this.middle(p), at);
  }
  // What a formula mostly comes to over the pictures in it, looked at together.
  usual(p) { const fams = new Set(p.t.flatMap(q => q[1].map(i => this.defs[i])).filter(d => d.px).map(d => d.f)), q = this.middle(p); if (fams.size !== 1 || [...fams][0].kind !== 'tex') return plain(q) ? q.c : 1; const px = [...fams][0].t.px, n = px.length >> 2, step = Math.max(1, Math.floor(n / 400)); let sum = 0, many = 0; for (let i = 0; i < n; i += step, many++) { sum += p.c; for (const [k, s] of p.t) { let v = k; for (const j of s) { const d = this.defs[j]; v *= d.px ? px[i * 4 + d.c] / 255 : 0; } sum += v; } } return sum / many; }
  part(kind, p, at, m) { const k = `${at.n}/${kind}/${m ?? ''}/${at.turn ?? 0}`; let f = (this.made ??= new Map()).get(k); if (!f || (f.args[at.c] && text(f.args[at.c]) !== text(p))) { f = this.family({ kind, m, args: [] }); this.made.set(k, f); } f.args[at.c] = p; return this.member(f, at.c); }
  // The same formula without some of the parts that need registers: each is worked out from averages instead.
  without(p, gone) { let o = num(p.c); for (const [k, s] of p.t) { let q = num(k); for (const i of s) { const d = this.defs[i]; let v = { c: 0, t: [term(1, [i])] }; if (d.px && gone.has(d.f)) { const a = this.middle(d.f.args[d.c] ?? num(0)); v = d.f.kind === 'square' ? this.fn('pow', this.fn('sat', a), null, 2 ** d.f.m) : d.f.kind === 'above' ? plus(ONE, this.fn('ge', times(a, -1)), -1) : this.fn('sat', a); } q = this.pixel(q) || this.pixel(v) ? this.spread(q, v) : this.mul(q, v); } o = plus(o, q); } return o; }
  // Everything multiplied out, down to what corners bring. Null if that is too much.
  open(p, left = 6) { let o = num(p.c); for (const [k, s] of p.t) { let q = num(k); for (const i of s) { const d = this.defs[i]; let v = d.op === 'mul' ? (left ? this.open(d.a, left - 1) : null) : { c: 0, t: [term(1, [i])] }; if (d.op === 'mul' && v) { const w = this.open(d.b, left - 1); v = w && v.t.length * w.t.length < 200 ? this.spread(v, w) : null; } if (!v || q.t.length * v.t.length > 400) return null; q = this.spread(q, v); } o = plus(o, q); } return o; }
  // The square of a direction that was of length 1 and has only been turned, or stretched evenly: the same everywhere.
  length(p) {
    const o = this.open(p); if (!o || o.t.length < 3) return 0; const k = [0, 0, 0]; let who = null, rest = Math.abs(o.c);
    for (const [v, s] of o.t) { const a = this.defs[s[0]], b = this.defs[s[1]]; if (s.length === 2 && a === b && a.op === 'in' && (a.usage === 3 || a.usage === 6 || a.usage === 7) && a.c < 3 && (who === null || who === a.usage * 16 + a.index)) { who = a.usage * 16 + a.index; k[a.c] += v; } else rest = Math.max(rest, Math.abs(v)); }
    const m = Math.max(...k); return m > 0 && Math.min(...k) > m * 0.985 && rest < m * 0.015 ? (k[0] + k[1] + k[2]) / 3 : 0;
  }
  // Works a formula out for many corners. `get` gives the numbers a symbol of kind `in` stands for.
  run(p, n, get) {
    const o = (this.spare?.pop() ?? new Float64Array(n)).fill(p.c); this.lent?.push(o); for (const [k, s] of p.t) { const a = this.column(s[0], n, get); if (s.length === 1) for (let i = 0; i < n; i++) o[i] += k * a[i]; else { const rest = s.slice(1).map(j => this.column(j, n, get)); for (let i = 0; i < n; i++) { let v = k * a[i]; for (const r of rest) v *= r[i]; o[i] += v; } } } return o;
  }
  column(j, n, get) {
    const d = this.defs[j]; if (d.at) return d.at; let o; if (d.op === 'in') o = get(d); else if (d.op === 'px') o = new Float64Array(n).fill(0.5);
    else if (d.run) o = d.run(p => this.run(p, n, get), n, d.args);
    else if (d.op === 'mul') { const a = this.run(d.a, n, get), b = this.run(d.b, n, get); for (let i = 0; i < n; i++) a[i] *= b[i]; o = a; }
    else if (d.op === 'table') { o = this.run(d.a, n, get); for (let i = 0; i < n; i++) o[i] = d.from[Math.max(0, Math.min(d.most, Math.round(o[i]) + d.first)) * 4 + d.c] ?? 0; }
    else { o = this.run(d.a, n, get); if (d.op === 'pow') { const k = d.k; if (k === 0.5) for (let i = 0; i < n; i++) o[i] = Math.sqrt(Math.abs(o[i])); else for (let i = 0; i < n; i++) o[i] = safe(Math.abs(o[i]) ** k); } else if (d.op === 'sat') for (let i = 0; i < n; i++) { const v = o[i]; o[i] = v < 0 ? 0 : v > 1 ? 1 : v; } else if (d.op === 'max0') for (let i = 0; i < n; i++) { if (o[i] < 0) o[i] = 0; } else if (d.op === 'ge') for (let i = 0; i < n; i++) o[i] = o[i] >= 0 ? 1 : 0; else if (d.op === 'rcp') for (let i = 0; i < n; i++) o[i] = o[i] ? 1 / o[i] : 1e9; else if (d.op === 'rsq') for (let i = 0; i < n; i++) o[i] = o[i] ? 1 / Math.sqrt(Math.abs(o[i])) : 1e9; else { const f = S[d.op]; for (let i = 0; i < n; i++) o[i] = safe(f(o[i])); } }
    return (d.at = o);
  }
  // Whether all of a formula depends on one sum of what corners bring, and on nothing else: then a strip of colors can stand for it. Gives that sum, with its largest factor made 1, or its length where it is of a direction.
  single(p) {
    if (p.one !== undefined) return p.one; let o = null, bad = false; const meet = q => { if (!q) bad = true; else if (!o) o = q; else if (o.name !== q.name) bad = true; }, raw = [];
    for (const [k, s] of p.t) for (const i of s) { const d = this.defs[i]; if (d.op === 'in') { if (s.length > 1) bad = true; else raw.push([k, i]); } else if (d.op === 'mul') { meet(this.single(d.a)); meet(this.single(d.b)); } else if (d.a && !d.rough) meet(this.single(d.a)); else bad = true; }
    if (raw.length && !bad) { raw.sort((a, b) => a[1] - b[1]); const top = raw.reduce((a, b) => (Math.abs(b[0]) > Math.abs(a[0]) * 1.0001 ? b : a))[0], D = raw.map(r => this.defs[r[1]]); if (D.some(d => d.usage !== D[0].usage || d.index !== D[0].index || (d.usage === 5 && d.c >> 1 !== D[0].c >> 1))) bad = true; else { const far = D[0].usage === 0 || D[0].usage === 5, most = far ? top : Math.hypot(...raw.map(r => r[0])) * Math.sign(top), lead = raw.reduce((a, b) => (Math.abs(b[0]) > Math.abs(a[0]) * 1.0001 ? b : a)); meet({ at: lead[0] / most, raw: raw.map(([k, i]) => [k / most, i]), usage: D[0].usage, index: D[0].index, pair: D[0].c >> 1, name: raw.map(([k, i]) => (k / most).toFixed(4) + '*' + i).join() }); } }
    return (p.one = bad ? null : o);
  }
  // Such a formula in words, with t for the sum. Equal ones are equal wherever the sum points.
  shape(p, one) { const top = (one.top ??= one.raw.reduce((a, b) => (Math.abs(b[0]) > Math.abs(a[0]) * 1.0001 ? b : a))[1]), r = v => +v.toPrecision(5); let o = '' + r(p.c); for (const [k, s] of p.t) { const turn = s.some(i => i === top) ? k / one.at : k; let q = '+' + r(turn), gone = false; for (const i of s) { const d = this.defs[i]; if (d.op === 'in') { if (i === top) q += 't'; else gone = true; } else q += (d.shape ??= d.op === 'mul' ? '(' + this.shape(d.a, one) + '*' + this.shape(d.b, one) + ')' : d.op + (d.k ?? '') + '(' + this.shape(d.a, one) + ')'); } if (!gone) o += q; } return o; }
  // The value of such a formula where that sum is t.
  along(p, t, one) { let o = p.c; for (const [k, s] of p.t) { let v = k; for (const i of s) { const d = this.defs[i]; if (d.op === 'in') { if (i === one.raw.reduce((a, b) => (Math.abs(b[0]) > Math.abs(a[0]) * 1.0001 ? b : a))[1]) v *= t / one.at; else v = 0; } else if (d.op === 'mul') v *= this.along(d.a, t, one) * this.along(d.b, t, one); else v *= of(d, this.along(d.a, t, one)); } o += v; } return o; }
}
