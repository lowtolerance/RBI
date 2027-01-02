import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Player } from './vector.mjs';
import { VectorEncoder } from './vector-encoder.mjs';
import { draw, MODE_NAMES, Surface } from './vector-raster.mjs';

const I = [1, 0, 0, 1, 0, 0],
  base = { mode: 'source-over', cap: 'butt', join: 'miter', align: 'left', base: 'alphabetic', even: false, smooth: true, width: 1, miter: 10, dashAt: 0, dash: [] },
  size = (w = 64, h = 48) => ({ kind: 'size', surface: 1, n: [w, h] }),
  rect = (x, y, w, h, color, more = {}) => ({ kind: 'rect', surface: 1, m: I, at: [x, y], n: [w, h], color, ...more }),
  disc = (x, y, r, color, more = {}) => ({ kind: 'fill', surface: 1, m: I, shape: [['a', x, y, r, r, 0, 0, Math.PI * 2, 0]], color, ...more });
function pair() {
  const e = new VectorEncoder(),
    p = new Player();
  return {
    e,
    p,
    send(calls, more) {
      const packet = e.frame(calls, more);
      p.frame(packet);
      assert.deepEqual(p.rows, e.rows);
      return packet.length;
    },
    at: (x, y, s = 1) => [...p.surfaces.get(s).data.subarray((y * p.surfaces.get(s).w + x) * 4).subarray(0, 4)],
  };
}
// The same calls drawn without any packet between.
function direct(calls, w = 64, h = 48) {
  const s = new Surface(w, h);
  for (const c of calls) {
    const k = [...(c.m ?? I)],
      [x, y] = c.at ?? [0, 0];
    const m = [k[0], k[1], k[2], k[3], k[0] * x + k[2] * y + k[4], k[1] * x + k[3] * y + k[5]];
    if (c.kind !== 'size') draw[c.kind](s, { alpha: 1, ...c, m, paintM: k, style: { ...base, ...c.style } });
  }
  return s;
}
function near(a, b, most, mean) {
  let sum = 0,
    top = 0;
  a.forEach((v, i) => {
    const d = Math.abs(v - b[i]);
    sum += d;
    top = Math.max(top, d);
  });
  assert.ok(top <= most && sum / a.length <= mean, `off by ${top} at most, ${sum / a.length} on average`);
}

test('a shape that moves at a steady pace costs almost nothing', () => {
  const { send, at } = pair(),
    sizes = [];
  for (let i = 0; i < 20; i++) sizes.push(send([size(), rect(0, 0, 64, 48, [0, 0, 40]), disc(10 + i * 1.5, 20 + i, 5, [255, 200, 0])]));
  assert.ok(Math.max(...sizes.slice(3)) <= 16, sizes.join());
  assert.deepEqual(at(38, 39), [255, 200, 0, 255]);
  assert.deepEqual(at(10, 20), [0, 0, 40, 255]);
});

