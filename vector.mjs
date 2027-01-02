// VECTOR1: pictures described as shapes, paints and words instead of pixels. Client half and the shared number tables.
// Nothing here knows where the drawing came from. See VECTOR1.md.
// SPDX-License-Identifier: MIT
import { inflateRawSync } from 'node:zlib';
import { paint as repaintInto, readPaint } from './paint.mjs';
import { draw, MODE_NAMES, pixels, Surface } from './vector-raster.mjs';
import { In } from './wire.mjs';

export const KINDS = ['rect', 'clear', 'fill', 'stroke', 'clip', 'image', 'copy', 'text', 'put', 'size'];
// The numbers of a call, each a whole number. A call keeps its place in the list from packet to packet.
export const COL = { kind: 0, surface: 1, ref: 2, paint: 3, style: 4, clip: 5, m: 6, x: 10, y: 11, px: 12, py: 13, color: 14, alpha: 17, n: 18 };
export const COLUMNS = 24;
export const PLACE = 64, // a pixel of position
  TURN = 16384, // one, in a matrix or a radian
  SIZE = 1024, // one, in a call's own sizes
  FADE = 4096; // full strength
// Shape commands. x and y are places and count from the last place, u is a length, w an angle or matrix part, i a flag.
export const OPS = { m: 'xy', l: 'xy', z: '', q: 'xyxy', c: 'xyxyxy', a: 'xyuuwwwi', r: 'xyuu', t: 'xyxyu', M: 'wwwwuu' };
export const LETTERS = Object.keys(OPS);
export const CAPS = ['butt', 'round', 'square'],
  JOINS = ['miter', 'round', 'bevel'],
  ALIGNS = ['left', 'right', 'center', 'start', 'end'],
  BASES = ['alphabetic', 'top', 'hanging', 'middle', 'ideographic', 'bottom'],
  PAINTS = ['linear', 'radial', 'conic', 'pattern'];
export const POOLS = ['strings', 'styles', 'pictures', 'paints', 'shapes', 'surfaces'];
export const LIMITS = {
  packet: 4 << 20,
  unpacked: 48 << 20,
  side: 4096,
  pixels: 16 << 20, // all surfaces and pictures together
  calls: 60000,
  numbers: 1 << 20, // in shapes, per packet
  held: 20000, // of each thing kept
};
const bad = why => {
  throw Error('Bad vector packet: ' + why);
};

export class Player {
  #rows = [];
  #speed = [];
  #past = Buffer.alloc(0);
  #clips = new Map();
  #serial = 0;
  #failed = false;
  surfaces = new Map();
  shown = [];
  held = { strings: new Map(), styles: new Map(), pictures: new Map(), paints: new Map(), shapes: new Map() };
  /** paint: false keeps everything up to date but draws nothing. */
  constructor({ paint = true, limits = {} } = {}) {
    this.paint = paint;
    this.limits = { ...LIMITS, ...limits };
  }
  get rows() {
    return this.#rows;
  }

