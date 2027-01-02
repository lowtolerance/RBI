// Spends as few bytes as it can on a desk. The same change can be sent as the operations that made it or as the pixels that came of it.
// Each separate part of a frame goes whichever way packs smaller. The viewer cannot tell and need not know.
import { deflateRawSync } from 'node:zlib';
import { DeskWriter } from './desk.mjs';
import { repaint } from './paint.mjs';

const PLAIN = 3,
  ALL = 0xffffffff,
  TRIES = 6, // parts of a frame that are tried both ways
  SMALL = 60, // a frame of fewer bytes is not worth a second look
  BUSY = 2, // pixels to a byte, at the very best
  CELL = 8;
const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const around = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const NOTHING = [Infinity, Infinity, -Infinity, -Infinity];
const isEmpty = a => a[0] >= a[2] || a[1] >= a[3];
const bounds = r => {
  let b = NOTHING;
  for (let i = 0; i < r.length; i += 4) if (r[i + 2] > 0 && r[i + 3] > 0) b = around(b, [r[i], r[i + 1], r[i] + r[i + 2], r[i + 1] + r[i + 3]]);
  return b;
};
const cut = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const DRAWS = new Set(['fill', 'copy', 'tile', 'stencil', 'put', 'text', 'blend']);

/** The box an operation may change. */
function reach(op, desk) {
  const s = desk.at(op[1]),
    all = [0, 0, s.w, s.h];
  if (op[0] === 'put') return cut(all, [op[2], op[3], op[2] + op[4], op[3] + op[5]]);
  let b = cut(all, bounds(op.at(-1)));
  if (op[0] === 'blend') b = cut(b, [op[5], op[6], op[5] + op[7], op[6] + op[8]]);
  else if (op[0] === 'text') {
    let t = NOTHING;
    for (let i = 0; i < op[4].length; i += 3) {
      const g = desk.art.get(op[4][i]);
      if (g?.w && g.h) t = around(t, [op[4][i + 1], op[4][i + 2], op[4][i + 1] + g.w, op[4][i + 2] + g.h]);
    }
    b = cut(b, t);
  }
  return b;
}
/** What an operation looks at, as [surface, box]. No box means any of it. */
function reads(op, to) {
  if (op[0] === 'copy') return [[op[2], [to[0] + op[3], to[1] + op[4], to[2] + op[3], to[3] + op[4]]]];
  if (op[0] === 'tile' || op[0] === 'stencil') return [[op[2], null]];
  if (op[0] === 'blend') return [op[3].from, op[4]?.from].filter(v => v !== undefined).map(v => [v, null]);
  return [];
}

