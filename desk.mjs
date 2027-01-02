// A desk: full-color surfaces that stay on the client, and the few ways a desktop changes them.
// Fill, copy, tile, stencil, new pixels, and letters whose artwork is sent once and then tinted. Nothing here knows which window system it came from.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { combined, cover, lifted, lowered, scaled, source, QUIET } from './brush.mjs';
import { In, Out } from './wire.mjs';

export const LIMITS = { surfaces: 4096, pixels: 1 << 25, art: 65536, artBytes: 1 << 24, side: 32767, traps: 100000, stops: 1024 };
const KINDS = ['end', 'make', 'drop', 'fill', 'copy', 'tile', 'stencil', 'put', 'art', 'free', 'text', 'blend'],
  CODE = Object.fromEntries(KINDS.map((k, i) => [k, i])),
  PLAIN = 3, // the "replace" mixing rule
  ALL = 0xffffffff;
const maskOf = d => (d === 32 ? ALL : 2 ** d - 1);

/** The sixteen ways to mix a new pixel s with the old one d. 3 replaces, 6 flips, 10 inverts. */
export function mixed(rule, s, d) {
  return ((rule & 1 ? s & d : 0) | (rule & 2 ? s & ~d : 0) | (rule & 4 ? ~s & d : 0) | (rule & 8 ? ~s & ~d : 0)) >>> 0;
}
const part = (a, b) => {
  const t = a * b + 128;
  return (t + (t >> 8)) >> 8;
};
/** color is premultiplied 0xAARRGGBB. m is how much of it lands, 0 to 255. */
export function over(color, m, d) {
  const a = part(color >>> 24, m),
    n = 255 - a,
    c = s => Math.min(255, part((color >>> s) & 255, m) + part((d >>> s) & 255, n));
  return ((Math.min(255, a + part(d >>> 24, n)) << 24) | (c(16) << 16) | (c(8) << 8) | c(0)) >>> 0;
}

