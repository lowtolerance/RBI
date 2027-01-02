// Lines, outlines, polygons and arcs as rectangles, pixel for pixel like the usual X server where its rules are fixed.
/** Collects single pixels and joins neighbors on a row or in a column. */
class Runs {
  out = [];
  add(x, y) {
    const p = this.out.at(-1);
    if (p) {
      if (p[3] === p[1] + 1 && y === p[1] && x === p[2]) return void p[2]++;
      if (p[3] === p[1] + 1 && y === p[1] && x === p[0] - 1) return void p[0]--;
      if (p[2] === p[0] + 1 && x === p[0] && y === p[3]) return void p[3]++;
      if (p[2] === p[0] + 1 && x === p[0] && y === p[1] - 1) return void p[1]--;
    }
    this.out.push([x, y, x + 1, y + 1]);
  }
}
const BIAS = (1 << 3) | (1 << 7) | (1 << 6) | (1 << 4);
/** Visits every pixel of a thin line. The last one only when asked. */
export function walk(x1, y1, x2, y2, last, f) {
  let dx = x2 - x1,
    dy = y2 - y1,
    octant = 0,
    sx = 1,
    sy = 1;
  if (dx < 0) {
    dx = -dx;
    sx = -1;
    octant |= 4;
  }
  if (dy < 0) {
    dy = -dy;
    sy = -1;
    octant |= 2;
  }
  const tall = dx <= dy;
  if (tall) octant |= 1;
  const [long, short] = tall ? [dy, dx] : [dx, dy],
    e1 = short * 2,
    e2 = e1 - long * 2;
  let e = e1 - long - ((BIAS >> octant) & 1),
    x = x1,
    y = y1;
  for (let i = 0; i < long + (last ? 1 : 0); i++) {
    f(x, y);
    if (e >= 0) {
      if (tall) x += sx;
      else y += sy;
      e += e2;
    } else e += e1;
    if (tall) y += sy;
    else x += sx;
  }
}
/** Points joined by lines. Returns [solid part, gaps] for each line, as regions. */
export function lines(points, { width = 0, cap = 1, join = 0, dashes, offset = 0 }, closedEnd = false) {
  const n = points.length;
  // One pixel wide counts as thick, and ends a pixel earlier than thin. Sloping ones are drawn the thin way.
  if (!width || dashes || (width === 1 && points.some(([a, b], i) => i && a !== points[i - 1][0] && b !== points[i - 1][1]))) {
    let d = 0,
      left = Infinity,
      lit = true;
    if (dashes) {
      const sum = dashes.reduce((a, b) => a + b, 0);
      offset %= sum * 2;
      left = dashes[0];
      while (offset >= left) {
        offset -= left;
        d++;
        lit = !lit;
        left = dashes[d % dashes.length];
      }
      left -= offset;
    }
    const done = [];
    let on, off;
    const dot = (x, y) => {
      (lit ? on : off).add(x, y);
      if (!--left) {
        d++;
        lit = !lit;
        left = dashes[d % dashes.length];
      }
    };
    for (let i = 0; i + 1 < n; i++) {
      const [a, b] = points[i],
        [c, e] = points[i + 1];
      on = new Runs();
      off = new Runs();
      // A line that returns to its start does not touch the first pixel twice.
      const final = i + 2 === n && cap !== 0 && !(closedEnd && n > 2 && c === points[0][0] && e === points[0][1]);
      if (!dashes && (a === c || b === e)) {
        const fx = Math.sign(c - a),
          fy = Math.sign(e - b),
          k = Math.max(Math.abs(c - a), Math.abs(e - b)) + (final ? 1 : 0);
        if (k) {
          const ex = a + fx * (k - 1),
            ey = b + fy * (k - 1);
          on.out.push([Math.min(a, ex), Math.min(b, ey), Math.max(a, ex) + 1, Math.max(b, ey) + 1]);
        }
      } else walk(a, b, c, e, final, dot);
      done.push([on.out, off.out]);
    }
    return done;
  }
  const out = [],
    half = width >> 1;
  for (let i = 0; i + 1 < n; i++) {
    const [a, b] = points[i],
      [c, e] = points[i + 1],
      // Joints and projecting ends reach half a width further, and an odd pixel goes to the right or the bottom.
      s = i > 0 || cap === 3,
      t = i + 2 < n || cap === 3,
      more = (width + 1) >> 1;
    if (b === e) {
      const [l, r, sl, sr] = a <= c ? [a, c, s, t] : [c, a, t, s];
      out.push([l - (sl ? half : 0), b - half, r + (sr ? more : 0), b - half + width]);
    } else if (a === c) {
      const [l, r, sl, sr] = b <= e ? [b, e, s, t] : [e, b, t, s];
      out.push([a - half, l - (sl ? half : 0), a - half + width, r + (sr ? more : 0)]);
    } else {
      const k = width / 2 / Math.hypot(c - a, e - b),
        px = (e - b) * k,
        py = (c - a) * k;
      out.push(...polygon([[a - px, b + py], [c - px, e + py], [c + px, e - py], [a + px, b - py]]));
    }
  }
  if (cap === 2) out.push(...disc(...points[0], width), ...disc(...points[n - 1], width));
  if (join === 1 && width > 1) for (const p of points.slice(1, -1)) out.push(...disc(...p, width));
  return [[out.filter(r => r[0] < r[2] && r[1] < r[3]), []]];
}
/** The round end of a thick line (the usual server's miLineArcI). */
function disc(X, Y, width) {
  if (width === 1) return [[X, Y, X + 1, Y + 1]];
  const out = [];
  let y = (width >> 1) + 1,
    x = 0,
    e = width & 1 ? -(y * 4 + 3) : -y * 8,
    ex = -4;
  while (y) {
    e += y * 8 - 4;
    while (e >= 0) {
      x++;
      e += ex = -(x * 8 + 4);
    }
    y--;
    let wide = x * 2 + 1;
    if (e === ex && wide > 1) wide--;
    out.push([X - x, Y - y, X - x + wide, Y - y + 1]);
    if (y && (wide > 1 || e !== ex)) out.push([X - x, Y + y, X - x + wide, Y + y + 1]);
  }
  return out;
}
/** A rectangle's outline in a thick line with square corners. */
export function outline(x, y, w, h, width) {
  const o = width >> 1;
  if (!w && !h) return lines([[x, y], [x, y]], { width })[0][0];
  if (h < width || w < o) {
    const [l, W] = h ? [x - o, w + width] : [x, w],
      [t, H] = w ? [y - o, h + width] : [y, h];
    return [[l, t, l + W, t + H]];
  }
  return [
    [x - o, y - o, x - o + w + width, y - o + width],
    [x - o, y - o + width, x - o + width, y - o + h],
    [x + w - o, y - o + width, x + w - o + width, y - o + h],
    [x - o, y + h - o, x - o + w + width, y + h - o + width],
  ].filter(r => r[1] < r[3]);
}
export function polygon(points, winding = false) {
  const out = [],
    top = Math.ceil(Math.min(...points.map(p => p[1]))),
    end = Math.ceil(Math.max(...points.map(p => p[1])));
  for (let y = Math.max(top, -32768); y < Math.min(end, 32768); y++) {
    const hits = [];
    points.forEach(([a, b], i) => {
      const [c, d] = points[(i + 1) % points.length];
      if (b === d || y < Math.min(b, d) || y >= Math.max(b, d)) return;
      hits.push([a + ((y - b) * (c - a)) / (d - b), d > b ? 1 : -1]);
    });
    hits.sort((a, b) => a[0] - b[0]);
    let n = 0;
    for (let i = 0; i + 1 < hits.length; i++) {
      n += winding ? hits[i][1] : 1;
      if (winding ? n : n & 1) {
        const l = Math.ceil(hits[i][0] - 1e-9),
          r = Math.ceil(hits[i + 1][0] - 1e-9);
        if (l < r) out.push([l, y, r, y + 1]);
      }
    }
  }
  return out;
}
/** A whole filled ellipse, by the same whole-number steps as the usual X server (its miFillEllipseI). */
function ellipse(X, Y, w, h) {
  const out = [],
    odd = w & 1,
    gap = h & 1,
    left = X + (w >> 1) + odd,
    top = Y + (h >> 1),
    round = w === h,
    ym = round ? 8 : w * w * 8,
    xm = round ? 8 : h * h * 8;
  let x = 0,
    y = h >> 1,
    yk = y * ym - (!round && !gap ? ym / 2 : 0),
    xk = 0,
    e = round ? -1 : -xm / 8;
  if (!odd) {
    y++;
    yk += round ? 4 : ym;
    xk = round ? -4 : -xm / 2;
    e = round ? -y * 8 : xk - yk;
  }
  while (y > 0) {
    e += yk;
    while (e >= 0) {
      x++;
      xk -= xm;
      e += xk;
    }
    y--;
    yk -= ym;
    let wide = x * 2 + 1 - odd;
    if (e === xk && wide > 1) wide--;
    const row = Y => wide && out.push([left - x, Y, left - x + wide, Y + 1]);
    row(top - y);
    if (y + gap && (wide > 1 || e !== xk)) row(top + y + gap);
  }
  return out;
}
/** Angles are in 1/64 degree. Whole filled ellipses are exact. Slices and outlines are close to the usual X server, but not the same pixel for pixel. */
export function arc([x, y, w, h, from, sweep], width, fill) {
  // Without this an ellipse with no width would never finish.
  if (!sweep || (fill && (!w || !h || (w === 1 && h & 1)))) return [];
  const turn = Math.max(-23040, Math.min(23040, sweep)),
    n = Math.max(8, Math.ceil(((w + h) * Math.abs(turn)) / 5000)),
    points = Array.from({ length: n + 1 }, (_, i) => {
      const a = ((from + (turn * i) / n) * Math.PI) / 11520;
      return [x + w / 2 + (w / 2) * Math.cos(a), y + h / 2 - (h / 2) * Math.sin(a)];
    });
  if (fill && Math.abs(turn) === 23040) return ellipse(x, y, w, h);
  if (fill) return polygon([...points, [x + w / 2, y + h / 2]]);
  const round = points.map(p => p.map(Math.round)).filter((p, i, l) => !i || p[0] !== l[i - 1][0] || p[1] !== l[i - 1][1]);
  return lines(round.length > 1 ? round : [round[0], round[0]], { width, cap: 1 }).flatMap(l => l[0]);
}
