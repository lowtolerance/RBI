// What a desk's blend paints with and through: colors, surfaces, gradients, letters and trapezoids, one row at a time.
// Edges, gradients and scaling follow pixman's whole-number and single-precision steps, so that pictures match a usual X server's.
const { floor, trunc, max, min, fround: f, sqrt } = Math,
  part = (a, b) => {
    const t = a * b + 128;
    return (t + (t >> 8)) >> 8;
  };

/** The fourteen ways to combine a premultiplied new color with an old one. 0 clears, 1 replaces, 3 lays over, 12 adds, 13 adds what there is room for. */
export function combined(rule, s, d) {
  const sa = s >>> 24,
    da = d >>> 24;
  let a = 0,
    b = 0;
  if (rule === 1) a = 255;
  else if (rule === 2) b = 255;
  else if (rule === 3) [a, b] = [255, 255 - sa];
  else if (rule === 4) [a, b] = [255 - da, 255];
  else if (rule === 5) a = da;
  else if (rule === 6) b = sa;
  else if (rule === 7) a = 255 - da;
  else if (rule === 8) b = 255 - sa;
  else if (rule === 9) [a, b] = [da, 255 - sa];
  else if (rule === 10) [a, b] = [255 - da, sa];
  else if (rule === 11) [a, b] = [255 - da, 255 - sa];
  else if (rule === 12) a = b = 255;
  else if (rule === 13) {
    const room = 255 - da;
    b = 255;
    a = sa > room ? trunc((room * 255 + (sa >> 1)) / sa) : 255;
  }
  let out = 0;
  for (let k = 0; k < 32; k += 8) out |= min(255, part((s >>> k) & 255, a) + part((d >>> k) & 255, b)) << k;
  return out >>> 0;
}
/** Rules under which nothing painted changes nothing. The others act on all of the area they are given. */
export const QUIET = [0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1];
export const scaled = (c, m) =>
  m === 255 ? c : ((part(c >>> 24, m) << 24) | (part((c >>> 16) & 255, m) << 16) | (part((c >>> 8) & 255, m) << 8) | part(c & 255, m)) >>> 0;
/** A surface's own number as premultiplied color. Without color it holds only how solid it is. */
export const lifted = (v, depth) => (depth === 32 ? v : depth === 24 ? (v | 0xff000000) >>> 0 : ((depth === 1 ? (v ? 255 : 0) : v & 255) << 24) >>> 0);
export const lowered = (c, depth) => (depth >= 24 ? c : depth === 1 ? c >>> 31 : c >>> 24);

/** Where row y starts in a source, in 1/65536 pixel, from the middle of the first pixel. */
function start(m, x, y) {
  const X = BigInt(x) * 65536n + 32768n,
    Y = BigInt(y) * 65536n + 32768n,
    at = i => Number((BigInt(m[i]) * X + BigInt(m[i + 1]) * Y + BigInt(m[i + 2]) * 65536n + 32768n) >> 16n);
  return [at(0), at(3)];
}
const around = (v, n, repeat) => {
  if (v >= 0 && v < n) return v;
  if (repeat === 0) return -1;
  if (repeat === 2) return v < 0 ? 0 : n - 1;
  if (repeat === 1) return ((v % n) + n) % n;
  v = ((v % (2 * n)) + 2 * n) % (2 * n);
  return v < n ? v : 2 * n - 1 - v;
};
const K257 = f(1 / 257),
  K65536 = f(1 / 65536),
  K255 = f(1 / 255);
