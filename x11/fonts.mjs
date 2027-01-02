// Bitmap fonts in the X server's own PCF format, looked up by name the way the X server does it.
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';

const reading = b => (b[0] === 31 && b[1] === 139 ? gunzipSync(b) : b);
export function parsePcf(file) {
  const b = reading(file);
  if (b.readUInt32LE(0) !== 0x70636601) throw Error('Not a PCF font');
  const table = {};
  for (let i = 0; i < b.readUInt32LE(4); i++) table[b.readUInt32LE(8 + i * 16)] = b.readUInt32LE(20 + i * 16);
  const open = type => {
    let p = table[type];
    if (p === undefined) return null;
    const format = b.readUInt32LE(p),
      big = format & 4;
    p += 4;
    return {
      format,
      i32: () => ((p += 4), big ? b.readInt32BE(p - 4) : b.readInt32LE(p - 4)),
      i16: () => ((p += 2), big ? b.readInt16BE(p - 2) : b.readInt16LE(p - 2)),
      u16: () => ((p += 2), big ? b.readUInt16BE(p - 2) : b.readUInt16LE(p - 2)),
      u8: () => b[p++],
      skip: n => (p += n),
      get at() {
        return p;
      },
    };
  };
  const metric = (t, small) =>
    small
      ? { l: t.u8() - 128, r: t.u8() - 128, w: t.u8() - 128, a: t.u8() - 128, d: t.u8() - 128, attr: 0 }
      : { l: t.i16(), r: t.i16(), w: t.i16(), a: t.i16(), d: t.i16(), attr: t.u16() };
  const props = [];
  let t = open(1);
  if (t) {
    const n = t.i32(),
      raw = Array.from({ length: n }, () => [t.i32(), t.u8(), t.i32()]);
    if (n & 3) t.skip(4 - (n & 3));
    t.i32();
    const text = o => b.toString('latin1', t.at + o, b.indexOf(0, t.at + o));
    for (const [name, string, v] of raw) props.push([text(name), string ? text(v) : v]);
  }
  t = open(256) ?? open(2);
  const wide = t.format & 0x100;
  t.skip(4);
  const rtl = t.u8();
  t.skip(3);
  const ascent = t.i32(),
    descent = t.i32();
  t.i32();
  const min = metric(t),
    max = metric(t),
    inkMin = wide ? metric(t) : min,
    inkMax = wide ? metric(t) : max;
  t = open(4);
  const small = t.format & 0x100,
    metrics = Array.from({ length: small ? t.u16() : t.i32() }, () => metric(t, small));
  t = open(8);
  const offsets = Array.from({ length: t.i32() }, () => t.i32());
  t.skip(16);
  const bits = t.at,
    pad = 1 << (t.format & 3),
    msb = t.format & 8,
    unit = 1 << ((t.format >> 4) & 3),
    flip = !!(t.format & 4) !== !!msb ? unit - 1 : 0;
  t = open(32);
  const [c0, c1, r0, r1, missing] = [t.u16(), t.u16(), t.u16(), t.u16(), t.u16()],
    index = Array.from({ length: (c1 - c0 + 1) * (r1 - r0 + 1) }, () => t.u16());
  const glyphs = new Map();
  const glyph = code => {
    const row = code >> 8,
      col = code & 255;
    if (row < r0 || row > r1 || col < c0 || col > c1) return null;
    const i = index[(row - r0) * (c1 - c0 + 1) + col - c0];
    if (i === 65535 || i === undefined) return null;
    if (!glyphs.has(i)) {
      const m = metrics[i],
        w = Math.max(0, m.r - m.l),
        h = Math.max(0, m.a + m.d),
        line = Math.ceil(w / 8 / pad) * pad,
        cover = new Uint8Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const v = b[bits + offsets[i] + ((y * line + (x >> 3)) ^ flip)];
          if ((v >> (msb ? 7 - (x & 7) : x & 7)) & 1) cover[y * w + x] = 255;
        }
      glyphs.set(i, { ...m, gw: w, gh: h, cover, index: i });
    }
    return glyphs.get(i);
  };
  const info = code => {
    const i = index[((code >> 8) - r0) * (c1 - c0 + 1) + (code & 255) - c0];
    return i === 65535 || i === undefined ? null : metrics[i];
  };
  return { props, ascent, descent, min: inkMin, max: inkMax, c0, c1, r0, r1, missing, rtl, glyph, info, all: index.every(i => i !== 65535) };
}

/** Folders of fonts, searched in order. */
export class Fonts {
  #dirs = [];
  #open = new Map();
  constructor(dirs) {
    this.paths = dirs.filter(d => existsSync(path.join(d, 'fonts.dir')));
    for (const dir of this.paths) {
      const list = [];
      for (const l of readFileSync(path.join(dir, 'fonts.dir'), 'latin1').split('\n').slice(1)) {
        const m = /^(\S+)\s+(.+)$/.exec(l.trim());
        if (m && /\.pcf(\.gz)?$/.test(m[1])) list.push({ name: m[2].toLowerCase(), file: path.join(dir, m[1]) });
      }
      const alias = path.join(dir, 'fonts.alias');
      if (existsSync(alias))
        for (const l of readFileSync(alias, 'latin1').split('\n')) {
          const m = /^\s*(?:"([^"]+)"|([^\s!"]\S*))\s+(?:"([^"]+)"|(\S+))/.exec(l);
          if (m) list.push({ name: (m[1] ?? m[2]).toLowerCase(), alias: (m[3] ?? m[4]).toLowerCase() });
        }
      this.#dirs.push(list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
    }
  }
  *#find(pattern) {
    const p = pattern.toLowerCase(),
      re = new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.') + '$');
    for (const d of this.#dirs) for (const f of d) if (re.test(f.name)) yield f;
  }
  list(pattern, most) {
    const out = new Set();
    for (const f of this.#find(pattern)) {
      if (out.size >= most) break;
      out.add(f.name);
    }
    return [...out];
  }
  open(name, depth = 0) {
    for (const f of this.#find(name)) {
      if (f.alias) {
        const r = depth < 20 ? this.open(f.alias, depth + 1) : null;
        if (r) return r;
        continue;
      }
      if (!this.#open.has(f.file)) this.#open.set(f.file, { ...parsePcf(readFileSync(f.file)), name: f.name, file: f.file });
      return this.#open.get(f.file);
    }
    return null;
  }
}
