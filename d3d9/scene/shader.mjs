// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Runs Direct3D shader code, versions 1.1 to 3.0, on formulas instead of numbers. Constants are known, so what comes out is how each result follows from what a corner brings and from pictures.
import { num, plain, plus, times, text, ZERO, ONE } from './symbols.mjs';
const SIZE = { 1: 2, 2: 3, 3: 3, 4: 4, 5: 3, 6: 2, 7: 2, 8: 3, 9: 3, 10: 3, 11: 3, 12: 3, 13: 3, 14: 2, 15: 2, 16: 2, 17: 3, 18: 4, 19: 2, 20: 3, 21: 3, 22: 3, 23: 3, 24: 3, 25: 1, 26: 2, 27: 2, 30: 1, 31: 2, 32: 3, 33: 3, 34: 4, 35: 2, 36: 2, 37: 4, 38: 1, 40: 1, 41: 2, 45: 2, 46: 2, 47: 2, 48: 5, 64: 1, 65: 1, 66: 1, 69: 2, 70: 2, 71: 2, 72: 2, 73: 2, 74: 2, 78: 2, 79: 2, 80: 4, 81: 5, 82: 2, 83: 2, 85: 2, 86: 2, 88: 4, 89: 3, 90: 4, 94: 3, 96: 1 };
const real = new DataView(new ArrayBuffer(4)), float = u => { real.setUint32(0, u); return real.getFloat32(0); };
const kind = t => (t >>> 28 & 7) | (t >>> 8 & 24), REG = ['r', 'v', 'c', 't', 'out', 'color', 'o', 'i', 'color', 'depth', 's', 'c2', 'c3', 'c4', 'b', 'loop', 'h', 'misc', 'label', 'p'];
export function decode(words) {
  const ps = words[0] >>> 16 === 0xffff, major = words[0] >>> 8 & 255, minor = words[0] & 255, list = [], inputs = new Map(), outputs = new Map(), samplers = new Map(), sets = [], labels = new Map();
  for (let i = 1; i < words.length;) {
    const t = words[i++], op = t & 0xffff; if (op === 0xffff) break; if (op === 0xfffe) { i += t >>> 16 & 0x7fff; continue; }
    let n = major >= 2 ? t >>> 24 & 15 : op === 66 && ps && minor >= 4 ? 2 : op === 64 && ps && minor >= 4 ? 2 : SIZE[op] ?? 0; const a = words.slice(i, i + n); i += n;
    if (op === 81) { sets.push(['c', a[0] & 2047, [...a.slice(1, 5)].map(float)]); continue; } if (op === 48) { sets.push(['i', a[0] & 2047, [...new Int32Array(a.slice(1, 5))]]); continue; } if (op === 47) { sets.push(['b', a[0] & 2047, a[1]]); continue; }
    if (op === 31) { const d = a[1], k = kind(d), r = d & 2047, what = { usage: a[0] & 31, index: a[0] >>> 16 & 15 }; if (k === 10) samplers.set(r, a[0] >>> 27 & 15); else if (k === 1) inputs.set(r, what); else if (k === 6) { const o = outputs.get(r) ?? []; o.push({ ...what, mask: d >>> 16 & 15 }); outputs.set(r, o); } continue; }
    const q = { op, ctl: t >>> 16 & 255, dst: null, src: [], n: list.length }; let k = 0; const none = [25, 26, 27, 30, 38, 40, 41, 45, 96].includes(op);
    const rel = (w, o) => { if (!(w & 8192)) return o; if (major >= 2) { const x = a[k++]; o.rel = { k: REG[kind(x)], n: x & 2047, c: x >>> 16 & 3 }; } else o.rel = { k: 't', n: 0, c: 0 }; return o; };
    if (n && !none) { const w = a[k++]; q.dst = rel(w, { k: REG[kind(w)], n: w & 2047, mask: w >>> 16 & 15, sat: !!(w >>> 20 & 1), shift: (w >>> 24 & 15) << 28 >> 28 }); } if (t >>> 28 & 1) { const w = a[k++]; q.when = { n: w & 2047, c: w >>> 16 & 255, not: (w >>> 24 & 15) === 13 }; }
    while (k < a.length) { const w = a[k++]; q.src.push(rel(w, { k: REG[kind(w)], n: w & 2047, sw: [w >>> 16 & 3, w >>> 18 & 3, w >>> 20 & 3, w >>> 22 & 3], mod: w >>> 24 & 15 })); }
    if (op === 30) labels.set(q.src[0].n, list.length); list.push(q);
  }
  // Where each block ends.
  const open = []; list.forEach((q, i) => { if ([27, 38, 40, 41].includes(q.op)) open.push(i); else if (q.op === 42) { const b = open.at(-1); list[b].other = i; open[open.length - 1] = i; } else if ([29, 39, 43].includes(q.op)) { list[open.pop()].end = i; } });
  return { ps, major, minor, list, inputs, outputs, samplers, sets, labels };
}
const V4 = () => [ZERO, ZERO, ZERO, ZERO];
// env: { S: Symbols, c: floats, i, b, input(usage, index, c), sample(stage, u, v, q) }
export function run(code, env) {
  const { S } = env, { ps, major, minor } = code, c = code.sets.length ? Float32Array.from(env.c) : env.c, I = code.sets.length ? Int32Array.from(env.i) : env.i, B = code.sets.length ? Uint32Array.from(env.b) : env.b; for (const [k, n, v] of code.sets) if (k === 'c') c.set(v, n * 4); else if (k === 'i') I.set(v, n * 4); else B[n] = v;
  const R = new Map(), old = ps && major < 2, get = (k, n) => { const q = k + n; let r = R.get(q); if (!r) { r = V4(); if (k === 'v' && !ps) { const w = code.inputs.get(n) ?? { usage: 5, index: n }; r = [0, 1, 2, 3].map(x => env.input(w.usage, w.index, x)); } else if (k === 'v') { const w = major >= 3 ? code.inputs.get(n) ?? { usage: 5, index: n } : { usage: 10, index: n }; r = [0, 1, 2, 3].map(x => env.input(w.usage, w.index, x)); } else if (k === 't' && ps) r = [0, 1, 2, 3].map(x => env.input(5, n, x)); else if (k === 'misc') r = n ? [ONE, ONE, ONE, ONE] : (S.note('the place on the screen'), V4()); R.set(q, r); } return r; };
  const coords = old ? [0, 1, 2, 3, 4, 5, 6, 7].map(n => [0, 1, 2, 3].map(x => env.input(5, n, x))) : null, out = { kill: [] }; let turns = 0, loop = 0, mask = ONE; // mask: 1 where the branch being run is the one taken
  const mul = (a, b) => S.mul(a, b, ps), fn = (op, p, at, k) => S.fn(op, p, at, k), ge = (a, b, at) => fn('ge', plus(a, b, -1), at), sel = (q, a, b) => plus(b, mul(q, plus(a, b, -1)));
  const fetch = (s, x) => { // one part of a source
    const j = s.sw[x]; let v; if (s.k === 'c' || s.k === 'c2') { const n = s.n + (s.k === 'c2' ? 2048 : 0); if (s.rel) { const a = s.rel.k === 'loop' ? num(loop) : get(s.rel.k === 't' ? 't' : s.rel.k, s.rel.n)[s.rel.c]; v = plain(a) ? num(c[(n + Math.round(a.c)) * 4 + j] ?? 0) : S.make(`table${n}.${j}(${text(a)})`, { op: 'table', a, first: n, c: j, from: c, most: c.length / 4 - 1, low: -Infinity, high: Infinity }); } else v = num(c[n * 4 + j] ?? 0); } else if (s.k === 'i') v = num(I[s.n * 4 + j]); else if (s.k === 'b') v = num(B[s.n] ? 1 : 0); else if (s.k === 'loop') v = num(loop); else v = get(s.k, s.n + (s.rel ? Math.round(s.rel.k === 'loop' ? loop : get(s.rel.k, s.rel.n)[s.rel.c].c) : 0))[j];
    const neg = q => times(q, -1), at = { n: 'mod' + s.k + s.n + j, c: x }; switch (s.mod) { case 1: return neg(v); case 2: return plus(v, num(-0.5)); case 3: return plus(num(0.5), v, -1); case 4: return plus(times(v, 2), num(-1)); case 5: return plus(ONE, v, -2); case 6: case 13: return plus(ONE, v, -1); case 7: return times(v, 2); case 8: return times(v, -2); case 11: case 12: { const r = S.range(v), m = r[0] >= 0 ? v : r[1] <= 0 ? neg(v) : plus(fn('max0', v, at), fn('max0', neg(v), { ...at, n: at.n + '-' })); return s.mod === 12 ? neg(m) : m; } default: return v; }
  };
  const dot = (a, b, n) => { let o = ZERO; for (let x = 0; x < n; x++) o = plus(o, mul(fetch(a, x), fetch(b, x))); return o; };
  const store = (q, f, { raw } = {}) => {
    const d = q.dst, at = x => ({ n: q.n + 'd', c: x, turn: turns }), o = get(d.k, d.n), next = o.slice(); let w = mask; if (q.when) { const p = get('p', q.when.n); w = mul(w, q.when.not ? plus(ONE, p[q.when.c & 3], -1) : p[q.when.c & 3]); }
    const shown = typeof f === 'function' ? [0, 1, 2, 3].map(x => (d.mask >> x & 1 ? f(x, { n: q.n, c: x, turn: turns }) : null)) : f;
    for (let x = 0; x < 4; x++) if (d.mask >> x & 1) { let v = shown[x]; if (d.shift && !raw) v = times(v, 2 ** d.shift); if (d.sat) v = fn('sat', v, at(x)); next[x] = w === ONE || (plain(w) && w.c === 1) ? v : sel(w, v, o[x]); } R.set(d.k + d.n, next);
  };
  const same = (q, f) => store(q, (() => { let v; return (x, at) => (v ??= f({ ...at, c: 3, n: at.n + 's' })); })()), compare = (k, a, b, at) => [null, () => plus(ONE, ge(b, a, at), -1), () => mul(ge(a, b, at), ge(b, a, { ...at, n: at.n + 'e' })), () => ge(a, b, at), () => plus(ONE, ge(a, b, at), -1), () => plus(ONE, mul(ge(a, b, at), ge(b, a, { ...at, n: at.n + 'e' })), -1), () => ge(b, a, at)][k]?.() ?? ONE;
  const tex = (q, stage, u, v, w) => { const f = env.sample(stage, u, v, w); store(q, x => f[x], { raw: true }); }, normal = (s, n = 3) => fn('rsq', dot(s, s, n), { n: 'nrm', c: 0 }); let pads = [], steps = 0;
  const body = (from, to) => {
    for (let pc = from; pc < to; pc++) {
      if (++steps > 20000) { S.note('a shader that runs too long'); return 'ret'; } const q = code.list[pc], [s, t, u] = q.src, f = (x, v = s) => fetch(v, x);
      switch (q.op) {
        case 0: case 30: case 0xfffd: break; case 1: store(q, x => f(x)); break; case 2: store(q, x => plus(f(x), f(x, t))); break; case 3: store(q, x => plus(f(x), f(x, t), -1)); break; case 4: store(q, x => plus(mul(f(x), f(x, t)), f(x, u))); break; case 5: store(q, x => mul(f(x), f(x, t))); break;
        case 6: same(q, at => fn('rcp', f(3), at)); break; case 7: same(q, at => fn('rsq', f(3), at)); break; case 8: same(q, () => dot(s, t, 3)); break; case 9: same(q, () => dot(s, t, 4)); break;
        case 10: store(q, (x, at) => { const a = f(x), b = f(x, t); return plain(b) && b.c === 1 ? fn('min1', a, at) : plain(a) && a.c === 1 ? fn('min1', b, at) : plus(a, fn('max0', plus(a, b, -1), at), -1); }); break; case 11: store(q, (x, at) => { const a = f(x), b = f(x, t); return plain(b) ? plus(b, fn('max0', plus(a, b, -1), at)) : plus(a, fn('max0', plus(b, a, -1), at)); }); break;
        case 12: store(q, (x, at) => plus(ONE, ge(f(x), f(x, t), at), -1)); break; case 13: store(q, (x, at) => ge(f(x), f(x, t), at)); break; case 14: case 78: same(q, at => fn('exp', f(3), at)); break; case 15: case 79: same(q, at => fn('log', f(3), at)); break;
        case 16: store(q, (x, at) => (x === 0 || x === 3 ? ONE : x === 1 ? fn('max0', f(0), at) : mul(plus(ONE, fn('ge', times(f(0), -1), at), -1), plain(f(3)) ? fn('pow', fn('max0', f(1), at), at, f(3).c) : (S.note('powers that vary'), ZERO)))); break; case 17: store(q, x => [ONE, mul(f(1), f(1, t)), f(2), f(3, t)][x]); break;
        case 18: store(q, x => plus(mul(f(x), plus(f(x, t), f(x, u), -1)), f(x, u))); break; case 19: store(q, (x, at) => fn('frc', f(x), at)); break;
        case 20: case 21: case 22: case 23: case 24: { const n = q.op === 20 || q.op === 21 ? 4 : 3; store(q, x => dot(s, { ...t, n: t.n + x }, n)); break; }
        case 32: same(q, at => { const a = f(3), b = f(3, t); return plain(b) ? fn('pow', a, at, b.c) : fn('exp', mul(b, fn('log', a, at)), at); }); break; case 33: store(q, x => plus(mul(f((x + 1) % 3), f((x + 2) % 3, t)), mul(f((x + 2) % 3), f((x + 1) % 3, t)), -1)); break;
        case 34: store(q, (x, at) => plus(ge(f(x), ZERO, at), ge(times(f(x), -1), ZERO, { ...at, n: at.n + 'e' }), -1)); break; case 35: store(q, (x, at) => plus(fn('max0', f(x), at), fn('max0', times(f(x), -1), { ...at, n: at.n + 'e' }))); break; case 36: { const k = normal(s); store(q, x => mul(f(x), k)); break; }
        case 37: store(q, (x, at) => fn(x ? 'sin' : 'cos', f(3), at)); break; case 46: store(q, (x, at) => fn('near', f(x), at)); break; case 88: store(q, (x, at) => sel(fn('ge', f(x), at), f(x, t), f(x, u))); break; case 80: store(q, (x, at) => sel(plus(ONE, fn('ge', plus(num(0.5), f(x), -1), at), -1), f(x, t), f(x, u))); break; case 90: same(q, () => plus(dot(s, t, 2), f(3, u))); break;
        case 91: case 92: store(q, () => ZERO); S.note('differences between neighboring pixels'); break; case 94: store(q, (x, at) => compare(q.ctl & 7, f(x), f(x, t), at)); break;
        case 25: if (code.labels.has(s.n)) body(code.labels.get(s.n) + 1, code.list.length); break; case 26: if (plain(f(0, t)) && f(0, t).c) body(code.labels.get(s.n) + 1, code.list.length); break; case 28: return 'ret';
        case 27: case 38: { const r = q.op === 27 ? t : s, n = Math.min(255, I[r.n * 4]), was = loop; if (q.op === 27) loop = I[r.n * 4 + 1]; for (let k = 0; k < n; k++) { turns++; const e = body(pc + 1, q.end); if (e === 'ret') return e; if (e === 'break') break; if (q.op === 27) loop += I[r.n * 4 + 2]; } turns++; loop = was; pc = q.end; break; }
        case 40: case 41: { const k = q.op === 40 ? f(0) : compare(q.ctl & 7, f(0), f(0, t), { n: q.n, c: 3 }), a = [pc + 1, q.other ?? q.end], b = q.other !== undefined ? [q.other + 1, code.list[q.other].end] : null; const end = b ? b[1] : q.end;
          if (plain(k)) { const e = k.c ? body(...a) : b ? body(...b) : null; if (e) return e; } else { const was = mask; mask = mul(was, k); const e = body(...a); mask = mul(was, plus(ONE, k, -1)); const g = b && body(...b); mask = was; if (e || g) S.note('leaving a loop or shader only sometimes'); } pc = end; break; }
        case 44: return 'break'; case 45: { const k = compare(q.ctl & 7, f(0), f(0, t), { n: q.n, c: 3 }); if (!plain(k)) S.note('leaving a loop or shader only sometimes'); else if (k.c) return 'break'; break; } case 96: { const k = f(0); if (plain(k) && k.c) return 'break'; break; }
        case 64: { const r = old && minor < 4 ? coords[q.dst.n] : null; store(q, (x, at) => (r ? fn('sat', r[x], at) : old ? (s.mod === 9 || s.mod === 10 ? (S.note('divided coordinates'), coords[s.n][s.sw[x]]) : coords[s.n][s.sw[x]]) : f(x)), { raw: true }); break; }
        case 65: { /* the first three, whatever the code says */ const r = old && minor < 4 && q.dst.k === 't' && !R.has('t' + q.dst.n) ? coords[q.dst.n] : get(q.dst.k, q.dst.n); for (let x = 0; x < 3; x++) out.kill.push(r[x]); break; }
        case 66: if (!old) { const k = q.ctl & 3; tex(q, t.n, f(0), f(1), k === 1 ? f(3) : null); } else if (minor >= 4) { const r = s.k === 't' ? x => coords[s.n][s.sw[x]] : f; tex(q, q.dst.n, r(0), r(1), s.mod === 9 ? r(2) : s.mod === 10 ? r(3) : null); } else { const r = coords[q.dst.n]; tex(q, q.dst.n, r[0], r[1], env.divide?.(q.dst.n, r)); } break; case 93: case 95: tex(q, t.n, f(0), f(1), null); break;
        case 69: tex(q, q.dst.n, get('t', s.n)[3], get('t', s.n)[0]); break; case 70: tex(q, q.dst.n, get('t', s.n)[1], get('t', s.n)[2]); break; case 82: tex(q, q.dst.n, get('t', s.n)[0], get('t', s.n)[1]); break; case 85: case 83: { const r = coords[q.dst.n]; let v = ZERO; for (let x = 0; x < 3; x++) v = plus(v, mul(r[x], f(x))); if (q.op === 85) store(q, () => v); else tex(q, q.dst.n, v, num(0.5)); break; }
        case 71: case 73: case 72: case 74: case 86: { const r = coords[q.dst.n]; let v = ZERO; for (let x = 0; x < 3; x++) v = plus(v, mul(r[x], f(x))); pads.push(v); if (q.op === 72) { tex(q, q.dst.n, pads[0], pads[1]); pads = []; } else if (q.op === 86) { const p = pads; store(q, x => p[x] ?? ONE); pads = []; } else if (q.op === 74) { S.note('cube textures'); store(q, () => num(0.5)); pads = []; } break; }
        default: S.note('shader instruction ' + q.op); if (q.dst) store(q, () => ZERO);
      }
    }
    return null;
  };
  body(0, code.list.length); const reg = (k, n) => R.get(k + n);
  if (ps) { out.color = (major < 2 ? reg('r', 0) : reg('color', 0)) ?? V4(); return out; }
  out.by = new Map(); const give = (usage, index, r, m = 15) => { const k = usage * 16 + index, o = out.by.get(k) ?? [null, null, null, null]; r.forEach((v, x) => { if (m >> x & 1) o[x] = v; }); out.by.set(k, o); };
  if (major >= 3) for (const [n, l] of code.outputs) { const r = reg('o', n); if (r) for (const w of l) give(w.usage, w.index, r, w.mask); } else { for (let n = 0; n < 8; n++) if (reg('o', n)) give(5, n, reg('o', n)); for (let n = 0; n < 2; n++) if (reg('color', n)) give(10, n, reg('color', n).map((v, x) => fn('sat', v, { n: 'D' + n, c: x }))); if (reg('out', 0)) give(0, 0, reg('out', 0)); if (reg('out', 1)) give(11, 0, reg('out', 1)); }
  return out;
}
