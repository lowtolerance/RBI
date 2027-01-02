// Runs one session on this server and on a reference X server (Xvfb), with the same keys and pointer moves, and compares every pixel.
// node x11/check.mjs [folder for pictures, or -] [classic, gtk or qt]   Needs Xvfb, twm, xterm, nedit and the X bitmap fonts.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DeskPlayer } from '../desk.mjs';
import { repaint } from '../paint.mjs';
import { Encoder, quantize } from '../encoder.mjs';
import { Driver, wait } from './drive.mjs';
import { XServer } from './server.mjs';

const out = process.argv[2] === '-' ? '' : process.argv[2],
  which = process.argv[3] ?? 'classic',
  home = mkdtempSync(path.join(tmpdir(), 'rbi-x11-')),
  [REF, OURS] = [81, 82];
if (out) mkdirSync(out, { recursive: true });
writeFileSync(
  path.join(home, '.twmrc'),
  `NoGrabServer\nRandomPlacement\nOpaqueMove\nTitleFont "8x13"\nMenuFont "8x13"\nIconFont "8x13"\nButton1 = : root : f.menu "main"\nButton1 = : title : f.move\nButton2 = : title : f.raiselower\nButton3 = : title : f.iconify\nmenu "main" {\n"Programs" f.title\n"One" f.beep\n"Two" f.beep\n"Restart" f.twmrc\n}\n`,
);
writeFileSync(path.join(home, 'text.txt'), Array.from({ length: 300 }, (_, i) => `Line ${i}: ` + 'the quick brown fox jumps over the lazy dog '.slice(i % 9, 20 + ((i * 7) % 24))).join('\n'));
mkdirSync(path.join(home, '.config/gtk-3.0'), { recursive: true });
writeFileSync(path.join(home, '.config/gtk-3.0/settings.ini'), '[Settings]\ngtk-cursor-blink=0\ngtk-enable-animations=0\n');
writeFileSync(path.join(home, 'rc'), 'PS1="\\$ "\ncd\n');
const env = n => ({ PATH: process.env.PATH, HOME: home, DISPLAY: ':' + n, LC_ALL: 'C', TERM: 'xterm', GDK_BACKEND: 'x11', QT_QPA_PLATFORM: 'xcb', QT_CURSOR_FLASH_TIME: '0', GDK_CORE_DEVICE_EVENTS: '1', NO_AT_BRIDGE: '1', GTK_THEME: 'Adwaita', GSETTINGS_BACKEND: 'memory', XDG_RUNTIME_DIR: path.join(home, 'nedit' + n), NEDIT_HOME: path.join(home, 'nedit' + n) });
// Each NEdit keeps its own list of recent files, which shows in its menu.
for (const n of [REF, OURS]) mkdirSync(path.join(home, 'nedit' + n));
const run = (n, cmd) => spawn('sh', ['-c', 'exec ' + cmd], { env: env(n), stdio: 'ignore', cwd: home });
const xterm = (more, where) => `xterm ${more} -geometry ${where} -e bash --rcfile rc`;

