// Experimental RGB555 surface repair. No emulator state or frame history beyond
// a caller-supplied prediction. All state (including the model) resets per edit.
// SPDX-License-Identifier: MIT
const MAX_PIXELS = 1 << 18;
const UNCHANGED = 0, LITERAL = 1, RESIDUAL = 2, TRANSLATE = 3, TRANSLATE_ONLY = 4;
const HEAD = 9, LIMIT = 0x1000000;
const overflow = Symbol();
const RADIUS = 16;

function validate(prev, w, h) {
  if (!(prev instanceof Uint16Array) || !Number.isInteger(w) || w <= 0 ||
      !Number.isInteger(h) || h <= 0 || w * h > MAX_PIXELS || prev.length !== w * h)
    throw RangeError('Invalid predictor dimensions');
}

// Bind the base and the result to the full surface dimensions, including padding.
// This rolling checksum detects mistakes. It provides no authentication.
function signature(pixels, w, h) {
  let hash = Math.imul(0x811c9dc5 ^ w, 0x01000193), used = 0;
  hash = Math.imul(hash ^ h, 0x01000193);
  for (let i = 0; i < pixels.length; i++) {
    used |= pixels[i];
    hash = Math.imul(hash ^ pixels[i], 0x01000193);
  }
  if (used & 0x8000) throw RangeError('Expected RGB555');
  return hash;
}

// Binary range coder with delayed carry. p is P(0) in units of 1/4096.
// Normalize to at least 24 bits so even rare symbols have non-empty ranges.
class RangeCoder {
  constructor(bytes, writing, start) {
    this.writing = writing;
    this.bytes = bytes;
    this.pos = start;
    // Context IDs 0–31 select prior-frame reuse. Channel trees start at
    // multiples of 64 through 56*64. Neighbor selectors use 3744–3999.
    this.model = new Uint16Array(4096).fill(2048);
    this.range = 0xffffffff;
    this.low = 0;
    this.pending = 1;
    this.cache = 0;
    this.code = 0;
    if (!writing) {
      if (bytes.length < start + 5 || bytes[this.pos++] !== 0)
        throw RangeError('Bad range header');
      for (let n = 0; n < 4; n++) this.code = this.code * 256 + bytes[this.pos++];
      if (this.code >= this.range) throw RangeError('Bad range code');
    }
  }
  shift() {
    const carry = +(this.low >= 0x100000000);
    if (this.low < 0xff000000 || carry) {
      if (this.pos + this.pending > this.bytes.length) throw overflow;
      this.bytes[this.pos++] = this.cache + carry;
      while (--this.pending) this.bytes[this.pos++] = 255 + carry;
      this.cache = this.low >>> 24;
    }
    this.pending++;
    this.low = (this.low << 8) >>> 0;
  }
  bit(ctx, v) {
    const p = this.model[ctx];
    const split = (this.range >>> 12) * p;
    if (!this.writing) v = +(this.code >= split);
    if (v) {
      if (this.writing) this.low += split;
      else this.code -= split;
      this.range -= split;
      this.model[ctx] -= p >>> 4;
    } else {
      this.range = split;
      this.model[ctx] += (4096 - p) >>> 4;
    }
    while (this.range < LIMIT) {
      this.range *= 256;
      if (this.writing) this.shift();
      else {
        if (this.pos >= this.bytes.length) throw RangeError('Truncated residual');
        this.code = this.code * 256 + this.bytes[this.pos++];
      }
    }
    return v;
  }
  finish() {
    if (this.writing) {
      for (let n = 0; n < 5; n++) this.shift();
      return this.bytes.slice(0, this.pos);
    }
    if (this.code !== 0 || this.pos !== this.bytes.length)
      throw RangeError('Bad residual termination');
  }
}

function medianEdge(l, t, c) {
  return c >= Math.max(l, t) ? Math.min(l, t)
       : c <= Math.min(l, t) ? Math.max(l, t) : l + t - c;
}

// Use the signed representative of the difference modulo 32, then zigzag.
function channel(io, ctx, guess, value) {
  const d = (value - guess) << 27 >> 27;
  const z = (d << 1) ^ (d >> 31);
  const base = ctx << 6;
  if (!io.bit(base, +(z > 0))) return guess & 31;
  if (!io.bit(base+1, +(z > 2)))
    return (guess + (io.bit(base+2, z & 1) ? -1 : 1)) & 31;
  let node = 1;
  for (let shift = 4; shift >= 0; shift--)
    node = node * 2 + io.bit(base + 3 + node, (z >> shift) & 1);
  const v = node - 32;
  return (guess + ((v >>> 1) ^ -(v & 1))) & 31;
}