/** Colors along a gradient. stops: [place in 1/65536, alpha, red, green, blue], the colors in 16 bits and not premultiplied. */
class Ramp {
  constructor(stops, repeat) {
    const a = stops[0],
      z = stops.at(-1),
      clear = [0, 0, 0, 0];
    this.repeat = repeat;
    this.far = 2147483648;
    const ends = [
      [[-this.far, ...clear], [this.far - 1, ...clear]],
      [[z[0] - 65536, ...z.slice(1)], [a[0] + 65536, ...a.slice(1)]],
      [[-this.far, ...a.slice(1)], [this.far - 1, ...z.slice(1)]],
      [[-a[0], ...a.slice(1)], [131072 - z[0], ...z.slice(1)]],
    ][repeat];
    this.stops = [ends[0], ...stops, ends[1]];
    this.left = 1;
    this.right = 0;
  }
  #reset(pos) {
    const { repeat, stops } = this,
      whole = floor(pos / 65536),
      back = repeat === 3 && whole % 2 !== 0;
    let x = pos;
    if (repeat & 1) x = pos - whole * 65536;
    if (back) x = 65536 - x;
    let n = 1;
    while (n < stops.length - 1 && x >= stops[n][0]) n++;
    let [lx, ...lc] = stops[n - 1],
      [rx, ...rc] = stops[n];
    if (back) {
      [lx, rx] = [65536 - rx, 65536 - lx];
      [lc, rc] = [rc, lc];
      x = 65536 - x;
    }
    if (repeat & 1) {
      lx += pos - x;
      rx += pos - x;
    }
    // Outside a gradient that does not repeat there is no color at all.
    if (repeat === 0) {
      if (n === 1) rc = lc;
      else if (n === stops.length - 1) lc = rc;
    }
    const l = lc.map(v => f(v * K257)),
      r = rc.map(v => f(v * K257)),
      a = f(lx * K65536),
      b = f(rx * K65536),
      d = f(b - a);
    if ((d > -0.000001 && d < 0.000001) || lx === -this.far || rx === this.far - 1) {
      this.slope = [0, 0, 0, 0];
      this.base = l.map((v, i) => f(f(v + r[i]) / 510));
    } else {
      const w = f(1 / d);
      this.base = l.map((v, i) => f(f(f(f(v * b) - f(r[i] * a)) * w) * K255));
      this.slope = l.map((v, i) => f(f(f(r[i] - v) * w) * K255));
    }
    this.left = lx;
    this.right = rx;
  }
  at(x) {
    if (x < this.left || x >= this.right) this.#reset(x);
    const y = f(f(x) * K65536),
      { slope: s, base: b } = this,
      a = f(255 * f(f(s[0] * y) + b[0])),
      c = i => trunc(f(f(a * f(f(s[i] * y) + b[i])) + 0.5)) & 255;
    return (((trunc(f(a + 0.5)) & 255) << 24) | (c(1) << 16) | (c(2) << 8) | c(3)) >>> 0;
  }
}

/**
 * A source of color for rows that start at x and are w wide. row(y, out) fills premultiplied colors.
 * b is { kind: 'color', color } or { kind: 'surface', from, repeat, smooth, matrix, dx, dy } or
 * { kind: 'linear' or 'radial', repeat, matrix, dx, dy, n, stops }. matrix takes places here, moved by dx and dy, to places there.
 */
