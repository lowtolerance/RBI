// Thick diagonal lines, slices of ellipses and thin curves are only close, so they are left out.
// Sloping lines are drawn whole, because Xvfb itself moves some of their pixels when it has to cut them.
// Sends the same random drawing requests to this server and to Xvfb, and compares the results. node x11/fuzz.mjs [seed] [rounds]
import { spawn } from 'node:child_process';
import { DeskPlayer } from '../desk.mjs';
import { Writer } from './bytes.mjs';
import { Driver, wait } from './drive.mjs';
import { XServer } from './server.mjs';

const first = +(process.argv[2] ?? 1),
  rounds = +(process.argv[3] ?? 60),
  ref = spawn('Xvfb', [':85', '-screen', '0', '320x240x24', '-noreset', '-linebias', '216'], { stdio: 'ignore' });
await wait(900);
for (const k of ['SIGTERM', 'SIGINT']) process.on(k, () => process.exit(1));
process.on('exit', () => ref.kill());
ref.once('exit', code => code && (console.log('Xvfb did not start. Is its display number in use?'), process.exit(1)));
const x = await new XServer({ width: 320, height: 240 }).listen('/tmp/.X11-unix/X86');
x.onerror = e => console.log('!!', e.stack);
let client = new DeskPlayer();
const sides = [await new Driver(85).open(), await new Driver(86).open()],
  send = make => sides.forEach(d => d.s.write(make(d).pad().done())),
  req = (op, data, body) => d => {
    const w = new Writer();
    body(w, d);
    w.pad();
    return new Writer().u8(op, data).u16(w.a.length / 4 + 1).bytes(w.a);
  };
for (const d of sides) {
  const b = await d.ask(new Writer().u8(98, 0).u16(4, 6, 0).text('RENDER').pad());
  d.render = b[9];
}
const WIN = 1, KID = 2, GC = 3, PIX = 4, BIT = 5, TILE = 6, FONT = 7;
const id = (d, n) => d.base + n;
let s = first;
const any = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n,
  pick = a => a[any(a.length)],
  color = () => any(1 << 24);
send(req(1, 24, (w, d) => w.u32(id(d, WIN), d.root).u16(0, 0, 320, 240, 0, 1).u32(0, 2 | 8 | 512, 0xffffff, 0, 1)));
send(req(8, 0, (w, d) => w.u32(id(d, WIN))));
send(req(1, 24, (w, d) => w.u32(id(d, KID), id(d, WIN)).u16(180, 90, 60, 50, 3, 1).u32(0, 2 | 8, 0xccddee, 0x112233)));
send(req(8, 0, (w, d) => w.u32(id(d, KID))));
send(req(53, 24, (w, d) => w.u32(id(d, PIX), d.root).u16(100, 80)));
send(req(53, 1, (w, d) => w.u32(id(d, BIT), d.root).u16(13, 7)));
send(req(53, 24, (w, d) => w.u32(id(d, TILE), d.root).u16(9, 11)));
send(req(45, 0, (w, d) => w.u32(id(d, FONT)).u16(4, 0).text('9x15')));
send(req(55, 0, (w, d) => w.u32(id(d, GC), id(d, WIN), 0x4000, id(d, FONT))));
send(req(55, 0, (w, d) => w.u32(id(d, 9), id(d, WIN), 0)));
send(req(55, 0, (w, d) => w.u32(id(d, 8), id(d, BIT), 12, 1, 0)));
const noise = Array.from({ length: 28 }, () => any(256)),
  tile = Array.from({ length: 99 }, color);
