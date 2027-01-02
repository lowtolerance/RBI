// A tiny X client for checks: it presses keys, moves the pointer and reads the screen. Works on any X server with XTEST.
import net from 'node:net';
import { KEYS } from './keys.mjs';
import { Writer } from './bytes.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
export class Driver {
  #got = Buffer.alloc(0);
  #parts = [];
  #want = [];
  constructor(display) {
    this.path = '/tmp/.X11-unix/X' + String(display).replace(':', '');
  }
  async open() {
    this.s = net.connect(this.path);
    await new Promise((r, f) => this.s.once('connect', r).once('error', f));
    this.s.on('close', () => this.#want.splice(0).forEach(([, done]) => done(Buffer.alloc(32))));
    this.s.on('data', d => {
      this.#parts.push(d);
      this.#read();
    });
    this.s.write(new Writer().u8(0x6c, 0).u16(11, 0, 0, 0, 0).done());
    const b = await new Promise(r => this.#want.push(['hello', r])),
      vendor = b.readUInt16LE(24);
    this.base = b.readUInt32LE(12);
    const at = 40 + ((vendor + 3) & ~3) + b[29] * 8;
    this.root = b.readUInt32LE(at);
    this.w = b.readUInt16LE(at + 20);
    this.h = b.readUInt16LE(at + 22);
    const q = await this.ask(new Writer().u8(98, 0).u16(4, 5, 0).text('XTEST').pad());
    this.major = q[9];
    return this;
  }
  #need = 8;
  #read() {
    // Joining on every chunk would be slow for whole screens.
    if (this.#parts.reduce((n, p) => n + p.length, this.#got.length) < this.#need) return;
    let b = Buffer.concat([this.#got, ...this.#parts]);
    this.#parts = [];
    while (b.length >= 8) {
      const hello = this.#want[0]?.[0] === 'hello';
      if (!hello && b.length < 32) break;
      const n = hello ? 8 + b.readUInt16LE(6) * 4 : 32 + (b[0] === 1 ? b.readUInt32LE(4) * 4 : 0);
      this.#need = n;
      if (b.length < n) break;
      this.#need = 8;
      // Errors belong to requests nobody waits for.
      if (hello || b[0] === 1) {
        const [, done] = this.#want.shift();
        done(b.subarray(0, n));
      }
      b = b.subarray(n);
    }
    this.#got = b;
  }
  ask(w) {
    const p = new Promise(r => this.#want.push(['reply', r]));
    this.s.write(w.done());
    return p;
  }
  fake(type, detail, x = 0, y = 0) {
    this.s.write(new Writer().u8(this.major, 2).u16(9).u8(type, detail).zero(2).u32(0, 0).zero(8).u16(x, y).zero(8).done());
  }
  move = (x, y) => this.fake(6, 0, x, y);
  down = (n = 1) => this.fake(4, n);
  up = (n = 1) => this.fake(5, n);
  async click(n = 1, times = 1, gap = 30) {
    for (let i = 0; i < times; i++) {
      this.down(n);
      await wait(gap / 2);
      this.up(n);
      await wait(gap / 2);
    }
  }
  async drag(x0, y0, x1, y1, n = 1, steps = 20) {
    this.move(x0, y0);
    await wait(60);
    this.down(n);
    await wait(60);
    for (let i = 1; i <= steps; i++) {
      this.move(Math.round(x0 + ((x1 - x0) * i) / steps), Math.round(y0 + ((y1 - y0) * i) / steps));
      await wait(25);
    }
    this.up(n);
  }
  async press(symbol, ...held) {
    const code = s => +Object.keys(KEYS).find(k => KEYS[k].includes(s)),
      c = code(symbol),
      all = [...held.map(code), ...(KEYS[c][1] === symbol && KEYS[c][0] !== symbol ? [50] : []), c];
    for (const k of all) this.fake(2, k);
    for (const k of all.reverse()) this.fake(3, k);
    await wait(25);
  }
  async type(text) {
    for (const ch of text) await this.press(ch === '\n' ? 0xff0d : ch.charCodeAt(0));
  }
  /** The whole screen as 0xRRGGBB, without the pointer. */
  async screen() {
    const b = await this.ask(new Writer().u8(73, 2).u16(5).u32(this.root).u16(0, 0, this.w, this.h).u32(0xffffffff));
    if (b[0] !== 1) throw Error('No picture: the X server is gone');
    return Uint32Array.from({ length: this.w * this.h }, (_, i) => b.readUInt32LE(32 + i * 4) & 0xffffff);
  }
  close() {
    this.s.destroy();
  }
}
export { wait };
