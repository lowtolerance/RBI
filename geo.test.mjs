// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Geometry, GEO_UNIT, geoMatrix, Engine, Encoder, encodeRgb15, quantize } from './index.mjs';

const surface = (w = 8, h = 8) => ({ w, h, b: new Uint16Array(w * h) });
const setup = { size: [8, 8], surfaces: [[8, 8]], geo: 1 };
const edit = commands => ({ k: 'geo', at: 0, commands });
const flat = (color, instance = 0, flags = 0) => [2, 0, instance, color, flags];
const square = [0, 0, 4, 2, 0,0,0, 4,0,0, 4,4,0, 0,4,0, 0,1,2, 3,2,0];
const triangle = (size, z = 0) => [0, 0, 3, 1, 0,0,z, size,0,z, 0,size,z, 0,1,2];
const move = (x, y, z = 0) => {
  const m = GEO_UNIT.slice();
  m[3] = x * 4096;
  m[7] = y * 4096;
  m[11] = z * 4096;
  return m;
};
const unit = geoMatrix(0, GEO_UNIT);

test('only the selected candidate advances the dictionary and audio state', () => {
  const encoder = new Encoder(), reference = new Encoder();
  const frame = n => ({ groups: [[edit([square, unit, flat(n)])]],
    notes: { total: 100, events: [[1, 4, n]] } });
  const discarded = encoder.prepare(frame(2)), selected = encoder.prepare(frame(5));
  assert.deepEqual(selected.packet, encoder.frame(frame(5), false));
  assert.deepEqual(selected.commit(), reference.frame(frame(5)));
  assert.throws(() => discarded.commit(), /Stale/);
  assert.throws(() => selected.commit(), /Stale/);
  assert.deepEqual(encoder.frame(frame(7)), reference.frame(frame(7)));
});

test('indexed faces share vertices, accept either winding and keep independent instance transforms', () => {
  const gpu = new Geometry(), s = surface();
  const stats = gpu.run(s, [square, unit, geoMatrix(1, move(4, 0)), flat(31), flat(992, 1)]);
  assert.deepEqual(stats, { triangles: 4, vertices: 8, draws: 2, samples: 64, fragments: 40 });
  assert.deepEqual([...s.b.slice(0,8)], [31,31,31,31,992,992,992,992]);
  const fork = new Geometry(gpu);
  assert.equal(geoMatrix(0, GEO_UNIT, fork.matrices[0]), null);
  const delta = geoMatrix(0, move(0, 4), fork.matrices[0]);
  assert.deepEqual(delta, [1, 0, 128, 16384]);
  fork.run(s, [delta, flat(1)]);
  assert.equal(s.b[32], 1);
  assert.equal(gpu.matrices[0][7], 0);
  assert.equal(fork.matrices[0][7], 16384);
  assert.equal(gpu.objects[0], fork.objects[0]);
  gpu.run(s, [flat(2)]);
  assert.equal(s.b[0], 2);
  assert.equal(s.b[32], 1);
});

test('homogeneous divide and reciprocal-W sampling use the same projected triangle', () => {
  const gpu = new Geometry(), s = surface();
  const m = GEO_UNIT.slice();
  m[14] = 4096; // W = z + 1, so (16,0,1) projects to (8,0).
  const uv = [4, 0, 3, 1, 0,0,0,0,0, 16,0,1,64,0, 0,8,0,0,0, 0,1,2];
  const tex = [3, 0, 2, 1, 31, 992];
  const draw = [5, 0, 1, 0, 0];
  gpu.run(s, [uv, tex, geoMatrix(1, m), draw]);
  // At x=4.5 the second vertex has weight 9/16 on screen but 9/23 in UV.
  assert.deepEqual([...s.b.slice(0,8)], [31,31,31,31,31,992,992,992]);
  assert.equal(s.b[15], 0);
  tex[4] = 0;
  uv[4] = 900;
  s.b.fill(0);
  gpu.run(s, [draw]);
  assert.equal(s.b[0], 31);
});

test('texture coverage controls depth writes and wrapping handles negative texels', () => {
  const gpu = new Geometry(), s = surface();
  const uv = [4, 0, 3, 1, 0,0,0,-32,0, 8,0,0,-32,0, 0,8,0,-32,0, 0,1,2];
  const tex = [3, 0, 2, 1, 31, 32768 + 992];
  const far = geoMatrix(1, move(0, 0, 65535));
  gpu.run(s, [unit, far, uv, tex, [5,0,0,0,11], flat(10,1,3)]);
  assert.equal(s.b[0], 10);
  gpu.run(s, [[5,0,0,0,15], flat(1,1,3), flat(2,0,3)]);
  assert.equal(s.b[0], 992);
  gpu.run(s, [flat(3,1,3)]);
  assert.equal(s.b[0], 3);
  gpu.run(s, [[5,0,0,0,0]]);
  assert.equal(s.b[0], 31);
});