/** Carries out operations on a desk, and remembers what a frame needs to be told either way. */
export class DeskLog {
  steps = [];
  cost = 0;
  #kept = new WeakMap(); // room for that, used again
  #before = new Map(); // what each surface held when the frame began. null if it was made since
  /** spare: a surface number nothing else uses. */
  constructor(desk, spare) {
    this.desk = desk;
    this.spare = spare;
  }
  add(op) {
    const [kind, at] = op,
      last = this.steps.at(-1),
      draws = DRAWS.has(kind);
    if (draws && !this.#before.has(at)) this.#before.set(at, this.#copy(this.desk.at(at)));
    const to = draws ? reach(op, this.desk) : null,
      again = kind === 'make' && this.desk.surfaces.has(at);
    this.desk[kind](...op.slice(1));
    if (kind === 'make') this.#before.set(at, null);
    else if (kind === 'drop') this.#before.delete(at);
    this.cost += kind === 'put' ? op[6].length : kind === 'blend' ? 30 + op[9].length + (op[4]?.n?.length ?? 0) : 8 + (op.at(-1)?.length ?? 0) + (kind === 'text' ? op[4].length : 0);
    // Neighbors of the same kind become one.
    const p = last?.op;
    if (kind === 'fill' && p?.[0] === 'fill' && at === p[1] && op[2] === p[2] && op[3] === PLAIN && p[3] === PLAIN && op[4] === p[4]) p[5].push(...op[5]);
    else if (kind === 'text' && p?.[0] === 'text' && [1, 2, 3].every(i => op[i] === p[i]) && op[5].join() === p[5].join()) p[4].push(...op[4]);
    else return void this.steps.push({ op, to, from: draws ? reads(op, to) : [], again });
    last.to = around(last.to, to);
  }
  #copy(s) {
    let b = this.#kept.get(s);
    if (!b) this.#kept.set(s, (b = new Uint32Array(s.b.length)));
    b.set(s.b);
    return b;
  }
  clear() {
    this.steps = [];
    this.cost = 0;
    this.#before.clear();
  }
  /** Everything since the last call as packets for a DeskStream, by the cheapest way found. */
  packets(stream, views, pointer) {
    const { steps } = this;
    let way = needed(steps),
      best = stream.draft(way.map(s => s.op), views, pointer);
    if (best.bytes > SMALL) {
      const chosen = new Set(),
        likely = this.#sources(way);
      const draft = () => stream.draft(swap(steps, chosen).steps.map(s => s.op), views, pointer),
        parts = this.#parts(way),
        owner = new Map(parts.flatMap(p => [...p.steps].map(s => [s, p])));
      let tries = TRIES;
      for (const part of parts) {
        if (chosen.has(part) || part.work < 24) continue;
        if (!tries--) break;
        // Something may look at it halfway, like a screen that is updated from a picture while that is being drawn. Then both go this way or neither.
        const team = [part],
          give = () => team.forEach(p => chosen.delete(p));
        chosen.add(part);
        part.pixels = [];
        let plan;
        while ((plan = swap(steps, chosen)).watchers) {
          const more = [...new Set(plan.watchers.map(s => owner.get(s)))];
          if (more.includes(undefined)) break;
          for (const p of more) {
            team.push(p);
            chosen.add(p);
            p.pixels = [];
          }
        }
        // The most it could save: what is left if these parts cost nothing at all.
        const room = plan.watchers ? 0 : best.bytes - draft().bytes;
        if (room <= 8) {
          give();
          continue;
        }
        let total = 0;
        for (const p of team) {
          // Looking for movement does not always pay.
          let ops = this.#pixels(p, likely, true, room),
            size = ops ? alone(ops) : Infinity;
          if (p.moved && size < room * 2 && size > 40 && size < 4000) {
            const still = this.#pixels(p, likely, false),
              n = alone(still);
            if (n < size) [ops, size] = [still, n];
          }
          p.pixels = ops;
          total += size;
          if (!(total < room * 1.5 + 40)) break;
        }
        const d = total < room * 1.5 + 40 && draft();
        if (d && d.bytes < best.bytes) best = d;
        else give();
      }
    }
    this.clear();
    return best.send();
  }
  /** Parts of surfaces that were drawn on and are still there, the ones with the most work first. Parts of one surface never overlap. */
  #parts(steps) {
    const on = new Map(),
      work = new Map(); // how much went into each surface this frame
    for (const s of steps) {
      if (!s.to) {
        // A number can be used again for another picture. What was drawn before belongs to the old one.
        if (s.op[0] === 'make' || s.op[0] === 'drop') {
          on.delete(s.op[1]);
          work.delete(s.op[1]);
        }
        continue;
      }
      const { op, to } = s,
        at = op[1];
      let n = 12 + (op[0] === 'put' ? op[6].length : op[0] === 'text' ? op[4].length : op[0] === 'blend' ? 20 + (op[4]?.n?.length ?? 0) * 2 : op.at(-1).length);
      // Pictures that stay have to be sent anyway.
      for (const [id] of s.from) if (id !== at && !this.#before.has(id)) n += work.get(id) ?? 0;
      work.set(at, (work.get(at) ?? 0) + n);
      if (!this.#before.has(at) || isEmpty(to)) continue;
      let p = { at, box: to, steps: new Set([s]), work: n };
      for (const [id, box] of s.from) if (id === at) p.box = around(p.box, box ?? [0, 0, this.desk.at(at).w, this.desk.at(at).h]);
      let rest = on.get(at) ?? [];
      for (let again = true; again; ) {
        again = false;
        rest = rest.filter(q => {
          if (!overlap(p.box, q.box) && rest.length < 48) return true;
          p = { at, box: around(p.box, q.box), steps: q.steps.union(p.steps), work: p.work + q.work };
          return !(again = true);
        });
      }
      on.set(at, [...rest, p]);
    }
    return [...on.values()].flat().sort((a, b) => b.work - a.work);
  }
  /** Pictures that stay and were copied onto others, straight or by way of ones that came and went: [step, from, dx, dy, box]. */
  #sources(steps) {
    const held = new Map(), // what temporary surfaces got from where
      out = [],
      written = new Map(), // the last step that changed each surface
      fresh = new Map(); // and the last that made or dropped it
    steps.forEach((s, i) => {
      if (s.to) written.set(s.op[1], i);
      else if (s.op[0] === 'make' || s.op[0] === 'drop') fresh.set(s.op[1], i);
    });
    steps.forEach((s, i) => {
      const { op, to } = s;
      if (op[0] === 'make' || op[0] === 'drop') held.delete(op[1]);
      if (op[0] !== 'copy' || op[5] !== PLAIN || op[6] !== ALL || op[1] === op[2] || isEmpty(to)) return;
      const [, at, from, dx, dy] = op,
        all = held.get(from)?.map(([id, x, y, b, made]) => [id, x + dx, y + dy, cut(to, [b[0] - dx, b[1] - dy, b[2] - dx, b[3] - dy]), made]) ?? [];
      all.push([from, dx, dy, to, i]);
      held.set(at, [...(held.get(at) ?? []), ...all].slice(-16));
      for (const [id, x, y, b, made] of all)
        if (this.desk.surfaces.has(id) && !((fresh.get(id) ?? -1) > made) && !isEmpty(b)) out.push({ step: s, id, x, y, box: b, ready: written.get(id) ?? -1 });
    });
    return { list: out, index: new Map(steps.map((s, i) => [s, i])) };
  }
  /** Operations that turn a part into what it is now, going only by the pixels. null when that clearly takes more than room bytes. */
  #pixels(part, likely, moves, room = Infinity) {
    const { at, box, steps } = part;
    const s = this.desk.at(at),
      old = this.#before.get(at);
    const [X, Y, r, b] = cut(box, [0, 0, s.w, s.h]),
      w = r - X,
      h = b - Y,
      crop = from => {
        const c = new Uint32Array(w * h);
        if (from) for (let j = 0; j < h; j++) c.set(from.subarray((Y + j) * s.w + X, (Y + j) * s.w + X + w), j * w);
        return c;
      },
      now = crop(s.b),
      was = crop(old),
      ops = [];
    // First whole boxes from pictures the viewer has anyway.
    const end = Math.max(...[...steps].map(q => likely.index.get(q)));
    for (const q of likely.list) {
      if (!steps.has(q.step) || q.id === at || q.ready > end) continue;
      const t = this.desk.at(q.id),
        c = cut(cut(q.box, [X, Y, r, b]), [-q.x, -q.y, t.w - q.x, t.h - q.y]);
      if (isEmpty(c) || t.mask !== s.mask) continue;
      let before = 0,
        after = 0;
      for (let y = c[1]; y < c[3]; y++)
        for (let x = c[0], o = (y - Y) * w + x - X, p = (y + q.y) * t.w + x + q.x; x < c[2]; x++, o++, p++) {
          if (now[o] !== was[o]) before++;
          if (now[o] !== t.b[p]) after++;
        }
      if (after * 2 > before) continue;
      for (let y = c[1]; y < c[3]; y++) was.set(t.b.subarray((y + q.y) * t.w + c[0] + q.x, (y + q.y) * t.w + c[2] + q.x), (y - Y) * w + c[0] - X);
      ops.push(['copy', at, q.id, q.x, q.y, PLAIN, ALL, [c[0], c[1], c[2] - c[0], c[3] - c[1]]]);
    }
    // New pixels that are not like the ones next to them cost the most. A great many of them cannot fit.
    let rough = 0;
    for (let o = w; o < now.length; o++) if (now[o] !== was[o] && now[o] !== now[o - 1] && now[o] !== now[o - w]) rough++;
    if (rough > room * BUSY) return null;
    const e = moves ? repaint([{ w, h, b: was }], 0, now) : { copies: [], boxes: [], spans: runs(was, now) };
    part.moved = e?.copies.length + e?.boxes.length > 0;
    if (!e) return ops;
    // Copies, one operation for each direction. They all start from what was there before, which needs a spare when they could get in each other's way.
    const ways = new Map();
    for (const [, x, y, cw, ch, sx, sy] of e.copies) {
      const k = [sx - x, sy - y].join();
      if (!ways.has(k)) ways.set(k, []);
      ways.get(k).push(x + X, y + Y, cw, ch);
    }
    const list = [...ways].map(([k, rects]) => [...k.split(',').map(Number), rects]),
      moved = ([dx, dy, q]) => { const t = bounds(q); return [t[0] + dx, t[1] + dy, t[2] + dx, t[3] + dy]; },
      tangled = list.some((m, i) => list.slice(0, i).some(l => overlap(bounds(l[2]), moved(m))));
    if (tangled) {
      const all = list.map(moved).reduce(around),
        [l, t] = all;
      ops.push(['make', this.spare, all[2] - l, all[3] - t, s.depth], ['copy', this.spare, at, l, t, PLAIN, ALL, [0, 0, all[2] - l, all[3] - t]]);
      for (const [dx, dy, rects] of list) ops.push(['copy', at, this.spare, dx - l, dy - t, PLAIN, ALL, rects]);
      ops.push(['drop', this.spare]);
    } else for (const [dx, dy, rects] of list) ops.push(['copy', at, at, dx, dy, PLAIN, ALL, rects]);
    const fills = new Map();
    for (const [x, y, bw, bh, c] of e.boxes) {
      if (!fills.has(c)) fills.set(c, []);
      fills.get(c).push(x + X, y + Y, bw, bh);
    }
    for (const [c, rects] of fills) ops.push(['fill', at, c, PLAIN, ALL, rects]);
    for (const [x, y, pw, ph] of patches(e.spans, w, h)) {
      const d = new Uint32Array(pw * ph);
      for (let j = 0; j < ph; j++) d.set(now.subarray((y + j) * w + x, (y + j) * w + x + pw), j * pw);
      ops.push(['put', at, x + X, y + Y, pw, ph, d]);
    }
    return ops;
  }
}
/** About what some operations take by themselves. */
const alone = ops => deflateRawSync(Buffer.from(new DeskWriter().write(ops)), { level: 1 }).length;
/** Where pixels differ, as [place, length]. */
function runs(a, b) {
  const out = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const o = i;
    while (i < a.length && a[i] !== b[i]) i++;
    out.push([o, i - o]);
  }
  return out;
}
/** Runs of pixels as few boxes, each as tight as it can be. */
function patches(spans, w, h) {
  const cols = Math.ceil(w / CELL),
    rows = Math.ceil(h / CELL),
    cells = new Array(cols * rows);
  for (const [o, n] of spans)
    for (let p = o; p < o + n; ) {
      const x = p % w,
        y = (p / w) | 0,
        c = ((y / CELL) | 0) * cols + ((x / CELL) | 0),
        end = Math.min(o + n, p - x + Math.min(w, (((x / CELL) | 0) + 1) * CELL)),
        b = [x, y, x + end - p, y + 1];
      cells[c] = cells[c] ? around(cells[c], b) : b;
      p = end;
    }
  const out = [];
  for (let c = 0; c < cells.length; c++) {
    if (!cells[c]) continue;
    const x = c % cols;
    let box = cells[c],
      n = 1,
      m = 1;
    // A gap of one cell is cheaper to send than to go around.
    while (x + n < cols && (cells[c + n] || (x + n + 1 < cols && cells[c + n + 1]))) n++;
    const full = j => {
      let many = 0;
      for (let i = 0; i < n; i++) if (cells[c + j * cols + i]) many++;
      return many * 2 > n;
    };
    while (c + m * cols < cells.length && full(m)) m++;
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        const k = c + j * cols + i;
        if (cells[k]) box = around(box, cells[k]);
        cells[k] = undefined;
      }
    out.push([box[0], box[1], box[2] - box[0], box[3] - box[1]]);
  }
  return out;
}
/** The steps with some parts told as pixels instead: { steps }, or { watchers }, the steps that look at a part while it is half done. */
function swap(steps, parts) {
  const owner = new Map(),
    last = new Map(),
    begun = new Set(),
    at = new Map();
  for (const p of parts) for (const s of p.steps) owner.set(s, p);
  steps.forEach((s, i) => owner.has(s) && last.set(owner.get(s), i));
  const list = [];
  steps.forEach((s, i) => {
    const p = owner.get(s);
    if (!p) {
      list.push(s);
      at.set(s, i);
    } else if (last.get(p) === i)
      for (const op of p.pixels) list.push({ op, to: DRAWS.has(op[0]) ? p.box : null, from: op[0] === 'copy' ? [[op[2], op[2] === p.at ? p.box : null]] : [] });
  });
  const kept = needed(list),
    still = new Set(kept),
    watchers = [];
  for (const [i, s] of steps.entries()) {
    const p = owner.get(s);
    if (p) begun.add(p);
    else if (still.has(s))
      for (const [id, box] of s.from) for (const q of begun) if (q.at === id && i < last.get(q) && (!box || overlap(box, q.box))) watchers.push(s);
  }
  return watchers.length ? { watchers } : { steps: kept };
}
/** Leaves out drawing that nothing looks at before its surface is gone, and surfaces that came and went for nothing. */
function needed(steps) {
  const gone = new Map(), // surfaces dropped later on, going backward
    keep = new Uint8Array(steps.length).fill(1);
  for (let i = steps.length - 1; i >= 0; i--) {
    const { op, from } = steps[i],
      at = op[1],
      g = gone.get(at);
    if (op[0] === 'drop') gone.set(at, { drop: i, read: false });
    else if (op[0] === 'make') {
      // One that took the place of another still has to take it away.
      if (g && !g.read) keep[i] = keep[g.drop] = +!!steps[i].again;
      gone.delete(at);
    } else if (op[0] !== 'letter' && op[0] !== 'free') {
      if (g && !g.read) keep[i] = 0;
      else for (const [id] of from) if (id !== at && gone.has(id)) gone.get(id).read = true;
    }
  }
  return steps.filter((_, i) => keep[i]);
}