send(req(72, 0, (w, d) => w.u32(id(d, BIT), id(d, 8)).u16(13, 7, 0, 0).u8(0, 1, 0, 0).bytes(noise)));
send(req(72, 2, (w, d) => w.u32(id(d, TILE), id(d, GC)).u16(9, 11, 0, 0).u8(0, 24, 0, 0).u32(...tile)));
send(req(70, 0, (w, d) => w.u32(id(d, PIX), id(d, GC)).u16(0, 0, 100, 80)));
const kinds = {
  points: [64, w => range(8, () => w.u16(any(340) - 10, any(260) - 10))],
  lines: [65, w => range(2 + any(5), () => w.u16(any(100), any(80)))],
  segments: [66, w => range(1 + any(6), () => w.u16(any(100), any(80), any(100), any(80)))],
  straight: [66, w => range(1 + any(6), () => { const x = any(300), y = any(200); any(2) ? w.u16(x, y, x, any(200)) : w.u16(x, y, any(300), y); })],
  outlines: [67, w => range(1 + any(4), () => w.u16(any(320) - 10, any(240) - 10, any(90), any(70)))],
  fills: [70, w => range(1 + any(5), () => w.u16(any(320) - 10, any(240) - 10, any(90), any(70)))],
  ellipses: [71, w => range(1 + any(3), () => w.u16(any(300), any(220), any(60), any(60), 0, 23040))],
  polygon: [69, w => (w.u8(0, 0, 0, 0), range(3 + any(5), () => w.u16(any(340) - 10, any(260) - 10)))],
  text: [74, w => (w.u16(any(300) - 10, any(240)), say(w, true))],
  'image text': [76, w => (w.u16(any(300) - 10, any(240)), say(w, false))],
};
const range = (n, f) => {
  for (let i = 0; i < n; i++) f();
};
const word = () => Array.from({ length: 1 + any(12) }, () => String.fromCharCode(32 + any(95))).join('');
const say = (w, poly) => {
  const t = word();
  if (poly) w.u8(t.length, any(5));
  w.text(t);
  return t;
};
const tally = {};
let worst = 0;
for (let round = 0; round < rounds; round++) {
  const op = pick([...Object.keys(kinds), 'copy', 'plane', 'clear', 'tree']),
    rule = any(3) ? 3 : any(16),
    style = any(3) ? 0 : any(4),
    dashed = any(4) ? 0 : 1 + any(2),
    whole = op === 'lines' || op === 'segments',
    clip = !whole && any(3) === 0,
    where = !whole && any(4) ? WIN : PIX,
    planes = any(6) ? 0xffffffff : color(),
    values = [rule, planes, color(), color(), op === 'straight' || op === 'outlines' ? (dashed ? 0 : any(6)) : 0, dashed, any(4), style, any(2), TILE, BIT, any(9), any(9), any(3) === 0 ? 1 : 0, 0, any(6)];
  send(req(56, 0, (w, d) => w.u32(id(d, GC), 1 | 2 | 4 | 8 | 16 | 32 | 64 | 256 | 512 | 0x400 | 0x800 | 0x1000 | 0x2000 | 0x8000 | 0x10000 | 0x100000).u32(...values.map((v, i) => (i === 9 || i === 10 ? id(d, v) : v)))));
  const cuts = Array.from({ length: clip ? 3 : 1 }, () => (clip ? [any(300), any(200), any(150), any(90)] : [-999, -999, 9999, 9999]));
  // Separate rows, since overlapping clip rectangles are an error.
  send(req(59, 0, (w, d) => (w.u32(id(d, GC)).u16(any(1), 0), cuts.forEach(c => w.u16(...c)))));
  // Drawing over inner windows can cover their borders, and servers may keep or repaint those. Repaint them, so both start level.
  if (op === 'tree') send(req(2, 0, (w, d) => w.u32(id(d, KID), 8, 0x112233)));
  const mark = s;
  let sent;
  send(d => {
    s = mark;
    return (sent = made(d));
  });
  function made(d) {
    if (kinds[op]) {
      const [code, body] = kinds[op];
      let text = 0;
      if (op === 'image text') {
        const w = new Writer().u32(id(d, where), id(d, GC)).u16(any(300) - 10, any(240));
        text = say(w, false).length;
        w.pad();
        return new Writer().u8(code, text).u16(w.a.length / 4 + 1).bytes(w.a);
      }
      return req(code, 0, w => (w.u32(id(d, where), id(d, GC)), body(w)))(d);
    }
    if (op === 'copy') return req(62, 0, w => w.u32(id(d, pick([WIN, PIX])), id(d, where), id(d, GC)).u16(any(90), any(70), any(200), any(150), any(120), any(90)))(d);
    if (op === 'plane') {
      const from = pick([BIT, WIN, PIX]);
      return req(63, 0, w => w.u32(id(d, from), id(d, where), id(d, GC)).u16(any(9), any(5), any(200), any(150), any(60), any(40)).u32(from === BIT ? 1 : 1 << any(24)))(d);
    }
    if (op === 'clear') return req(61, 0, w => w.u32(id(d, pick([WIN, KID]))).u16(any(200), any(150), any(60), any(60)))(d);
    return req(12, 0, w => w.u32(id(d, KID)).u16(1 | 2 | 4 | 8, 0).u32(any(250), any(180), 20 + any(60), 20 + any(60)))(d);
  }
  // Show the pixmap too, so that what it holds is compared.
  if (where === PIX) send(req(62, 0, (w, d) => w.u32(id(d, PIX), id(d, WIN), id(d, 9)).u16(0, 0, 0, 0, 100, 80)));
  const look = async () => [await sides[0].screen(), await sides[1].screen()];
  if (process.env.SHOW) console.error(round, op);
  const [a, b] = await look();
  // Now and then somebody starts watching anew.
  if (round % 40 === 39) client = new DeskPlayer();
  for (const p of round % 40 === 39 ? x.snapshot() : x.frames()) client.frame(p);
  let n = 0,
    far = 0;
  const c = client.desk.at(0).b;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) n++;
    if (b[i] !== c[i]) far++;
  }
  const t = (tally[op] ??= { runs: 0, off: 0, pixels: 0 });
  t.runs++;
  if (n) {
    t.off++;
    t.pixels += n;
    worst++;
    const spots = [...a.keys()].filter(i => a[i] !== b[i]).slice(0, 3).map(i => `${i % 320},${(i / 320) | 0}: ${a[i].toString(16)} not ${b[i].toString(16)}`);
    if (worst < 12) console.log(`round ${round}: ${op}, ${n} pixels; rule ${rule} style ${style} dashes ${dashed} width ${values[4]} cap ${values[6]} planes ${planes.toString(16)} clip ${clip} on ${where}`, spots, process.env.SHOW ? [...new Int16Array(Uint8Array.from(sent.a).buffer)].slice(6).join() : '');
    // Start level again, so one difference is counted once.
    x.screen.emit(['put', 0, 0, 0, 320, 240, a]);
  }
  if (far) console.log(`round ${round}: client is ${far} pixels off`);
}
console.table(tally);
sides.forEach(d => d.close());
x.close();
ref.kill();
process.exit(worst ? 1 : 0);
