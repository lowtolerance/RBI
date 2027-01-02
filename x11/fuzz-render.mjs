// Random RENDER requests, sent to this server and to Xvfb and compared: node x11/fuzz-render.mjs [seed] [rounds]
import { spawn } from 'node:child_process';
import { DeskPlayer } from '../desk.mjs';
import { Writer } from './bytes.mjs';
import { Driver, wait } from './drive.mjs';
import { XServer } from './server.mjs';

const first = +(process.argv[2] ?? 1),
  rounds = +(process.argv[3] ?? 400),
  ref = spawn('Xvfb', [':75', '-screen', '0', '200x150x24', '-noreset'], { stdio: 'ignore' });
for (const k of ['SIGTERM', 'SIGINT']) process.on(k, () => process.exit(1));
process.on('exit', () => ref.kill());
await wait(900);
const x = await new XServer({ width: 200, height: 150 }).listen('/tmp/.X11-unix/X76');
x.onerror = e => console.log('!!', e.stack);
let client = new DeskPlayer();
const sides = [await new Driver(75).open(), await new Driver(76).open()];
const req = (op, data, f) => d => {
    const w = new Writer();
    f(w, n => d.base + n, d);
    w.pad();
    return new Writer().u8(op, data).u16(w.a.length / 4 + 1).bytes(w.a).done();
  },
  send = (op, data, f) => sides.forEach(d => d.s.write(req(op, data, f)(d)));
let most = 0;
for (const d of sides) {
  d.render = (await d.ask(new Writer().u8(98, 0).u16(4, 6, 0).text('RENDER').pad()))[9];
  const b = await d.ask(new Writer().u8(d.render, 1).u16(1)),
    n = b.readUInt32LE(8);
  d.formats = {};
  for (let i = 0; i < n; i++) {
    const o = 32 + i * 28,
      depth = b[o + 5],
      [rs, rm, , , bs, , as, am] = Array.from({ length: 8 }, (_, k) => b.readUInt16LE(o + 8 + k * 2));
    if (b[o + 4] === 1 && ((depth === 32 && rs === 16 && am === 255 && as === 24) || (depth === 24 && rs === 16 && !am) || ([1, 4, 8].includes(depth) && !rm && am && !bs))) d.formats[depth] ??= b.readUInt32LE(o);
  }
}
const render = (minor, f) => sides.forEach(d => d.s.write(req(d.render, minor, f)(d)));
let s = first;
const any = n => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) % n,
  pick = a => a[any(a.length)],
  repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i)),
  fixed = (a, b) => a * 65536 + any((b - a) * 65536);
const W = 90, H = 70,
  MAPS = [[10, 24, W, H], [11, 32, W, H], [12, 8, W, H], [13, 32, 17, 13], [14, 8, 11, 9], [15, 24, 16, 16], [16, 1, 20, 12], [17, 32, 1, 1]];
send(55, 0, (w, id, d) => w.u32(id(1), d.root, 0x10000, 0));
for (const [n, depth, a, b] of MAPS) {
  send(53, depth, (w, id, d) => w.u32(id(n), d.root).u16(a, b));
  send(55, 0, (w, id) => w.u32(id(n + 20), id(n), 0));
  const line = depth === 1 ? 4 : depth === 8 ? (a + 3) & ~3 : a * 4,
    data = repeat(line * b, () => any(256));
  // Colors must not be brighter than they are solid.
  if (depth === 32) for (let i = 0; i < data.length; i += 4) { data[i + 3] = pick([0, 255, 255, any(256)]); for (let k = 0; k < 3; k++) data[i + k] = Math.floor((data[i + k] * data[i + 3]) / 255); }
  if (depth === 24) for (let i = 3; i < data.length; i += 4) data[i] = 0;
  send(72, 2, (w, id) => w.u32(id(n), id(n + 20)).u16(a, b, 0, 0).u8(0, depth, 0, 0).bytes(data));
  render(4, (w, id, d) => w.u32(id(n + 40), id(n), d.formats[depth], 0));
}
render(17, (w, id, d) => w.u32(id(70), d.formats[8]));
const letters = repeat(12, () => ({ w: 1 + any(9), h: 1 + any(9), x: any(3) - 1, y: any(9), dx: any(9) }));
letters.forEach((g, i) => { const data = repeat(((g.w + 3) & ~3) * g.h, () => pick([0, 255, any(256)])); render(20, (w, id) => w.u32(id(70), 1, i).u16(g.w, g.h, g.x, g.y, g.dx, 0).bytes(data)); });
const TARGETS = [10, 11, 12], RULES = [0, 1, 3, 3, 3, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13],
  tally = {};