const gtk = [
  ['twm', async run => run('twm')],
  ['widget factory', async run => run('gtk3-widget-factory'), 5000],
  ['hover', async (_, d) => d.move(505, 130)],
  ['toggle', async (_, d) => await d.click()],
  ['checkbox', async (_, d) => (d.move(80, 431), await wait(200), await d.click())],
  ['open a list', async (_, d) => (d.move(505, 306), await wait(200), await d.click()), 1500],
  ['close it', async (_, d) => await d.press(0xff1b), 1200],
  ['type in a box', async (_, d) => (d.move(200, 306), await wait(200), await d.click(), await wait(300), await d.type(' hello')), 1200],
  ['slider', async (_, d) => await d.drag(749, 204, 820, 204)],
  ['page 2', async (_, d) => (d.move(728, 79), await wait(200), await d.click()), 2500],
  ['page 3', async (_, d) => (d.move(848, 79), await wait(200), await d.click()), 2500],
  ['mousepad', async run => run('mousepad --disable-server text.txt'), 5000],
  ['mousepad type', async (_, d) => (d.move(300, 300), await wait(200), await d.click(), await wait(300), await d.type('Typed in Mousepad. ')), 1500],
  ['mousepad scroll', async (_, d) => await d.click(5, 8, 60), 1500],
  ['mousepad menu', async (_, d) => await d.press(0xffc7), 1500],
];
const qt = [
  ['twm', async run => run('twm')],
  ['featherpad', async run => run('featherpad --standalone text.txt'), 5000],
  ['type', async (_, d) => (d.move(300, 300), await wait(200), await d.click(), await wait(300), await d.type('Typed in FeatherPad. ')), 1500],
  ['scroll', async (_, d) => await d.click(5, 8, 60), 1500],
  ['select', async (_, d) => await d.drag(150, 250, 400, 380), 1200],
  ['menu', async (_, d) => (d.move(70, 60), await wait(200), await d.click()), 1500],
  ['menu gone', async (_, d) => await d.press(0xff1b), 1200],
  ['drag window', async (_, d) => await d.drag(250, 62, 400, 160), 1500],
];
// The widget factory has a bar that never rests. Wherever it is showing, these rows of it are not compared.
const RESTLESS = which === 'gtk' ? [590, 145, 910, 153] : [0, 0, 0, 0];
const classic = [
  ['twm', async run => run('twm')],
  ['xterm', async run => run(xterm('-fn 9x15', '60x20+40+60'))],
  ['smooth xterm', async run => run(xterm('-fa "DejaVu Sans Mono" -fs 11', '50x14+420+330'))],
  ['type', async (_, d) => (d.move(200, 200), await wait(200), await d.type('echo "Hello from $USER" | tr a-z A-Z\n'))],
  ['scroll', async (_, d) => await d.type('cat text.txt\n')],
  ['type smooth', async (_, d) => (d.move(600, 500), await wait(200), await d.type('head -40 text.txt\n'))],
  ['select', async (_, d) => await d.drag(440, 380, 650, 470)],
  ['raise', async (_, d) => (d.move(200, 72), await wait(100), await d.click(2))],
  ['drag window', async (_, d) => await d.drag(200, 72, 380, 250)],
  ['root menu', async (_, d) => (d.move(30, 700), await wait(100), d.down(1), await wait(300), d.move(40, 722))],
  ['menu gone', async (_, d) => (d.move(600, 740), await wait(100), d.up(1))],
  ['nedit', async run => run('nedit -geometry 70x24+120+40 text.txt'), 2500],
  ['nedit type', async (_, d) => (d.move(300, 200), await d.click(), await wait(600), await d.type('Typed into NEdit. '))],
  ['nedit wheel', async (_, d) => await d.click(5, 8, 60)],
  ['nedit menu', async (_, d) => (d.move(140, 75), await wait(100), await d.click())],
  ['nedit second menu', async (_, d) => (d.move(180, 75), await wait(100), await d.press(0xff1b), await wait(200), await d.click())],
  ['nedit close menu', async (_, d) => await d.press(0xff1b)],
  ['iconify', async (_, d) => (d.move(400, 50), await wait(100), await d.click(3))],
];

const steps = { gtk, qt }[which] ?? classic;
const ref = spawn('Xvfb', [':' + REF, '-screen', '0', '1024x768x24', '-noreset', '-linebias', '216', '-extension', 'MIT-SHM', '-extension', 'XKEYBOARD', '-extension', 'SHAPE', '-extension', 'XInputExtension'], { stdio: 'ignore' });
await wait(1000);
for (const k of ['SIGTERM', 'SIGINT']) process.on(k, () => process.exit(1));
process.on('exit', () => ref.kill());
ref.once('exit', code => code && (console.log('Xvfb did not start. Is its display number in use?'), process.exit(1)));
const x = await new XServer().listen('/tmp/.X11-unix/X' + OURS);
x.onerror = e => console.log('!!', e.stack);
const client = new DeskPlayer(),
  sides = [
    { n: REF, d: await new Driver(REF).open() },
    { n: OURS, d: await new Driver(OURS).open() },
  ];
