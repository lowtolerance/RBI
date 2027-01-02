// The RENDER extension: pictures, gradients, trapezoids and smooth letters, each as one blend where nothing simpler will do.
import { lifted, proper } from '../brush.mjs';
import { Refusal, Writer } from './bytes.mjs';
import { box, shift } from './region.mjs';
import { PLAIN, bitsToRegion } from './screen.mjs';

export const FORMATS = { 0x30: { depth: 32, alpha: 1, rgb: 1 }, 0x31: { depth: 24, alpha: 0, rgb: 1 }, 0x32: { depth: 8, alpha: 1 }, 0x33: { depth: 4, alpha: 1 }, 0x34: { depth: 1, alpha: 1 } };
const of = (x, id, kind, code) => {
  const o = x.objects.get(id);
  if (o?.kind !== kind) throw new Refusal(x.errors + code, id);
  return o;
};
const picture = (x, id) => of(x, id, 'picture', 1);

const LOOSE = [1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0]; // rules that also act where nothing is painted
/** A picture as a brush. Place x, y on the target shows place sx, sy of the picture. */
function brush(x, p, sx, sy, X, Y) {
  if (p.solid !== undefined) return { kind: 'color', color: p.solid };
  const dx = sx - X,
    dy = sy - Y,
    { repeat, smooth, matrix } = p;
  if (p.stops) return { kind: p.shape, repeat, matrix, dx, dy, n: p.n, stops: p.stops };
  const d = p.drawable;
  if (d.kind === 'pixmap') {
    // A single repeated pixel is a color.
    if (repeat && d.w === 1 && d.h === 1) return { kind: 'color', color: lifted(x.screen.read(d, 0, 0, 1, 1)[0], d.depth) };
    return { kind: 'surface', from: d.surface, repeat, smooth: smooth && !!matrix, matrix, dx, dy };
  }
  // A window is part of the screen. Scaling or repeating one takes a copy of it first.
  if (!matrix && !repeat) return { kind: 'surface', from: 0, repeat: 0, smooth: false, matrix: null, dx: dx + d.ax, dy: dy + d.ay };
  const copy = x.screen.pixmap(d.w, d.h, 24);
  x.screen.copy(d, copy, { ...look(), inferiors: true }, 0, 0, 0, 0, d.w, d.h);
  (x.spare ??= []).push(copy);
  return { kind: 'surface', from: copy.surface, repeat, smooth: smooth && !!matrix, matrix, dx, dy };
}
const tidyUp = x => {
  for (const p of x.spare ?? []) x.screen.release(p);
  x.spare = null;
};
const solidOf = (x, p) => (p.solid !== undefined ? p.solid : p.stops ? undefined : p.repeat && p.drawable.w === 1 && p.drawable.h === 1 ? brush(x, p, 0, 0, 0, 0).color : undefined);
function blend(x, rule, paint, through, dst, X, Y, w, h) {
  if (rule > 13) throw new Refusal(17, rule);
  x.screen.blend(dst.drawable, dst.gc, rule, paint, through, X, Y, w, h);
}
const whole = (x, rule, paint, through, dst, [l, t, r, b]) =>
  LOOSE[rule] ? blend(x, rule, paint, through, dst, 0, 0, dst.drawable.w, dst.drawable.h) : blend(x, rule, paint, through, dst, l, t, r - l, b - t);
/** Where shapes reach, in whole pixels. */
function reach(n) {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n.length; i += 10) {
    if (!proper(n, i)) continue;
    t = Math.min(t, n[i]);
    b = Math.max(b, n[i + 1]);
    for (const k of [2, 4, 6, 8]) {
      l = Math.min(l, n[i + k]);
      r = Math.max(r, n[i + k]);
    }
  }
  return l > r ? null : [Math.floor(l / 65536), Math.floor(t / 65536), Math.ceil(r / 65536), Math.ceil(b / 65536)];
}
function attributes(x, p, r, mask) {
  const names = ['repeat', , , , 'clipX', 'clipY', 'clipMask', , 'inferiors', , , , 'parts'];
  for (let i = 0; i < 13; i++) {
    if (!(mask & (1 << i))) continue;
    const v = r.u32();
    if (i === 0) p.repeat = v;
    else if (i === 4 || i === 5) p.gc[names[i]] = (v << 16) >> 16;
    else if (i === 6) p.gc.clip = v ? bitsToRegion(x.screen, x.pixmap(v)) : null;
    else if (i === 8) p.gc.inferiors = !!v;
    else if (i === 9) p.smoothEdges = !!v;
  }
}
const look = () => ({ rule: PLAIN, planes: 0xffffffff, clip: null, clipX: 0, clipY: 0, inferiors: false });