/** Runs operations. Both sides keep one, so the host always knows what the client shows. */
export class Desk {
  surfaces = new Map();
  art = new Map();
  pixels = 0;
  artBytes = 0;
  run(ops) {
    for (const op of ops) this[op[0]](...op.slice(1));
  }
  at(id) {
    const s = this.surfaces.get(id);
    if (!s) throw Error('No such surface');
    return s;
  }
  make(id, w, h, depth) {
    if (this.surfaces.has(id)) this.drop(id);
    if (!(w > 0 && h > 0 && w <= LIMITS.side && h <= LIMITS.side && depth > 0 && depth <= 32)) throw Error('Bad surface');
    if (this.surfaces.size >= LIMITS.surfaces || this.pixels + w * h > LIMITS.pixels) throw Error('Too many surfaces');
    this.pixels += w * h;
    this.surfaces.set(id, { w, h, depth, mask: maskOf(depth), b: new Uint32Array(w * h) });
  }
  drop(id) {
    const s = this.at(id);
    this.pixels -= s.w * s.h;
    this.surfaces.delete(id);
  }
  // Every rectangle is cut to the surface, so nothing can be written outside it.
  #each(s, rects, f) {
    for (let i = 0; i < rects.length; i += 4) {
      const x0 = Math.max(0, rects[i]),
        y0 = Math.max(0, rects[i + 1]),
        x1 = Math.min(s.w, rects[i] + rects[i + 2]),
        y1 = Math.min(s.h, rects[i + 1] + rects[i + 3]);
      if (x0 < x1) for (let y = y0; y < y1; y++) f(y, x0, x1);
    }
  }
  #set(s, o, v, rule, planes) {
    const d = s.b[o];
    if (rule !== PLAIN) v = mixed(rule, v, d);
    s.b[o] = (((v & planes) | (d & ~planes)) & s.mask) >>> 0;
  }
  fill(at, color, rule, planes, rects) {
    const s = this.at(at);
    if (rule === PLAIN && planes === ALL) this.#each(s, rects, (y, a, b) => s.b.fill((color & s.mask) >>> 0, y * s.w + a, y * s.w + b));
    else
      this.#each(s, rects, (y, a, b) => {
        for (let x = a; x < b; x++) this.#set(s, y * s.w + x, color, rule, planes);
      });
  }
  /** Each pixel comes from dx, dy away. The source is read as it was before the copy. */
  copy(at, from, dx, dy, rule, planes, rects) {
    const s = this.at(at),
      t = this.at(from),
      b = s === t ? t.b.slice() : t.b;
    this.#each(s, rects, (y, x0, x1) => {
      const v = y + dy;
      if (v < 0 || v >= t.h) return;
      x0 = Math.max(x0, -dx);
      x1 = Math.min(x1, t.w - dx);
      if (x0 >= x1) return;
      if (rule === PLAIN && planes === ALL && s.mask === t.mask) s.b.set(b.subarray(v * t.w + x0 + dx, v * t.w + x1 + dx), y * s.w + x0);
      else for (let x = x0; x < x1; x++) this.#set(s, y * s.w + x, b[v * t.w + x + dx], rule, planes);
    });
  }
  tile(at, from, ox, oy, rule, planes, rects) {
    const s = this.at(at),
      t = this.at(from),
      b = s === t ? t.b.slice() : t.b;
    this.#each(s, rects, (y, x0, x1) => {
      const row = ((((y - oy) % t.h) + t.h) % t.h) * t.w;
      for (let x = x0; x < x1; x++) this.#set(s, y * s.w + x, b[row + ((((x - ox) % t.w) + t.w) % t.w)], rule, planes);
    });
  }
  /** Where the repeated pattern is set, one color lands. Elsewhere the other does, or nothing when back is null. */
  stencil(at, from, ox, oy, color, back, rule, planes, rects) {
    const s = this.at(at),
      t = this.at(from),
      b = s === t ? t.b.slice() : t.b;
    this.#each(s, rects, (y, x0, x1) => {
      const row = ((((y - oy) % t.h) + t.h) % t.h) * t.w;
      for (let x = x0; x < x1; x++) {
        const on = b[row + ((((x - ox) % t.w) + t.w) % t.w)];
        if (on) this.#set(s, y * s.w + x, color, rule, planes);
        else if (back !== null) this.#set(s, y * s.w + x, back, rule, planes);
      }
    });
  }
  put(at, x, y, w, h, data) {
    const s = this.at(at);
    if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > s.w || y + h > s.h || data.length !== w * h) throw Error('Bad pixels');
    for (let j = 0; j < h; j++) s.b.set(data.subarray(j * w, j * w + w), (y + j) * s.w + x);
  }
  /** One letter: how much of each pixel it covers, 0 to 255. */
  letter(id, w, h, m) {
    if (m.length !== w * h) throw Error('Bad letter');
    const old = this.art.get(id);
    if (!old && this.art.size >= LIMITS.art) throw Error('Too many letters');
    this.artBytes += m.length - (old?.m.length ?? 0);
    if (this.artBytes > LIMITS.artBytes) throw Error('Too much artwork');
    this.art.set(id, { w, h, m });
  }
  free(ids) {
    for (const id of ids) {
      this.artBytes -= this.art.get(id)?.m.length ?? 0;
      this.art.delete(id);
    }
  }
  /** letters: number, left, top, over and over. Only the parts inside rects are drawn. */
  text(at, color, rule, letters, rects) {
    const s = this.at(at);
    for (let i = 0; i < letters.length; i += 3) {
      const g = this.art.get(letters[i]),
        X = letters[i + 1],
        Y = letters[i + 2];
      if (!g) throw Error('No such letter');
      if (!g.w || !g.h) continue;
      for (let k = 0; k < rects.length; k += 4) {
        const x0 = Math.max(0, X, rects[k]),
          x1 = Math.min(s.w, X + g.w, rects[k] + rects[k + 2]),
          y0 = Math.max(0, Y, rects[k + 1]),
          y1 = Math.min(s.h, Y + g.h, rects[k + 1] + rects[k + 3]);
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const m = g.m[(y - Y) * g.w + x - X];
            if (!m) continue;
            const o = y * s.w + x;
            if (rule !== PLAIN) this.#set(s, o, color, rule, ALL);
            else s.b[o] = (over(color, m, s.b[o]) & s.mask) >>> 0;
          }
      }
    }
  }
  /**
   * Paint a box with one brush through another, by one of the rules in brush.mjs. Only the parts inside rects change.
   * paint and through are brushes as source() and cover() take them. through is null for everything.
   */
  blend(at, rule, paint, through, x, y, w, h, rects) {
    const s = this.at(at),
      x1 = Math.min(s.w, x + w),
      y1 = Math.min(s.h, y + h);
    x = Math.max(0, x);
    y = Math.max(0, y);
    w = x1 - x;
    h = y1 - y;
    if (w <= 0 || h <= 0) return;
    // Both brushes are checked and made ready before anything changes.
    const colors = source(paint, this, x, w, s),
      covers = cover(through, this, x, y, w, h, s),
      row = new Uint32Array(w),
      much = new Uint8Array(w).fill(255),
      { depth } = s;
    for (let Y = y; Y < y1; Y++) {
      let ready = false;
      for (let k = 0; k < rects.length; k += 4) {
        if (Y < rects[k + 1] || Y >= rects[k + 1] + rects[k + 3]) continue;
        const a = Math.max(x, rects[k]),
          b = Math.min(x1, rects[k] + rects[k + 2]);
        if (a >= b) continue;
        if (!ready) {
          colors(Y, row);
          covers?.(Y, much);
          ready = true;
        }
        for (let X = a; X < b; X++) {
          const c = scaled(row[X - x], much[X - x]);
          if (!c && QUIET[rule]) continue;
          const o = Y * s.w + X;
          s.b[o] = (lowered(combined(rule, c, lifted(s.b[o], depth)), depth) & s.mask) >>> 0;
        }
      }
    }
  }
}