function raster(io, prev, pixels, w, h, writing) {
  for (let y = 0, i = 0; y < h; y++) {
    let l = 0, c = 0, lastCopied = 1, lastSource = 0;
    for (let x = 0; x < w; x++, i++) {
      const p = prev[i], t = y ? pixels[i - w] : 0, value = pixels[i];
      const ctx = lastCopied | ((y && prev[i - w] === t) << 1) |
          ((p === l) << 2) | ((p === t) << 3) | ((t === l) << 4);
      lastCopied = io.bit(ctx, +(p === value));
      let color = p;
      let source = 0;
      if (!lastCopied) {
        const eqCtx = 3712 + ((t === l) << 3) + ((l === c) << 2) + ((t === c) << 1) + (p === c);
        for (source = 1; source <= 8; source++) {
          // Reuse locally repeated colors before sending a new residual.
          let candidate;
          switch (source) {
            case 1: candidate = l; break;
            case 2: candidate = t; break;
            case 3: candidate = c; break;
            case 4: if (x < 2) continue; candidate = pixels[i - 2]; break;
            case 5: if (y < 2) continue; candidate = pixels[i - 2*w]; break;
            case 6: if (x < 4) continue; candidate = pixels[i - 4]; break;
            case 7: if (y < 4) continue; candidate = pixels[i - 4*w]; break;
            case 8: if (!y || x+1 >= w) continue; candidate = pixels[i - w + 1]; break;
          }
          if (candidate === p || (source > 1 && candidate === l) ||
              (source > 2 && candidate === t) || (source > 3 && candidate === c)) continue;
          const context = eqCtx + 32 * source + (source === lastSource ? 16 : 0);
          if (io.bit(context, +(value === candidate))) {
            color = candidate;
            break;
          }
        }
      }
      lastSource = source;
      if (source > 8) {
        const lg = (l >>> 5) & 31, tg = (t >>> 5) & 31, cg = (c >>> 5) & 31;
        const gradient = Math.abs(lg - cg) + Math.abs(tg - cg);
        const activity = t === l ? c === l ? 0 : 1 :
            gradient === 0 ? 2 : gradient === 1 ? 3 : gradient <= 3 ? 4 : gradient <= 7 ? 5 : gradient <= 15 ? 6 : 7;
        const pg = medianEdge(lg, tg, cg);
        const g = channel(io, 1 + activity, pg, value >>> 5);
        // Predict both chroma differences after green, with separate contexts
        // for a smooth surface and a change in intensity.
        const chroma = activity * 3 + (g === pg ? 0 : Math.abs(g - pg) <= 2 ? 1 : 2);
        const pr = g + medianEdge((l & 31) - lg, (t & 31) - tg, (c & 31) - cg);
        const pb = g + medianEdge((l >>> 10) - lg, (t >>> 10) - tg, (c >>> 10) - cg);
        const r = channel(io, 9 + chroma, pr, value);
        const b = channel(io, 33 + chroma, pb, value >>> 10);
        color = r | (g << 5) | (b << 10);
      }
      if (!writing) pixels[i] = color;
      c = t;
      l = color;
    }
  }
}

// Price a single bounded translation over an 8 x 8 grid, then verify that it
// actually pays off in pixel matches. Uncovered edges keep their old values.
function translated(prev, w, h, dx, dy) {
  if ((!dx && !dy) || Math.abs(dx) > RADIUS || Math.abs(dy) > RADIUS ||
      Math.abs(dx) >= w || Math.abs(dy) >= h)
    throw RangeError('Invalid translation');
  const base = new Uint16Array(prev);
  const left = Math.max(0, -dx), right = Math.min(w, w - dx);
  const bottom = Math.min(h, h - dy), offset = dy * w + dx;
  for (let y = Math.max(0, -dy); y < bottom; y++) {
    const p = y * w;
    base.set(prev.subarray(p + offset + left, p + offset + right), p + left);
  }
  return base;
}

function findMotion(prev, pixels, w, h) {
  if (w < 4 * RADIUS || h < 4 * RADIUS) return null;
  const points = new Int32Array(64);
  let matches = 0;
  for (let j = 0; j < 64; j++) {
    const x = RADIUS + Math.floor(((j & 7) + 0.5) * (w - 2 * RADIUS) / 8);
    const y = RADIUS + Math.floor(((j >> 3) + 0.5) * (h - 2 * RADIUS) / 8);
    points[j] = y * w + x;
    if (prev[points[j]] === pixels[points[j]]) matches++;
  }
  let best = matches + 12, dx = 0, dy = 0;
  if (best >= 64) return null;
  for (let y = -RADIUS; y <= RADIUS; y++) {
    for (let x = -RADIUS; x <= RADIUS; x++) {
      const offset = y * w + x;
      let score = 64;
      for (let k = 0; k < 64 && score > best; k++) {
        const p = points[k];
        if (prev[p + offset] !== pixels[p]) score--;
      }
      if (score > best) {
        best = score;
        dx = x;
        dy = y;
      }
    }
  }
  if (!dx && !dy) return null;
  const base = translated(prev, w, h, dx, dy);
  let same = 0, moved = 0;
  for (let i = 0; i < pixels.length; i++) {
    same += +(pixels[i] === prev[i]);
    moved += +(pixels[i] === base[i]);
  }
  if (moved <= same + pixels.length / 8) return null;
  return {base, dx, dy, exact: moved === pixels.length};
}

