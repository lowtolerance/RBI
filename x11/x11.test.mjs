import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DeskPlayer } from '../desk.mjs';
import { Writer } from './bytes.mjs';
import { Driver } from './drive.mjs';
import { arc, lines } from './geometry.mjs';
import { both, flat, minus, tidy } from './region.mjs';
import { XServer } from './server.mjs';

const req = (op, data, f) => {
  const w = new Writer();
  f(w);
  w.pad();
  return new Writer().u8(op, data).u16(w.a.length / 4 + 1).bytes(w.a).done();
};
/** A server with one connected client and the far end that shows its frames. */
async function start(t) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'rbi-x-')), 'X1'),
    x = await new XServer({ width: 120, height: 90 }).listen(file),
    join = async () => {
      const d = new Driver(1);
      d.path = file;
      await d.open();
      d.do = (...a) => d.s.write(req(...a));
      return d;
    };
  let far = new DeskPlayer();
  x.onerror = e => t.diagnostic(e.stack);
  t.after(() => x.close());
  const show = async d => {
    const near = await d.screen(),
      all = x.frames();
    for (const p of all) far.frame(p);
    assert.deepEqual(far.desk.at(0).b, near);
    assert.deepEqual(far.show().pixels, near);
    // Somebody who comes late sees the same.
    const late = new DeskPlayer();
    for (const p of x.snapshot()) late.frame(p);
    assert.deepEqual(late.show().pixels, near);
    for (const [id, s] of far.desk.surfaces) assert.deepEqual(late.desk.at(id).b, s.b);
    far = late;
    return near;
  };
  return { x, d: await join(), join, show };
}
const window = (d, n, [x, y, w, h], color, parent = d.root) => {
  d.do(1, 24, o => o.u32(d.base + n, parent).u16(x, y, w, h, 0, 1).u32(0, 2, color));
  d.do(8, 0, o => o.u32(d.base + n));
};

test('windows stack, move and uncover each other, and the far end follows', async t => {
  const { d, show } = await start(t);
  window(d, 1, [10, 10, 40, 30], 0xff0000);
  window(d, 2, [30, 20, 40, 30], 0x00ff00);
  let s = await show(d);
  assert.equal(s[25 * 120 + 35], 0x00ff00);
  d.do(12, 0, o => o.u32(d.base + 1).u16(64, 0).u32(0));
  assert.equal((await show(d))[25 * 120 + 35], 0xff0000);
  d.do(12, 0, o => o.u32(d.base + 1).u16(3, 0).u32(60, 50));
  s = await show(d);
  assert.equal(s[25 * 120 + 35], 0x00ff00);
  assert.equal(s[15 * 120 + 15], 0);
  assert.equal(s[55 * 120 + 65], 0xff0000);
  d.do(4, 0, o => o.u32(d.base + 1));
  assert.equal((await show(d))[55 * 120 + 65], 0);
});

test('moving a window sends a copy, not its pixels', async t => {
  const { x, d, show } = await start(t);
  window(d, 1, [5, 5, 60, 40], 0x445566);
  d.do(55, 0, o => o.u32(d.base + 9, d.base + 1, 0));
  const noise = Array.from({ length: 2400 }, (_, i) => (i * 2654435761) >>> 8);
  d.do(72, 2, o => o.u32(d.base + 1, d.base + 9).u16(60, 40, 0, 0).u8(0, 24, 0, 0).u32(...noise));
  await show(d);
  d.do(12, 0, o => o.u32(d.base + 1).u16(3, 0).u32(40, 30));
  const near = await d.screen(),
    [p] = x.frames();
  assert.ok(p.length < 60, `${p.length} bytes`);
  assert.equal(near[30 * 120 + 40], noise[0] & 0xffffff);
});

test('odd requests get an error and the server carries on', async t => {
  const { x, d, show } = await start(t);
  window(d, 1, [0, 0, 50, 50], 0xffffff);
  d.do(55, 0, o => o.u32(d.base + 9, d.base + 1, 0));
  d.do(71, 0, o => o.u32(d.base + 1, d.base + 9).u16(5, 5, 0, 20, 0, 23040, 5, 5, 20, 0, 0, 23040)); // no width, no height
  d.do(61, 0, o => o.u32(12345678).u16(0, 0, 0, 0));
  d.do(72, 2, o => o.u32(d.base + 1, d.base + 9).u16(60000, 60000, 0, 0).u8(0, 24, 0, 0).u32(1));
  d.do(8, 0, () => {});
  d.do(125, 0, () => {});
  d.do(53, 24, o => o.u32(d.base + 7, d.root).u16(60000, 60000));
  assert.equal((await show(d))[0], 0xffffff);
  assert.equal(x.refused.length, 5);
});

test('a client that leaves takes its windows with it, unless it asked for them to stay', async t => {
  const { x, d, join, show } = await start(t);
  const a = await join(),
    b = await join();
  window(a, 1, [0, 0, 20, 20], 0x111111);
  b.do(112, 1, () => {});
  window(b, 1, [30, 0, 20, 20], 0x222222);
  await a.screen();
  await b.screen();
  a.close();
  b.close();
  while (x.clients.size > 1) await new Promise(r => setTimeout(r, 5));
  const s = await show(d),
    c = await join();
  assert.equal(s[0], 0);
  assert.equal(s[30], 0x222222);
  assert.notEqual(c.base, b.base);
});

test('clients that connect at the same moment get numbers of their own', async t => {
  const { x, join } = await start(t),
    all = await Promise.all([join(), join(), join(), join()]);
  assert.equal(new Set([...x.clients].map(c => c.base)).size, 5);
  assert.equal(new Set(all.map(d => d.base)).size, 4);
});

test('regions and lines', () => {
  const a = [[0, 0, 10, 10]];
  assert.deepEqual(tidy([...minus(a, [[3, 3, 6, 6]]), [3, 3, 6, 6]]), a);
  assert.deepEqual(both(a, [[5, 5, 20, 20]]), [[5, 5, 10, 10]]);
  assert.deepEqual(flat(a), [0, 0, 10, 10]);
  assert.deepEqual(lines([[50, 50], [52, 51]], {})[0][0], [[50, 50, 51, 51], [51, 51, 53, 52]]);
  assert.deepEqual(arc([0, 0, 0, 9, 0, 23040], 0, true), []);
});
