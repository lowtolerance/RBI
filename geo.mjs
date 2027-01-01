// GEO1. Retained indexed objects and per-instance projective transforms.
// SPDX-License-Identifier: MIT
const MAX_MATRIX = 0x3fffffff, MAX_FIELDS = 16384, MAX_SAMPLES = 16384;
const MAX_PIXELS = 1 << 18;
export const GEO_UNIT = Object.freeze([
  4096, 0, 0, 0,
  0, 4096, 0, 0,
  0, 0, 4096, 0,
  0, 0, 0, 4096,
]);

function check(n, max, min = 0) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw RangeError('GEO1 bounds');
  return n;
}

function object(a) {
  const count = check(a[2], 128, 1), faces = check(a[3], 256, 1);
  const stride = a[0] === 4 ? 5 : 3;
  if (a.length !== 4 + stride * count + faces * 3) throw RangeError('GEO1 object length');
  const vertices = new Int32Array(count * stride), indices = new Uint8Array(faces * 3);
  for (let i = 0; i < vertices.length; i++)
    vertices[i] = i % stride < 3 ? check(a[i+4], 32767, -32768) : check(a[i+4], 8388607, -8388607);
  for (let i = 0; i < indices.length; i++)
    indices[i] = check(a[4 + vertices.length + i], count - 1);
  return { count, faces, stride, vertices, indices };
}

function texture(a) {
  const w = check(a[2], 64, 1), h = check(a[3], 64, 1);
  if (a.length !== 4 + w * h) throw RangeError('GEO1 texture length');
  const data = new Uint16Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = check(a[i+4], 65535);
  return { w, h, data };
}

function updateMatrix(a, old) {
  const mask = check(a[2], 65535, 1);
  if (!old && mask !== 65535) throw Error('GEO1 missing matrix');
  const m = old ? old.slice() : new Int32Array(16);
  let n = 3;
  for (let i = 0; i < 16; i++) if (mask & (1 << i))
    m[i] = check(m[i] + check(a[n++], 2 * MAX_MATRIX, -2 * MAX_MATRIX), MAX_MATRIX, -MAX_MATRIX);
  if (a.length !== n) throw RangeError('GEO1 matrix length');
  return m;
}

// The common Q12 scale divides out. Products and sums are exact integers
// before projection. Round screen positions to a sixteenth of a pixel.
function project({ count, vertices: v, stride }, m) {
  const points = new Array(count);
  for (let i = 0, j = 0; i < count; i++, j += stride) {
    const x = v[j], y = v[j+1], z = v[j+2];
    const w = m[12]*x + m[13]*y + m[14]*z + m[15];
    if (w <= 0) continue;
    const sx = Math.round(16 * (m[0]*x + m[1]*y + m[2]*z + m[3]) / w);
    const sy = Math.round(16 * (m[4]*x + m[5]*y + m[6]*z + m[7]) / w);
    // Keep products in the edge equations within exact JS integer precision.
    if (Math.abs(sx) > 16777216 || Math.abs(sy) > 16777216) continue;
    const depth = (m[8]*x + m[9]*y + m[10]*z + m[11]) / w;
    points[i] = { x: sx, y: sy, z: depth, q: 1/w,
      u: stride === 5 ? v[j+3] / 32 : 0, v: stride === 5 ? v[j+4] / 32 : 0 };
  }
  return points;
}

function prepare(jobs, stats, surface, obj, matrix, color, tex, flags) {
  if ((stats.vertices += obj.count) > 2048 || (stats.triangles += obj.faces) > 256)
    throw RangeError('GEO1 geometry work limit');
  stats.draws++;
  const points = project(obj, matrix);
  for (let i = 0; i < obj.indices.length; i += 3) {
    const a = points[obj.indices[i]], b = points[obj.indices[i+1]], c = points[obj.indices[i+2]];
    if (!a || !b || !c) continue;
    const det = (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
    if (!det) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a.x,b.x,c.x) / 16));
    const y0 = Math.max(0, Math.floor(Math.min(a.y,b.y,c.y) / 16));
    const x1 = Math.min(surface.w, Math.ceil(Math.max(a.x,b.x,c.x) / 16));
    const y1 = Math.min(surface.h, Math.ceil(Math.max(a.y,b.y,c.y) / 16));
    if (x1 <= x0 || y1 <= y0) continue;
    if ((stats.samples += (x1-x0)*(y1-y0)) > MAX_SAMPLES) throw RangeError('GEO1 raster work limit');
    // Normalize winding once. Every edge includes centers exactly on it.
    jobs.push({ a, b: det > 0 ? b : c, c: det > 0 ? c : b, area: Math.abs(det),
      x0, y0, x1, y1, color, tex, flags });
  }
}

