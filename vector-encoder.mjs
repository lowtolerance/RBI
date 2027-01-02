// VECTOR1, server half. Calls in, one small packet out. Draws nothing: it only compares lists.
// SPDX-License-Identifier: MIT
import { deflateRawSync } from 'node:zlib';
import { paint as repaintInto, repaint, writePaint } from './paint.mjs';
import { MODE_NAMES } from './vector-raster.mjs';
import * as V from './vector.mjs';
import { Out } from './wire.mjs';

const { COL, COLUMNS, KINDS, OPS, PLACE, TURN, SIZE, FADE } = V;
const whole = n => (n > 1073741823 ? 1073741823 : n < -1073741823 ? -1073741823 : Math.round(n) || 0);
const at = (list, v, d = 0) => Math.max(d, list.indexOf(v));
const plain = { mode: 'source-over', cap: 'butt', join: 'miter', align: 'left', base: 'alphabetic', even: false, smooth: true, width: 1, miter: 10, dashAt: 0, dash: [] };
// What of a style each kind of call looks at. The rest would only make styles differ.
const LOOKS = { rect: ['mode'], clear: [], fill: ['mode', 'even'], stroke: ['mode', 'cap', 'join', 'width', 'miter', 'dash', 'dashAt'], clip: ['even'], image: ['mode', 'smooth'], copy: ['mode', 'smooth'], text: ['align', 'base'], put: [], size: [] };
const KEEP = 300; // Packets to remember something nobody uses

class Pool {
  byKey = new Map();
  free = [];
  next = 1;
  /** wants: key to {kin, ...}. Something of the same kin that just went out of use is changed rather than replaced. */
  settle(wants, now) {
    const spare = new Map(),
      fresh = [],
      gone = [];
    for (const [k, e] of this.byKey)
      if (wants.has(k)) e.seen = now;
      else if (e.seen === now - 1) spare.has(e.kin) ? spare.get(e.kin).push(e) : spare.set(e.kin, [e]);
    for (const [key, want] of wants) {
      if (this.byKey.has(key)) continue;
      const e = spare.get(want.kin)?.shift();
      if (e) {
        this.byKey.delete(e.key);
        fresh.push([{ ...want, key, id: e.id, seen: now }, e]);
      } else fresh.push([{ ...want, key, id: this.free.pop() ?? this.next++, seen: now }]);
      this.byKey.set(key, fresh.at(-1)[0]);
    }
    for (const [k, e] of this.byKey)
      if (e.seen < now - KEEP || (this.byKey.size > 8000 && e.seen < now - 1)) {
        this.byKey.delete(k);
        gone.push(e.id);
      }
    this.later = gone;
    return fresh;
  }
}

export class VectorEncoder {
  #rows = [];
  #speed = [];
  #past = Buffer.alloc(0);
  #pools = Object.fromEntries(V.POOLS.slice(0, 5).map(p => [p, new Pool()]));
  #now = 0;
  #shown = '';
  #gone = [];
  get rows() {
    return this.#rows;
  }