// A picture painted on itself has no agreed result, so a target is never its own source.
let target = 0;
let next = 100, exact = true;
const drop = [];
/** A source picture's number, made for the occasion. */
function paint(cover = false) {
  const k = pick(cover ? ['pix', 'pix', 'solid', 'scaled'] : ['pix', 'solid', 'solid', 'linear', 'scaled', 'radial']),
    n = next++;
  tally.now += ' ' + k;
  const rep = any(4);
  if (k === 'solid') { const a = pick([65535, any(65536)]), c = repeat(3, () => Math.floor((any(65536) * a) / 65535)); render(33, (w, id) => w.u32(id(n)).u16(...c, a)); }
  else if (k === 'linear' || k === 'radial') {
    const g = k === 'linear' ? repeat(4, () => fixed(-20, 100)) : [fixed(0, 90), fixed(0, 70), fixed(0, 90), fixed(0, 70), fixed(0, 20), fixed(20, 60)],
      count = 1 + any(4), at = repeat(count, () => any(65537)).sort((a, b) => a - b), c = repeat(count * 4, () => any(65536));
    render(k === 'linear' ? 34 : 35, (w, id) => w.u32(id(n), ...g, count, ...at).u16(...c));
    render(5, (w, id) => w.u32(id(n), 1, rep));
    exact = false;
  } else { const from = pick(cover ? [12, 14, 16, 11, 13].filter(m => m !== target) : [10, 11, 13, 15, 17, 12].filter(m => m !== target)), depth = MAPS.find(m => m[0] === from)[1]; render(4, (w, id, d) => w.u32(id(n), id(from), d.formats[depth], 1, rep)); tally.now += from + 'r' + rep; }
  if (k === 'scaled') {
    const m = any(3) ? [fixed(-3, 3) || 1, 0, fixed(-20, 20), 0, fixed(-3, 3) || 1, fixed(-20, 20)] : [fixed(-2, 2), fixed(-2, 2), fixed(-20, 20), fixed(-2, 2), fixed(-2, 2), fixed(-20, 20)],
      name = pick(['nearest', 'bilinear', 'good']);
    render(28, (w, id) => w.u32(id(n), ...m, 0, 0, 65536));
    render(30, (w, id) => w.u32(id(n)).u16(name.length, 0).text(name));
    tally.now += name;
  }
  drop.push(n);
  return n;
}
let bad = 0;
const table = {};
for (let round = 0; round < rounds; round++) {
  const op = pick(['composite', 'composite', 'traps', 'traps', 'traps', 'letters', 'fill', 'triangles']),
    to = pick(TARGETS), rule = pick(RULES);
  tally.now = `${op} rule ${rule} to ${to}`;
  exact = true;
  target = to;
  const clip = any(3) === 0 ? [[any(60), any(20), any(60), any(30)], [any(60), 40 + any(20), any(60), any(30)]] : [[0, 0, 999, 999]];
  render(6, (w, id) => { w.u32(id(to + 40)).u16(0, 0); clip.forEach(c => w.u16(...c)); });
  if (op === 'composite') { const a = paint(), b = any(2) ? paint(true) : 0, v = [any(30) - 9, any(30) - 9, any(30) - 9, any(30) - 9, any(80) - 9, any(60) - 9, 1 + any(70), 1 + any(60)]; render(8, (w, id) => w.u8(rule, 0, 0, 0).u32(id(a), b ? id(b) : 0, id(to + 40)).u16(...v)); }
  else if (op === 'traps' || op === 'triangles') {
    const a = paint(), f = pick([8, 8, 8, 1, 0]), at = [any(20), any(20)];
    tally.now += ' f' + f;
    const n = op === 'traps' ? repeat(1 + any(5), () => { const t = fixed(-5, 60), b = t + any(40 * 65536), e = () => [fixed(-10, 95), pick([t, fixed(-20, 80)]), fixed(-10, 95), pick([b, fixed(-20, 80)])]; return [t, b, ...e(), ...e()]; }).flat() : repeat(3 * (1 + any(3)), () => [fixed(-10, 95), fixed(-10, 75)]).flat();
    render(op === 'traps' ? 10 : 11, (w, id, d) => w.u8(rule, 0, 0, 0).u32(id(a), id(to + 40), f ? d.formats[f] : 0).u16(...at).u32(...n));
  } else if (op === 'letters') { const a = paint(), f = any(2), n = repeat(1 + any(8), () => any(12)), v = [any(20), any(20), any(70), any(60)]; tally.now += ' f' + f; render(23, (w, id, d) => w.u8(rule, 0, 0, 0).u32(id(a), id(to + 40), f ? d.formats[8] : 0, id(70)).u16(v[0], v[1]).u8(n.length, 0, 0, 0).u16(v[2], v[3]).bytes(n).pad()); }
  else { const a = pick([65535, any(65536)]), c = [...repeat(3, () => Math.floor((any(65536) * a) / 65535)), a], r = repeat(1 + any(3), () => [any(80) - 9, any(60) - 9, any(60), any(50)]); render(26, (w, id) => { w.u8(rule, 0, 0, 0).u32(id(to + 40)).u16(...c); r.forEach(q => w.u16(...q)); }); }
  // Show all three targets, the pale one and its strength next to each other.
  render(6, (w, id) => w.u32(id(to + 40)).u16(0, 0, 0, 0, 999, 999));
  for (const [n, X, Y] of [[10, 0, 0], [11, 100, 0]]) for (const plane of [0]) send(62, 0, (w, id, d) => (MAPS.find(m => m[0] === n)[1] === 24 ? w.u32(id(n), d.root, id(1)).u16(0, 0, X, Y, W, H) : w.u32(id(n), id(n), id(n + 20)).u16(0, 0, 0, 0, 1, 1)));
  const grab = async n => Promise.all(sides.map(async d => { const m = MAPS.find(q => q[0] === n), b = await d.ask(new Writer().u8(73, 2).u16(5).u32(d.base + n).u16(0, 0, m[2], m[3]).u32(0xffffffff)); return b.subarray(32); })),
    [a, b] = await grab(to);
  for (const n of drop.splice(0)) render(7, (w, id) => w.u32(id(n)));
  for (const p of x.frames()) client.frame(p);
  let off = 0, far = 0, worst = 0;
  const step = to === 12 ? 1 : 4, wide = to === 12 ? 92 : W;
  for (let i = 0; i < a.length; i += step) { if (to === 12 && (i % wide) >= W) continue; let v = 0; for (let k = 0; k < (to === 10 ? 3 : step); k++) v = Math.max(v, Math.abs(a[i + k] - b[i + k])); if (v) off++; if (v > 1) far++; worst = Math.max(worst, v); }
  const near = x.objects.get(sides[1].base + to).surface;
  if (Buffer.compare(Buffer.from(client.desk.at(near).b.buffer), Buffer.from(x.screen.desk.at(near).b.buffer))) console.log(`round ${round}: the player differs`);
  const t = (table[op + (exact ? '' : ' with gradients')] ??= { rounds: 0, off: 0, 'off by more than 1': 0, pixels: 0 });
  t.rounds++;
  if (off) {
    t.off++;
    t.pixels += off;
    if (far) { t['off by more than 1']++; if (bad++ < 14) console.log(`round ${round}: ${tally.now}: ${far} pixels, by up to ${worst}`); }
    // Start level again.
    const pixels = Uint32Array.from({ length: W * H }, (_, i) => (to === 12 ? a[Math.floor(i / W) * 92 + (i % W)] : a.readUInt32LE(i * 4) & (to === 10 ? 0xffffff : 0xffffffff)) >>> 0);
    x.screen.emit(['put', near, 0, 0, W, H, pixels]);
  }
}
console.table(table);
if (x.refused) console.log([...new Set(x.refused)].slice(0, 9));
sides.forEach(d => d.close());
x.close();
process.exit(bad ? 1 : 0);