test('pens, paints, clips and blending survive the trip', () => {
  const stops = [[0, [255, 0, 0, 1]], [0.5, [0, 255, 0, 0.5]], [1, [0, 0, 255, 1]]],
    turn = [0.9, 0.3, -0.3, 0.9, 20.25, 4.5],
    clip = { parent: { shape: [['r', 0, 0, 60, 40]], even: false, m: I }, shape: [['a', 30, 24, 22, 22, 0, 0, 7, 0]], even: false, m: I };
  const star = [['m', 20, 2], ['l', 32, 38], ['l', 2, 15], ['l', 38, 15], ['l', 8, 38], ['z']];
  const calls = [
    size(),
    rect(0, 0, 64, 48, undefined, { paint: { kind: 'linear', v: [0, 0, 64, 48], stops } }),
    { kind: 'fill', surface: 1, m: turn, shape: star, paint: { kind: 'radial', v: [20, 20, 2, 22, 21, 24], stops }, style: { even: true }, alpha: 0.8 },
    { kind: 'stroke', surface: 1, m: turn, shape: star, color: [255, 255, 255], style: { width: 2.5, join: 'round', dash: [5, 3], dashAt: 1 } },
    { kind: 'fill', surface: 1, m: I, shape: [['a', 30, 20, 20, 12, 0.4, 0.5, 5, 0], ['z']], paint: { kind: 'conic', v: [30, 20, 1], stops } },
    { kind: 'stroke', surface: 1, m: I, shape: [['m', 2, 44], ['q', 20, 20, 40, 44], ['c', 50, 30, 55, 60, 62, 10]], color: [20, 20, 20], style: { width: 3, cap: 'round' } },
  ];
  for (const clipped of [undefined, clip]) for (const mode of MODE_NAMES) {
    const all = [...calls, disc(30, 24, 15, [90, 160, 220], { alpha: 0.7, style: { mode }, clip: clipped })],
      { send, p } = pair();
    send(all);
    near(p.surfaces.get(1).data, direct(all).data, 24, 0.25);
  }
});

test('a clip stays in force without being sent again', () => {
  const { send, at } = pair(),
    clip = { shape: [['r', 0, 0, 10, 10]], even: false, m: I };
  send([size(), rect(0, 0, 64, 48, [255, 0, 0], { clip })]);
  assert.ok(send([rect(0, 0, 64, 48, [0, 255, 0], { clip })]) < 40);
  assert.deepEqual([at(5, 5), at(20, 5)], [[0, 255, 0, 255], [0, 0, 0, 0]]);
});

test('calls that come and go do not disturb the rest', () => {
  const dots = Array.from({ length: 300 }, (_, i) => ({ x: (i * 37) % 200, y: (i * 91) % 150, vx: (i % 7) - 3, vy: (i % 5) - 2, c: [(i * 50) & 255, i & 255, 90] }));
  const { send, p } = pair();
  let last;
  for (let t = 0; t < 30; t++) {
    dots.forEach(d => ((d.x += d.vx), (d.y += d.vy)));
    if (t > 5) {
      dots.splice((t * 13) % dots.length, 1);
      dots.splice((t * 29) % dots.length, 0, { x: 50, y: 50, vx: 2, vy: 1, c: [1, 2, t] });
    }
    last = send([size(200, 150), ...dots.map(d => disc(d.x, d.y, 3, d.c))]);
  }
  assert.ok(last < 150, 'bytes ' + last);
  near(p.surfaces.get(1).data, direct(dots.map(d => disc(d.x, d.y, 3, d.c)), 200, 150).data, 8, 0.1);
});

test('words stay words, and go when something covers them', () => {
  const { send, p } = pair(),
    say = text => ({ kind: 'text', surface: 1, m: I, at: [20, 20], text, n: [12], color: [255, 255, 255], style: { align: 'center' } });
  send([size(), say('Score 10 ☎')]);
  assert.deepEqual(p.surfaces.get(1).words.map(w => [w.text, w.align, w.size]), [['Score 10 ☎', 'center', 12]]);
  send([rect(0, 0, 64, 48, [0, 0, 0]), say('Score 11')]);
  assert.deepEqual(p.surfaces.get(1).words.map(w => w.text), ['Score 11']);
});

test('raw pixels arrive exactly, whichever way is cheapest', () => {
  const { send, p } = pair(),
    w = 64,
    h = 48,
    put = f => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
      const n = send([size(), { kind: 'put', surface: 1, m: I, n: [0, 0, w, h], from: { slot: 1, w, h, data } }]);
      assert.deepEqual(p.surfaces.get(1).data, data);
      return n;
    };
  put((x, y) => [x ^ y, 0, 99, 255]);
  const recolor = put((x, y) => [(x ^ y) * 3, 7, 99, 255]);
  assert.ok(recolor < 130, 'colors only: ' + recolor);
  assert.ok(put((x, y) => [(x ^ y) * 3, 7, 99, 255]) < 24);
  for (let t = 0; t < 4; t++) put((x, y) => [((x + t) ^ y) * 3, 7, 99, 255]);
  let seed = 1;
  const any = () => (seed = (seed * 48271) % 2147483647) & 255;
  for (let t = 0; t < 3; t++) put(() => [any(), any(), any(), any()]);
});

