// The RENDER extension: pictures, solid colors and smooth letters. Trapezoids, gradients and transforms are not here yet.
import { over } from '../desk.mjs';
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

/** A picture's pixels as premultiplied color with opacity. */
function fetch(x, p, px, py, w, h) {
  const out = new Uint32Array(w * h);
  if (p.solid !== undefined) return out.fill(p.solid);
  const { screen } = x,
    d = p.drawable,
    f = p.format,
    now = p.repeat ? screen.read(d, 0, 0, d.w, d.h) : screen.read(d, px, py, w, h);
  for (let j = 0, i = 0; j < h; j++)
    for (let k = 0; k < w; k++, i++) {
      let v;
      if (p.repeat) v = now[((((py + j) % d.h) + d.h) % d.h) * d.w + ((((px + k) % d.w) + d.w) % d.w)];
      else if (px + k < 0 || py + j < 0 || px + k >= d.w || py + j >= d.h) continue;
      else v = now[i];
      out[i] = f.rgb ? (f.alpha ? v : (v | 0xff000000) >>> 0) : ((f.depth === 1 ? (v ? 255 : 0) : v) << 24) >>> 0;
    }
  return out;
}
const solidOf = (x, p) => (p.solid !== undefined ? p.solid : p.repeat && p.drawable.w === 1 && p.drawable.h === 1 ? fetch(x, p, 0, 0, 1, 1)[0] : undefined);
const times = (a, b) => {
  const t = a * b + 128;
  return (t + (t >> 8)) >> 8;
};
const scale = (c, m) =>
  ((times(c >>> 24, m) << 24) | (times((c >> 16) & 255, m) << 16) | (times((c >> 8) & 255, m) << 8) | times(c & 255, m)) >>> 0;
function combine(op, s, d) {
  const sa = s >>> 24,
    da = d >>> 24,
    F = [[0, 0], [255, 0], [0, 255], [255, 255 - sa], [255 - da, 255], [da, 0], [0, sa], [255 - da, 0], [0, 255 - sa], [da, 255 - sa], [255 - da, sa], [255 - da, 255 - sa], [255, 255]][op];
  if (!F) throw new Refusal(17, op);
  let out = 0;
  for (const k of [24, 16, 8, 0]) out |= Math.min(255, times((s >>> k) & 255, F[0]) + times((d >>> k) & 255, F[1])) << k;
  return out >>> 0;
}
// Work the result out here and send finished pixels. This covers everything without a cheaper way.
function blend(x, op, dst, X, Y, w, h, colors) {
  const { screen } = x,
    d = dst.drawable,
    f = dst.format,
    now = screen.read(d, X, Y, w, h);
  for (let i = 0; i < now.length; i++) {
    const v = f.rgb ? (f.alpha ? now[i] : (now[i] | 0xff000000) >>> 0) : ((f.depth === 1 ? now[i] * 255 : now[i]) << 24) >>> 0,
      c = combine(op, colors[i], v);
    now[i] = f.rgb ? c : f.depth === 1 ? c >>> 31 : c >>> 24;
  }
  screen.put(d, dst.gc, X, Y, w, h, now);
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
  }
}
const look = () => ({ rule: PLAIN, planes: 0xffffffff, clip: null, clipX: 0, clipY: 0, inferiors: false });

export const render = {
  0: (x, c) => c.reply(0, new Writer().u32(0, 11)),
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
    const p = { kind: 'picture', drawable, format, repeat: 0, gc: look() };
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
    if (!mask && !src.repeat && src.drawable && src.drawable.depth === dst.drawable.depth && (op === 1 || (op === 3 && !src.format.alpha))) {
      x.screen.copy(src.drawable, dst.drawable, { ...dst.gc }, sx, sy, X, Y, w, h);
      return;
    }
    const s = fetch(x, src, sx, sy, w, h);
    if (mask) fetch(x, mask, mx, my, w, h).forEach((v, i) => (s[i] = scale(s[i], v >>> 24)));
    blend(x, op, dst, X, Y, w, h, s);
  },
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
    } else
      for (const [a, b, e, f] of list) {
        const X = Math.max(0, a), Y = Math.max(0, b), w = Math.min(d.w, e) - X, h = Math.min(d.h, f) - Y;
        if (w > 0 && h > 0) blend(x, op, dst, X, Y, w, h, new Uint32Array(w * h).fill(color));
      }
  },
  27(x, c, r) {
    const id = c.fresh(r.u32()),
      p = picture(x, r.u32()),
      hx = r.u16(),
      hy = r.u16(),
      { w, h } = p.drawable;
    c.own(id, { kind: 'cursor', w, h, hx, hy, pixels: fetch(x, { ...p, repeat: 0 }, 0, 0, w, h) });
  },
  // Filters, so that libraries asking about them get an answer.
  29(x, c) {
    c.reply(0, new Writer().u32(0, 1).zero(16).u8(7).text('nearest').pad());
  },
  30() {},
  31(x, c, r) {
    const id = c.fresh(r.u32()),
      first = x.objects.get(r.u32());
    if (first?.kind !== 'cursor') throw new Refusal(6);
    c.own(id, { ...first });
  },
  33(x, c, r) {
    const id = c.fresh(r.u32()),
      [R, G, B, A] = [r.u16(), r.u16(), r.u16(), r.u16()],
      part = v => Math.round((v * A) / 65535) >> 8;
    c.own(id, { kind: 'picture', solid: (((A >> 8) << 24) | (part(R) << 16) | (part(G) << 8) | part(B)) >>> 0, gc: look() });
  },
};

function glyphs(x, r, size) {
  const op = r.u8();
  r.skip(3);
  const src = picture(x, r.u32()),
    dst = picture(x, r.u32());
  r.u32();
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
  const color = solidOf(x, src);
  if (op === 3 && color !== undefined && dst.format.rgb) return x.screen.letters(dst.drawable, dst.gc, color, list);
  const d = dst.drawable;
  for (const [g, a, b] of all) {
    const s = fetch(x, src, a - (all[0][1] - sx), b - (all[0][2] - sy), g.w, g.h).map((v, i) => scale(v, g.cover[i]));
    blend(x, op, dst, a, b, g.w, g.h, s);
  }
}
