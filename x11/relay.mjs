// An X desktop inside Relay. Run it in an SSH session: node x11/relay.mjs twm xterm
// It starts an X server, runs the programs on it, and draws them in the terminal you are in. Ctrl+Alt+Backspace ends it.
// With --listen 6020 it waits for Relay on a local port instead, and the desktop stays up between calls.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { setup, frame, end, reply } from '../transport.mjs';
import { KEYS } from './keys.mjs';
import { XServer } from './server.mjs';

const ESC = '\x1b',
  MOST = 2359296; // pixels Relay takes
// Key symbol to the first key that has it, plain and shifted.
const plain = new Map(),
  shifted = new Map();
for (const [k, v] of Object.entries(KEYS)) {
  if (!plain.has(v[0])) plain.set(v[0], +k);
  if (v[1] && v[1] !== v[0] && !shifted.has(v[1])) shifted.set(v[1], +k);
}
const SHIFT = plain.get(0xffe1),
  CTRL = plain.get(0xffe3),
  ALT = plain.get(0xffe9);
// Keys as a terminal numbers them, by what ends the sequence.
const NUMBERED = { 9: 0xff09, 13: 0xff0d, 27: 0xff1b, 127: 0xff08, 57358: 0xffe5, 57441: 0xffe1, 57447: 0xffe2, 57442: 0xffe3, 57448: 0xffe4, 57443: 0xffe9, 57449: 0xffea },
  LETTERED = { A: 0xff52, B: 0xff54, C: 0xff53, D: 0xff51, H: 0xff50, F: 0xff57, P: 0xffbe, Q: 0xffbf, R: 0xffc0, S: 0xffc1 },
  TILDE = { 2: 0xff63, 3: 0xffff, 5: 0xff55, 6: 0xff56, 13: 0xffc0, 15: 0xffc2, 17: 0xffc3, 18: 0xffc4, 19: 0xffc5, 20: 0xffc6, 21: 0xffc7, 23: 0xffc8, 24: 0xffc9 };