test('pictures, patterns and surfaces can be drawn from', () => {
  const data = new Uint8ClampedArray(8 * 8 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 31) & 255)),
    from = { key: 'a', w: 8, h: 8, data },
    image = (x, more) => ({ kind: 'image', surface: 1, m: I, at: [x, 4], n: [0, 0, 8, 8, 8, 8], from, style: { smooth: false }, ...more });
  const { send, at, p } = pair();
  send([size(), image(4)]);
  assert.deepEqual(at(4, 4), [...data.subarray(0, 4)]);
  assert.ok(send([size(), image(9)]) < 24);
  assert.deepEqual(at(9, 4), [...data.subarray(0, 4)]);
  send([{ kind: 'size', surface: 2, n: [32, 32] }, { kind: 'copy', surface: 2, m: I, from: { surface: 1 }, n: [9, 4, 8, 8, 16, 16], style: { smooth: false } }, { kind: 'rect', surface: 2, m: I, at: [16, 16], n: [16, 16], paint: { kind: 'pattern', from, repeat: 3 } }], { shown: [1, 2] });
  assert.deepEqual(at(0, 0, 2), [...data.subarray(0, 4)]);
  assert.deepEqual(at(24, 24, 2), [...data.subarray(0, 4)]);
  assert.deepEqual(p.shown, [1, 2]);
  send([], { shown: [1], forget: [2] });
  assert.deepEqual([...p.surfaces.keys()], [1]);
});

test('things out of use are forgotten and can come back', () => {
  const { send, p } = pair();
  send([size(), disc(20, 20, 9, [9, 9, 9])]);
  for (let i = 0; i < 305; i++) send([size(), rect(i % 50, 0, 5, 5, [1, 2, 3])]);
  assert.equal(p.held.shapes.size, 0);
  send([size(), disc(20, 20, 9, [9, 9, 9])]);
  assert.equal(p.held.shapes.size, 1);
});

test('a damaged packet is refused, and so is all that follows', () => {
  const calls = t => [size(), disc(10 + t, 20, 5, [255, 0, 0]), { kind: 'text', surface: 1, m: I, at: [3, 9], text: 'hi', n: [9], color: [9, 9, 9], style: {} }];
  let refused = 0;
  for (let n = 0; n < 400; n++) {
    const e = new VectorEncoder(),
      p = new Player({ limits: { pixels: 1 << 16 } });
    p.frame(e.frame(calls(0)));
    const b = Buffer.from(e.frame(calls(n % 9)));
    b[(n * 7) % b.length] ^= 1 << n % 8;
    try { p.frame(b); } catch {
      refused++;
      assert.throws(() => p.frame(b), /an earlier one failed/);
    }
  }
  assert.ok(refused > 200, 'refused ' + refused);
  const big = new VectorEncoder().frame([size(4096, 4096), { ...size(4096, 4096), surface: 2 }]);
  assert.throws(() => new Player().frame(big), /too many pixels/);
});

test('a surface drawn onto itself copies its words once',() => {
  const { send, p } = pair();
  send([size(), { kind: 'text', surface: 1, m: I, at: [5, 10], text: 'hi', n: [9], color: [9, 9, 9], style: {} }]);
  send([{ kind: 'copy', surface: 1, m: I, at: [0, 20], from: { surface: 1 }, n: [0, 0, 64, 20, 64, 20], style: {} }]);
  assert.deepEqual(p.surfaces.get(1).words.map(w => Math.round(w.y)), [7, 27]);
});