// ---- Coding. Brushes: what a blend paints with and through.
const BRUSHES = ['none', 'color', 'surface', 'linear', 'radial', 'traps', 'sharp', 'letters'];
// Which number of the same trapezoid each one is counted from, or -1 for the same number of the one before. Sides usually start at its top and end at its bottom.
const FROM = [-1, 0, -1, 0, 2, 1, -1, 0, 6, 1];
// ---- Numbers of one kind sit together, and most are counted from the one before, because they compress better that way.
/** What both halves of the coding remember between batches. */
class Memory {
  colors = [];
  rect = [0, 0, 0, 0];
  cut = [];
  x = 0;
  y = 0;
  step = new Map(); // how far the pen moved after each letter last time
  copy() {
    return Object.assign(new Memory(), this, { colors: [...this.colors], rect: [...this.rect], step: new Map(this.step) });
  }
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// Which way some pixels were best written, for when they are written again.
const HOW = new WeakMap();

export class DeskWriter {
  #m;
  #o;
  constructor(memory = new Memory()) {
    this.#m = memory;
  }
  /** One that goes on from here without disturbing this one. */
  copy() {
    return new DeskWriter(this.#m.copy());
  }
  #color(c) {
    const { colors } = this.#m,
      i = colors.indexOf(c);
    this.#o.u(i + 1);
    if (i < 0) for (const s of [24, 16, 8, 0]) this.#o.b.push((c >>> s) & 255);
    if (i >= 0) colors.splice(i, 1);
    colors.unshift(c);
    if (colors.length > 64) colors.pop();
  }
  #rects(r) {
    const o = this.#o,
      p = this.#m.rect;
    o.u(r.length / 4);
    for (let k = 0; k < 4; k++)
      for (let i = k; i < r.length; i += 4) {
        o.v(r[i] - p[k]);
        p[k] = r[i];
      }
  }
  #how(rule, planes) {
    const o = this.#o;
    o.b.push(rule | (planes === ALL ? 0 : 16));
    if (planes !== ALL) o.u(planes);
  }
  #bits(list, each) {
    for (let i = 0; i < list.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | (i + j < list.length && each(list[i + j]) ? 1 : 0);
      this.#o.b.push(v);
    }
  }
  #pixels(w, d) {
    const o = this.#o,
      seen = new Map();
    for (const v of d) {
      if (!seen.has(v)) seen.set(v, seen.size);
      if (seen.size > 256) break;
    }
    let few = HOW.get(d) ?? seen.size <= 256;
    const apart = d => {
      const b = new Uint8Array(d.length * 4);
      let k = 0;
      for (const s of [24, 16, 8, 0]) for (let i = 0; i < d.length; i++) b[k++] = ((d[i] >>> s) & 255) - guess(d, i, w, s);
      return b;
    };
    // Shades that run into each other can be few and still pack better the other way.
    if (few && seen.size > 8 && d.length < 1 << 18 && !HOW.has(d)) {
      // Some rows from the middle are enough to tell.
      const rows = Math.max(1, Math.min(d.length / w, Math.ceil(16384 / w))),
        part = d.subarray(((d.length / w - rows) >> 1) * w).subarray(0, rows * w),
        list = Buffer.alloc(seen.size * 4 + part.length);
      let k = 0;
      for (const c of seen.keys()) k = list.writeUInt32BE(c, k);
      for (const v of part) list[k++] = seen.get(v);
      few = deflateRawSync(list, { level: 3 }).length <= deflateRawSync(apart(part), { level: 3 }).length;
      HOW.set(d, few);
    }
    if (few) {
      o.b.push(seen.size <= 2 ? 1 : 2);
      o.u(seen.size);
      for (const c of seen.keys()) this.#color(c);
      if (seen.size > 2) for (const v of d) o.b.push(seen.get(v));
      else if (seen.size === 2) this.#bits(d, v => seen.get(v));
      return;
    }
    // Many colors: each channel on its own, as the difference from what its neighbors suggest.
    o.b.push(3);
    for (const v of apart(d)) o.b.push(v);
  }
  #brush(b) {
    const o = this.#o;
    if (!b) return void o.b.push(0);
    o.b.push(BRUSHES.indexOf(b.sharp ? 'sharp' : b.kind));
    if (b.kind === 'color') return this.#color(b.color);
    if (b.kind === 'traps') {
      const { n } = b;
      o.u(n.length / 10);
      for (let k = 0; k < 10; k++)
        for (let i = k; i < n.length; i += 10) o.v(n[i] - (FROM[k] < 0 ? (i < 10 ? 0 : n[i - 10]) : n[i - k + FROM[k]]));
      return;
    }
    if (b.kind === 'letters') {
      const { n } = b;
      o.u(n.length / 3);
      for (let k = 0; k < 3; k++) for (let i = k; i < n.length; i += 3) k ? o.v(n[i] - (i < 3 ? 0 : n[i - 3])) : o.u(n[i]);
      return;
    }
    if (b.kind === 'surface') o.u(b.from);
    o.b.push(b.repeat | (b.smooth ? 4 : 0) | (b.matrix ? 8 : 0));
    o.v(b.dx);
    o.v(b.dy);
    b.matrix?.forEach(v => o.v(v));
    if (b.kind === 'surface') return;
    b.n.forEach(v => o.v(v));
    o.u(b.stops.length);
    let p = 0;
    for (const [at, ...c] of b.stops) {
      o.u(at - p);
      p = at;
      for (const v of c) o.b.push(v >> 8, v & 255);
    }
  }
  /** One batch of operations as bytes. */
  write(ops) {
    const o = (this.#o = new Out()),
      m = this.#m;
    for (const [k, ...a] of ops) {
      o.b.push(k === 'letter' ? CODE.art : CODE[k]);
      if (k === 'make') a.forEach(v => o.u(v));
      else if (k === 'drop') o.u(a[0]);
      else if (k === 'fill') {
        o.u(a[0]);
        this.#how(a[2], a[3]);
        this.#color(a[1]);
        this.#rects(a[4]);
      } else if (k === 'copy' || k === 'tile') {
        o.u(a[0]);
        o.u(a[1]);
        this.#how(a[4], a[5]);
        o.v(a[2]);
        o.v(a[3]);
        this.#rects(a[6]);
      } else if (k === 'stencil') {
        o.u(a[0]);
        o.u(a[1]);
        this.#how(a[6], a[7]);
        o.v(a[2]);
        o.v(a[3]);
        this.#color(a[4]);
        o.b.push(a[5] === null ? 0 : 1);
        if (a[5] !== null) this.#color(a[5]);
        this.#rects(a[8]);
      } else if (k === 'put') {
        for (const v of a.slice(0, 5)) o.u(v);
        this.#pixels(a[3], a[5]);
      } else if (k === 'letter') {
        const [id, w, h, d] = a,
          flat = d.every(v => v === 0 || v === 255);
        o.u(id);
        o.u(w);
        o.u(h);
        o.b.push(flat ? 1 : 0);
        if (flat) this.#bits(d, v => v);
        else for (const v of d) o.b.push(v);
      } else if (k === 'free') {
        o.u(a[0].length);
        let p = 0;
        for (const v of a[0]) {
          o.v(v - p);
          p = v;
        }
      } else if (k === 'text') {
        const [at, color, rule, letters, rects] = a,
          n = letters.length / 3;
        o.u(at);
        o.b.push(rule | (same(rects, m.cut) ? 0 : 16));
        this.#color(color);
        if (!same(rects, m.cut)) this.#rects((m.cut = [...rects]));
        o.u(n);
        for (let i = 0; i < n; i++) o.u(letters[i * 3]);
        let x = m.x,
          y = m.y,
          was = -1;
        for (let i = 0; i < n; i++) {
          const X = letters[i * 3 + 1];
          o.v(X - x - (was < 0 ? 0 : (m.step.get(was) ?? 0)));
          if (was >= 0) m.step.set(was, X - x);
          x = X;
          was = letters[i * 3];
        }
        for (let i = 0; i < n; i++) {
          o.v(letters[i * 3 + 2] - y);
          y = letters[i * 3 + 2];
        }
        m.x = x;
        m.y = y;
      } else if (k === 'blend') {
        const [at, rule, paint, through, x, y, w, h, rects] = a,
          again = same(rects, m.cut);
        o.u(at);
        o.b.push(rule | (again ? 0 : 16));
        this.#brush(paint);
        this.#brush(through);
        o.v(x);
        o.v(y);
        o.u(w);
        o.u(h);
        if (!again) this.#rects((m.cut = [...rects]));
      } else throw Error('Unknown operation ' + k);
    }
    o.b.push(0);
    return o.b;
  }
}
function guess(d, i, w, s) {
  const c = j => (d[j] >>> s) & 255,
    x = i % w,
    l = x ? c(i - 1) : 0,
    u = i >= w ? c(i - w) : 0;
  if (!x || i < w) return l || u;
  // Of left, above and the slope between them, take the middle one.
  return Math.max(Math.min(l, u), Math.min(Math.max(l, u), l + u - c(i - w - 1)));
}

