// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Reads a log from shim/shim.cpp, one picture's records at a time.
import { openSync, readSync, closeSync } from 'node:fs';
export const OPS = ['', 'device', 'state', 'stage', 'matrix', 'light', 'lighton', 'material', 'viewport', 'texture', 'picture', 'vertices', 'indices', 'stream', 'index', 'shader', 'pixels', 'draw', 'drawindexed', 'drawup', 'drawindexedup', 'clear', 'target', 'present', 'copy',
  'vertexcode', 'pixelcode', 'layout', 'uselayout', 'vertexfloats', 'pixelfloats', 'vertexints', 'pixelints', 'vertexbools', 'pixelbools', 'scissor']; // these only from Direct3D 9
export function* frames(file) {
  const fd = openSync(file), size = 1 << 24; let b = Buffer.alloc(size), from = 0, to = 0, list = [];
  const need = n => { if (to - from >= n) return true; if (n > b.length || from + n > b.length) { const c = Buffer.alloc(Math.max(size, n * 2)); b.copy(c, 0, from, to); b = c; to -= from; from = 0; } while (to - from < n) { const k = readSync(fd, b, to, b.length - to); if (!k) return false; to += k; } return true; };
  // Records keep their own bytes, since a picture can span many reads.
  while (need(4)) { const h = b.readUInt32LE(from), n = (h >>> 8) * 4; if (!need(n + 4)) break; const a = b.buffer.slice(b.byteOffset + from + 4, b.byteOffset + from + 4 + n); from += n + 4; const r = { op: OPS[h & 255], u: new Uint32Array(a), f: new Float32Array(a), b: new Uint8Array(a) }; if (r.op === 'present') { yield list; list = []; } else list.push(r); }
  closeSync(fd);
}