let bytes = 0,
  frames = 0,
  slowest = 0,
  ours = 0,
  busiest = 0;
const shots = [];
const tick = () => {
  const t = performance.now(),
    all = x.frames();
  busiest = Math.max(busiest, performance.now() - t);
  if (!all.length) return;
  for (const p of all) {
    const u = performance.now();
    client.frame(p);
    slowest = Math.max(slowest, performance.now() - u);
    bytes += p.length;
    frames++;
  }
  shots.push(Uint32Array.from(client.desk.at(0).b));
};
setInterval(tick, 33);
// What the same pictures would cost as screen differences, for comparison.
const old = [{ w: 1024, h: 768, b: new Uint16Array(1024 * 768) }],
  differ = new Encoder({ depth: 4 }),
  low = b => Uint16Array.from(b, v => ((v >> 8) & 0xf800) | ((v >> 5) & 0x7e0) | ((v >> 3) & 31));
const diffCost = async () => {
  let n = 0;
  const { paint } = await import('../paint.mjs');
  for (const s of shots.splice(0)) {
    const want = low(s),
      e = repaint(old, 0, want);
    if (!e) continue;
    paint(old, e);
    n += differ.frame({ groups: [[e]], list: quantize([['sheet', 0, -1, 0, 768, 0, 0, 256, 0, 0, 256, 0, -1, 0, 0, 0]], 1, 1024, 768) }).length;
  }
  return n;
};
const ppm = (name, b) => writeFileSync(path.join(out, name + '.ppm'), Buffer.concat([Buffer.from('P6 1024 768 255\n'), Buffer.from(Uint8Array.from({ length: b.length * 3 }, (_, i) => b[(i / 3) | 0] >> (16 - (i % 3) * 8)))]));
const kids = [];
let bad = 0;
console.log('step'.padEnd(20), 'pixels that differ', ' packets', '  bytes', ' as screen differences');
for (const [name, act, settle = 900] of steps) {
  await Promise.all(sides.map(s => act(c => kids.push(run(s.n, c)), s.d)));
  await wait(settle);
  const [a, b] = [await sides[0].d.screen(), await sides[1].d.screen()];
  // Both halves are compared at one moment, since a text cursor may blink at any time.
  tick();
  const far = client.desk.at(0).b,
    near = x.screen.desk.at(0).b;
  let n = 0,
    wrong = 0;
  for (let i = 0; i < a.length; i++) {
    const X = i % 1024,
      Y = (i / 1024) | 0;
    if (a[i] !== b[i] && !(X >= RESTLESS[0] && X < RESTLESS[2] && Y >= RESTLESS[1] && Y < RESTLESS[3])) n++;
    if (near[i] !== far[i]) wrong++;
  }
  if (out) {
    const k = String(steps.findIndex(s => s[0] === name) + 1).padStart(2, '0') + '-' + name.replaceAll(' ', '-');
    ppm(k + '-reference', a);
    ppm(k + '-ours', b);
  }
  console.log(name.padEnd(20), String(n).padStart(8), wrong ? `CLIENT DIFFERS ${wrong}` : ' client exact', String(frames).padStart(6), String(bytes).padStart(8), String(await diffCost()).padStart(10));
  bad += n + wrong;
  bytes = frames = 0;
}
console.log(`slowest: ${busiest.toFixed(0)} ms to write a frame, ${slowest.toFixed(0)} ms to read one`);
if (x.refused) console.log('refused:', [...new Set(x.refused)].slice(0, 20).join('\n         '));
kids.forEach(k => k.kill());
x.close();
ref.kill();
process.exit(bad ? 1 : 0);