export function encode(prev, current, width = 320, height = 240) {
  validate(prev, width, height);
  if (!(current instanceof Uint16Array) || current.length !== prev.length)
    throw RangeError('Invalid RGB555 frame');
  const baseHash = signature(prev, width, height), hash = signature(current, width, height);
  let i = 0;
  while (i < current.length && prev[i] === current[i]) i++;
  const bytes = new Uint8Array(HEAD + (i === current.length ? 0 : 2 * current.length));
  const header = new DataView(bytes.buffer);
  header.setInt32(1, baseHash, true);
  header.setInt32(5, hash, true);
  if (i === current.length) return bytes;
  const motion = findMotion(prev, current, width, height);
  if (motion) {
    bytes[HEAD] = motion.dx;
    bytes[HEAD + 1] = motion.dy;
    if (motion.exact) {
      bytes[0] = TRANSLATE_ONLY;
      return bytes.slice(0, HEAD + 2);
    }
  }
  const writer = new RangeCoder(bytes, true, motion ? HEAD + 2 : HEAD);
  try {
    bytes[0] = motion ? TRANSLATE : RESIDUAL;
    raster(writer, motion ? motion.base : prev, current, width, height, true);
    return writer.finish();
  } catch (err) {
    if (err !== overflow) throw err;
  }
  bytes[0] = LITERAL;
  for (let j = 0, p = HEAD; j < current.length; j++) {
    bytes[p++] = current[j] & 255;
    bytes[p++] = current[j] >>> 8;
  }
  return bytes;
}

export function decode(prev, packet, width = 320, height = 240) {
  validate(prev, width, height);
  checkPayload(packet, prev.length);
  const header = new DataView(packet.buffer, packet.byteOffset, packet.length);
  if (signature(prev, width, height) !== header.getInt32(1, true))
    throw RangeError('RGB15 wrong base');
  const hash = header.getInt32(5, true);
  let pixels;
  if (packet[0] === UNCHANGED) {
    pixels = new Uint16Array(prev);
  } else if (packet[0] === LITERAL) {
    pixels = new Uint16Array(prev.length);
    for (let j = 0, p = HEAD; j < pixels.length; j++, p += 2)
      pixels[j] = packet[p] | packet[p + 1] << 8;
  } else if (packet[0] === RESIDUAL || packet[0] === TRANSLATE || packet[0] === TRANSLATE_ONLY) {
    const moved = packet[0] !== RESIDUAL;
    const base = moved ? translated(prev, width, height,
      packet[HEAD] << 24 >> 24, packet[HEAD + 1] << 24 >> 24) : prev;
    if (packet[0] === TRANSLATE_ONLY) {
      pixels = base;
    } else {
      const reader = new RangeCoder(packet, false, moved ? HEAD + 2 : HEAD);
      pixels = new Uint16Array(prev.length);
      raster(reader, base, pixels, width, height, false);
      reader.finish();
    }
  } else throw RangeError('Unknown repair mode or size');
  if (signature(pixels, width, height) !== hash) throw RangeError('Corrupt RGB15 result');
  return pixels;
}

function checkPayload(data, area) {
  if (!(data instanceof Uint8Array) || data.length < HEAD || data.length > HEAD + 2 * (area ?? MAX_PIXELS))
    throw RangeError('Bad RGB15 length');
  const n = data.length - HEAD;
  switch (data[0]) {
    case UNCHANGED: if (n === 0) return; break;
    case LITERAL: if (area === undefined ? n > 0 && !(n & 1) : n === 2 * area) return; break;
    case RESIDUAL: if (n >= 5 && data[HEAD] === 0) return; break;
    case TRANSLATE: if (n >= 7 && data[HEAD + 2] === 0) return; break;
    case TRANSLATE_ONLY: if (n === 2) return; break;
  }
  throw RangeError('Bad RGB15 mode or length');
}

// Read canonical unsigned 32-bit operands without trusting an edit-supplied size.
function operand(r) {
  let v = 0;
  for (let shift = 0; shift <= 28 && r.i < r.b.length; shift += 7) {
    const c = r.b[r.i++];
    if ((shift === 28 && c > 15) || (shift && c === 0)) break;
    v += (c & 127) * 2 ** shift;
    if (c < 128) return v;
  }
  throw RangeError('Bad RGB15 integer');
}

export function readRgb15(r, surfaces) {
  const at = operand(r), length = operand(r), s = surfaces[at];
  if (!s || s.b.length > MAX_PIXELS || r.i + length > r.b.length)
    throw RangeError('Bad RGB15 surface or length');
  const data = r.b.subarray(r.i, r.i + length);
  checkPayload(data, s.b.length);
  r.i += length;
  return { k: 'rgb15', at, data };
}

export function writeRgb15(o, { at, data }) {
  if (!Number.isInteger(at) || at < 0 || at > 0xffffffff)
    throw RangeError('Bad RGB15 surface');
  checkPayload(data);
  o.u(at);
  o.u(data.length);
  for (const byte of data) o.b.push(byte);
}
