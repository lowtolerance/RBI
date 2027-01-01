import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, SceneEncoder } from './index.mjs';

const stage = ['zero', 'zero', 'zero', 'tex0', 'zero', 'zero', 'zero', 'one'];
const style = { stages: [stage], fog: null, how: 'solid', cut: null, level: 0, test: true, write: true, flatz: null, zmode: 0, cull: 0, smooth: true, flat: false, lit: false, sphere: 0 };
const P = [1.3, 0, 0, 0, 0, 1.7, 0, 0, 0, 0, -1.01, -1, 0, 0, -20, 0], view = [160, 120, 160, 120, 0.5, 0.5];
const art = id => ({ id, w: 4, h: 4, wx: 'repeat', wy: 'mirror', px: Uint8Array.from({ length: 64 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7 + id * 31) & 255)) });
const square = id => ({ id, n: 4, v: Int32Array.from([-50 - id, -50, 0, 0, 0, -1, 0, 50, -50, 0, 128, 0, -1, 0, 50, 50, 0, 128, 128, -1, 0, -50, 50, 0, 0, 128, -1, 0]), tris: [0, 1, 2, 0, 2, 3] });
const draw = (id, mats) => ({ s: { ...style, tex: [id, null] }, art: [art(id), null], place: [[1, 1, 0, 0], null], prim: 0xffffffff, env: 0, primf: 0, fog: 0, blend: 0, scissor: [0, 0, 320, 240], mesh: square(id), mats, P, view, scale: [1 / 32, 1 / 32], fogz: null, lights: null });
const at = (x, turn = 0) => [Math.cos(turn), 0, Math.sin(turn), 0, 0, 1, 0, 0, -Math.sin(turn), 0, Math.cos(turn), 0, x, 0, -400, 1];
const dot = (x, y) => ({ s: { ...style, stages: [['zero', 'zero', 'zero', 'flat', 'zero', 'zero', 'zero', 'one']], test: false, write: false, tex: [null, null] }, art: [null, null], place: [null, null], prim: 0xffffffff, env: 0, primf: 0, fog: 0, blend: 0, scissor: [0, 0, 320, 240], rect: [x, y, x + 1, y + 1], uv: null });

function pair(options) {
  const encoder = new SceneEncoder(options), scene = new Scene(), held = { texture: new Map(), mesh: new Map() };
  const on = { texture: (i, t) => held.texture.set(i, t), mesh: (i, m) => held.mesh.set(i, m), drop: (kind, i) => assert(held[kind].delete(i), 'dropped something unknown') };
  return { scene, held, encoder, send(draws, gamma = 0) {
    const packet = encoder.frame({ draws, gamma }), frame = scene.next(packet, on);
    assert.deepEqual(scene.nodes.map(m => m && [...m].map(v => v + 0)), encoder.nodes.map(m => m && [...m].map(v => v + 0)), 'both halves hold the same matrices');
    for (const d of frame.draws) if (d.mesh !== undefined) assert(held.mesh.has(d.mesh) && held.texture.has(d.s.tex[0]), 'nothing drawn was dropped');
    return { packet, frame };
  } };
}

test('a moving camera costs a few bytes once the artwork is there', () => {
  const p = pair();
  const many = x => Array.from({ length: 12 }, (_, i) => draw(i, [at(i * 20 + x)]));
  const first = p.send([{ clear: 'depth' }, ...many(0)]);
  assert.equal(first.frame.draws.length, 13);
  for (let f = 1; f < 30; f++) assert(p.send([{ clear: 'depth' }, ...many(f * 3)]).packet.length < 60);
  assert.equal(p.held.mesh.size, 12);
});

test('artwork arrives unchanged', () => {
  const p = pair();
  p.send([draw(3, [at(0)])], 1);
  const t = p.held.texture.get(0), want = art(3);
  assert.deepEqual([t.w, t.h, t.wx, t.wy], [4, 4, 'repeat', 'mirror']);
  assert.deepEqual([...t.px], [...want.px]);
  assert.deepEqual([...p.held.mesh.get(0).v], [...square(3).v]);
});

test('objects can join, leave and turn', () => {
  const p = pair();
  for (let f = 0; f < 60; f++) p.send(Array.from({ length: 8 }, (_, i) => i).filter(i => (i + (f >> 2)) % 3).map(i => draw(i, [at(i * 30, f * 0.05 * i)])));
});

test('unused artwork is retired and can come back', () => {
  const p = pair({ budget: { textures: 4, meshes: 4, styles: 4, eyes: 1 } });
  for (let f = 0; f < 40; f++) { p.send([draw(f % 20, [at(f)]), draw((f + 1) % 20, [at(-f)])]); assert(p.held.texture.size <= 4 && p.held.mesh.size <= 4); }
});

test('a field of dots moves as one', () => {
  const p = pair(), stars = f => Array.from({ length: 200 }, (_, i) => dot((i * 37) % 300 + f, (i * 53) % 230));
  p.send(stars(0));
  const { packet, frame } = p.send(stars(1));
  assert(packet.length < 100);
  const c = frame.draws[0].cloud;
  assert.equal(c.length, 600);
  for (let i = 0; i < 600; i += 3) assert(Math.abs(c[i] - ((i / 3 * 37) % 300 + 1)) < 1.6);
});
