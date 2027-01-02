import assert from 'node:assert/strict';
import test from 'node:test';
import { Desk, DeskPlayer, DeskReader, DeskStream, DeskWriter, mixed, over, readDesk } from './desk.mjs';
import { Encoder, quantize } from './encoder.mjs';
import { Engine } from './engine.mjs';

const ALL = 0xffffffff;
let seed = 7;
const any = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n;

test('random work arrives exactly, through packets and back', () => {
  const host = new Desk(),
    writer = new DeskWriter(),
    encoder = new Encoder(),
    client = new Engine({ size: [64, 48], desk: true, colors: [0] });
  const start = [['make', 0, 64, 48, 24], ['make', 1, 20, 10, 24], ['make', 2, 9, 5, 1], ['make', 3, 16, 16, 32]];
  for (let i = 0; i < 20; i++) start.push(['letter', i, 1 + any(9), 1 + any(9), null]);
  for (const o of start) if (o[0] === 'letter') o[4] = Uint8Array.from({ length: o[2] * o[3] }, () => (o[1] & 1 ? any(256) : any(2) * 255));
  const rects = () => Array.from({ length: 4 * (1 + any(4)) }, (_, i) => (i % 4 < 2 ? any(70) - 4 : any(30)));
  for (let f = 0; f < 200; f++) {
    const ops = f ? [] : start;
    for (let n = 0; n < 8; n++) {
      const at = any(4),
        rule = any(3) ? 3 : any(16),
        planes = any(5) ? ALL : any(2 ** 31),
        c = (any(2 ** 31) * 2) >>> 0;
      const k = any(7);
      if (k === 0) ops.push(['fill', at, c, rule, planes, rects()]);
      else if (k === 1) ops.push(['copy', at, any(4), any(20) - 10, any(20) - 10, rule, planes, rects()]);
      else if (k === 2) ops.push(['tile', at, any(4), any(20) - 10, any(20), rule, planes, rects()]);
      else if (k === 3) ops.push(['stencil', at, 2, any(9) - 4, any(9), c, any(2) ? null : any(99), rule, planes, rects()]);
      else if (k === 4) {
        const w = 1 + any(5), h = 1 + any(5), many = [1, 2, 9, 999][any(4)];
        ops.push(['put', at === 2 ? 0 : at, any(4), any(4), w, h, Uint32Array.from({ length: w * h }, () => any(many) * 65793)]);
      } else ops.push(['text', at, c, rule, Array.from({ length: 3 * (1 + any(9)) }, (_, i) => (i % 3 ? any(60) - 5 : any(20))), rects()]);
    }
    host.run(ops);
    const packet = encoder.frame({ groups: [[{ k: 'desk', bytes: writer.write(ops) }]], list: quantize([['view', 0, 0, 0, 0], ['view', 3, 5, 6, 1]], 1, 64, 48) });
    client.frame(packet);
    for (const [id, s] of host.surfaces) assert.deepEqual(client.desk.at(id).b, s.b);
  }
});

test('a wallpaper with many colors survives', () => {
  const w = 60, h = 40, d = Uint32Array.from({ length: w * h }, (_, i) => (((i % w) * 4) << 16) | (((i / w) * 6) << 8) | any(8)),
    [, , , , , , back] = readDesk(new DeskReader(), Uint8Array.from(new DeskWriter().write([['put', 0, 0, 0, w, h, d]])))[0];
  assert.deepEqual(back, d);
});

test('mixing rules and tinted edges', () => {
  assert.equal(mixed(6, 0xff00ff, 0xffffff), 0x00ff00);
  assert.equal(mixed(10, 0, 0xf0f0f0f0), 0x0f0f0f0f);
  assert.equal(mixed(3, 5, 9), 5);
  assert.equal(over(0xffffffff, 128, 0xff000000), 0xff808080);
  assert.equal(over(0xff123456, 255, 0xffabcdef), 0xff123456);
});

test('broken packets and oversized requests are refused', () => {
  const bytes = new DeskWriter().write([['make', 0, 8, 8, 24], ['put', 0, 0, 0, 8, 8, Uint32Array.from({ length: 64 }, () => any(9999))]]);
  for (let n = 0; n < bytes.length; n++) assert.throws(() => readDesk(new DeskReader(), Uint8Array.from(bytes.slice(0, n))));
  const desk = new Desk();
  assert.throws(() => desk.run([['make', 0, 32767, 32767, 24]]));
  assert.throws(() => desk.run([['fill', 9, 0, 3, ALL, [0, 0, 1, 1]]]));
});

test('smooth shapes cover what they should, and blends survive the trip', () => {
  const host = new Desk(), stream = new DeskStream(), far = new DeskPlayer(), P = 65536,
    // Half of the first pixel, all of the next two, then a slope.
    shape = [0, P, P / 2, 0, P / 2, P, P * 3, 0, P * 5, P];
  const ops = [
    ['make', 0, 8, 2, 24],
    ['make', 1, 2, 1, 32],
    ['put', 1, 0, 0, 2, 1, Uint32Array.of(0xffff0000, 0x80000080)],
    ['blend', 0, 3, { kind: 'color', color: 0xffffffff }, { kind: 'traps', n: shape }, 0, 0, 8, 1, [0, 0, 8, 2]],
    ['blend', 0, 1, { kind: 'surface', from: 1, repeat: 1, smooth: false, matrix: null, dx: 0, dy: 0 }, null, 4, 1, 4, 1, [0, 0, 8, 2]],
    ['blend', 0, 1, { kind: 'linear', repeat: 2, matrix: null, dx: 0, dy: 0, n: [0, 0, 4 * P, 0], stops: [[0, 65535, 0, 0, 0], [P, 65535, 65535, 65535, 65535]] }, null, 0, 1, 4, 1, [0, 0, 8, 2]],
  ];
  host.run(ops);
  const b = [...host.at(0).b].map(v => v & 255);
  assert.deepEqual(b.slice(0, 3), [120, 255, 255]);
  assert.ok(b[3] > 180 && b[3] < 200 && b[4] > 55 && b[4] < 75, b.join());
  assert.deepEqual(b.slice(8, 12), [32, 96, 159, 223]);
  assert.equal(host.at(0).b[12], 0xff0000);
  assert.equal(host.at(0).b[13], 0x80);
  for (const p of stream.packets(ops, [[0, 0, 0, 0]])) far.frame(p);
  assert.deepEqual(far.desk.at(0).b, host.at(0).b);
  assert.throws(() => host.run([['blend', 0, 3, { kind: 'surface', from: 9, repeat: 0, dx: 0, dy: 0 }, null, 0, 0, 1, 1, [0, 0, 1, 1]]]));
});