export function source(b, desk, x, w, self) {
  if (b.kind === 'color') return (y, out) => out.fill(b.color);
  const m = b.matrix,
    unit = m ? [m[0], m[3]] : [65536, 0],
    begin = y => (m ? start(m, x + b.dx, y + b.dy) : [(x + b.dx) * 65536 + 32768, (y + b.dy) * 65536 + 32768]);
  if (b.kind === 'surface') {
    const s = desk.at(b.from),
      px = s === self ? s.b.slice() : s.b,
      read = (u, v) => {
        u = around(u, s.w, b.repeat);
        v = around(v, s.h, b.repeat);
        return u < 0 || v < 0 ? 0 : lifted(px[v * s.w + u], s.depth);
      };
    if (!m)
      return (y, out) => {
        const v = around(y + b.dy, s.h, b.repeat);
        for (let i = 0; i < w; i++) {
          const u = v < 0 ? -1 : around(x + b.dx + i, s.w, b.repeat);
          out[i] = u < 0 ? 0 : lifted(px[v * s.w + u], s.depth);
        }
      };
    return (y, out) => {
      let [u, v] = begin(y);
      for (let i = 0; i < w; i++, u += unit[0], v += unit[1]) {
        if (!b.smooth) {
          out[i] = read(floor((u - 1) / 65536), floor((v - 1) / 65536));
          continue;
        }
        const U = u - 32768,
          V = v - 32768,
          p = floor(U / 65536),
          q = floor(V / 65536),
          fx = (floor(U / 512) - p * 128) * 2,
          fy = (floor(V / 512) - q * 128) * 2,
          [a, c, d, e] = [read(p, q), read(p + 1, q), read(p, q + 1), read(p + 1, q + 1)];
        let o = 0;
        for (let k = 0; k < 32; k += 8)
          o |= (((((a >>> k) & 255) * (256 - fx) + ((c >>> k) & 255) * fx) * (256 - fy) + (((d >>> k) & 255) * (256 - fx) + ((e >>> k) & 255) * fx) * fy) >>> 16) << k;
        out[i] = o;
      }
    };
  }
  const ramp = new Ramp(b.stops, b.repeat),
    n = b.n;
  if (b.kind === 'linear') {
    const dx = n[2] - n[0],
      dy = n[3] - n[1],
      l = dx * dx + dy * dy;
    return (y, out) => {
      const [u, v] = begin(y),
        k = l ? (65536 * 65536) / (l * 65536) : 0,
        t = trunc((dx * u + dy * v - (dx * n[0] + dy * n[1])) * k),
        step = (dx * unit[0] + dy * unit[1]) * k;
      if (trunc(step * w) === 0) return void out.fill(ramp.at(t));
      for (let i = 0; i < w; i++) out[i] = ramp.at(t + trunc(step * i));
    };
  }
  // Radial: two circles, x, y and radius each. The larger place along them whose circle passes through the pixel wins.
  const [x0, y0, r0, x1, y1, r1] = n,
    cx = x1 - x0,
    cy = y1 - y0,
    dr = r1 - r0,
    A = cx * cx + cy * cy - dr * dr,
    low = -65536 * r0,
    fits = t => (b.repeat === 0 ? t >= 0 && t <= 65536 : t * dr >= low);
  return (y, out) => {
    const [u, v] = begin(y);
    for (let i = 0; i < w; i++) {
      const px = u + unit[0] * i - x0,
        py = v + unit[1] * i - y0,
        B = px * cx + py * cy + r0 * dr,
        C = px * px + py * py - r0 * r0;
      let t = NaN;
      if (A === 0) {
        if (B !== 0) t = (32768 * C) / B;
      } else {
        const D = B * B - A * C;
        if (D >= 0) {
          const q = sqrt(D);
          t = ((B + q) * 65536) / A;
          if (!fits(t)) t = ((B - q) * 65536) / A;
        }
      }
      out[i] = fits(t) ? ramp.at(trunc(t)) : 0;
    }
  };
}

// ---- Trapezoids. Each row of pixels is crossed fifteen times, and each crossing tells seventeen places apart.
const ROWS = { first: 2185, small: 4369, last: 63351, big: 4370 };
const ceilRow = (y, sharp) => {
    let i = floor(y / 65536),
      g = y - i * 65536;
    if (sharp) return g > 32768 ? (i + 1) * 65536 + 32768 : i * 65536 + 32768;
    g = floor((g - ROWS.first + ROWS.small - 1) / ROWS.small) * ROWS.small + ROWS.first;
    if (g > ROWS.last) {
      g = ROWS.first;
      i++;
    }
    return i * 65536 + g;
  },
  floorRow = (y, sharp) => {
    let i = floor(y / 65536),
      g = y - i * 65536;
    if (sharp) return g <= 32768 ? (i - 1) * 65536 + 32768 : i * 65536 + 32768;
    g = floor((g - 1 - ROWS.first) / ROWS.small) * ROWS.small + ROWS.first;
    if (g < ROWS.first) {
      g = ROWS.last;
      i--;
    }
    return i * 65536 + g;
  };