  /**
   * calls: {kind, surface, m, color or paint, alpha, style, clip, n, shape, text, from}, in drawing order.
   * shown: the surfaces on view. forget: surfaces that are gone.
   */
  frame(calls, { shown = [], forget = [] } = {}) {
    const now = ++this.#now,
      o = new Out(),
      wants = Object.fromEntries(Object.keys(this.#pools).map(p => [p, new Map()])),
      want = (pool, key, v) => {
        if (!wants[pool].has(key)) wants[pool].set(key, v);
        return key;
      },
      list = [],
      clips = new Map(),
      slots = new Map();

    // First what is needed, then numbers for it.
    const picture = from => want('pictures', from.key, { kin: 'p' + from.key, from });
    const clip = (c, surface) => {
      if (!c) return 0;
      if (!clips.has(c)) {
        const parent = clip(c.parent, surface);
        add({ kind: 'clip', surface, shape: c.shape, m: c.m, style: { even: c.even } }, parent);
        clips.set(c, [...clips.values()].length + 1);
      }
      return clips.get(c);
    };
    const add = (c, inside = clip(c.clip, c.surface)) => {
      const row = new Int32Array(COLUMNS),
        refs = {},
        { kind } = c;
      let m = c.m ?? [1, 0, 0, 1, 0, 0],
        ox = 0,
        oy = 0;
      const unit = Math.max(0, Math.min(14, 6 + Math.ceil(Math.log2(Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-6)) - 1e-9)));
      row[0] = KINDS.indexOf(kind);
      row[COL.surface] = c.surface;
      row[COL.clip] = inside;
      if (c.shape) {
        const s = shape(c.shape, unit);
        [ox, oy] = s.from;
        refs.shapes = want('shapes', s.key, s);
      } else if (c.at) [ox, oy] = c.at;
      const X = m[0] * ox + m[2] * oy + m[4],
        Y = m[1] * ox + m[3] * oy + m[5];
      for (let i = 0; i < 4; i++) row[COL.m + i] = whole(m[i] * TURN);
      row[COL.x] = whole(X * PLACE);
      row[COL.y] = whole(Y * PLACE);
      if (c.text !== undefined) refs.strings = want('strings', c.text, { kin: 't' });
      if (c.from) {
        if (kind === 'copy') row[COL.ref] = c.from.surface;
        else {
          // A place that is given new pixels again and again is one picture that changes.
          let { from } = c;
          if (from.slot !== undefined) {
            const name = `${c.surface}:${from.w}x${from.h}`,
              n = slots.get(name) ?? 0;
            slots.set(name, n + 1);
            from = { ...from, key: `slot ${name}:${n}` };
          }
          refs.pictures = picture(from);
        }
      }
      if (c.paint) {
        const p = paint(c.paint, unit, picture);
        refs.paints = want('paints', p.key, p);
        row[COL.px] = whole((m[0] * p.from[0] + m[2] * p.from[1] + m[4]) * PLACE) - row[COL.x];
        row[COL.py] = whole((m[1] * p.from[0] + m[3] * p.from[1] + m[5]) * PLACE) - row[COL.y];
      } else if (c.color) for (let i = 0; i < 3; i++) row[COL.color + i] = Math.round(c.color[i]);
      row[COL.alpha] = whole((c.alpha ?? 1) * FADE);
      if (LOOKS[kind].length) {
        const s = style(c.style ?? {}, LOOKS[kind]);
        refs.styles = want('styles', s.key, s);
      }
      if (c.n) c.n.forEach((v, i) => (row[COL.n + i] = whole(v * (kind === 'put' || kind === 'size' ? 1 : SIZE))));
      list.push([row, refs]);
    };
    for (const c of calls) add(c);

    const gone = [...this.#gone, ...forget.map(id => [5, id])];
    const fresh = {};
    this.#gone = [];
    V.POOLS.slice(0, 5).forEach((name, i) => {
      const pool = this.#pools[name];
      fresh[name] = pool.settle(wants[name], now);
      this.#gone.push(...pool.later.map(id => [i, id]));
    });
    const id = (pool, key) => this.#pools[pool].byKey.get(key).id;
    for (const [row, refs] of list) {
      if (refs.styles) row[COL.style] = id('styles', refs.styles);
      if (refs.paints) row[COL.paint] = id('paints', refs.paints);
      for (const p of ['shapes', 'strings', 'pictures']) if (refs[p] !== undefined) row[COL.ref] = id(p, refs[p]);
    }

    o.u(gone.length);
    for (const [p, n] of gone) {
      o.u(p);
      o.u(n);
      if (p < 5) this.#pools[V.POOLS[p]].free.push(n);
    }
    const view = shown.join();
    o.u(view === this.#shown ? 0 : 1);
    if (view !== this.#shown) {
      this.#shown = view;
      o.u(shown.length);
      shown.forEach(s => o.u(s));
    }
    o.u(fresh.strings.length);
    for (const [e] of fresh.strings) {
      const b = Buffer.from(e.key);
      o.u(e.id);
      o.u(b.length);
      for (const c of b) o.b.push(c);
    }
    o.u(fresh.styles.length);
    for (const [e] of fresh.styles) {
      o.u(e.id);
      e.write(o);
    }
    this.#pictures(o, wants.pictures, fresh.pictures);
    o.u(fresh.paints.length);
    for (const [e] of fresh.paints) {
      o.u(e.id);
      e.write(o, key => id('pictures', key));
    }
    o.u(fresh.shapes.length);
    for (const [e, old] of fresh.shapes) this.#shape(o, e, old);
    this.#list(o, list.map(l => l[0]));

    const raw = Buffer.from(o.b),
      z = this.#squeeze(raw);
    this.#past = Buffer.concat([this.#past, raw.subarray(-32768)]).subarray(-32768);
    return z.length < raw.length ? Buffer.concat([Buffer.of(1), z]) : Buffer.concat([Buffer.of(0), raw]);
  }
  #squeeze(raw, level = 9) {
    return deflateRawSync(raw, { level, ...(this.#past.length ? { dictionary: this.#past } : {}) });
  }

  #shape(o, e, old) {
    const { order } = V.slots(e.ops),
      full = new Out(),
      edit = new Out();
    full.u(0);
    full.u(e.unit);
    full.u(e.ops.length);
    for (const c of e.ops) full.b.push(V.LETTERS.indexOf(c));
    for (const i of order) full.v(e.nums[i]);
    let best = full;
    if (old) {
      edit.u(1);
      for (const i of order) edit.v(e.nums[i] - old.nums[i]);
      // A line that scrolls repeats what was sent before, which only the compressor can see.
      const size = b => (order.length > 48 ? this.#squeeze(Buffer.from(b), 6).length : b.length);
      if (size(edit.b) < size(full.b)) best = edit;
    }
    o.u(e.id);
    for (const b of best.b) o.b.push(b);
  }

  #pictures(o, wants, fresh) {
    const out = [];
    for (const [e] of fresh) {
      const d = new Out(),
        t = index(e.from.data);
      const size = b => this.#squeeze(Buffer.from(b), 6).length;
      e.now = full(d, e.from, t);
      if (t && t.table.length > 256) {
        const raw = new Out(),
          as = full(raw, e.from);
        if (size(raw.b) < size(d.b)) {
          d.b = raw.b;
          e.now = as;
        }
      }
      out.push([e.id, d.b]);
    }
    for (const [key, want] of wants) {
      const e = this.#pools.pictures.byKey.get(key);
      if (want.from.slot === undefined || fresh.some(([f]) => f === e)) continue;
      const d = this.#change(e, want.from);
      if (d) out.push([e.id, d]);
    }
    o.u(out.length);
    for (const [id, b] of out) {
      o.u(id);
      for (const v of b) o.b.push(v);
    }
  }
  // The cheapest way from the picture the client has to this one. Looks again now and then whether that still holds.
  #change(e, from) {
    const { w, h, data } = from,
      { now } = e,
      word = new Uint32Array(data.buffer, data.byteOffset, w * h);
    if (now.table) {
      const { table, index: I } = now;
      let same = true;
      for (let i = 0; i < word.length; i++) if (table[I[i]] !== word[i]) { same = false; break; }
      if (same) return;
      // Only the colors moved?
      const next = Uint32Array.from(table),
        met = new Uint8Array(table.length);
      let only = true;
      for (let i = 0; i < word.length; i++) {
        const c = I[i];
        if (!met[c]) {
          met[c] = 1;
          next[c] = word[i];
        } else if (next[c] !== word[i]) { only = false; break; }
      }
      if (only) {
        const d = new Out();
        d.u(2);
        colors(d, next, table);
        e.now = { table: next, index: I };
        return d.b;
      }
    } else if (Buffer.compare(Buffer.from(now.data.buffer), Buffer.from(data.buffer, data.byteOffset, data.length)) === 0) return;
    const ways = {
      full: () => {
        const d = new Out(),
          as = full(d, from, index(data));
        return [d.b, as];
      },
      edit: () => {
        if (!now.table) return;
        const t = index(data, now.table);
        if (!t) return;
        const d = new Out(),
          screen = { w, h, b: now.index.slice() },
          p = repaint([screen], 0, t.index);
        d.u(3);
        const more = t.table.subarray(now.table.length);
        d.u(more.length);
        colors(d, more);
        writePaint(d, p ?? { at: 0, copies: [], boxes: [], spans: [], colors: new Uint16Array() });
        if (p) repaintInto([screen], p);
        return [d.b, { table: t.table, index: screen.b }];
      },
      add: () => {
        const d = new Out(),
          old = now.data ?? flat(now);
        d.u(4);
        for (let c = 0; c < 4; c++) for (let i = c; i < data.length; i += 4) d.b.push((data[i] - old[i]) & 255);
        return [d.b, { data: Uint8ClampedArray.from(data) }];
      },
    };
    e.turn = (e.turn ?? 0) + 1;
    let best;
    const names = e.way && e.turn % 30 ? [e.way] : Object.keys(ways);
    for (const name of [...names, 'full']) {
      if (best && name === 'full' && names.length === 1) break;
      const made = ways[name]();
      if (!made) continue;
      const size = names.length === 1 ? 0 : this.#squeeze(Buffer.from(made[0]), 6).length;
      if (!best || size < best.size) best = { size, made, name };
    }
    e.way = best.name;
    e.now = best.made[1];
    return best.made[0];
  }

  #list(o, rows) {
    const old = this.#rows,
      was = this.#speed,
      pairs = [],
      fresh = [],
      runs = [];
    // How unlike two calls are. Calls can only be paired when they do the same thing to the same surface.
    const apart = (n, i) => {
      const a = rows[n],
        b = old[i],
        v = was[i];
      if (!a || !b || a[0] !== b[0] || a[1] !== b[1]) return Infinity;
      let d = (a[2] !== b[2] ? 24 : 0) + (a[3] !== b[3] ? 8 : 0) + (a[4] !== b[4] ? 8 : 0) + (a[5] !== b[5] ? 4 : 0);
      d += Math.min(40, (Math.abs(a[10] - b[10] - v[10]) + Math.abs(a[11] - b[11] - v[11])) / 128);
      d += Math.min(12, (Math.abs(a[14] - b[14]) + Math.abs(a[15] - b[15]) + Math.abs(a[16] - b[16])) / 24);
      return d + Math.min(8, (Math.abs(a[18] - b[18]) + Math.abs(a[19] - b[19])) / 4096);
    };
    let i = 0,
      run = [0, 0, 0];
    const cut = () => {
      if (run.some(Boolean)) runs.push(run);
      run = [0, 0, 0];
    };
    for (let n = 0; n < rows.length; ) {
      const here = apart(n, i);
      let skip = 0,
        best = here;
      if (here > 6) for (let k = 1; k <= 24 && i + k < old.length; k++) {
        const d = apart(n, i + k) + k * 0.5;
        if (d < best * 0.5 || (best === Infinity && d < best)) {
          best = d;
          skip = k;
        }
      }
      // Perhaps this one is new and the old one comes later.
      let add = best === Infinity ? 1 : 0;
      if (best > 6 && i < old.length) for (let k = 1; k <= 24 && n + k < rows.length; k++) if (apart(n + k, i) + k * 0.5 < best * 0.4) {
        add = k;
        break;
      }
      if (add) {
        while (add--) {
          run[2]++;
          fresh.push(n++);
        }
        continue;
      }
      if (skip) {
        if (run[2] || run[1]) cut();
        run[1] = skip;
        i += skip;
        cut();
      }
      if (run[1] || run[2]) cut();
      run[0]++;
      pairs.push([n++, i++]);
    }
    cut();
    o.u(rows.length);
    for (const r of runs) for (const v of r) o.u(v);
    const speed = rows.map(() => new Int32Array(COLUMNS));
    if (pairs.length) {
      const size = v => (v === 0 ? 0 : v > -65 && v < 64 ? 1 : 2);
      let mask = 0,
        steady = 0;
      for (let c = 0; c < COLUMNS; c++) {
        let a = 0,
          b = 0;
        for (const [n, i] of pairs) {
          const d = (rows[n][c] - old[i][c]) | 0;
          a += size(d);
          b += size((d - was[i][c]) | 0);
          speed[n][c] = d;
        }
        if (b < a) steady |= 1 << c;
        if (Math.min(a, b)) mask |= 1 << c;
      }
      o.u(mask);
      o.u(steady);
      for (let c = 0; c < COLUMNS; c++)
        if ((mask >> c) & 1) for (const [n, i] of pairs) o.v((speed[n][c] - ((steady >> c) & 1 ? was[i][c] : 0)) | 0);
    }
    if (fresh.length)
      for (let c = 0; c < COLUMNS; c++) {
        let last = 0;
        for (const n of fresh) {
          o.v((rows[n][c] - last) | 0);
          last = rows[n][c];
        }
      }
    this.#rows = rows;
    this.#speed = speed;
  }
}

// Shapes start at nought, so one that only moved is the same shape.
const made = new WeakMap();
function shape(path, unit) {
  const known = made.get(path)?.[unit];
  if (known) return known;
  const first = path.find(c => OPS[c[0]][0] === 'x'),
    from = path.some(c => c[0] === 'M') || !first || !Number.isFinite(first[1]) || !Number.isFinite(first[2]) ? [0, 0] : [first[1], first[2]],
    k = 2 ** unit,
    nums = [];
  let ops = '',
    x = 0,
    y = 0;
  for (const [op, ...v] of path) {
    if (!v.every(Number.isFinite)) continue;
    ops += op;
    [...OPS[op]].forEach((t, i) => {
      if (t === 'x') {
        const n = whole((v[i] - from[0]) * k);
        nums.push(n - x);
        x = n;
      } else if (t === 'y') {
        const n = whole((v[i] - from[1]) * k);
        nums.push(n - y);
        y = n;
      } else nums.push(t === 'u' ? whole(v[i] * k) : t === 'w' ? whole(v[i] * TURN) : v[i] ? 1 : 0);
    });
  }
  const s = { ops, unit, nums, from, kin: unit + ops, key: unit + ops + nums.join() };
  made.set(path, { ...made.get(path), [unit]: s });
  return s;
}

function style(given, looks) {
  const s = { ...plain };
  for (const k of looks) if (given[k] !== undefined) s[k] = given[k];
  const head = [at(MODE_NAMES, s.mode), at(V.CAPS, s.cap), at(V.JOINS, s.join), at(V.ALIGNS, s.align), at(V.BASES, s.base), (s.even ? 1 : 0) | (s.smooth ? 2 : 0), whole(Math.max(0, s.width) * SIZE), whole(Math.max(0, s.miter) * SIZE)],
    dash = s.dash.slice(0, 64).map(v => whole(Math.max(0, v) * SIZE)),
    total = s.dash.reduce((a, b) => a + b, 0),
    from = dash.length && total ? whole((s.dashAt % total) * SIZE) : 0;
  return {
    kin: 's',
    key: [...head, from, ...dash].join(),
    write(o) {
      head.forEach(v => o.u(v));
      o.v(from);
      o.u(dash.length);
      dash.forEach(v => o.u(v));
    },
  };
}

function paint(p, unit, picture) {
  if (p.kind === 'pattern') {
    const inner = p.m?.map((v, i) => whole(v * (i < 4 ? TURN : PLACE))),
      { surface } = p.from,
      key = surface ? undefined : picture(p.from);
    return {
      kin: 'pattern',
      from: [0, 0],
      key: ['pattern', surface ?? '', key ?? '', p.repeat, inner ?? ''].join(),
      write(o, id) {
        o.u(3);
        o.u(surface ? 1 : 0);
        o.u(surface ?? id(key));
        o.u(p.repeat);
        o.u(inner ? 1 : 0);
        inner?.forEach(v => o.v(v));
      },
    };
  }
  const [x, y, ...v] = p.v,
    k = 2 ** unit,
    nums = p.kind === 'linear' ? [v[0] - x, v[1] - y].map(n => whole(n * k)) : p.kind === 'radial' ? [v[0], v[1] - x, v[2] - y, v[3]].map(n => whole(n * k)) : [whole(v[0] * TURN)],
    stops = [...p.stops].sort((a, b) => a[0] - b[0]).slice(0, 1024).map(([o, c]) => [whole(o * 65535), c.map((n, i) => Math.max(0, Math.min(255, Math.round(i === 3 ? n * 255 : n))))]);
  return {
    kin: p.kind,
    from: [x, y],
    key: [p.kind, unit, ...nums, ...stops].join(),
    write(o) {
      o.u(V.PAINTS.indexOf(p.kind));
      o.u(unit);
      nums.forEach(n => o.v(n));
      o.u(stops.length);
      for (const [n] of stops) o.u(n);
      for (let i = 0; i < 4; i++) for (const [, c] of stops) o.b.push(c[i]);
    },
  };
}

// ---- pictures
/** Pixels as numbers into a list of colors, or nothing when there are too many. */
function index(data, known) {
  const word = new Uint32Array(data.buffer, data.byteOffset, data.length / 4),
    out = new Uint16Array(word.length),
    place = new Map(),
    table = [];
  for (const c of known ?? []) {
    place.set(c, table.length);
    table.push(c);
  }
  let last = -1,
    at = 0;
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    if (c !== last) {
      at = place.get(c);
      if (at === undefined) {
        if (table.length === 65536) return;
        at = table.length;
        place.set(c, at);
        table.push(c);
      }
      last = c;
    }
    out[i] = at;
  }
  return { table: Uint32Array.from(table), index: out };
}
const flat = ({ table, index: I }) => new Uint8ClampedArray(Uint32Array.from(I, i => table[i]).buffer);
function colors(o, list, from) {
  for (let c = 0; c < 32; c += 8) {
    let last = 0;
    list.forEach((v, i) => {
      const n = (v >>> c) & 255;
      o.b.push((n - (from ? (from[i] >>> c) & 255 : last)) & 255);
      last = n;
    });
  }
}
function full(o, { w, h, data }, t) {
  o.u(t ? 0 : 1);
  o.u(w);
  o.u(h);
  if (!t) {
    for (let c = 0; c < 4; c++) for (let y = 0, i = c; y < h; y++) for (let x = 0; x < w; x++, i += 4) o.b.push((data[i] - V.guess(data, i, x, y, w)) & 255);
    return { data: Uint8ClampedArray.from(data) };
  }
  o.u(t.table.length);
  colors(o, t.table);
  for (const i of t.index) o.b.push(i & 255);
  if (t.table.length > 256) for (const i of t.index) o.b.push(i >> 8);
  return t;
}