/** One viewer of a desktop. write takes text for the terminal. busy says how many bytes it has not passed on yet. */
export class Viewer {
  #text = '';
  #session = 0;
  #seq = 0;
  #state = 'asking'; // asking, measuring, starting, live, over
  #unanswered = 0;
  #held = new Set();
  #sent = 0;
  #looked = 0;
  #timer;
  bytes = 0;
  frames = 0;
  constructor({ write, busy = () => 0, server, done = () => {} }) {
    Object.assign(this, { send: write, busy, server, done });
    this.#write(`${ESC}[>q`);
    this.#timer = setTimeout(() => this.stop('This needs Relay with DESK1, and its TAF Auto profile.'), 4000);
  }
  get live() {
    return this.#state === 'live';
  }
  #write(s) {
    this.bytes += s.length;
    this.send(s);
  }
  #measure() {
    this.#state = 'measuring';
    this.#write(`${ESC}[14t${ESC}[18t`);
  }
  stop(why = '') {
    if (this.#state === 'over') return;
    clearTimeout(this.#timer);
    const began = this.#state !== 'asking';
    this.#state = 'over';
    this.release();
    if (this.#session) this.#write(end(this.#session));
    if (began) this.#write(`${ESC}[<u${ESC}[?1016l${ESC}[?1003l${ESC}[?25h${ESC}[?1049l`);
    if (why) this.#write(why + '\r\n');
    this.done(why);
  }
  /** Let go of everything held down, as when the viewer leaves. */
  release() {
    const x = this.x;
    if (!x) return;
    for (const k of this.#held) x.input.key(k, false);
    this.#held.clear();
    for (let b = 1; b < 4; b++) if (x.input.buttons & (1 << (7 + b))) x.input.button(b, false);
  }

  // ---- Coming in
  take(bytes) {
    this.#text += typeof bytes === 'string' ? bytes : bytes.toString('latin1');
    for (;;) {
      const s = this.#text;
      if (!s || this.#state === 'over') return;
      let n = 1;
      if (s[0] === ESC) {
        const m = /^\x1b(?:\[([<>?]?)([\d;:]*)([@-~])|[P_]([^\x1b]*)\x1b\\)/.exec(s);
        if (m) {
          n = m[0].length;
          m[3] ? this.#sequence(m[1], m[2], m[3]) : this.#answer(m[0]);
        } else if (s.length < 2 || (/^\x1b(\[[<>?]?[\d;:]*|[P_][^\x1b]*\x1b?)$/.test(s) && s.length < 4096)) {
          // The rest is on its way. An Escape key on its own arrives as a full sequence once this has begun.
          return;
        } else n = 2;
      } else this.#letter(s.charCodeAt(0));
      this.#text = s.slice(n);
    }
  }
  #answer(s) {
    if (this.#state === 'asking' && /^\x1bP>\|.* RBI1 .*\bDESK1\b/.test(s)) {
      clearTimeout(this.#timer);
      // A page of its own, every pointer movement in pixels, and keys going down and up.
      this.#write(`${ESC}[?1049h${ESC}[2J${ESC}[?25l${ESC}[?1003h${ESC}[?1016h${ESC}[>11u`);
      this.#measure();
      return;
    }
    const r = reply(s);
    if (r?.session !== this.#session || !r) return;
    if (r.type === 'ready' && this.#state === 'starting') {
      this.#state = 'live';
      this.#unanswered = 0;
      for (const p of this.x.snapshot()) this.#frame(p);
    } else if (r.type === 'reset') this.#measure(); // The window changed, or something was lost.
  }
  #sequence(mark, body, last) {
    const p = body.split(';').map(v => v.split(':').map(Number));
    if (mark === '<' && (last === 'M' || last === 'm')) return this.#mouse(p[0][0], p[1]?.[0], p[2]?.[0], last === 'm');
    if (mark) return;
    if (last === 't' && this.#state === 'measuring') {
      if (p[0][0] === 4) this.#pixels = [p[2][0], p[1][0]];
      if (p[0][0] === 8 && this.#pixels) this.#begin(p[2][0], p[1][0]);
      return;
    }
    if (last === 't') {
      if (this.live && p[0][0] === 4 && (p[2][0] !== this.#pixels[0] || p[1][0] !== this.#pixels[1])) this.#measure();
      return;
    }
    if (last === 'n') {
      if (this.#unanswered) this.#unanswered--;
      return this.pump();
    }
    const symbol = last === 'u' ? (NUMBERED[p[0][0]] ?? p[0][0]) : last === '~' ? TILDE[p[0][0]] : LETTERED[last];
    if (symbol) this.#key(symbol, (p[1]?.[0] || 1) - 1, p[1]?.[1] || 1);
  }
  #pixels;
  #begin(cols, rows) {
    const [w, h] = this.#pixels;
    this.x ??= this.server(w, h);
    const { w: W, h: H } = this.x.screen,
      cell = [w / cols, h / rows],
      fit = Math.min(w / W, h / H),
      c = Math.max(1, Math.min(cols, Math.round((W * fit) / cell[0]))),
      r = Math.max(1, Math.min(rows, Math.round((H * fit) / cell[1])));
    // Cells, since that is how pictures are placed.
    this.at = [(cols - c) >> 1, (rows - r) >> 1, c, r];
    this.cell = cell;
    if (W * H > MOST) return this.stop('That desktop is too large for Relay.');
    this.#session = 1 + Math.floor(Math.random() * 0xfffffffe);
    this.#seq = 0;
    this.#state = 'starting';
    this.#write(setup({ desk: 1, at: this.at }, [], this.#session));
  }
  #mouse(b, px, py, up) {
    const { x } = this;
    if (!x || !this.cell || !(px > 0 && py > 0)) return;
    const [l, t, c, r] = this.at,
      [cw, ch] = this.cell;
    x.input.motion(Math.floor(((px - 0.5 - l * cw) * x.screen.w) / (c * cw)), Math.floor(((py - 0.5 - t * ch) * x.screen.h) / (r * ch)));
    if (b & 64) {
      if (up) return;
      const n = (b & 3) + 4;
      x.input.button(n, true);
      x.input.button(n, false);
    } else if (!(b & 32) && (b & 3) < 3) {
      const n = (b & 3) + 1;
      // A release that got lost must not leave a drag going.
      if (!up && x.input.buttons & (1 << (7 + n))) x.input.button(n, false);
      x.input.button(n, !up);
    }
  }
  #press(k, down) {
    down ? this.#held.add(k) : this.#held.delete(k);
    this.x.input.key(k, down);
  }
  #key(symbol, mods, phase) {
    if (!this.x) return;
    const code = plain.get(symbol) ?? shifted.get(symbol);
    if (!code) return;
    const modifier = symbol >= 0xffe1 && symbol <= 0xffea;
    // The terminal also says which modifiers it sees. Follow it, in case one was pressed or let go elsewhere.
    if (!modifier && phase !== 3)
      for (const [bit, pair] of [[1, [SHIFT, 62]], [2, [ALT, 108]], [4, [CTRL, 105]]]) {
        const on = pair.filter(k => this.#held.has(k));
        if (mods & bit && !on.length) this.#press(pair[0], true);
        if (!(mods & bit)) on.forEach(k => this.#press(k, false));
      }
    if (symbol === 0xff08 && (mods & 6) === 6 && phase === 1) return this.stop('Desktop closed.');
    if (phase === 2) this.#press(code, false);
    this.#press(code, phase !== 3);
  }
  // Text that comes as it is was pasted. Type it.
  #letter(n) {
    if (!this.x) return;
    if (n === 10 || n === 13) n = 0xff0d;
    else if (n === 9) n = 0xff09;
    else if (n < 32 || n > 126) return;
    const k = plain.get(n) ?? shifted.get(n),
      shift = !plain.has(n);
    if (!k) return;
    if (shift) this.#press(SHIFT, true);
    this.#press(k, true);
    this.#press(k, false);
    if (shift) this.#press(SHIFT, false);
  }

  // ---- Going out
  #frame(p) {
    // The question after each picture comes back once Relay has read it. That shows how far behind it is.
    this.#write(frame(p, this.#session, ++this.#seq) + `${ESC}[5n`);
    this.#unanswered++;
    this.frames++;
  }
  /** Send what changed, unless the viewer is behind or it is too soon. Call it often. */
  pump() {
    if (this.#state !== 'live') return;
    // A window can change its size while nothing else happens. Relay drops the picture then, and does not say so.
    if (performance.now() - this.#looked > 1000) {
      this.#looked = performance.now();
      this.#write(`${ESC}[14t`);
    }
    const behind = this.#unanswered > 5 || this.busy() > 65536;
    // Applications that draw faster than the line can carry have to wait for it.
    if (this.x.waiting > 200000 && behind) this.x.pause();
    if (behind || performance.now() - this.#sent < 15) return;
    const all = this.x.frames();
    this.x.resume();
    if (!all.length) return;
    this.#sent = performance.now();
    for (const p of all) this.#frame(p);
  }
}

/** A display number nobody uses. */
export function freeDisplay(from = 20) {
  while (existsSync('/tmp/.X11-unix/X' + from) || existsSync(`/tmp/.X${from}-lock`)) from++;
  return from;
}

async function main() {
  const args = process.argv.slice(2),
    take = name => {
      const i = args.indexOf(name);
      return i < 0 ? null : args.splice(i, 2)[1];
    },
    port = take('--listen'),
    size = /^(\d+)x(\d+)$/.exec(take('--size') ?? ''),
    programs = args.length ? args : ['twm', 'xterm'],
    display = freeDisplay(),
    socket = '/tmp/.X11-unix/X' + display;
  let x,
    viewer,
    kids = [],
    finish;
  const server = (w, h) => {
    if (x) return x;
    if (size) [w, h] = [+size[1], +size[2]];
    // A window can have more pixels than Relay takes in one picture.
    const k = Math.min(1, Math.sqrt(MOST / (w * h)));
    x = new XServer({ width: Math.floor(w * k), height: Math.floor(h * k) });
    x.listen(socket).then(
      () => {
        kids = programs.map(p => spawn('sh', ['-c', p], { stdio: 'ignore', detached: true, env: { ...process.env, DISPLAY: ':' + display } }));
        kids.forEach(k => k.on('exit', () => kids.every(q => q.exitCode !== null || q.signalCode) && finish('The programs have ended.')));
      },
      e => finish('Could not start the X server: ' + e.message),
    );
    return x;
  };
  const quit = () => {
    for (const k of kids) try { process.kill(-k.pid); } catch {}
    x?.close();
    setTimeout(() => process.exit(), 50);
  };
  for (const s of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(s, () => finish());
  setInterval(() => viewer?.pump(), 8);
  if (port) {
    finish = why => {
      viewer?.stop(why);
      quit();
    };
    net
      .createServer(c => {
        // The newest caller gets the desktop.
        viewer?.stop('Somebody else opened this desktop.');
        c.setNoDelay();
        const mine = (viewer = new Viewer({ write: s => c.writable && c.write(s, 'latin1'), busy: () => c.writableLength, server, done: () => c.end() }));
        if (x) mine.x = x;
        c.on('data', d => mine.take(d));
        c.on('error', () => c.destroy());
        c.on('close', () => {
          mine.release();
          if (viewer === mine) {
            viewer = null;
            x?.resume();
          }
        });
      })
      .listen(+port, '127.0.0.1', () => console.log(`Call 127.0.0.1 port ${port} from Relay: Raw TCP, TAF Auto.`));
    return;
  }
  if (!process.stdin.isTTY) {
    console.error('Run this in an SSH session in Relay, or add --listen and a port.');
    process.exit(1);
  }
  process.stdin.setRawMode(true);
  finish = why => viewer.stop(why);
  viewer = new Viewer({
    write: s => process.stdout.write(s, 'latin1'),
    busy: () => process.stdout.writableLength,
    server,
    done: () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      quit();
    },
  });
  process.stdin.on('data', d => viewer.take(d));
}
if (import.meta.main ?? process.argv[1]?.endsWith('relay.mjs')) await main();