export const render = {
  // Version 0.10. 0.11 would promise the mixing rules of PDF, such as multiply.
  0: (x, c) => c.reply(0, new Writer().u32(0, 10)),
  1(x, c) {
    const w = new Writer(),
      direct = (...a) => w.u16(...a);
    w.u32(5, 1, 6, 2, 1).zero(4);
    const rows = [[0x30, 32, 16, 255, 8, 255, 0, 255, 24, 255], [0x31, 24, 16, 255, 8, 255, 0, 255, 0, 0], [0x32, 8, 0, 0, 0, 0, 0, 0, 0, 255], [0x33, 4, 0, 0, 0, 0, 0, 0, 0, 15], [0x34, 1, 0, 0, 0, 0, 0, 0, 0, 1]];
    for (const [id, depth, ...m] of rows) {
      w.u32(id).u8(1, depth).zero(2);
      direct(...m);
      w.u32(0);
    }
    w.u32(6, 0x31);
    for (const [d, v, f] of [[24, 0x21, 0x31], [1], [4], [8], [16], [32, 0x22, 0x30]]) {
      w.u8(d, 0).u16(v ? 1 : 0).u32(0);
      if (v) w.u32(v, f);
    }
    w.u32(0);
    c.reply(0, w);
  },
  4(x, c, r) {
    const id = c.fresh(r.u32()),
      drawable = x.drawable(r.u32()),
      fid = r.u32(),
      format = FORMATS[fid];
    if (!format) throw new Refusal(x.errors, fid);
    if (format.depth !== drawable.depth) throw new Refusal(8, fid);
    const p = { kind: 'picture', drawable, format, repeat: 0, matrix: null, smooth: false, gc: look() };
    attributes(x, p, r, r.u32());
    x.screen.hold(drawable);
    c.own(id, p);
  },
  5(x, c, r) {
    attributes(x, picture(x, r.u32()), r, r.u32());
  },
  6(x, c, r) {
    const p = picture(x, r.u32());
    p.gc.clipX = r.i16();
    p.gc.clipY = r.i16();
    p.gc.clip = [];
    while (r.left >= 8) p.gc.clip.push(...box(r.i16(), r.i16(), r.u16(), r.u16()));
  },
  7: (x, c, r) => x.free(r.u32(), 'picture'),
  8(x, c, r, op) {
    op = r.u8();
    r.skip(3);
    const src = picture(x, r.u32()),
      m = r.u32(),
      mask = m ? picture(x, m) : null,
      dst = picture(x, r.u32()),
      [sx, sy, mx, my, X, Y] = [r.i16(), r.i16(), r.i16(), r.i16(), r.i16(), r.i16()];
    let w = r.u16(),
      h = r.u16();
    w = Math.min(w, dst.drawable.w - X);
    h = Math.min(h, dst.drawable.h - Y);
    if (w <= 0 || h <= 0) return;
    const solid = solidOf(x, src);
    if (!mask && (op === 1 || (op === 3 && solid !== undefined && solid >>> 24 === 255)) && solid !== undefined && dst.format.rgb)
      return x.screen.paint(dst.drawable, { ...dst.gc, style: 0 }, box(X, Y, w, h), solid);
    if (!mask && !src.repeat && !src.matrix && src.drawable && src.drawable.depth === dst.drawable.depth && (op === 1 || (op === 3 && !src.format.alpha))) {
      const [fits, d] = [sx >= 0 && sy >= 0 && sx + w <= src.drawable.w && sy + h <= src.drawable.h, src.drawable];
      // Beyond its edges a picture is empty, which a copy would leave out.
      if (op === 3 || (fits && (d.kind === 'pixmap' || d.seen))) return void x.screen.copy(d, dst.drawable, { ...dst.gc }, sx, sy, X, Y, w, h);
    }
    blend(x, op, brush(x, src, sx, sy, X, Y), mask && brush(x, mask, mx, my, X, Y), dst, X, Y, w, h);
    tidyUp(x);
  },
  10(x, c, r) {
    const op = r.u8();
    r.skip(3);
    const src = picture(x, r.u32()),
      dst = picture(x, r.u32()),
      fid = r.u32(),
      sx = r.i16(),
      sy = r.i16(),
      n = [];
    if (fid && !FORMATS[fid]) throw new Refusal(x.errors, fid);
    if (!dst.drawable) throw new Refusal(8);
    while (r.left >= 40) for (let i = 0; i < 10; i++) n.push(r.i32());
    if (!n.length) return;
    shapes(x, op, src, dst, fid, sx - (n[2] >> 16), sy - (n[3] >> 16), n);
  },
  // Triangles, apart, in a strip and in a fan. Each is cut into trapezoids at its middle corner.
  11: (x, c, r) => triangles(x, r, (p, f) => { for (let i = 0; i + 2 < p.length; i += 3) f(p[i], p[i + 1], p[i + 2]); }),
  12: (x, c, r) => triangles(x, r, (p, f) => { for (let i = 0; i + 2 < p.length; i++) f(p[i], p[i + 1], p[i + 2]); }),
  13: (x, c, r) => triangles(x, r, (p, f) => { for (let i = 1; i + 1 < p.length; i++) f(p[0], p[i], p[i + 1]); }),
  17(x, c, r) {
    const id = c.fresh(r.u32());
    c.own(id, { kind: 'glyphset', format: FORMATS[r.u32()], set: { held: 1, glyphs: new Map() } });
  },
  18(x, c, r) {
    const id = c.fresh(r.u32()),
      g = of(x, r.u32(), 'glyphset', 3);
    g.set.held++;
    c.own(id, { ...g });
  },
  19: (x, c, r) => x.free(r.u32(), 'glyphset'),
  20(x, c, r) {
    const g = of(x, r.u32(), 'glyphset', 3),
      n = r.u32(),
      ids = Array.from({ length: n }, () => r.u32()),
      infos = ids.map(() => ({ w: r.u16(), h: r.u16(), x: r.i16(), y: r.i16(), dx: r.i16(), dy: r.i16() }));
    ids.forEach((id, k) => {
      const q = infos[k],
        { depth } = g.format,
        line = depth === 32 ? q.w * 4 : depth === 8 ? (q.w + 3) & ~3 : depth === 4 ? (((q.w * 4 + 31) >> 5) << 2) : ((q.w + 31) >> 5) << 2;
      if (line * q.h > r.left) throw new Refusal(16);
      const cover = new Uint8Array(q.w * q.h);
      for (let y = 0; y < q.h; y++)
        for (let i = 0; i < q.w; i++) {
          const o = r.i + y * line;
          // Letters with a separate edge for each color stripe keep only their overall cover.
          cover[y * q.w + i] =
            depth === 8 ? r.b[o + i] : depth === 32 ? r.b[o + i * 4 + 3] : depth === 4 ? ((r.b[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17 : ((r.b[o + (i >> 3)] >> (i & 7)) & 1) * 255;
        }
      r.skip(line * q.h);
      const old = g.set.glyphs.get(id);
      if (old?.art) x.screen.freeLetters([old.art]);
      // The artwork goes out when the letter is first drawn. Many never are.
      g.set.glyphs.set(id, { ...q, cover, art: 0 });
    });
  },
  22(x, c, r) {
    const g = of(x, r.u32(), 'glyphset', 3),
      gone = [];
    while (r.left >= 4) {
      const id = r.u32(),
        q = g.set.glyphs.get(id);
      if (q?.art) gone.push(q.art);
      g.set.glyphs.delete(id);
    }
    x.screen.freeLetters(gone);
  },
  23: (x, c, r) => glyphs(x, r, 1),
  24: (x, c, r) => glyphs(x, r, 2),
  25: (x, c, r) => glyphs(x, r, 4),
  26(x, c, r) {
    const op = r.u8();
    r.skip(3);
    const dst = picture(x, r.u32()),
      [R, G, B, A] = [r.u16(), r.u16(), r.u16(), r.u16()].map(v => v >> 8),
      color = ((A << 24) | (R << 16) | (G << 8) | B) >>> 0,
      list = [];
    while (r.left >= 8) list.push(...box(r.i16(), r.i16(), r.u16(), r.u16()));
    const d = dst.drawable;
    if (op < 2 || (op === 3 && A === 255)) {
      const v = op ? color : 0;
      x.screen.paint(d, { ...dst.gc, style: 0 }, list, dst.format.rgb ? v : dst.format.depth === 1 ? v >>> 31 : v >>> 24);
    } else for (const [a, b, e, f] of list) blend(x, op, { kind: 'color', color }, null, dst, a, b, e - a, f - b);
  },
  27(x, c, r) {
    const id = c.fresh(r.u32()),
      p = picture(x, r.u32()),
      hx = r.u16(),
      hy = r.u16(),
      { w, h } = p.drawable;
    c.own(id, { kind: 'cursor', w, h, hx, hy, pixels: x.screen.read(p.drawable, 0, 0, w, h).map(v => lifted(v, p.drawable.depth)) });
  },
  28(x, c, r) {
    const p = picture(x, r.u32()),
      m = Array.from({ length: 9 }, () => r.i32());
    if (!m[8]) throw new Refusal(2);
    // Perspective is left out. Nobody seems to use it here.
    const k = 65536 / m[8],
      a = m.slice(0, 6).map(v => Math.round(v * k));
    if (a.some(v => Math.abs(v) >= 2 ** 30)) throw new Refusal(2);
    p.matrix = a.join() === '65536,0,0,0,65536,0' ? null : a;
  },
  29(x, c) {
    const names = ['nearest', 'bilinear', 'fast', 'good', 'best'],
      w = new Writer().u32(5, 5).zero(16).u16(65535, 65535, 0, 1, 1).zero(2);
    for (const n of names) w.u8(n.length).text(n);
    c.reply(0, w);
  },
  30(x, c, r) {
    const p = picture(x, r.u32()),
      n = r.u16();
    r.skip(2);
    p.smooth = ['bilinear', 'good', 'best'].includes(r.text(n));
  },
  31(x, c, r) {
    const id = c.fresh(r.u32()),
      first = x.objects.get(r.u32());
    if (first?.kind !== 'cursor') throw new Refusal(6);
    c.own(id, { ...first });
  },
  33(x, c, r) {
    const id = c.fresh(r.u32()),
      [R, G, B, A] = [r.u16(), r.u16(), r.u16(), r.u16()].map(v => v >> 8);
    // Already multiplied by how solid it is.
    c.own(id, { kind: 'picture', solid: ((A << 24) | (R << 16) | (G << 8) | B) >>> 0, gc: look() });
  },
  34: (x, c, r) => gradient(c, r, 'linear', 4),
  35: (x, c, r) => gradient(c, r, 'radial', 6),
};
function gradient(c, r, shape, many) {
  const id = c.fresh(r.u32()),
    v = Array.from({ length: many }, () => r.i32()),
    // Two centers and then two radii, as they come.
    n = many === 4 ? v : [v[0], v[1], v[4], v[2], v[3], v[5]],
    count = r.u32();
  if (!count || count > 1024 || r.left < count * 12) throw new Refusal(2);
  const at = Array.from({ length: count }, () => r.i32()),
    stops = at.map((p, i) => {
      const [R, G, B, A] = [r.u16(), r.u16(), r.u16(), r.u16()];
      if (p < (i ? at[i - 1] : 0) || p > 65536) throw new Refusal(2);
      return [p, A, R, G, B];
    });
  c.own(id, { kind: 'picture', shape, n, stops, repeat: 0, matrix: null, gc: look() });
}
function shapes(x, op, src, dst, fid, sx, sy, n, each = Array.from({ length: n.length / 10 }, (_, i) => n.slice(i * 10, i * 10 + 10))) {
  const sharp = fid ? FORMATS[fid].depth === 1 : !dst.smoothEdges,
    paint = brush(x, src, sx, sy, 0, 0),
    // Without a format each shape is painted on its own. With one they are first put together.
    all = fid ? [n] : each;
  for (const k of all) {
    const area = reach(k);
    if (area || LOOSE[op]) whole(x, op, paint, { kind: 'traps', sharp, n: k }, dst, area ?? [0, 0, 0, 0]);
  }
  tidyUp(x);
}
function triangles(x, r, each) {
  const op = r.u8();
  r.skip(3);
  const src = picture(x, r.u32()),
    dst = picture(x, r.u32()),
    fid = r.u32(),
    sx = r.i16(),
    sy = r.i16(),
    p = [],
    n = [];
  if (fid && !FORMATS[fid]) throw new Refusal(x.errors, fid);
  while (r.left >= 8) p.push([r.i32(), r.i32()]);
  if (p.length < 3) return;
  const apart = [];
  each(p, (...t) => {
    const from = n.length;
    const [a, b, c] = t.sort((u, v) => u[1] - v[1] || u[0] - v[0]),
      turn = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (!turn) return;
    const long = [...a, ...c],
      add = (top, end, side) => end > top && n.push(top, end, ...(turn > 0 ? [...long, ...side] : [...side, ...long]));
    add(a[1], b[1], [...a, ...b]);
    add(b[1], c[1], [...b, ...c]);
    apart.push(n.slice(from));
  });
  if (n.length) shapes(x, op, src, dst, fid, sx - (p[0][0] >> 16), sy - (p[0][1] >> 16), n, apart);
}

function glyphs(x, r, size) {
  const op = r.u8();
  r.skip(3);
  const src = picture(x, r.u32()),
    dst = picture(x, r.u32()),
    together = r.u32();
  let origin = null;
  let set = of(x, r.u32(), 'glyphset', 3).set,
    X = 0,
    Y = 0;
  const sx = r.i16(),
    sy = r.i16(),
    list = [],
    all = [];
  while (r.left >= 8) {
    const n = r.u8();
    r.skip(3);
    if (n === 255) {
      set = of(x, r.u32(), 'glyphset', 3).set;
      continue;
    }
    X += r.i16();
    Y += r.i16();
    origin ??= [X, Y];
    for (let i = 0; i < n; i++) {
      const id = size === 1 ? r.u8() : size === 2 ? r.u16() : r.u32(),
        g = set.glyphs.get(id);
      if (!g) throw new Refusal(x.errors + 4, id);
      if (g.w && g.h) {
        g.art ||= x.screen.letter(g.w, g.h, g.cover);
        list.push(g.art, X - g.x, Y - g.y);
        all.push([g, X - g.x, Y - g.y]);
      }
      X += g.dx;
      Y += g.dy;
    }
    r.i = (r.i + 3) & ~3;
  }
  if (!list.length) return;
  const color = solidOf(x, src);
  // Letters that touch add up to one cover when asked to, and count twice otherwise.
  if (op === 3 && color !== undefined && dst.format.rgb && !(together && touching(all))) return x.screen.letters(dst.drawable, dst.gc, color, list);
  // The source starts at the first letter's pen, and each letter is a cover.
  const paint = brush(x, src, sx - origin[0], sy - origin[1], 0, 0),
    sets = together ? [list] : all.map((_, i) => list.slice(i * 3, i * 3 + 3));
  sets.forEach((n, i) => {
    const some = together ? all : [all[i]],
      l = Math.min(...some.map(q => q[1])),
      t = Math.min(...some.map(q => q[2]));
    // Unlike shapes, letters never act beyond the box around them.
    blend(x, op, paint, { kind: 'letters', n }, dst, l, t, Math.max(...some.map(q => q[1] + q[0].w)) - l, Math.max(...some.map(q => q[2] + q[0].h)) - t);
  });
  tidyUp(x);
}
function touching(all) {
  for (let i = 1; i < all.length; i++)
    for (let k = Math.max(0, i - 8); k < i; k++) {
      const [g, a, b] = all[i],
        [h, c, d] = all[k],
        l = Math.max(a, c),
        t = Math.max(b, d),
        r = Math.min(a + g.w, c + h.w),
        e = Math.min(b + g.h, d + h.h);
      for (let Y = t; Y < e; Y++) for (let X = l; X < r; X++) if (g.cover[(Y - b) * g.w + X - a] && h.cover[(Y - d) * h.w + X - c]) return true;
    }
  return false;
}
