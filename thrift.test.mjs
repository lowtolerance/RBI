import test from 'node:test';
import assert from 'node:assert/strict';
import { Desk, DeskPlayer, DeskStream } from './desk.mjs';
import { DeskLog } from './thrift.mjs';

const ALL = 0xffffffff,
  VIEW = [[0, 0, 0, 0]];
const setup = () => {
  const desk = new Desk(),
    log = new DeskLog(desk, 2),
    stream = new DeskStream(),
    far = new DeskPlayer();
  const send = () => {
    let n = 0;
    for (const p of log.packets(stream, VIEW, null)) {
      n += p.length;
      far.frame(p);
    }
    assert.deepEqual([...far.desk.surfaces.keys()].sort(), [...desk.surfaces.keys()].sort());
    for (const [id, s] of desk.surfaces) assert.ok(Buffer.from(s.b.buffer).equals(Buffer.from(far.desk.at(id).b.buffer)), 'surface ' + id);
    return n;
  };
  return { desk, log, send };
};
let seed = 7;
const any = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const noise = (w, h) => Uint32Array.from({ length: w * h }, () => any(1 << 24));

test('a large redraw that changes little is sent as the little it changes', () => {
  const { log, send } = setup();
  log.add(['make', 0, 300, 200, 24]);
  const draw = mark => {
    log.add(['make', 5, 300, 200, 24]);
    for (let i = 0; i < 150; i++) log.add(['fill', 5, (i * 99991) & 0xffffff, 3, ALL, [(i * 37) % 280, (i * 53) % 190, 20, 9]]);
    log.add(['fill', 5, mark, 3, ALL, [100, 100, 6, 6]]);
    log.add(['copy', 0, 5, 0, 0, 3, ALL, [0, 0, 300, 200]]);
    log.add(['drop', 5]);
  };
  draw(1);
  assert.ok(send() > 300);
  draw(0xff0000);
  const little = send();
  assert.ok(little < 60, String(little));
  draw(0xff0000);
  const nothing = send();
  assert.ok(nothing < 60, String(nothing));
});

test('uploads that only scroll are sent as movement, by way of a hidden picture too', () => {
  const { log, send } = setup(),
    W = 320,
    page = noise(W, 400);
  log.add(['make', 0, W, 200, 24]);
  log.add(['make', 9, W, 200, 24]);
  const show = y => {
    for (let j = 0; j < 200; j += 100) {
      log.add(['put', 9, 0, j, W, 100, page.slice((y + j) * W, (y + j + 100) * W)]);
      log.add(['copy', 0, 9, 0, 0, 3, ALL, [0, j, W, 100]]);
    }
  };
  show(0);
  const whole = send();
  show(8);
  const moved = send();
  assert.ok(moved < whole / 10, `${moved} of ${whole}`);
});

test('any mixture of drawing arrives exactly', () => {
  const { desk, log, send } = setup();
  log.add(['make', 0, 120, 90, 24]);
  log.add(['letter', 1, 5, 7, Uint8Array.from({ length: 35 }, () => any(256))]);
  for (let frame = 0; frame < 250; frame++) {
    for (let k = any(14); k >= 0; k--) {
      const ids = [...desk.surfaces.keys()],
        at = ids[any(ids.length)],
        from = ids[any(ids.length)],
        s = desk.at(at),
        box = () => [any(s.w), any(s.h), 1 + any(60), 1 + any(50)],
        kind = any(10);
      if (kind === 0) log.add(['make', 3 + any(4), 20 + any(90), 20 + any(60), [24, 32][any(2)]]);
      else if (kind === 1 && at) log.add(['drop', at]);
      else if (kind < 4) log.add(['fill', at, any(1 << 24), any(4) ? 3 : 6, ALL, [...box(), ...box()]]);
      else if (kind < 7) log.add(['copy', at, from, any(40) - 20, any(40) - 20, any(5) ? 3 : 6, ALL, box()]);
      else if (kind === 7) log.add(['tile', at, from, any(9), any(9), 3, ALL, box()]);
      else if (kind === 8) log.add(['text', at, 0xff000000 + any(1 << 24), 3, [1, any(90), any(70), 1, any(90), any(70)], box()]);
      else {
        const w = 1 + any(Math.min(s.w, 40)),
          h = 1 + any(Math.min(s.h, 30));
        log.add(['put', at, any(s.w - w + 1), any(s.h - h + 1), w, h, any(2) ? noise(w, h) : new Uint32Array(w * h).fill(any(1 << 24))]);
      }
    }
    send();
  }
});