function draw({ w, b: pixels }, depth, { a, b, c, area, x0, x1, y0, y1, color, tex, flags }) {
  const dx = b.x-a.x, dy = b.y-a.y, ex = c.x-a.x, ey = c.y-a.y;
  const sx = 16*x0 + 8 - a.x;
  let fragments = 0;
  for (let y = y0; y < y1; y++) {
    const sy = 16*y + 8 - a.y;
    let j = sx*ey - sy*ex, k = sy*dx - sx*dy;
    for (let pos = y*w + x0, end = y*w + x1; pos < end; pos++, j += 16*ey, k -= 16*dy) {
      const i = area - j - k;
      if (i < 0 || j < 0 || k < 0) continue;
      const z = Math.round((i*a.z + j*b.z + k*c.z) / area);
      // Invert depth so zero-filled storage represents the far sentinel.
      if (z < 0 || z > 65535 || ((flags & 1) && 65536 - z <= depth[pos])) continue;
      if (tex) {
        const p = i*a.q, q = j*b.q, r = k*c.q, sum = p + q + r;
        let u = Math.floor((p*a.u + q*b.u + r*c.u) / sum);
        let v = Math.floor((p*a.v + q*b.v + r*c.v) / sum);
        if (flags & 4) {
          u = ((u % tex.w) + tex.w) % tex.w;
          v = ((v % tex.h) + tex.h) % tex.h;
        } else {
          u = Math.max(0, Math.min(tex.w-1, u));
          v = Math.max(0, Math.min(tex.h-1, v));
        }
        const t = tex.data[v*tex.w + u];
        if ((flags & 8) && !(t & 32768)) continue;
        color = t & 32767;
      }
      pixels[pos] = color;
      if (flags & 2) depth[pos] = 65536 - z;
      fragments++;
    }
  }
  return fragments;
}

export class Geometry {
  constructor(previous) {
    // Clone the slot tables only. Commands never mutate a retained entry.
    this.objects = previous ? previous.objects.slice() : [];
    this.matrices = previous ? previous.matrices.slice() : [];
    this.textures = previous ? previous.textures.slice() : [];
  }

  run(surface, commands) {
    const { w, h, b } = surface;
    check(w, MAX_PIXELS, 1);
    check(h, MAX_PIXELS, 1);
    if (!(b instanceof Uint16Array) || b.length !== w*h || b.length > MAX_PIXELS)
      throw RangeError('GEO1 surface');
    check(commands.length, 256, 1);
    // Validate the entire edit, including projected cost, before painting.
    const next = new Geometry(this), jobs = [];
    const stats = { triangles: 0, fragments: 0, samples: 0, vertices: 0, draws: 0 };
    let fields = 0, needsDepth = false;
    for (const a of commands) {
      fields += check(a.length, 4100, 2);
      check(fields, MAX_FIELDS);
      const op = a[0], slot = check(a[1], 255);
      if (op === 0 || op === 4) next.objects[slot] = object(a);
      else if (op === 1) next.matrices[slot] = updateMatrix(a, next.matrices[slot]);
      else if (op === 3) next.textures[check(slot, 127)] = texture(a);
      else if (op === 2 || op === 5) {
        if (a.length !== 5) throw RangeError('GEO1 draw length');
        const obj = next.objects[slot], matrix = next.matrices[check(a[2], 255)];
        if (!obj || !matrix) throw Error('GEO1 missing object or matrix');
        const tex = op === 5 ? next.textures[check(a[3], 127)] : null;
        if (op === 5 && (!tex || obj.stride !== 5)) throw Error('GEO1 missing texture or UV');
        const color = op === 2 ? check(a[3], 32767) : 0;
        const flags = check(a[4], op === 2 ? 3 : 15);
        if (flags & 3) needsDepth = true;
        prepare(jobs, stats, surface, obj, matrix, color, tex, flags);
      } else throw RangeError('GEO1 command');
    }
    const depth = needsDepth ? new Uint32Array(b.length) : null;
    for (const job of jobs) stats.fragments += draw(surface, depth, job);
    this.objects = next.objects;
    this.matrices = next.matrices;
    this.textures = next.textures;
    return stats;
  }
}

// Bounded, canonical unsigned varints. Command operands use zigzag.
function operand(r) {
  let v = 0;
  for (let shift = 0; shift <= 28 && r.i < r.b.length; shift += 7) {
    const c = r.b[r.i++];
    if ((shift === 28 && c > 15) || (shift && c === 0)) break;
    v += (c & 127) * 2 ** shift;
    if (c < 128) return v;
  }
  throw RangeError('GEO1 integer');
}

export function readGeo(r, surfaces) {
  const at = check(operand(r), 63), count = check(operand(r), 256, 1);
  if (!surfaces[at] || surfaces[at].b.length > MAX_PIXELS) throw RangeError('GEO1 target');
  let left = MAX_FIELDS;
  const commands = Array.from({ length: count }, () => {
    const length = check(operand(r), Math.min(4100, left), 2);
    left -= length;
    return Array.from({ length }, () => {
      const n = operand(r);
      return n % 2 ? -(n+1)/2 : n/2;
    });
  });
  return { k: 'geo', at, commands };
}

// Host helpers. The caller chooses when to commit the matching Geometry fork.
export function geoMatrix(instance, matrix, previous) {
  if (matrix.length !== 16 || (previous && previous.length !== 16)) throw RangeError('GEO1 matrix length');
  const command = [1, check(instance, 255), 0];
  for (let j = 0; j < 16; j++) {
    const value = check(matrix[j], MAX_MATRIX, -MAX_MATRIX);
    if (previous && previous[j] === value) continue;
    command[2] |= 1 << j;
    command.push(value - (previous ? check(previous[j], MAX_MATRIX, -MAX_MATRIX) : 0));
  }
  return command[2] ? command : null;
}

export function writeGeo(o, { at, commands }) {
  o.u(check(at, 63));
  o.u(check(commands.length, 256, 1));
  let left = MAX_FIELDS;
  for (const a of commands) {
    left -= check(a.length, Math.min(4100, left), 2);
    o.u(a.length);
    for (const value of a) o.v(check(value, 2 * MAX_MATRIX, -2 * MAX_MATRIX));
  }
}