class Edge {
  constructor(x1, y1, x2, y2, y) {
    if (y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const dx = x2 - x1,
      dy = y2 - y1;
    this.x = x1;
    this.dy = dy;
    this.e = 0;
    this.dx = 0;
    this.sign = 1;
    this.step = 0;
    if (dy) {
      if (dx >= 0) {
        this.step = trunc(dx / dy);
        this.dx = dx - this.step * dy;
        this.e = -dy;
      } else {
        const q = trunc(-dx / dy);
        this.sign = -1;
        this.step = -q;
        this.dx = -dx - q * dy;
      }
    }
    this.move(y - y1);
  }
  move(n) {
    const { dy } = this;
    this.x += n * this.step;
    if (!dy) return;
    let e = this.e + n * this.dx;
    if (n >= 0) {
      if (e > 0) {
        const k = trunc((e + dy - 1) / dy);
        e -= k * dy;
        this.x += k * this.sign;
      }
    } else if (e <= -dy) {
      const k = trunc(-e / dy);
      e += k * dy;
      this.x -= k * this.sign;
    }
    this.e = e;
  }
}
/** Ten numbers each, in 1/65536 pixel: top, bottom, then two points on the left side and two on the right. */
export const proper = (n, i) => n[i + 3] !== n[i + 5] && n[i + 7] !== n[i + 9] && n[i + 1] > n[i];
function trapezoids({ n, sharp }, x, y, w, h) {
  const out = new Uint8Array(w * h),
    line = new Int32Array(w + 1); // change in coverage from pixel to pixel, for long stretches
  for (let i = 0; i < n.length; i += 10) {
    if (!proper(n, i)) continue;
    const ox = x * 65536,
      oy = y * 65536,
      t = ceilRow(max(0, n[i] - oy), sharp),
      b = floorRow(floor((n[i + 1] - oy) / 65536) >= h ? h * 65536 - 1 : n[i + 1] - oy, sharp);
    if (b < t) continue;
    const l = new Edge(n[i + 2] - ox, n[i + 3] - oy, n[i + 4] - ox, n[i + 5] - oy, t),
      r = new Edge(n[i + 6] - ox, n[i + 7] - oy, n[i + 8] - ox, n[i + 9] - oy, t);
    let used = false;
    for (let q = t; ; ) {
      const o = floor(q / 65536) * w;
      let a = l.x,
        c = r.x;
      if (sharp) {
        a += 32767;
        c += 32767;
      }
      if (a < 0) a = 0;
      if (floor(c / 65536) >= w) c = sharp ? w * 65536 : w * 65536 - 1;
      if (c > a) {
        const p = floor(a / 65536),
          z = floor(c / 65536);
        if (sharp) {
          for (let k = p; k < z; k++) out[o + k] = 255;
        } else {
          const from = trunc((a - p * 65536 + 1928) / 3855),
            to = trunc((c - z * 65536 + 1928) / 3855);
          if (p === z) out[o + p] = min(255, out[o + p] + to - from);
          else {
            out[o + p] = min(255, out[o + p] + 17 - from);
            line[p + 1] += 17;
            line[z] -= 17;
            used = true;
            out[o + z] = min(255, out[o + z] + to);
          }
        }
      }
      const end = q === b,
        last = sharp || q - floor(q / 65536) * 65536 === ROWS.last;
      if (used && (end || last)) {
        for (let k = 0, sum = 0; k < w; k++) {
          sum += line[k];
          if (sum) out[o + k] = min(255, out[o + k] + sum);
        }
        line.fill(0);
        used = false;
      }
      if (end) break;
      const step = sharp ? 65536 : last ? ROWS.big : ROWS.small;
      l.move(step);
      r.move(step);
      q += step;
    }
  }
  return out;
}
function letters({ n }, desk, x, y, w, h) {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < n.length; i += 3) {
    const g = desk.art.get(n[i]);
    if (!g) throw Error('No such letter');
    const X = n[i + 1] - x,
      Y = n[i + 2] - y;
    for (let j = max(0, -Y); j < g.h && Y + j < h; j++)
      for (let k = max(0, -X); k < g.w && X + k < w; k++) {
        const o = (Y + j) * w + X + k;
        out[o] = min(255, out[o] + g.m[j * g.w + k]);
      }
  }
  return out;
}
/** How much of each pixel in a box is painted: null for all of it, or rows of 0 to 255. Any source will do as a cover, by how solid it is. */
export function cover(b, desk, x, y, w, h, self) {
  if (!b) return null;
  if (b.kind === 'traps' || b.kind === 'letters') {
    const all = b.kind === 'traps' ? trapezoids(b, x, y, w, h) : letters(b, desk, x, y, w, h);
    return (Y, out) => out.set(all.subarray((Y - y) * w, (Y - y + 1) * w));
  }
  const s = source(b, desk, x, w, self),
    row = new Uint32Array(w);
  return (Y, out) => {
    s(Y, row);
    for (let i = 0; i < w; i++) out[i] = row[i] >>> 24;
  };
}
