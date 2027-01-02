// The window tree and everything drawn into it, as desk operations. Windows share one surface. Each pixmap has its own.
import { Desk } from '../desk.mjs';
import { area, both, box, flat, join, minus, shift, tidy } from './region.mjs';

export const SCREEN = 0,
  CURSOR = 1,
  PLAIN = 3,
  ALL = 0xffffffff;
// How far old content moves when a window grows, for each gravity: none, half or all of the growth.
const PULL = [[0, 0], [0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]];

const READS = new Set(['copy', 'tile', 'stencil']);
/** Leaves out surfaces that came and went between two frames without anything else reading them, such as pictures for pointers. */
function unseen(ops) {
  const gone = new Map(); // surfaces dropped later on, going backward
  const keep = new Uint8Array(ops.length).fill(1);
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i],
      at = op[1],
      g = gone.get(at);
    if (op[0] === 'drop') gone.set(at, { all: [i], read: false });
    else if (op[0] === 'letter' || op[0] === 'free') continue;
    else {
      const wasted = g && !g.read;
      if (wasted) g.all.push(i);
      // A wasted step counts as reading too. That sends a little more than needed, and is never wrong.
      const from = READS.has(op[0]) ? [op[2]] : op[0] === 'blend' ? [op[3].from, op[4]?.from] : [];
      for (const id of from) if (id !== undefined && id !== at && gone.has(id)) gone.get(id).read = true;
      if (op[0] === 'make') {
        if (wasted) for (const j of g.all) keep[j] = 0;
        gone.delete(at);
      }
    }
  }
  return ops.filter((_, i) => keep[i]);
}

export class Screen {
  desk = new Desk();
  ops = [];
  cost = 0;
  #ids = [];
  #next = 2;
  #letters = [];
  #letter = 1;
  constructor(w, h, rootId) {
    this.w = w;
    this.h = h;
    this.emit(['make', SCREEN, w, h, 24]);
    this.root = this.window(rootId, null, { x: 0, y: 0, w, h, bw: 0, depth: 24 });
    this.root.mapped = true;
    this.root.bg = { pixel: 0 };
    this.#layout();
  }
  /** Queue an operation for the client and carry it out here. */
  emit(op) {
    const last = this.ops.at(-1);
    this.desk[op[0]](...op.slice(1));
    this.cost += op[0] === 'put' ? op[6].length : op[0] === 'blend' ? 30 + op[9].length + (op[4]?.n?.length ?? 0) : 8 + (op.at(-1)?.length ?? 0) + (op[0] === 'text' ? op[4].length : 0);
    // Neighbors of the same kind become one.
    if (op[0] === 'fill' && last?.[0] === 'fill' && op[1] === last[1] && op[2] === last[2] && op[3] === PLAIN && last[3] === PLAIN && op[4] === last[4])
      last[5].push(...op[5]);
    else if (op[0] === 'text' && last?.[0] === 'text' && [1, 2, 3].every(i => op[i] === last[i]) && op[5].join() === last[5].join()) last[4].push(...op[4]);
    else this.ops.push(op);
  }
  take() {
    const o = unseen(this.ops);
    this.ops = [];
    this.cost = 0;
    return o;
  }

  // ---- Pixmaps. Several things can hold one, and its surface goes when the last lets go.
  pixmap(w, h, depth) {
    const id = this.#ids.pop() ?? this.#next++;
    this.emit(['make', id, w, h, depth]);
    return { kind: 'pixmap', surface: id, w, h, depth, held: 1 };
  }
  hold(p) {
    if (p?.kind === 'pixmap') p.held++;
    return p;
  }
  release(p) {
    if (p?.kind !== 'pixmap' || --p.held) return;
    this.emit(['drop', p.surface]);
    this.#ids.push(p.surface);
  }
  letter(w, h, cover) {
    const id = this.#letters.pop() ?? this.#letter++;
    this.emit(['letter', id, w, h, cover]);
    return id;
  }
  freeLetters(ids) {
    if (!ids.length) return;
    this.emit(['free', ids]);
    this.#letters.push(...ids);
  }