export class DeskReader {
  #m = new Memory();
  /** Reads one batch from an In, and leaves it just past the end. */
  read(r) {
    const m = this.#m,
      out = [],
      byte = () => {
        if (r.i >= r.b.length) throw Error('Packet ended early');
        return r.b[r.i++];
      },
      u = () => r.u(),
      v = () => r.v(),
      count = (least = 1) => {
        const n = u();
        if (n * least > r.b.length - r.i) throw Error('Packet ended early');
        return n;
      },
      color = () => {
        const i = u() - 1,
          { colors } = m;
        if (i >= colors.length) throw Error('Bad color');
        const c = i < 0 ? ((byte() << 24) | (byte() << 16) | (byte() << 8) | byte()) >>> 0 : colors.splice(i, 1)[0];
        colors.unshift(c);
        if (colors.length > 64) colors.pop();
        return c;
      },
      rects = () => {
        const n = count(4),
          a = new Array(n * 4);
        for (let k = 0; k < 4; k++) for (let i = k; i < a.length; i += 4) a[i] = m.rect[k] += v();
        return a;
      },
      how = () => {
        const q = byte();
        return [q & 15, q & 16 ? u() : ALL];
      },
      bits = n => {
        if (Math.ceil(n / 8) > r.b.length - r.i) throw Error('Packet ended early');
        const d = new Uint8Array(n);
        for (let i = 0, q = 0; i < n; i++) {
          if (!(i & 7)) q = byte();
          d[i] = (q >> (7 - (i & 7))) & 1;
        }
        return d;
      },
      brush = () => {
        const kind = BRUSHES[byte()];
        if (!kind) throw Error('Bad brush');
        if (kind === 'none') return null;
        if (kind === 'color') return { kind, color: color() };
        if (kind === 'traps' || kind === 'sharp') {
          const many = count(10),
            n = new Array(many * 10);
          if (many > LIMITS.traps) throw Error('Too many shapes');
          for (let k = 0; k < 10; k++)
            for (let i = k; i < n.length; i += 10) {
              n[i] = v() + (FROM[k] < 0 ? (i < 10 ? 0 : n[i - 10]) : n[i - k + FROM[k]]);
              if (!(Math.abs(n[i]) < 2 ** 33)) throw Error('Bad shape');
            }
          return { kind: 'traps', sharp: kind === 'sharp', n };
        }
        if (kind === 'letters') {
          const n = new Array(count(3) * 3);
          for (let k = 0; k < 3; k++) for (let i = k; i < n.length; i += 3) n[i] = k ? v() + (i < 3 ? 0 : n[i - 3]) : u();
          return { kind, n };
        }
        const b = { kind };
        if (kind === 'surface') b.from = u();
        const q = byte();
        b.repeat = q & 3;
        b.smooth = !!(q & 4);
        b.dx = v();
        b.dy = v();
        b.matrix = q & 8 ? Array.from({ length: 6 }, v) : null;
        if (!(Math.abs(b.dx) < 65536 && Math.abs(b.dy) < 65536) || b.matrix?.some(n => !(Math.abs(n) < 2 ** 30))) throw Error('Bad brush');
        if (kind === 'surface') return b;
        b.n = Array.from({ length: kind === 'linear' ? 4 : 6 }, v);
        if (b.n.some(n => !(Math.abs(n) <= 2 ** 31))) throw Error('Bad gradient');
        const many = count(9);
        if (!many || many > LIMITS.stops) throw Error('Bad gradient');
        let p = 0;
        b.stops = Array.from({ length: many }, () => [(p += u()), ...Array.from({ length: 4 }, () => (byte() << 8) | byte())]);
        if (p > 65536) throw Error('Bad gradient');
        return b;
      },
      area = (w, h, most) => {
        if (w * h > most) throw Error('Bad size');
        return w * h;
      };
    for (let c; (c = byte()); ) {
      const k = KINDS[c];
      if (k === 'make') out.push([k, u(), u(), u(), u()]);
      else if (k === 'drop') out.push([k, u()]);
      else if (k === 'fill') {
        const at = u(),
          h = how();
        out.push([k, at, color(), ...h, rects()]);
      } else if (k === 'copy' || k === 'tile') {
        const at = u(),
          from = u(),
          h = how();
        out.push([k, at, from, v(), v(), ...h, rects()]);
      } else if (k === 'stencil') {
        const at = u(),
          from = u(),
          h = how();
        out.push([k, at, from, v(), v(), color(), byte() ? color() : null, ...h, rects()]);
      } else if (k === 'put') {
        const a = [u(), u(), u(), u(), u()],
          n = area(a[3], a[4], LIMITS.pixels),
          d = new Uint32Array(n),
          kind = byte();
        if (kind < 3) {
          const many = u();
          if (many > 256) throw Error('Bad colors');
          const colors = Array.from({ length: many }, color);
          if (many > 2) {
            if (n > r.b.length - r.i) throw Error('Packet ended early');
            for (let i = 0; i < n; i++) d[i] = colors[byte()];
          } else if (many === 2) bits(n).forEach((q, i) => (d[i] = colors[q]));
          else d.fill(colors[0]);
        } else {
          if (n * 4 > r.b.length - r.i) throw Error('Packet ended early');
          for (const s of [24, 16, 8, 0]) for (let i = 0; i < n; i++) d[i] = (d[i] | (((byte() + guess(d, i, a[3], s)) & 255) << s)) >>> 0;
        }
        out.push([k, ...a, d]);
      } else if (k === 'art') {
        const id = u(),
          w = u(),
          h = u(),
          n = area(w, h, 1 << 20),
          flat = byte(),
          d = flat ? bits(n).map(q => q * 255) : Uint8Array.from(r.b.subarray(r.i, (r.i += n)));
        if (d.length !== n) throw Error('Packet ended early');
        out.push(['letter', id, w, h, d]);
      } else if (k === 'free') {
        let p = 0;
        out.push([k, Array.from({ length: count() }, () => (p += v()))]);
      } else if (k === 'text') {
        const at = u(),
          q = byte(),
          tint = color();
        if (q & 16) m.cut = rects();
        const n = count(3),
          a = new Array(n * 3);
        for (let i = 0; i < n; i++) a[i * 3] = u();
        let x = m.x,
          y = m.y,
          was = -1;
        for (let i = 0; i < n; i++) {
          const d = v() + (was < 0 ? 0 : (m.step.get(was) ?? 0));
          if (was >= 0) m.step.set(was, d);
          a[i * 3 + 1] = x += d;
          was = a[i * 3];
        }
        for (let i = 0; i < n; i++) a[i * 3 + 2] = y += v();
        m.x = x;
        m.y = y;
        out.push([k, at, tint, q & 15, a, m.cut]);
      } else if (k === 'blend') {
        const at = u(),
          q = byte(),
          rule = q & 15,
          paint = brush(),
          through = brush(),
          area4 = [v(), v(), u(), u()];
        if (rule > 13 || !paint || paint.kind === 'traps' || paint.kind === 'letters') throw Error('Bad blend');
        if (q & 16) m.cut = rects();
        out.push([k, at, rule, paint, through, ...area4, m.cut]);
      } else throw Error('Unknown operation');
    }
    return out;
  }
}
/** For tests and tools: bytes back to operations. */
export const readDesk = (reader, bytes) => reader.read(new In(bytes));

