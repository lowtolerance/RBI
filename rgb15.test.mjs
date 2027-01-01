// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine, Encoder, Mesh, TINT, encodeRgb15, decodeRgb15, quantize } from './index.mjs';

const surface = (w = 8, h = 8) => new Uint16Array(w * h);
const setup = { size: [8, 8], surfaces: [[8, 8]], rgb15: 1 };
const update = (data, at = 0) => ({ k: 'rgb15', at, data });
const raw = (...edits) => Buffer.from([0, 1, ...edits, 0, 255, 0]);
const packet = (...edits) => new Encoder().frame({ groups: [edits] });

function noise(w, h, seed = 0x43f08) {
  const pixels = surface(w, h);
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[i] = seed & 32767;
  }
  return pixels;
}

function roundTrip(prev, target, w, h) {
  const before = prev.slice(), expected = target.slice();
  const data = encodeRgb15(prev, target, w, h);
  assert.ok(data.length <= 9 + 2 * target.length);
  const buffer = new Uint8Array(data.length + 17);
  buffer.set(data, 11);
  const result = decodeRgb15(prev, buffer.subarray(11, 11 + data.length), w, h);
  assert.deepEqual(result, expected);
  assert.deepEqual(prev, before);
  assert.deepEqual(target, expected);
  assert.notEqual(result.buffer, prev.buffer);
  return data;
}

test('RGB15 validates base, shape and result even for unchanged and literal modes', () => {
  const one = Uint16Array.of(3);
  const copy = roundTrip(one, one, 1, 1);
  assert.equal(copy.length, 9);
  const literal = roundTrip(one, Uint16Array.of(0x7fff), 1, 1);
  assert.equal(literal[0], 1);
  assert.deepEqual([...literal.subarray(9)], [255, 127]);
  for (const data of [copy, literal]) {
    assert.throws(() => decodeRgb15(Uint16Array.of(4), data, 1, 1), /wrong base/);
    data[5] ^= 1;
    assert.throws(() => decodeRgb15(one, data, 1, 1), /result/);
  }
  const data = encodeRgb15(surface(), surface(), 8, 8);
  assert.throws(() => decodeRgb15(surface(), data, 4, 16), /wrong base/);
  assert.throws(() => encodeRgb15(surface(), surface().fill(32768), 8, 8));
  assert.throws(() => encodeRgb15(surface().fill(32768), surface(), 8, 8));
  assert.throws(() => encodeRgb15(surface(), surface(7, 8), 8, 8));
});

test('RGB15 handles thin, noisy, mixed and maximum-size surfaces', () => {
  for (const [w, h] of [[1, 100], [79, 1], [17, 99], [320, 240]]) {
    const prev = noise(w, h);
    roundTrip(prev, noise(w, h, 42), w, h);
    roundTrip(prev, Uint16Array.from(prev, (v, i) => i % 3 ? v : v ^ 32767), w, h);
    roundTrip(prev, Uint16Array.from(prev, (_, i) => i & 32767), w, h);
  }
  const big = surface(512, 512);
  roundTrip(big, big.slice().fill(31, 1, 3), 512, 512);
  const huge = surface(513, 512);
  assert.throws(() => encodeRgb15(huge, huge, 513, 512), RangeError);
  const engine = new Engine({ ...setup, surfaces: [[513, 512]] });
  const edit = update(encodeRgb15(surface(), surface(), 8, 8));
  assert.throws(() => engine.frame(packet(edit)), /RGB15 surface/);
});

test('RGB15 translates both axes and repairs residuals while retaining uncovered edges', () => {
  const w = 80, h = 85, prev = noise(w, h);
  for (const [dx, dy] of [[16, -16], [-2, 3], [0, 1], [1, 0]]) {
    const next = prev.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h)
        next[y*w+x] = prev[(y+dy)*w+x+dx];
    }
    const exact = roundTrip(prev, next, w, h);
    assert.equal(exact.length, 11);
    assert.equal(exact[0], 4);
    exact[9] = 17;
    assert.throws(() => decodeRgb15(prev, exact, w, h), /translation/);
    next[32] ^= 42;
    assert.equal(roundTrip(prev, next, w, h)[0], 3);
  }
});