test('offscreen, degenerate, near-plane and depth-clipped faces are harmless', () => {
  const gpu = new Geometry(), s = surface();
  const clipped = GEO_UNIT.slice();
  clipped[12] = -4096;
  for (const matrix of [move(64,64), move(0,0,-1), move(0,0,65536), clipped, GEO_UNIT.map(() => 0)]) {
    const stats = gpu.run(s, [triangle(8), geoMatrix(0,matrix,gpu.matrices[0]), flat(1)]);
    assert.equal(stats.fragments, 0);
  }
  const huge = GEO_UNIT.slice();
  huge[0] = 0x3fffffff;
  huge[15] = 1;
  assert.equal(gpu.run(s, [geoMatrix(0,huge,gpu.matrices[0]), flat(3)]).samples, 0);
  assert.equal(gpu.run(s, [triangle(0), geoMatrix(0,GEO_UNIT,gpu.matrices[0]), flat(4)]).samples, 0);
  assert.equal(gpu.run(s, [square, geoMatrix(0,move(-2,-2),gpu.matrices[0]), flat(5)]).samples, 8);
  assert.equal(s.b.filter(Boolean).length, 4);
});

test('edits are atomic on resource, geometry and raster budget failure', () => {
  const gpu = new Geometry(), s = surface(256, 256);
  gpu.run(s, [unit, triangle(128)]);
  assert.equal(gpu.run(s, [flat(1)]).samples, 16384);
  const before = s.b.slice(), old = gpu.objects[0];
  for (const commands of [
    [square, flat(4), triangle(129), flat(2)],
    [square, flat(4), [5,0,0,0,0]],
    [triangle(1), ...Array(256).fill(flat(2))],
    [square, ...Array(129).fill(flat(2))],
    [[0,0,128,1,...Array(384).fill(1),0,1,2], ...Array(17).fill(flat(2))],
    Array(4).fill([3,0,64,64,...Array(4096).fill(0)]),
  ]) {
    assert.throws(() => gpu.run(s, commands), /GEO1/);
    assert.equal(gpu.objects[0], old);
    assert.deepEqual(s.b, before);
  }
});

test('wire preserves trial ordering, extreme deltas, retained objects and exact repairs', () => {
  const gpu = new Geometry(), s = surface(), encoder = new Encoder();
  const engine = new Engine({ ...setup, rgb15: 1, colors: Array.from({length:32768}, (_,i) => i) });
  const list = quantize([['sheet',0,-1,0,8,0,0,256,0,0,256,1,-1,0,0,0]], 1,8,8);
  const m = GEO_UNIT.slice();
  for (const sign of [-1,1,-1]) {
    m[2] = sign * 0x3fffffff; // z = 0, so this exercises the full delta range without moving the object.
    const commands = [!gpu.objects[0] && square, geoMatrix(0, m, gpu.matrices[0]), flat(sign + 8)].filter(Boolean);
    gpu.run(s, commands);
    const target = s.b.slice();
    target[1] = 90;
    target[63] ^= 1;
    const data = encodeRgb15(s.b, target, 8, 8);
    const frame = { list, groups: [[edit(commands), { k: 'rgb15', at: 0, data }]] };
    const trial = encoder.frame(frame, false), packet = encoder.frame(frame);
    assert.deepEqual(packet, trial);
    assert.deepEqual([...engine.frame(packet).picture], [...target]);
    assert.equal(engine.geo.matrices[0][2], m[2]);
    s.b.set(target);
  }
});

test('missing resources, bad fields and invalid indices are refused', () => {
  const s = surface();
  for (const command of [
    [0,0,0,0], [0,256,...square.slice(2)], [0,0,3,1,...Array(9).fill(0),0,1,3],
    [0,0,3,1,32768,...Array(11).fill(0)], [1,0,1,2], [1,0,65535,...Array(16).fill(1 << 30)],
    [1,0,65535,...Array(17).fill(0)], [2,0,0,1,0], [3,0,65,1], [3,0,1,1,65536], [6,0],
  ]) assert.throws(() => new Geometry().run(s, [command]), /GEO1/);
  for (const cmd of [[2,0,0,32768,0], [2,0,0,0,4], [5,0,0,0,0], [1,0,1,0x3fffffff]])
    assert.throws(() => new Geometry().run(s, [unit,square,[3,0,1,1,0],cmd]), /GEO1/);
  assert.throws(() => new Geometry().run(surface(1024,512), [unit]), /GEO1/);
});

test('GEO1 requires opt-in, one edit per packet, canonical lengths and a valid target', () => {
  const e = edit([unit]);
  const packet = new Encoder().frame({groups:[[e]]});
  for (const geo of [undefined, 0, true, 2])
    assert.throws(() => new Engine({...setup, geo}).frame(packet), /GEO1/);
  assert.throws(() => new Encoder().frame({groups:[[e],[e]]}), /GEO1/);
  const raw = (...bytes) => Buffer.from([0,1,...bytes,0,255,0]);
  const one = [22,0,1,2,0,0];
  for (const data of [raw(...one,...one), raw(22,1,1), raw(22,0,0), raw(22,128,0,1),
    raw(22,0,1,0), raw(22,0,1,2,255,255,255,255,16), raw(22,0,1,255,127)])
    assert.throws(() => new Engine(setup).frame(data), /GEO1/);
});