// ---- DESK1: a desk on its own, without the rest of RBI around it. DESK1.md describes the packet.
const PAST = 32768,
  PART = 3 << 20; // about how much one packet may hold before packing
/** Cut work into pieces that each fit in a packet. Large pictures are cut into strips. */
function pieces(ops) {
  const out = [[]];
  let size = 0;
  const add = (op, n) => {
    if (size && size + n > PART) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(op);
    size += n;
  };
  for (const op of ops) {
    if (op[0] === 'put' && op[6].length * 4 > PART) {
      const [, at, x, y, w, h, d] = op,
        rows = Math.max(1, Math.floor(PART / 4 / w));
      for (let j = 0; j < h; j += rows) {
        const n = Math.min(rows, h - j);
        add(['put', at, x, y + j, w, n, d.subarray(j * w, (j + n) * w)], w * n * 4);
      }
    } else add(op, op[0] === 'put' ? op[6].length * 4 : op[0] === 'letter' ? op[4].length + 8 : 16 + (op.at(-1)?.length ?? 0) * 2 + (op[0] === 'text' ? op[4].length * 2 : op[0] === 'blend' ? (op[4]?.n?.length ?? 0) * 3 + (op[3].stops?.length ?? 0) * 12 + 60 : 0));
  }
  return out;
}
/** Host side. Keep one for each viewer and each start. */
export class DeskStream {
  #writer = new DeskWriter();
  #past = Buffer.alloc(0);
  #views = '';
  #pointer = '';
  /**
   * Operations as packets, usually one. views: [surface, x, y, glass], drawn in order.
   * pointer: [surface, x, y], a picture for the viewer's own mouse pointer and the point in it that clicks. null hides the pointer.
   */
  packets(ops, views, pointer = null) {
    return this.draft(ops, views, pointer).send();
  }
  /** The same without sending yet, to see how large it would be: { bytes, send() }. Only the latest state counts, so send one draft or none. */
  draft(ops, views, pointer = null) {
    const all = pieces(ops),
      writer = this.#writer.copy();
    let past = this.#past,
      [shown, worn] = [this.#views, this.#pointer];
    const packets = all.map((part, i) => {
      const o = new Out(),
        last = i === all.length - 1,
        v = last && JSON.stringify(views),
        p = last && JSON.stringify(pointer);
      o.b.push((last && v !== shown ? 1 : 0) | (last && p !== worn ? 2 : 0));
      if (o.b[0] & 1) {
        o.u(views.length);
        for (const [at, x, y, glass] of views) {
          o.u(at);
          o.v(x);
          o.v(y);
          o.b.push(glass ? 1 : 0);
        }
        shown = v;
      }
      if (o.b[0] & 2) {
        o.u(pointer ? pointer[0] + 1 : 0);
        if (pointer) {
          o.v(pointer[1]);
          o.v(pointer[2]);
        }
        worn = p;
      }
      const raw = Buffer.concat([Buffer.from(o.b), Buffer.from(writer.write(part))]),
        z = deflateRawSync(raw, { level: raw.length > 1 << 18 ? 6 : 9, ...(past.length ? { dictionary: past } : {}) });
      past = Buffer.concat([past, raw]).subarray(-PAST);
      return z.length < raw.length ? Buffer.concat([Buffer.of(1), z]) : Buffer.concat([Buffer.of(0), raw]);
    });
    return {
      bytes: packets.reduce((n, p) => n + p.length, 0),
      send: () => {
        this.#writer = writer;
        this.#past = past;
        this.#views = shown;
        this.#pointer = worn;
        return packets;
      },
    };
  }
}
/** Viewer side, for reference and tests. */
export class DeskPlayer {
  desk = new Desk();
  views = [];
  pointer = null;
  #reader = new DeskReader();
  #past = Buffer.alloc(0);
  frame(packet) {
    if (packet[0] > 1) throw Error('Bad packet');
    const body = packet.subarray(1),
      raw = packet[0] ? inflateRawSync(body, { maxOutputLength: 48 << 20, ...(this.#past.length ? { dictionary: this.#past } : {}) }) : body;
    this.#past = Buffer.concat([this.#past, raw]).subarray(-PAST);
    const r = new In(raw),
      head = raw[r.i++];
    if (!(head < 4)) throw Error('Bad packet');
    let views = this.views,
      pointer = this.pointer;
    if (head & 1) {
      const n = r.u();
      if (n > 16) throw Error('Too many views');
      views = Array.from({ length: n }, () => [r.u(), r.v(), r.v(), raw[r.i++]]);
    }
    if (head & 2) {
      const at = r.u();
      pointer = at ? [at - 1, r.v(), r.v()] : null;
    }
    this.desk.run(this.#reader.read(r));
    if (r.i !== raw.length) throw Error('Packet length mismatch');
    this.views = views;
    this.pointer = pointer;
  }
  /** What is on view as 0xRRGGBB, as large as the first view's surface. */
  show() {
    const first = this.desk.at(this.views[0][0]),
      { w, h } = first,
      out = new Uint32Array(w * h);
    for (const [at, x, y, glass] of this.views) {
      const s = this.desk.at(at);
      for (let j = Math.max(0, -y); j < s.h && y + j < h; j++)
        for (let i = Math.max(0, -x); i < s.w && x + i < w; i++) {
          const c = s.b[j * s.w + i],
            o = (y + j) * w + x + i;
          if (!glass) out[o] = c & 0xffffff;
          else if (c >>> 24) out[o] = over(c, 255, out[o]) & 0xffffff;
        }
    }
    return { w, h, pixels: out };
  }
}