test('RGB15 takes the ordered result of mesh and paint and retains padded pixels', () => {
  const w = 16, h = 16;
  const engine = new Engine({ ...setup, mesh: 1, surfaces: [[8, 8], [w, h]],
    colors: Array.from({ length: 32768 }, (_, i) => i) });
  const writer = new Encoder();
  const commands = [
    [2, 0, 2097151, 0, 0, 0, 0, 0, 1, 0xff0000, 128, 0, 0, 64, 0, 1, 0xff0000, 0, 128, 0, 0, 0, 1, 0xff0000],
    [3, 0, -1, TINT, 0, 255, 0, 0, 0, 3, 0, 0, 0],
  ];
  const base = surface(w, h);
  new Mesh().run({ w, h, b: base }, commands);
  assert.equal(base[0], 31);
  const paint = { k: 'paint', at: 1, copies: [], boxes: [], spans: [[2, 1]], colors: Uint16Array.of(77) };
  base[2] = 77;
  const target = base.slice();
  target[3] = 198;
  target[w*h - 1] = 32767;
  const edit = update(encodeRgb15(base, target, w, h), 1);
  const list = quantize([['mark'], ['sheet', 1, -1, 0, 8, 0, 0, 256, 0, 0, 256, 1, -1, 0, 0, 0]], 1, 8, 8);
  const first = { list, groups: [[{ k: 'mesh', at: 1, commands }, paint], [edit]] };
  const trial = writer.frame(first, false);
  const actual = writer.frame(first);
  assert.deepEqual(trial, actual);
  const { picture } = engine.frame(actual);
  assert.deepEqual([...picture.slice(0, 4)], [...target.slice(0, 4)]);
  assert.deepEqual(engine.surfaces[0].b, surface());
  assert.deepEqual(engine.surfaces[1].b, target);
  const next = target.slice().fill(992, 0, 4);
  engine.frame(writer.frame({ groups: [[update(encodeRgb15(target, next, w, h), 1)]] }));
  assert.deepEqual(engine.surfaces[1].b, next);
});

test('RGB15 refuses missing opt-in, duplicate edits, bad indices and noncanonical lengths', () => {
  const data = encodeRgb15(surface(), surface().fill(12), 8, 8);
  const edit = update(data);
  for (const rgb15 of [undefined, true, 2, '1'])
    assert.throws(() => new Engine({ ...setup, rgb15 }).frame(packet(edit)), /RGB15/);
  const writer = new Encoder();
  assert.throws(() => writer.frame({ groups: [[edit], [edit]] }), /Duplicate/);
  assert.throws(() => packet(update(data, -1)), /RGB15/);
  assert.throws(() => packet(update([1, 2])), /RGB15/);
  const wire = [21, 0, data.length, ...data];
  for (const invalid of [
    raw(...wire, ...wire),
    Buffer.from([0, 2, ...wire, 0, ...wire, 0, 255, 0]),
    raw(21, 1, data.length, ...data),
    raw(21, 128, 0, data.length, ...data),
    raw(21, 0, data.length | 128, 0, ...data),
    raw(21, 0, 255, 255, 255, 255, 255, 2),
    raw(21, 0, 0), raw(21, 0, 99, ...data),
    raw(21, 0, data.length + 1, ...data, 0),
  ]) {
    const engine = new Engine(setup);
    assert.throws(() => engine.frame(invalid));
    assert.deepEqual(engine.surfaces[0].b, surface());
  }
});

test('RGB15 rejects wrong references, truncated streams and corruption before writing pixels', () => {
  const a = noise(8, 8), b = a.slice().fill(22, 4, 29);
  const data = roundTrip(a, b, 8, 8);
  assert.equal(data[0], 2);
  for (let i = 0; i < data.length; i++)
    assert.throws(() => decodeRgb15(a, data.slice(0, i), 8, 8));
  const engine = new Engine(setup);
  assert.throws(() => engine.frame(packet(update(data))), /wrong base/);
  assert.deepEqual(engine.surfaces[0].b, surface());
  for (const i of [0, 1, 5, 9, 10, data.length - 1]) {
    const bad = data.slice();
    bad[i] ^= 128;
    const client = new Engine(setup);
    client.surfaces[0].b.set(a);
    assert.throws(() => client.frame(raw(21, 0, bad.length, ...bad)));
    assert.deepEqual(client.surfaces[0].b, a);
  }
});