  /** Take one packet. Afterwards surfaces holds the pictures and shown says which are on view. */
  frame(packet) {
    if (this.#failed) bad('an earlier one failed');
    this.#failed = true;
    const L = this.limits;
    if (packet.length < 2 || packet.length > L.packet || packet[0] > 1) bad('size');
    const body = packet.subarray(1),
      raw = packet[0]
        ? inflateRawSync(body, { maxOutputLength: L.unpacked, ...(this.#past.length ? { dictionary: this.#past } : {}) })
        : Buffer.from(body);
    this.#past = Buffer.concat([this.#past, raw.subarray(-32768)]).subarray(-32768);
    const r = new In(raw);
    this.#things(r);
    const list = this.#list(r);
    if (r.i !== raw.length) bad('left over');
    this.#run(list);
    this.#failed = false;
    return this;
  }

  #count(r, most = r.b.length - r.i) {
    const n = r.u();
    if (n > most || n > r.b.length - r.i) bad('count');
    return n;
  }
  #room() {
    let n = 0;
    for (const s of this.surfaces.values()) n += s.w * s.h;
    for (const p of this.held.pictures.values()) n += p.w * p.h;
    if (n > this.limits.pixels) bad('too many pixels');
  }
  #side(n) {
    if (!(n >= 1 && n <= this.limits.side)) bad('side');
    return n;
  }

  #things(r) {
    const { held, limits: L } = this;
    for (let n = this.#count(r); n--; ) {
      const pool = POOLS[r.u()] ?? bad('pool'),
        id = r.u();
      (pool === 'surfaces' ? this.surfaces : held[pool]).delete(id);
    }
    if (r.u()) this.shown = Array.from({ length: this.#count(r) }, () => r.u());
    const each = (pool, make) => {
      for (let n = this.#count(r); n--; ) {
        const id = r.u();
        held[pool].set(id, make(held[pool].get(id)));
        if (held[pool].size > L.held) bad('too many ' + pool);
      }
    };
    each('strings', () => {
      const n = this.#count(r);
      return { text: Buffer.from(r.b.subarray(r.i, (r.i += n))).toString('utf8') };
    });
    each('styles', () => {
      const pick = list => list[r.u()] ?? bad('style');
      const s = { mode: pick(MODE_NAMES), cap: pick(CAPS), join: pick(JOINS), align: pick(ALIGNS), base: pick(BASES) },
        flags = r.u();
      s.even = !!(flags & 1);
      s.smooth = !!(flags & 2);
      s.width = r.u() / SIZE;
      s.miter = r.u() / SIZE;
      s.dashAt = r.v() / SIZE;
      s.dash = Array.from({ length: this.#count(r, 64) }, () => r.u() / SIZE);
      return s;
    });
    each('pictures', old => this.#picture(r, old));
    this.#room();
    each('paints', () => this.#paint(r));
    let total = 0;
    each('shapes', old => {
      const edit = r.u();
      let ops, unit, was;
      if (edit) {
        if (!old) bad('no such shape');
        ({ ops, unit, nums: was } = old);
      } else {
        unit = r.u();
        if (unit > 14) bad('unit');
        const n = this.#count(r);
        ops = Array.from(r.b.subarray(r.i, (r.i += n)), c => LETTERS[c] ?? bad('command')).join('');
      }
      const nums = readNumbers(r, ops);
      if ((total += nums.length) > L.numbers) bad('too many numbers');
      if (was) for (let i = 0; i < nums.length; i++) nums[i] += was[i];
      return { ops, unit, nums, path: toPath(ops, nums, unit), serial: ++this.#serial };
    });
  }

  #paint(r) {
    const kind = PAINTS[r.u()] ?? bad('paint');
    if (kind === 'pattern') {
      const surface = r.u(),
        id = r.u(),
        repeat = r.u(),
        m = r.u() ? Array.from({ length: 6 }, (_, i) => r.v() / (i < 4 ? TURN : PLACE)) : undefined;
      return { kind, surface, id, repeat, m };
    }
    const unit = 2 ** r.u(),
      n = { linear: 2, radial: 4, conic: 1 }[kind],
      v = [0, 0, ...Array.from({ length: n }, () => r.v() / (kind === 'conic' ? TURN : unit))];
    const count = this.#count(r, 1024),
      at = Array.from({ length: count }, () => r.u() / 65535),
      c = Array.from({ length: 4 }, () => r.b.subarray(r.i, (r.i += count)));
    if (r.i > r.b.length) bad('stops');
    return { kind, v, stops: at.map((o, i) => [o, [c[0][i], c[1][i], c[2][i], c[3][i] / 255]]) };
  }

  #picture(r, old) {
    const way = r.u();
    if (way < 2) {
      const w = this.#side(r.u()),
        h = this.#side(r.u()),
        size = w * h;
      if (size > this.limits.pixels) bad('too many pixels');
      if (way === 1) {
        if (r.i + size * 4 > r.b.length) bad('pixels');
        const data = new Uint8ClampedArray(size * 4);
        for (let c = 0; c < 4; c++)
          for (let y = 0, i = c; y < h; y++)
            for (let x = 0; x < w; x++, i += 4) data[i] = (r.b[r.i++] + guess(data, i, x, y, w)) & 255;
        return { w, h, data };
      }
      const table = readColors(r, this.#count(r, 65536), []),
        wide = table.length > 256,
        index = new Uint16Array(size);
      if (r.i + size * (wide ? 2 : 1) > r.b.length) bad('pixels');
      for (let i = 0; i < size; i++) index[i] = r.b[r.i++];
      if (wide) for (let i = 0; i < size; i++) index[i] |= r.b[r.i++] << 8;
      if (index.some(i => i >= table.length)) bad('color');
      return { w, h, table, index };
    }
    if (!old) bad('no such picture');
    const { w, h } = old;
    if (way === 4) {
      const data = pixels(old).slice();
      if (r.i + data.length > r.b.length) bad('pixels');
      for (let c = 0; c < 4; c++) for (let i = c; i < data.length; i += 4) data[i] = (data[i] + r.b[r.i++]) & 255;
      return { w, h, data };
    }
    if (!old.table) bad('no colors');
    if (way === 2) return { w, h, index: old.index, table: readColors(r, old.table.length, [], old.table) };
    if (way !== 3) bad('picture');
    const table = readColors(r, this.#count(r, 65536), old.table),
      screen = { w, h, b: old.index };
    if (table.length > 65536) bad('colors');
    repaintInto([screen], readPaint(r, [screen]));
    if (screen.b.some(i => i >= table.length)) bad('color');
    return { w, h, table, index: screen.b };
  }

  #list(r) {
    const count = r.u();
    if (count > this.limits.calls) bad('too many calls');
    const old = this.#rows,
      rows = [],
      speed = [],
      kept = [],
      fresh = [];
    for (let i = 0; rows.length < count; ) {
      const same = r.u(),
        skip = r.u(),
        add = r.u();
      if (!(same + skip + add) || i + same + skip > old.length || rows.length + same + add > count) bad('list');
      for (let k = 0; k < same; k++, i++) {
        kept.push([rows.length, i]);
        rows.push(Int32Array.from(old[i]));
        speed.push(Int32Array.from(this.#speed[i]));
      }
      i += skip;
      for (let k = 0; k < add; k++) {
        fresh.push(rows.length);
        rows.push(new Int32Array(COLUMNS));
        speed.push(new Int32Array(COLUMNS));
      }
    }
    if (kept.length) {
      const mask = r.u(),
        steady = r.u();
      for (let c = 0; c < COLUMNS; c++) {
        const sent = (mask >> c) & 1,
          on = (steady >> c) & 1;
        for (const [n, i] of kept) {
          const move = ((sent ? r.v() : 0) + (on ? this.#speed[i][c] : 0)) | 0;
          rows[n][c] += move;
          speed[n][c] = move;
        }
      }
    }
    if (fresh.length)
      for (let c = 0; c < COLUMNS; c++) {
        let last = 0;
        for (const n of fresh) rows[n][c] = last = (last + r.v()) | 0;
      }
    this.#rows = rows;
    this.#speed = speed;
    return rows;
  }

  #run(rows) {
    const clips = [undefined],
      next = new Map(),
      { held } = this,
      get = (pool, id) => (id ? held[pool].get(id) ?? bad('no such ' + pool) : undefined);
    for (const row of rows) {
      const kind = KINDS[row[0]] ?? bad('kind'),
        id = row[COL.surface],
        n = row.subarray(COL.n);
      if (kind === 'size') {
        this.#side(n[0]);
        this.#side(n[1]);
        const had = this.surfaces.get(id);
        if (had?.w === n[0] && had.h === n[1]) {
          had.data.fill(0);
          had.words = [];
        } else {
          this.surfaces.set(id, new Surface(n[0], n[1]));
          this.#room();
          if (this.surfaces.size > 256) bad('too many surfaces');
        }
        continue;
      }
      const s = this.surfaces.get(id) ?? bad('no such surface'),
        m = [0, 1, 2, 3].map(i => row[COL.m + i] / TURN);
      m.push(row[COL.x] / PLACE, row[COL.y] / PLACE);
      if (row[COL.clip] < 0 || row[COL.clip] >= clips.length) bad('clip');
      const clip = clips[row[COL.clip]],
        style = get('styles', row[COL.style]);
      if (kind === 'clip') {
        const shape = get('shapes', row[COL.ref]) ?? bad('shape'),
          key = [clip?.key ?? '', shape.serial, style?.even ? 1 : 0, ...row.subarray(COL.m, COL.y + 1)].join();
        let c = next.get(key) ?? this.#clips.get(key);
        if (!c) c = { key, parent: clip, shape: shape.path, even: !!style?.even, m };
        next.set(key, c);
        clips.push(c);
        continue;
      }
      const call = { m, clip, style, color: [...row.subarray(COL.color, COL.color + 3)].map(v => v & 255), alpha: row[COL.alpha] / FADE };
      call.n = kind === 'put' ? [...n] : Array.from(n, v => v / SIZE);
      if (row[COL.paint]) {
        const p = get('paints', row[COL.paint]);
        call.paintM = [...m.slice(0, 4), (row[COL.x] + row[COL.px]) / PLACE, (row[COL.y] + row[COL.py]) / PLACE];
        call.paint = p.kind === 'pattern' ? { ...p, from: p.surface ? this.surfaces.get(p.id) : get('pictures', p.id) } : p;
      }
      if (kind === 'fill' || kind === 'stroke') call.shape = (get('shapes', row[COL.ref]) ?? bad('shape')).path;
      else if (kind === 'text') call.text = (get('strings', row[COL.ref]) ?? bad('string')).text;
      else if (kind === 'image' || kind === 'put') call.from = get('pictures', row[COL.ref]) ?? bad('picture');
      else if (kind === 'copy') call.from = this.surfaces.get(row[COL.ref]) ?? bad('surface');
      if (!style && kind !== 'put' && kind !== 'clear') bad('style');
      if (this.paint) draw[kind === 'copy' ? 'image' : kind](s, call);
    }
    this.#clips = next;
  }
}

/** What a pixel probably is, from the ones above and to the left. */
export function guess(d, i, x, y, w) {
  const a = x ? d[i - 4] : 0,
    b = y ? d[i - w * 4] : 0;
  if (!x || !y) return a + b;
  const c = d[i - w * 4 - 4],
    p = a + b - c,
    pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
function readColors(r, n, before, from) {
  if (r.i + n * 4 > r.b.length) bad('colors');
  const out = new Uint32Array(before.length + n);
  out.set(before);
  for (let c = 0; c < 32; c += 8) {
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = (r.b[r.i++] + (from ? from[i] >>> c : last)) & 255;
      out[before.length + i] |= last << c;
    }
  }
  return out;
}
/** Where each kind of number sits: all x together, then all y, then the rest. */
export function slots(ops) {
  const out = [[], [], []];
  let i = 0;
  for (const op of ops) for (const k of OPS[op]) out[k === 'x' ? 0 : k === 'y' ? 1 : 2].push(i++);
  return { order: out.flat(), count: i };
}
function readNumbers(r, ops) {
  const { order, count } = slots(ops);
  if (count > r.b.length - r.i) bad('numbers');
  const nums = new Float64Array(count);
  for (const i of order) nums[i] = r.v();
  return nums;
}
function toPath(ops, nums, unit) {
  const k = 2 ** unit,
    path = [];
  let i = 0,
    x = 0,
    y = 0;
  for (const op of ops) {
    const c = [op];
    for (const t of OPS[op]) {
      const v = nums[i++];
      c.push(t === 'x' ? (x += v) / k : t === 'y' ? (y += v) / k : t === 'u' ? v / k : t === 'w' ? v / TURN : v);
    }
    path.push(c);
  }
  return path;
}
