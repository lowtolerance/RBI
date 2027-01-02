// Regions: lists of rectangles [left, top, right, bottom] that never overlap.
export const area = r => r.reduce((n, [a, b, c, d]) => n + (c - a) * (d - b), 0);
export const box = (x, y, w, h) => (w > 0 && h > 0 ? [[x, y, x + w, y + h]] : []);
export const shift = (r, dx, dy) => (dx || dy ? r.map(([a, b, c, d]) => [a + dx, b + dy, c + dx, d + dy]) : r);
export function both(p, q) {
  const out = [];
  for (const [a, b, c, d] of p)
    for (const [e, f, g, h] of q) {
      const l = a > e ? a : e,
        t = b > f ? b : f,
        r = c < g ? c : g,
        m = d < h ? d : h;
      if (l < r && t < m) out.push([l, t, r, m]);
    }
  return out;
}
export function minus(p, q) {
  for (const [e, f, g, h] of q) {
    const out = [];
    for (const s of p) {
      const [a, b, c, d] = s;
      if (e >= c || g <= a || f >= d || h <= b) {
        out.push(s);
        continue;
      }
      const t = Math.max(b, f),
        m = Math.min(d, h);
      if (b < f) out.push([a, b, c, f]);
      if (a < e) out.push([a, t, e, m]);
      if (c > g) out.push([g, t, c, m]);
      if (d > h) out.push([a, h, c, d]);
    }
    p = out;
    if (!p.length) break;
  }
  return p;
}
/** The same area in as few full-width bands as possible. Parts may overlap on the way in. */
export function tidy(r) {
  if (r.length < 2) return r;
  const ys = [...new Set(r.flatMap(q => [q[1], q[3]]))].sort((a, b) => a - b),
    sorted = [...r].sort((a, b) => a[0] - b[0]),
    done = [];
  let last = [];
  for (let i = 0; i + 1 < ys.length; i++) {
    const t = ys[i],
      m = ys[i + 1],
      row = [];
    for (const [a, b, c, d] of sorted) {
      if (b > t || d < m) continue;
      const p = row.at(-1);
      if (p && a <= p[2]) p[2] = Math.max(p[2], c);
      else row.push([a, t, c, m]);
    }
    if (last.length && last.length === row.length && last[0][3] === t && row.every((q, j) => q[0] === last[j][0] && q[2] === last[j][2]))
      for (const q of last) q[3] = m;
    else {
      done.push(...row);
      last = row;
    }
  }
  return done;
}
export const join = (p, q) => tidy([...p, ...q]);
/** Flat x, y, width, height numbers, as a desk takes them. */
export const flat = r => r.flatMap(([a, b, c, d]) => [a, b, c - a, d - b]);
