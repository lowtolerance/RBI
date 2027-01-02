import assert from 'node:assert/strict';
import test from 'node:test';
import { Desk, DeskReader, DeskWriter, mixed, over, readDesk } from './desk.mjs';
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