  // ---- Windows
  window(id, parent, { x, y, w, h, bw, depth, inputOnly = false }) {
    const o = {
      kind: 'window', id, parent, children: [], x, y, w, h, bw, depth, inputOnly,
      mapped: false, bg: null, border: { pixel: 0 }, bitGravity: 0, winGravity: 1, override: false,
      masks: new Map(), dontProp: 0, props: new Map(), cursor: null, grabs: [],
      ax: 0, ay: 0, clip: [], all: [], edge: [], seen: false,
    };
    parent?.children.push(o);
    return o;
  }
  viewable(w) {
    for (; w; w = w.parent) if (!w.mapped) return false;
    return true;
  }
  /** Where a window's inside starts on the screen. */
  place(w) {
    let x = 0,
      y = 0;
    for (; w.parent; w = w.parent) {
      x += w.x + w.bw;
      y += w.y + w.bw;
    }
    return [x, y];
  }
  // clip: what shows of a window itself. all: that and its children. edge: its border.
  #layout() {
    const live = [];
    const go = (w, room, ax, ay) => {
      w.ax = ax;
      w.ay = ay;
      w.seen = true;
      live.push(w);
      const inner = both(room, box(ax, ay, w.w, w.h));
      w.edge = w.bw ? minus(room, box(ax, ay, w.w, w.h)) : [];
      w.all = inner;
      let left = inner;
      for (let i = w.children.length - 1; i >= 0; i--) {
        const c = w.children[i];
        if (!c.mapped || c.inputOnly) continue;
        const outer = box(ax + c.x, ay + c.y, c.w + 2 * c.bw, c.h + 2 * c.bw);
        go(c, both(left, outer), ax + c.x + c.bw, ay + c.y + c.bw);
        left = minus(left, outer);
      }
      w.clip = tidy(left);
    };
    for (const w of this.live ?? []) w.seen = false;
    go(this.root, box(0, 0, this.w, this.h), 0, 0);
    return (this.live = live);
  }
  /**
   * Change the tree, then move what can be moved, paint what came into view, and say what needs drawing.
   * exposed(window, region) gets the parts an application must fill, in window coordinates.
   */
  change(f, exposed, seen) {
    const before = new Map(this.live.map(w => [w, { clip: w.clip, edge: w.edge, ax: w.ax, ay: w.ay, w: w.w, h: w.h, bw: w.bw }]));
    f();
    const moves = new Map(),
      work = [];
    for (const w of this.#layout()) {
      const was = before.get(w);
      let keep = [],
        keepEdge = [];
      if (was) {
        let dx = w.ax - was.ax,
          dy = w.ay - was.ay;
        const grew = w.w !== was.w || w.h !== was.h,
          moved = dx || dy;
        if (!grew || w.bitGravity) {
          if (grew && w.bitGravity < 10) {
            const [px, py] = PULL[w.bitGravity];
            dx += ((w.w - was.w) * px) >> 1;
            dy += ((w.h - was.h) * py) >> 1;
          } else if (grew) {
            dx = 0;
            dy = 0;
          }
          keep = both(shift(was.clip, dx, dy), w.clip);
          if (!grew && w.bw === was.bw && !w.repaintEdge) keepEdge = both(shift(was.edge, dx, dy), w.edge);
          if ((dx || dy) && (keep.length || keepEdge.length)) {
            const k = dx + ',' + dy;
            moves.set(k, { dx, dy, r: [...(moves.get(k)?.r ?? []), ...keep, ...keepEdge] });
          }
        } else if (!moved && w.bw === was.bw) keepEdge = [];
      }
      w.repaintEdge = false;
      work.push([w, minus(w.clip, keep), minus(w.edge, keepEdge), was]);
    }
    if (moves.size === 1) {
      const [{ dx, dy, r }] = moves.values();
      this.emit(['copy', SCREEN, SCREEN, -dx, -dy, PLAIN, ALL, flat(tidy(r))]);
    } else if (moves.size) {
      // Several directions at once: everything is picked up before anything is put down.
      const t = this.pixmap(this.w, this.h, 24);
      for (const { dx, dy, r } of moves.values()) this.emit(['copy', t.surface, SCREEN, 0, 0, PLAIN, ALL, flat(tidy(shift(r, -dx, -dy)))]);
      for (const { dx, dy, r } of moves.values()) this.emit(['copy', SCREEN, t.surface, -dx, -dy, PLAIN, ALL, flat(tidy(r))]);
      this.release(t);
    }
    for (const [w, r, edge, was] of work) {
      if (edge.length) this.#cover(w.border, tidy(edge), w.ax, w.ay, w);
      if (r.length) {
        const t = tidy(r);
        this.background(w, t);
        exposed(w, shift(t, -w.ax, -w.ay));
      }
      seen?.(w, was);
    }
  }
  #cover(look, r, ox, oy) {
    if (!look || !r.length) return;
    if (look.pixmap) this.emit(['tile', SCREEN, look.pixmap.surface, ox, oy, PLAIN, ALL, flat(r)]);
    else this.emit(['fill', SCREEN, (look.pixel & 0xffffff) >>> 0, PLAIN, ALL, flat(r)]);
  }
  /** Paint a window's background over part of the screen. */
  background(w, r) {
    let p = w;
    while (p.bg === 'parent' && p.parent) p = p.parent;
    if (p.bg !== 'parent') this.#cover(p.bg, r, p.ax, p.ay);
  }
  repaintEdge(w) {
    if (w.seen) this.#cover(w.border, tidy(w.edge), w.ax, w.ay);
  }
  /** How much of a window shows: 0 all, 1 some, 2 none. */
  hidden(w) {
    const n = area(w.all) + area(w.edge);
    return n === 0 ? 2 : n === (w.w + 2 * w.bw) * (w.h + 2 * w.bw) ? 0 : 1;
  }

  // ---- Drawing
  /** Where a drawing request lands: surface, offset and the region it may touch. */
  target(d, gc) {
    if (d.kind === 'pixmap') {
      let clip = [[0, 0, d.w, d.h]];
      if (gc?.clip) clip = both(clip, shift(gc.clip, gc.clipX, gc.clipY));
      return { id: d.surface, ox: 0, oy: 0, clip, depth: d.depth };
    }
    let clip = d.seen ? (gc?.inferiors ? d.all : d.clip) : [];
    if (gc?.clip) clip = both(clip, shift(gc.clip, d.ax + gc.clipX, d.ay + gc.clipY));
    return { id: SCREEN, ox: d.ax, oy: d.ay, clip, depth: d.depth };
  }
  /** Fill a region, given in the drawable's own coordinates, the way the gc says. */
  paint(d, gc, region, color = gc.fg) {
    const t = this.target(d, gc),
      r = both(tidy(shift(region, t.ox, t.oy)), t.clip);
    if (!r.length) return;
    const { rule, planes, style } = gc,
      tail = [rule, planes, flat(r)];
    if (style === 1 && gc.tile) this.emit(['tile', t.id, gc.tile.surface, t.ox + gc.tsx, t.oy + gc.tsy, ...tail]);
    else if (style >= 2 && gc.stipple)
      this.emit(['stencil', t.id, gc.stipple.surface, t.ox + gc.tsx, t.oy + gc.tsy, color, style === 3 ? gc.bg : null, ...tail]);
    else this.emit(['fill', t.id, color, ...tail]);
  }
  /** Copy between drawables. Returns the parts that had nothing to copy, in the target's coordinates. */
  copy(from, to, gc, sx, sy, x, y, w, h, plane) {
    const t = this.target(to, gc),
      s = this.target(from, gc.inferiors ? { inferiors: true } : null),
      dx = s.ox + sx - t.ox - x,
      dy = s.oy + sy - t.oy - y,
      want = both(box(t.ox + x, t.oy + y, w, h), t.clip),
      r = both(want, shift(s.clip, -dx, -dy));
    if (r.length) {
      const how = [gc.rule, gc.planes, flat(tidy(r))];
      if (plane === undefined) this.emit(['copy', t.id, s.id, dx, dy, ...how]);
      else {
        let id = s.id,
          ox = -dx,
          oy = -dy;
        // One bit of a deeper picture is first lifted out on its own.
        let bit;
        if (from.depth !== 1) {
          bit = this.pixmap(w, h, 1);
          const d = this.desk.at(s.id),
            m = new Uint32Array(w * h);
          for (let j = 0; j < h; j++)
            for (let i = 0; i < w; i++) {
              const X = s.ox + sx + i,
                Y = s.oy + sy + j;
              if (X >= 0 && Y >= 0 && X < d.w && Y < d.h && d.b[Y * d.w + X] & plane) m[j * w + i] = 1;
            }
          this.emit(['put', bit.surface, 0, 0, w, h, m]);
          id = bit.surface;
          ox = t.ox + x;
          oy = t.oy + y;
        }
        this.emit(['stencil', t.id, id, ox, oy, gc.fg, gc.bg, ...how]);
        this.release(bit);
      }
    }
    return shift(tidy(minus(want, r)), -t.ox, -t.oy);
  }
  /** New pixels, w by h, at x, y of a drawable. Only what differs is sent. */
  put(d, gc, x, y, w, h, data) {
    const t = this.target(d, gc),
      s = this.desk.at(t.id);
    if (gc && (gc.rule !== PLAIN || gc.planes !== ALL)) {
      const p = this.pixmap(w, h, d.depth);
      this.emit(['put', p.surface, 0, 0, w, h, data]);
      const r = both(box(t.ox + x, t.oy + y, w, h), t.clip);
      if (r.length) this.emit(['copy', t.id, p.surface, -t.ox - x, -t.oy - y, gc.rule, gc.planes, flat(r)]);
      return this.release(p);
    }
    for (const [a, b, c, e] of both(box(t.ox + x, t.oy + y, w, h), t.clip)) {
      let l = c, r = -1, top = e, end = -1;
      for (let Y = b; Y < e; Y++)
        for (let X = a; X < c; X++)
          if (((data[(Y - t.oy - y) * w + X - t.ox - x] & s.mask) >>> 0) !== s.b[Y * s.w + X]) {
            if (X < l) l = X;
            if (X > r) r = X;
            if (Y < top) top = Y;
            end = Y;
          }
      if (r < 0) continue;
      const W = r - l + 1,
        H = end - top + 1,
        out = new Uint32Array(W * H);
      for (let j = 0; j < H; j++)
        for (let i = 0; i < W; i++) out[j * W + i] = (data[(top + j - t.oy - y) * w + l + i - t.ox - x] & s.mask) >>> 0;
      this.emit(['put', t.id, l, top, W, H, out]);
    }
  }
  /** Letters already placed in the drawable's coordinates. */
  letters(d, gc, color, list) {
    const t = this.target(d, gc),
      out = [];
    if (!t.clip.length) return;
    for (let i = 0; i < list.length; i += 3) out.push(list[i], list[i + 1] + t.ox, list[i + 2] + t.oy);
    if (out.length) this.emit(['text', t.id, color, gc?.rule ?? PLAIN, out, flat(t.clip)]);
  }
  /** Paint part of a drawable with one brush through another. Places in brushes and the box are the drawable's own. */
  blend(d, look, rule, paint, through, x, y, w, h) {
    const t = this.target(d, look),
      s = this.desk.at(t.id),
      box1 = both(both(box(t.ox + x, t.oy + y, w, h), [[0, 0, s.w, s.h]]), t.clip);
    if (!box1.length) return;
    // Only the part that can show.
    const l = Math.min(...box1.map(r => r[0])),
      u = Math.min(...box1.map(r => r[1])),
      r = Math.max(...box1.map(q => q[2])),
      b = Math.max(...box1.map(q => q[3]));
    this.emit(['blend', t.id, rule, moved(paint, t.ox, t.oy), moved(through, t.ox, t.oy), l, u, r - l, b - u, flat(t.clip)]);
  }
  /** Pixels as they are now. Outside the screen they are 0. */
  read(d, x, y, w, h) {
    const s = this.desk.at(d.kind === 'pixmap' ? d.surface : SCREEN),
      ox = x + (d.kind === 'pixmap' ? 0 : d.ax),
      oy = y + (d.kind === 'pixmap' ? 0 : d.ay),
      out = new Uint32Array(w * h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++)
        if (ox + i >= 0 && oy + j >= 0 && ox + i < s.w && oy + j < s.h) out[j * w + i] = s.b[(oy + j) * s.w + ox + i];
    return out;
  }
}
/** A brush for somewhere else on the surface. */
function moved(b, x, y) {
  if (!b || b.kind === 'color' || (!x && !y)) return b;
  if (b.kind === 'letters') return { ...b, n: b.n.map((v, i) => (i % 3 ? v + (i % 3 === 1 ? x : y) : v)) };
  if (b.kind === 'traps') return { ...b, n: b.n.map((v, i) => v + 65536 * (i % 10 < 2 || i % 2 ? y : x)) };
  return { ...b, dx: b.dx - x, dy: b.dy - y };
}
/** The set pixels of a one-bit picture as a region. */
export function bitsToRegion(screen, p) {
  const b = screen.desk.at(p.surface).b,
    out = [];
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++) {
      if (!b[y * p.w + x]) continue;
      const l = x;
      while (x < p.w && b[y * p.w + x]) x++;
      out.push([l, y, x, y + 1]);
    }
  return tidy(out);
}
export { join };
