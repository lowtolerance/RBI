// A small X server that draws by instruction. Applications connect to it as to any other, and it describes their drawing as RBI frames.
import { chmodSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import { DeskStream } from '../desk.mjs';
import { Reader, Refusal, Writer } from './bytes.mjs';
import { Fonts } from './fonts.mjs';
import { arc, lines, outline, polygon } from './geometry.mjs';
import { Input, MODIFIERS, WIDTH, symbols } from './input.mjs';
import { both, box, shift, tidy } from './region.mjs';
import { render } from './render.mjs';
import { ALL, CURSOR, PLAIN, SCREEN, Screen, bitsToRegion } from './screen.mjs';

const ROOT = 0x10,
  MAP = 0x20,
  VISUAL = 0x21,
  DEEP = 0x22;
const EXTENSIONS = { 'BIG-REQUESTS': { major: 133 }, XTEST: { major: 132 }, RENDER: { major: 139, error: 142 } };
const ATOMS =
  'PRIMARY SECONDARY ARC ATOM BITMAP CARDINAL COLORMAP CURSOR CUT_BUFFER0 CUT_BUFFER1 CUT_BUFFER2 CUT_BUFFER3 CUT_BUFFER4 CUT_BUFFER5 CUT_BUFFER6 CUT_BUFFER7 DRAWABLE FONT INTEGER PIXMAP POINT RECTANGLE RESOURCE_MANAGER RGB_COLOR_MAP RGB_BEST_MAP RGB_BLUE_MAP RGB_DEFAULT_MAP RGB_GRAY_MAP RGB_GREEN_MAP RGB_RED_MAP STRING VISUALID WINDOW WM_COMMAND WM_HINTS WM_CLIENT_MACHINE WM_ICON_NAME WM_ICON_SIZE WM_NAME WM_NORMAL_HINTS WM_SIZE_HINTS WM_ZOOM_HINTS MIN_SPACE NORM_SPACE MAX_SPACE END_SPACE SUPERSCRIPT_X SUPERSCRIPT_Y SUBSCRIPT_X SUBSCRIPT_Y UNDERLINE_POSITION UNDERLINE_THICKNESS STRIKEOUT_ASCENT STRIKEOUT_DESCENT ITALIC_ANGLE X_HEIGHT QUAD_WIDTH WEIGHT POINT_SIZE RESOLUTION COPYRIGHT NOTICE FONT_NAME FAMILY_NAME FULL_NAME CAP_HEIGHT WM_CLASS WM_TRANSIENT_FOR'.split(' ');
const FONT_DIRS = ['misc', 'cyrillic', '75dpi', '100dpi'].map(d => '/usr/share/fonts/X11/' + d);
const COLORS = ['/usr/share/X11/rgb.txt', '/etc/X11/rgb.txt', '/usr/share/netpbm/rgb.txt'];
const M = { expose: 0x8000, visible: 0x10000, structure: 0x20000, sub: 0x80000, redirect: 0x100000, property: 0x400000 };
const WIN_VALUES = ['bgPixmap', 'bgPixel', 'edgePixmap', 'edgePixel', 'bitGravity', 'winGravity', 'backing', 'planes', 'pixel', 'override', 'under', 'mask', 'dontProp', 'colormap', 'cursor'];
const GC_VALUES = ['rule', 'planes', 'fg', 'bg', 'width', 'lineStyle', 'cap', 'join', 'style', 'fillRule', 'tile', 'stipple', 'tsx', 'tsy', 'font', 'inferiors', 'noisy', 'clipX', 'clipY', 'clipMask', 'dashOffset', 'dashes', 'arcMode'];
const s16 = v => (v << 16) >> 16;
const PER_CLIENT = 1 << 21;

class Client {
  seq = 0;
  owned = new Set();
  base = 0;
  constructor(server, socket) {
    this.server = server;
    this.socket = socket;
  }
  write(b) {
    if (!this.socket.destroyed) this.socket.write(b);
  }
  /** body holds everything after the length field. */
  reply(byte, body = new Writer()) {
    while (body.a.length < 24 || body.a.length % 4) body.a.push(0);
    this.write(new Writer().u8(1, byte).u16(this.seq).u32((body.a.length - 24) / 4).bytes(body.a).done());
  }
  event(w) {
    w.zero(32 - w.a.length);
    const b = w.done();
    b.writeUInt16LE(this.seq & 65535, 2);
    this.write(b);
  }
  fresh(id) {
    if (id < this.base || id >= this.base + PER_CLIENT || this.server.objects.has(id)) throw new Refusal(14, id);
    return id;
  }
  own(id, o) {
    o.owner = this;
    this.server.objects.set(id, o);
    this.owned.add(id);
  }
}

export class XServer {
  objects = new Map();
  clients = new Set();
  kept = new Set(); // clients that left and wanted their things to stay
  atoms = new Map(ATOMS.map((a, i) => [a, i + 1]));
  names = ['', ...ATOMS];
  selections = new Map();
  errors = EXTENSIONS.RENDER.error;
  #start = Date.now();
  #server;
  #stream = new DeskStream();
  paused = false;
  #shown = '';
  #cursor = null;
  constructor({ width = 1024, height = 768, fonts = FONT_DIRS } = {}) {
    this.screen = new Screen(width, height, ROOT);
    this.root = this.screen.root;
    this.objects.set(ROOT, this.root);
    this.objects.set(MAP, { kind: 'colormap' });
    this.input = new Input(this);
    this.fonts = new Fonts(fonts);
    this.colors = new Map();
    const file = COLORS.find(existsSync);
    if (file)
      for (const l of readFileSync(file, 'latin1').split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(l);
        if (m) this.colors.set(m[4].toLowerCase(), [+m[1], +m[2], +m[3]]);
      }
  }
  now() {
    return (Date.now() - this.#start + 1000) >>> 0;
  }

  // ---- Output
  /** Everything since the last call as DESK1 packets. Usually one, and none when nothing changed. */
  frames() {
    this.#dressPointer();
    const { log } = this.screen,
      pointer = this.#look(),
      look = JSON.stringify(pointer);
    if (!log.steps.length && look === this.#shown) return [];
    this.#shown = look;
    return log.packets(this.#stream, [[SCREEN, 0, 0, 0]], pointer);
  }
  /** A new start: everything a viewer that knows nothing needs. What frames() returns next follows on from it. */
  snapshot() {
    this.#dressPointer();
    this.screen.log.clear();
    this.#stream = new DeskStream();
    this.#shown = '';
    const { desk } = this.screen,
      ops = [];
    for (const [id, s] of desk.surfaces) ops.push(['make', id, s.w, s.h, s.depth], ['put', id, 0, 0, s.w, s.h, s.b.slice()]);
    for (const [id, g] of desk.art) ops.push(['letter', id, g.w, g.h, g.m]);
    const pointer = this.#look();
    this.#shown = JSON.stringify(pointer);
    return this.#stream.packets(ops, [[SCREEN, 0, 0, 0]], pointer);
  }
  #look() {
    const c = this.#cursor;
    return c && c.pixels.some(Boolean) ? [CURSOR, c.hx, c.hy] : null;
  }
  /** How much is waiting to be sent, as a rough count of numbers. */
  get waiting() {
    return this.screen.log.cost;
  }
  /** Stop listening to applications for a while, so that they wait as they would for a slow screen. */
  pause() {
    this.paused = true;
  }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    for (const c of this.clients) c.pump();
  }
  #dressPointer() {
    const g = this.input.pointerGrab;
    let c = g?.cursor ?? null;
    for (let w = g && !g.quiet ? g.win : this.input.over; w && !c; w = w.parent) c = w.cursor;
    c ??= this.#plain ??= this.#plainCursor();
    if (c === this.#cursor) return;
    if (c) {
      this.screen.emit(['make', CURSOR, c.w, c.h, 32]);
      this.screen.emit(['put', CURSOR, 0, 0, c.w, c.h, c.pixels]);
    }
    this.#cursor = c;
  }
  #plain;
  #plainCursor() {
    const f = this.fonts.open('cursor');
    return f && this.letterCursor(f.glyph(68), f.glyph(69), 0, 0xffffff);
  }
  letterCursor(a, b, fg, bg) {
    const all = b ? [a, b] : [a],
      l = Math.min(...all.map(g => g.l)),
      t = Math.max(...all.map(g => g.a)),
      w = Math.max(1, Math.max(...all.map(g => g.r)) - l),
      h = Math.max(1, t + Math.max(...all.map(g => g.d))),
      at = (g, x, y) => {
        const X = x + l - g.l,
          Y = y - t + g.a;
        return X >= 0 && Y >= 0 && X < g.gw && Y < g.gh && g.cover[Y * g.gw + X];
      },
      pixels = new Uint32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (b ? at(b, x, y) : true) pixels[y * w + x] = (0xff000000 | (at(a, x, y) ? fg : bg)) >>> 0;
    return { kind: 'cursor', w, h, hx: -l, hy: t, pixels, fg, bg };
  }

  // ---- Connections. Only a local socket that the same user can open.
  listen(path) {
    if (existsSync(path)) unlinkSync(path);
    this.#server = net.createServer(s => this.connect(s));
    return new Promise((done, fail) =>
      this.#server.once('error', fail).listen(path, () => {
        chmodSync(path, 0o600);
        done(this);
      }),
    );
  }
  close() {
    for (const c of this.clients) c.socket.destroy();
    this.#server?.close();
  }
  connect(socket) {
    const c = new Client(this, socket);
    let parts = [],
      size = 0,
      need = 12,
      ready = false;
    socket.on('error', () => socket.destroy());
    socket.on('close', () => this.#leave(c));
    c.pump = () => {
      if (size < need) return;
      let b = parts.length > 1 ? Buffer.concat(parts) : parts[0];
      for (;;) {
        if ((this.paused || (this.holder && this.holder !== c)) && ready) break;
        need = ready ? 4 : 12;
        if (b.length < need) break;
        if (!ready) {
          if (b[0] !== 0x6c) return socket.destroy();
          const pad = v => (v + 3) & ~3;
          need = 12 + pad(b.readUInt16LE(6)) + pad(b.readUInt16LE(8));
          if (b.length < need) break;
          b = b.subarray(need);
          ready = true;
          // Only now, since several may be connecting at once. Numbers of things left behind on purpose stay taken.
          let n = 1;
          while ([...this.clients, ...this.kept].some(k => k.base === n * PER_CLIENT)) n++;
          c.base = n * PER_CLIENT;
          this.clients.add(c);
          this.#welcome(c);
          continue;
        }
        let at = 4;
        need = b.readUInt16LE(2) * 4;
        if (!need) {
          need = 8;
          if (b.length < 8) break;
          need = b.readUInt32LE(4) * 4;
          at = 8;
          if (need < 8 || need > 1 << 26) return socket.destroy();
        }
        if (b.length < need) break;
        this.#request(c, b[0], b[1], new Reader(b.subarray(at, need)));
        b = b.subarray(need);
        need = 4;
      }
      parts = b.length ? [b] : [];
      size = b.length;
      if (this.paused || (this.holder && this.holder !== c)) {
        need = 0;
        // Let the application notice, by no longer taking what it sends.
        if (size > 1 << 20) socket.pause();
      } else socket.resume();
    };
    socket.on('data', d => {
      parts.push(d);
      size += d.length;
      c.pump();
    });
  }
  #welcome(c) {
    const { screen } = this,
      vendor = 'Render by Instruction',
      w = new Writer();
    w.u32(1, c.base, PER_CLIENT - 1, 256).u16(vendor.length, 65535).u8(1, 6, 0, 0, 32, 32, 8, 255).zero(4).text(vendor).pad();
    for (const [d, b] of [[1, 1], [4, 8], [8, 8], [16, 16], [24, 32], [32, 32]]) w.u8(d, b, 32).zero(5);
    w.u32(ROOT, MAP, 0xffffff, 0, [...this.root.masks.values()].reduce((a, b) => a | b, 0));
    w.u16(screen.w, screen.h, Math.round(screen.w * 0.254), Math.round(screen.h * 0.254), 1, 1).u32(VISUAL).u8(0, 0, 24, 6);
    for (const [d, v] of [[24, VISUAL], [1], [4], [8], [16], [32, DEEP]]) {
      w.u8(d, 0).u16(v ? 1 : 0).zero(4);
      if (v) w.u32(v).u8(4, 8).u16(256).u32(0xff0000, 0xff00, 0xff).zero(4);
    }
    const b = w.done();
    c.write(Buffer.concat([new Writer().u8(1, 0).u16(11, 0, b.length / 4).done(), b]));
  }
  #request(c, op, data, r) {
    c.seq = (c.seq + 1) & 65535;
    let minor = 0;
    try {
      if (op === EXTENSIONS.RENDER.major) {
        minor = data;
        if (!render[data]) throw new Refusal(17);
        render[data](this, c, r);
      } else if (op === EXTENSIONS.XTEST.major) this.#test(c, data, r);
      else if (op === EXTENSIONS['BIG-REQUESTS'].major) c.reply(0, new Writer().u32(1 << 22));
      else if (core[op]) core[op].call(this, c, r, data);
      else throw new Refusal(op < 128 ? 17 : 1);
    } catch (e) {
      if (!(e instanceof Refusal) && !(e instanceof RangeError)) this.onerror?.(e);
      const code = e instanceof Refusal ? e.code : e instanceof RangeError ? 16 : 17;
      (this.refused ??= []).push(`${op}.${minor}: ${e.message}`);
      if (this.refused.length > 200) this.refused.shift();
      c.write(new Writer().u8(0, code).u16(c.seq).u32(e.value ?? 0).u16(minor).u8(op).zero(21).done());
    }
  }
  #test(c, minor, r) {
    if (minor === 0) return c.reply(2, new Writer().u16(2));
    if (minor !== 2) {
      if (minor === 1) c.reply(1);
      return;
    }
    const type = r.u8(),
      detail = r.u8();
    r.skip(2 + 4 + 4 + 8);
    const x = r.i16(),
      y = r.i16(),
      { input } = this;
    if (type === 6) detail ? input.motion(input.x + x, input.y + y) : input.motion(x, y);
    else if (type === 4 || type === 5) input.button(detail, type === 4);
    else if (type === 2 || type === 3) input.key(detail, type === 2);
  }
  #leave(c) {
    if (!this.clients.delete(c)) return;
    if (this.holder === c) this.release();
    for (const [w] of this.#each(this.root)) {
      w.masks.delete(c);
      w.grabs = w.grabs.filter(g => g.client !== c);
    }
    this.input.leave(c);
    for (const [a, s] of this.selections) if (s.client === c) this.selections.delete(a);
    // A window manager's guests go back to the root before its frames disappear.
    for (const w of c.saved ?? []) {
      if (!this.windowAlive(w) || w.owner === c || !this.#all(w.parent).some(p => p.owner === c)) continue;
      const [x, y] = this.screen.place(w);
      this.reparent(w, this.root, x - w.bw, y - w.bw);
      if (!w.mapped) this.map(w);
    }
    if (c.keep && c.owned.size) return void this.kept.add(c);
    this.clear(c);
  }
  clear(c) {
    this.kept.delete(c);
    for (const id of [...c.owned]) if (this.objects.get(id)?.kind === 'window') this.destroy(this.objects.get(id));
    for (const id of [...c.owned]) this.free(id);
  }
  release() {
    this.holder = null;
    for (const c of this.clients) c.pump();
  }

  // ---- Things by number
  get(id, kind, code) {
    const o = this.objects.get(id);
    if (!o || o.kind !== kind) throw new Refusal(code, id);
    return o;
  }
  win(id) {
    return this.get(id, 'window', 3);
  }
  pixmap(id) {
    return this.get(id, 'pixmap', 4);
  }
  drawable(id) {
    const o = this.objects.get(id);
    if (o?.kind !== 'window' && o?.kind !== 'pixmap') throw new Refusal(9, id);
    return o;
  }
  gc(id) {
    return this.get(id, 'gc', 13);
  }
  font(id) {
    const o = this.objects.get(id);
    if (o?.kind === 'gc') return o.font ?? (o.font = this.fonts.open('fixed'));
    if (o?.kind !== 'font') throw new Refusal(7, id);
    return o.font;
  }
  windowAlive(w) {
    return this.objects.get(w?.id) === w;
  }
  free(id, kind) {
    const o = this.objects.get(id);
    if (!o || (kind && o.kind !== kind)) {
      if (kind) throw new Refusal({ pixmap: 4, gc: 13, font: 7, cursor: 6, colormap: 12, picture: this.errors + 1, glyphset: this.errors + 3 }[kind], id);
      return;
    }
    this.objects.delete(id);
    o.owner?.owned.delete(id);
    const { screen } = this;
    if (o.kind === 'pixmap') screen.release(o);
    else if (o.kind === 'gc') {
      screen.release(o.tile);
      screen.release(o.stipple);
    } else if (o.kind === 'picture') screen.release(o.drawable);
    else if (o.kind === 'glyphset' && !--o.set.held) screen.freeLetters([...o.set.glyphs.values()].filter(g => g.art).map(g => g.art));
  }
  *#each(w) {
    yield [w];
    for (const c of w.children) yield* this.#each(c);
  }
  #all(w) {
    const out = [];
    for (; w; w = w.parent) out.push(w);
    return out;
  }
  atom(n) {
    if (!this.names[n]) throw new Refusal(5, n);
    return n;
  }
  intern(name) {
    if (!this.atoms.has(name)) {
      this.atoms.set(name, this.names.length);
      this.names.push(name);
    }
    return this.atoms.get(name);
  }

  // ---- Windows
  tell(w, mask, make) {
    for (const [c, m] of w.masks) if (m & mask) c.event(make(w));
  }
  /** To those watching a window, and those watching its parent. */
  #news(w, make, parent = w.parent) {
    this.tell(w, M.structure, make);
    if (parent) this.tell(parent, M.sub, make);
  }
  #change(f) {
    this.screen.change(
      f,
      (w, r) => this.expose(w, r),
      (w, was) => {
        if (![...w.masks.values()].some(m => m & M.visible)) return;
        const v = this.screen.hidden(w);
        if (v !== w.hid || !was) this.tell(w, M.visible, () => new Writer().u8(15, 0).u16(0).u32(w.id).u8(v));
        w.hid = v;
      },
    );
    this.input.settle();
  }
  expose(w, r) {
    if (![...w.masks.values()].some(m => m & M.expose)) return;
    r.forEach(([a, b, c, d], i) => this.tell(w, M.expose, () => new Writer().u8(12, 0).u16(0).u32(w.id).u16(a, b, c - a, d - b, r.length - 1 - i)));
  }
  managerOf(w, c) {
    for (const [k, m] of w.masks) if (m & M.redirect && k !== c) return k;
    return null;
  }
  /** Show a window, or let the window manager decide. */
  ask(c, w) {
    if (w.mapped) return;
    const m = !w.override && this.managerOf(w.parent, c);
    if (m) m.event(new Writer().u8(20, 0).u16(0).u32(w.parent.id, w.id));
    else this.map(w);
  }
  map(w) {
    const f = () => (w.mapped = true);
    this.#news(w, e => new Writer().u8(19, 0).u16(0).u32(e.id, w.id).u8(w.override ? 1 : 0));
    this.screen.viewable(w.parent) && !w.inputOnly ? this.#change(f) : (f(), this.input.refresh());
  }
  unmap(w, configured = 0) {
    if (!w.mapped || w === this.root) return;
    const f = () => (w.mapped = false);
    this.screen.viewable(w) ? this.#change(f) : f();
    this.#news(w, e => new Writer().u8(18, 0).u16(0).u32(e.id, w.id).u8(configured));
  }
  destroy(w) {
    if (w === this.root || !this.windowAlive(w)) return;
    this.unmap(w);
    for (const c of [...w.children]) this.destroy(c);
    this.#news(w, e => new Writer().u8(17, 0).u16(0).u32(e.id, w.id));
    w.parent.children.splice(w.parent.children.indexOf(w), 1);
    this.objects.delete(w.id);
    w.owner?.owned.delete(w.id);
    for (const p of [w.bg?.pixmap, w.border?.pixmap]) this.screen.release(p);
    for (const [a, s] of this.selections) if (s.win === w) this.selections.delete(a);
    for (const c of this.clients) c.saved?.delete(w);
    this.input.settle();
  }
  reparent(w, parent, x, y) {
    const was = w.mapped,
      old = w.parent;
    this.unmap(w);
    old.children.splice(old.children.indexOf(w), 1);
    parent.children.push(w);
    Object.assign(w, { parent, x, y });
    const say = e => new Writer().u8(21, 0).u16(0).u32(e.id, w.id, parent.id).u16(x, y).u8(w.override ? 1 : 0);
    this.#news(w, say, old);
    if (parent !== old) this.tell(parent, M.sub, say);
    if (was) this.map(w);
  }
  configure(w, v) {
    const next = { x: v.x ?? w.x, y: v.y ?? w.y, w: v.w ?? w.w, h: v.h ?? w.h, bw: v.bw ?? w.bw },
      list = w.parent.children,
      at = list.indexOf(w),
      order = list.filter(c => c !== w);
    if (!next.w || !next.h) throw new Refusal(2, 0);
    let to = at;
    if (v.mode !== undefined) {
      const sib = v.sibling ? order.indexOf(v.sibling) : -1,
        hits = c => c.mapped && c.x < w.x + w.w + 2 * w.bw && w.x < c.x + c.w + 2 * c.bw && c.y < w.y + w.h + 2 * w.bw && w.y < c.y + c.h + 2 * c.bw,
        above = list.slice(at + 1).some(c => (v.sibling ? c === v.sibling : true) && hits(c)),
        below = list.slice(0, at).some(c => (v.sibling ? c === v.sibling : true) && hits(c));
      if (v.mode === 0) to = v.sibling ? sib + 1 : order.length;
      else if (v.mode === 1) to = v.sibling ? sib : 0;
      else if (v.mode === 2) to = above ? order.length : at;
      else if (v.mode === 3) to = below ? 0 : at;
      else to = above ? order.length : below ? 0 : at;
    }
    if (to === at && Object.keys(next).every(k => next[k] === w[k])) return;
    const dw = next.w - w.w,
      dh = next.h - w.h,
      kids = [];
    const f = () => {
      Object.assign(w, next);
      order.splice(to, 0, w);
      w.parent.children = order;
      if (dw || dh)
        for (const c of w.children) {
          const g = c.winGravity;
          if (g < 2) continue;
          if (g === 10) continue;
          const col = (g - 1) % 3,
            row = Math.floor((g - 1) / 3);
          c.x += (dw * col) >> 1;
          c.y += (dh * row) >> 1;
          if (col || row) kids.push(c);
        }
    };
    const below = to ? order[to - 1].id : 0;
    this.#news(w, e => new Writer().u8(22, 0).u16(0).u32(e.id, w.id, below).u16(next.x, next.y, next.w, next.h, next.bw).u8(w.override ? 1 : 0));
    this.screen.viewable(w) && !w.inputOnly ? this.#change(f) : (f(), this.input.refresh());
    for (const c of kids) this.#news(c, e => new Writer().u8(24, 0).u16(0).u32(e.id, c.id).u16(c.x, c.y));
  }
  valuesOf(names, mask, r) {
    const v = {};
    names.forEach((n, i) => {
      if (mask & (1 << i)) v[n] = r.u32();
    });
    return v;
  }
  attributesOf(c, w, r) {
    const v = this.valuesOf(WIN_VALUES, r.u32(), r),
      { screen } = this,
      look = (key, pixmap, pixel, parent) => {
        let p = w[key];
        if (pixmap !== undefined) p = pixmap === 0 ? (key === 'bg' ? null : w.parent?.border) : pixmap === 1 ? parent : { pixmap: screen.hold(this.pixmap(pixmap)) };
        if (pixel !== undefined) p = { pixel };
        if (p !== w[key]) {
          screen.release(w[key]?.pixmap);
          w[key] = p;
          return true;
        }
      };
    look('bg', v.bgPixmap, v.bgPixel, 'parent');
    if (look('border', v.edgePixmap, v.edgePixel, null)) screen.repaintEdge(w);
    for (const k of ['bitGravity', 'winGravity', 'dontProp', 'colormap']) if (v[k] !== undefined) w[k] = v[k];
    if (v.override !== undefined) w.override = !!v.override;
    if (v.cursor !== undefined) w.cursor = v.cursor ? this.get(v.cursor, 'cursor', 6) : null;
    if (v.mask !== undefined) {
      // Only one client may manage a window, and only one may take its button presses.
      for (const bit of [M.redirect, 0x40000, 4]) if (v.mask & bit) for (const [k, m] of w.masks) if (k !== c && m & bit) throw new Refusal(10);
      if (v.mask) w.masks.set(c, v.mask);
      else w.masks.delete(c);
    }
  }

  // ---- Drawing contexts
  setGc(g, v) {
    const { screen } = this;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'tile' || k === 'stipple') {
        const p = screen.hold(this.pixmap(x));
        screen.release(g[k]);
        g[k] = p;
      } else if (k === 'font') g.font = this.font(x);
      else if (k === 'clipMask') g.clip = x ? bitsToRegion(screen, this.pixmap(x)) : null;
      else if (k === 'dashes') g.dashes = [x & 255, x & 255];
      else if (['tsx', 'tsy', 'clipX', 'clipY'].includes(k)) g[k] = s16(x);
      else g[k] = x;
    }
  }
  /** Lines in the gc's style: dashes, gaps and thick ones. */
  stroke(d, g, points) {
    const style = g.lineStyle & 255,
      a = points[0],
      b = points.at(-1),
      all = lines(points, { width: g.width & 0xffff, cap: g.cap & 255, join: g.join & 255, dashes: style ? g.dashes : undefined, offset: g.dashOffset }, !style && !g.style && a[0] === b[0] && a[1] === b[1]),
      // Where lines cross, each one counts if they mix with what is there, and order matters if gaps are painted too.
      rounds = g.rule === PLAIN && style !== 2 ? [[all.flatMap(l => l[0]), all.flatMap(l => l[1])]] : all;
    for (const [on, off] of rounds) {
      if (on.length) this.screen.paint(d, g, on);
      if (style === 2 && off.length) this.screen.paint(d, g, off, g.style & 1 ? g.fg : g.bg);
    }
  }
  /** Draws codes from a font at x, y and returns where the pen ends. */
  write(d, g, font, codes, x, y) {
    const list = [],
      // Patterned letters, or letters in some color bits only, are filled as shapes instead.
      shapes = g.style || g.planes !== ALL ? [] : null;
    for (const code of codes) {
      const q = font.glyph(code) ?? font.glyph(font.missing);
      if (!q) continue;
      if (shapes) {
        for (let j = 0; j < q.gh; j++)
          for (let i = 0; i < q.gw; i++) if (q.cover[j * q.gw + i]) shapes.push([x + q.l + i, y - q.a + j, x + q.l + i + 1, y - q.a + j + 1]);
        x += q.w;
        continue;
      }
      if (q.gw && q.gh) {
        q.art ??= new WeakMap();
        if (!q.art.has(this)) q.art.set(this, this.screen.letter(q.gw, q.gh, q.cover));
        list.push(q.art.get(this), x + q.l, y - q.a);
      }
      x += q.w;
    }
    if (shapes?.length) this.screen.paint(d, g, shapes);
    if (list.length) this.screen.letters(d, g, d.depth === 32 ? g.fg : ((g.fg & 0xffffff) | 0xff000000) >>> 0, list);
    return x;
  }
  reach(font, codes) {
    let w = 0;
    for (const c of codes) w += (font.info(c) ?? font.info(font.missing))?.w ?? 0;
    return w;
  }
  image(c, r, op, codes) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32()),
      font = g.font ?? this.fonts.open('fixed'),
      x = r.i16(),
      y = r.i16(),
      list = codes(r),
      plain = { ...g, rule: PLAIN, style: 0 };
    if (!font) throw new Refusal(7);
    this.screen.paint(d, plain, box(x, y - font.ascent, this.reach(font, list), font.ascent + font.descent), g.bg);
    this.write(d, plain, font, list, x, y);
  }
  poly(c, r, wide) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    let font = g.font ?? this.fonts.open('fixed'),
      x = r.i16();
    const y = r.i16();
    while (r.left > 1) {
      const n = r.u8();
      if (n === 255) {
        const id = (r.u8() << 24) | (r.u8() << 16) | (r.u8() << 8) | r.u8();
        g.font = font = this.font(id >>> 0);
        continue;
      }
      x += r.b.readInt8(r.i++);
      if (r.left < n * (wide ? 2 : 1)) break;
      x = this.write(d, g, font, Array.from({ length: n }, () => (wide ? (r.u8() << 8) | r.u8() : r.u8())), x, y);
    }
  }
  named(name) {
    const v = this.colors.get(name.toLowerCase()) ?? this.colors.get(name.toLowerCase().replace(/ /g, ''));
    if (!v) throw new Refusal(15);
    return v;
  }
}

// ---- Core requests by number. `this` is the server, c the client, r what follows the header and b the header's spare byte.
const pairs = (r, relative) => {
  const out = [];
  let x = 0,
    y = 0;
  while (r.left >= 4) {
    const a = r.i16(),
      b = r.i16();
    x = relative && out.length ? x + a : a;
    y = relative && out.length ? y + b : b;
    out.push([x, y]);
  }
  return out;
};
const metricOf = (w, m) => w.u16(m.l, m.r, m.w, m.a, m.d, m.attr ?? 0);
function fontReply(server, w, f, n) {
  metricOf(w, f.min).zero(4);
  metricOf(w, f.max).zero(4);
  w.u16(f.r0 ? f.r0 * 256 + f.c0 : f.c0, f.r1 ? f.c1 : f.c1, f.missing, f.props.length).u8(f.rtl, f.r0, f.r1, f.all ? 1 : 0).u16(f.ascent, f.descent).u32(n);
  for (const [k, v] of f.props) w.u32(server.intern(k), typeof v === 'string' ? server.intern(v) : v >>> 0);
}
const lineOf = (w, bits) => ((w * bits + 31) >> 5) << 2;

const core = {
  1(c, r, depth) {
    const id = c.fresh(r.u32()),
      parent = this.win(r.u32()),
      g = { x: r.i16(), y: r.i16(), w: r.u16(), h: r.u16(), bw: r.u16() },
      kind = r.u16();
    r.skip(4);
    if (!g.w || !g.h) throw new Refusal(2);
    const inputOnly = kind === 2 || (kind === 0 && parent.inputOnly),
      w = this.screen.window(id, parent, { ...g, depth: inputOnly ? 0 : depth || parent.depth, inputOnly });
    w.border = parent.border;
    this.screen.hold(w.border?.pixmap);
    c.own(id, w);
    this.attributesOf(c, w, r);
    this.tell(parent, M.sub, e => new Writer().u8(16, 0).u16(0).u32(e.id, id).u16(g.x, g.y, g.w, g.h, g.bw).u8(w.override ? 1 : 0));
  },
  2(c, r) {
    this.attributesOf(c, this.win(r.u32()), r);
  },
  3(c, r) {
    const w = this.win(r.u32()),
      all = [...w.masks.values()].reduce((a, b) => a | b, 0);
    c.reply(0, new Writer().u32(w.depth === 32 ? DEEP : VISUAL).u16(w.inputOnly ? 2 : 1).u8(w.bitGravity, w.winGravity).u32(ALL, 0).u8(0, 1, w.mapped ? (this.screen.viewable(w) ? 2 : 1) : 0, w.override ? 1 : 0).u32(w.colormap || MAP, all, w.masks.get(c) ?? 0).u16(w.dontProp, 0));
  },
  4(c, r) {
    this.destroy(this.win(r.u32()));
  },
  5(c, r) {
    for (const w of [...this.win(r.u32()).children]) this.destroy(w);
  },
  6(c, r, mode) {
    const w = this.win(r.u32());
    c.saved ??= new Set();
    mode ? c.saved.delete(w) : c.saved.add(w);
  },
  7(c, r) {
    const w = this.win(r.u32()),
      p = this.win(r.u32());
    for (let q = p; q; q = q.parent) if (q === w) throw new Refusal(8, p.id);
    this.reparent(w, p, r.i16(), r.i16());
  },
  8(c, r) {
    this.ask(c, this.win(r.u32()));
  },
  9(c, r) {
    for (const w of [...this.win(r.u32()).children].reverse()) this.ask(c, w);
  },
  10(c, r) {
    this.unmap(this.win(r.u32()));
  },
  11(c, r) {
    for (const w of [...this.win(r.u32()).children]) this.unmap(w);
  },
  12(c, r) {
    const w = this.win(r.u32()),
      mask = r.u16();
    r.skip(2);
    const raw = this.valuesOf(['x', 'y', 'w', 'h', 'bw', 'sibling', 'mode'], mask, r),
      v = { ...raw };
    for (const k of ['x', 'y']) if (k in v) v[k] = s16(v[k]);
    for (const k of ['w', 'h', 'bw']) if (k in v) v[k] &= 65535;
    if ('mode' in v) v.mode &= 255;
    if (v.sibling) v.sibling = this.win(v.sibling);
    if (w === this.root) return;
    const m = !w.override && this.managerOf(w.parent, c);
    if (!m) return this.configure(w, v);
    m.event(new Writer().u8(23, v.mode ?? 0).u16(0).u32(w.parent.id, w.id, raw.sibling ?? 0).u16(v.x ?? w.x, v.y ?? w.y, v.w ?? w.w, v.h ?? w.h, v.bw ?? w.bw, mask));
  },
  13(c, r, down) {
    const w = this.win(r.u32()),
      k = w.children.filter(q => q.mapped);
    if (k.length > 1) this.configure(down ? k.at(-1) : k[0], { mode: down ? 1 : 0 });
  },
  14(c, r) {
    const d = this.drawable(r.u32());
    c.reply(d.depth, new Writer().u32(ROOT).u16(d.x ?? 0, d.y ?? 0, d.w, d.h, d.bw ?? 0));
  },
  15(c, r) {
    const w = this.win(r.u32());
    c.reply(0, new Writer().u32(ROOT, w.parent?.id ?? 0).u16(w.children.length).zero(14).u32(...w.children.map(k => k.id)));
  },
  16(c, r, only) {
    const n = r.u16();
    r.skip(2);
    const name = r.text(n);
    c.reply(0, new Writer().u32(only && !this.atoms.has(name) ? 0 : this.intern(name)));
  },
  17(c, r) {
    const n = this.names[this.atom(r.u32())];
    c.reply(0, new Writer().u16(n.length).zero(22).text(n));
  },
  18(c, r, mode) {
    const w = this.win(r.u32()),
      name = this.atom(r.u32()),
      type = this.atom(r.u32()),
      bits = r.u8();
    r.skip(3);
    const n = r.u32() * (bits >> 3);
    if (r.left < n) throw new Refusal(16);
    let data = Buffer.from(r.rest().subarray(0, n));
    const old = w.props.get(name);
    if (mode && old) {
      if (old.type !== type || old.bits !== bits) throw new Refusal(8);
      data = Buffer.concat(mode === 1 ? [data, old.data] : [old.data, data]);
    }
    w.props.set(name, { type, bits, data });
    this.propertyNews(w, name, 0);
  },
  19(c, r) {
    const w = this.win(r.u32()),
      n = r.u32();
    if (w.props.delete(n)) this.propertyNews(w, n, 1);
  },
  20(c, r, drop) {
    const w = this.win(r.u32()),
      name = r.u32(),
      type = r.u32(),
      from = r.u32() * 4,
      most = r.u32() * 4,
      p = w.props.get(name);
    if (!p) return c.reply(0, new Writer());
    if (type && type !== p.type) return c.reply(p.bits, new Writer().u32(p.type, p.data.length, 0));
    if (from > p.data.length) throw new Refusal(2, from);
    const d = p.data.subarray(from, from + most),
      left = p.data.length - from - d.length;
    c.reply(p.bits, new Writer().u32(p.type, left, d.length / (p.bits >> 3)).zero(12).bytes(d));
    if (drop && !left) {
      w.props.delete(name);
      this.propertyNews(w, name, 1);
    }
  },
  21(c, r) {
    const p = [...this.win(r.u32()).props.keys()];
    c.reply(0, new Writer().u16(p.length).zero(22).u32(...p));
  },
  22(c, r) {
    const id = r.u32(),
      w = id ? this.win(id) : null,
      a = this.atom(r.u32()),
      time = r.u32() || this.now(),
      old = this.selections.get(a);
    if (old && old.client !== c) old.client.event(new Writer().u8(29, 0).u16(0).u32(time, old.win.id, a));
    w ? this.selections.set(a, { win: w, client: c, time }) : this.selections.delete(a);
  },
  23(c, r) {
    c.reply(0, new Writer().u32(this.selections.get(r.u32())?.win.id ?? 0));
  },
  24(c, r) {
    const w = this.win(r.u32()),
      [sel, target, prop, time] = [r.u32(), r.u32(), r.u32(), r.u32()],
      s = this.selections.get(sel);
    if (s) s.client.event(new Writer().u8(30, 0).u16(0).u32(time, s.win.id, w.id, sel, target, prop));
    else c.event(new Writer().u8(31, 0).u16(0).u32(time, w.id, sel, target, 0));
  },
  25(c, r, spread) {
    let id = r.u32();
    const mask = r.u32(),
      body = r.rest().subarray(0, 32);
    let w = id === 0 ? this.input.over : id === 1 ? (typeof this.input.focus === 'object' && this.input.focus) || this.input.over : this.win(id);
    const give = k => {
      const b = [...body];
      b[0] |= 128;
      k.event(new Writer().bytes(b));
    };
    if (!mask) return void (w.owner && give(w.owner));
    for (; w; w = w.parent) {
      const hit = [...w.masks].filter(([, m]) => m & mask);
      hit.forEach(([k]) => give(k));
      if (hit.length || !spread) return;
    }
  },
  26(c, r, owner) {
    const win = this.win(r.u32()),
      mask = r.u16(),
      pm = r.u8(),
      km = r.u8();
    r.skip(4);
    const cur = r.u32();
    c.reply(this.input.grab({ client: c, win, mask, owner: !!owner, sync: !pm, syncKeys: !km, cursor: cur ? this.get(cur, 'cursor', 6) : null }));
  },
  27(c) {
    if (this.input.pointerGrab?.client === c) this.input.ungrab();
  },
  28(c, r, owner) {
    const win = this.win(r.u32()),
      mask = r.u16(),
      pm = r.u8(),
      km = r.u8();
    r.skip(4);
    const cur = r.u32(),
      detail = r.u8();
    r.skip(1);
    this.addGrab(c, win, { kind: 'button', detail, mods: r.u16(), mask, owner: !!owner, sync: !pm, syncKeys: !km, cursor: cur ? this.get(cur, 'cursor', 6) : null });
  },
  29(c, r, detail) {
    const w = this.win(r.u32());
    this.dropGrab(c, w, 'button', detail, r.u16());
  },
  30(c, r) {
    const cur = r.u32();
    r.skip(4);
    if (this.input.pointerGrab?.client === c) Object.assign(this.input.pointerGrab, { mask: r.u16(), cursor: cur ? this.get(cur, 'cursor', 6) : null });
  },
  31(c, r, owner) {
    const win = this.win(r.u32());
    r.skip(4);
    const pm = r.u8(),
      km = r.u8();
    c.reply(this.input.grabKeys({ client: c, win, mask: 3, owner: !!owner, sync: !pm, syncKeys: !km }));
  },
  32(c) {
    if (this.input.keyGrab?.client === c) this.input.ungrabKeys();
  },
  33(c, r, owner) {
    const win = this.win(r.u32()),
      mods = r.u16(),
      detail = r.u8(),
      pm = r.u8(),
      km = r.u8();
    this.addGrab(c, win, { kind: 'key', detail, mods, mask: 3, owner: !!owner, sync: !pm, syncKeys: !km });
  },
  34(c, r, detail) {
    const w = this.win(r.u32());
    this.dropGrab(c, w, 'key', detail, r.u16());
  },
  35(c, r, mode) {
    this.input.allow(c, mode);
  },
  36(c) {
    this.holder = c;
  },
  37(c) {
    if (this.holder === c) setImmediate(() => this.release());
    this.holder = null;
  },
  38(c, r) {
    const w = this.win(r.u32()),
      { input } = this,
      [ax, ay] = this.screen.place(w);
    input.hinted.delete(c);
    let child = 0;
    for (let q = input.over; q && q !== w; q = q.parent) if (q.parent === w) child = q.id;
    c.reply(1, new Writer().u32(ROOT, child).u16(input.x, input.y, input.x - ax, input.y - ay, input.state));
  },
  39: c => c.reply(0, new Writer().u32(0)),
  40(c, r) {
    const a = this.win(r.u32()),
      b = this.win(r.u32()),
      [ax, ay] = this.screen.place(a),
      [bx, by] = this.screen.place(b),
      x = ax + r.i16(),
      y = ay + r.i16();
    const k = [...b.children].reverse().find(q => q.mapped && x >= bx + q.x && y >= by + q.y && x < bx + q.x + q.w + 2 * q.bw && y < by + q.y + q.h + 2 * q.bw);
    c.reply(1, new Writer().u32(k?.id ?? 0).u16(x - bx, y - by));
  },
  41(c, r) {
    r.skip(4);
    const id = r.u32();
    r.skip(8);
    const x = r.i16(),
      y = r.i16(),
      [ax, ay] = id ? this.screen.place(this.win(id)) : [this.input.x, this.input.y];
    this.input.motion(ax + x, ay + y);
  },
  42(c, r, revert) {
    const id = r.u32();
    this.input.setFocus(id === 0 ? null : id === 1 ? 'pointer' : this.win(id), revert);
  },
  43(c) {
    const f = this.input.focus;
    c.reply(this.input.revert, new Writer().u32(f === 'pointer' ? 1 : (f?.id ?? 0)));
  },
  44(c) {
    const b = new Uint8Array(32);
    for (const k of this.input.down) b[k >> 3] |= 1 << (k & 7);
    c.reply(0, new Writer().bytes(b));
  },
  45(c, r) {
    const id = c.fresh(r.u32()),
      n = r.u16();
    r.skip(2);
    const font = this.fonts.open(r.text(n));
    if (!font) throw new Refusal(15);
    c.own(id, { kind: 'font', font });
  },
  46(c, r) {
    this.free(r.u32(), 'font');
  },
  47(c, r) {
    const f = this.font(r.u32()),
      w = new Writer(),
      codes = [];
    for (let y = f.r0; y <= f.r1; y++) for (let x = f.c0; x <= f.c1; x++) codes.push(y * 256 + x);
    fontReply(this, w, f, codes.length);
    const none = { l: 0, r: 0, w: 0, a: 0, d: 0 };
    for (const k of codes) metricOf(w, f.info(k) ?? none);
    c.reply(0, w);
  },
  48(c, r, odd) {
    const f = this.font(r.u32()),
      n = (r.left - (odd ? 2 : 0)) >> 1,
      q = Array.from({ length: n }, () => (r.u8() << 8) | r.u8()).map(k => f.info(k) ?? f.info(f.missing)).filter(Boolean);
    let w = 0,
      left = 0,
      right = 0;
    for (const m of q) {
      left = Math.min(left, w + m.l);
      right = Math.max(right, w + m.r);
      w += m.w;
    }
    c.reply(f.rtl, new Writer().u16(f.ascent, f.descent, Math.max(0, ...q.map(m => m.a)), Math.max(0, ...q.map(m => m.d))).u32(w, left, right));
  },
  49(c, r) {
    const most = r.u16(),
      names = this.fonts.list(r.text(r.u16()), most),
      w = new Writer().u16(names.length).zero(22);
    for (const n of names) w.u8(n.length).text(n);
    c.reply(0, w);
  },
  50(c, r) {
    const most = r.u16(),
      names = this.fonts.list(r.text(r.u16()), most);
    names.forEach((n, i) => {
      const f = this.fonts.open(n);
      if (!f) return;
      const w = new Writer();
      fontReply(this, w, f, names.length - i);
      c.reply(n.length, w.text(n));
    });
    c.reply(0, new Writer().zero(52));
  },
  51() {},
  52(c) {
    const w = new Writer().u16(this.fonts.paths.length).zero(22);
    for (const p of this.fonts.paths) w.u8(p.length).text(p);
    c.reply(0, w);
  },
  53(c, r, depth) {
    const id = c.fresh(r.u32());
    this.drawable(r.u32());
    const w = r.u16(),
      h = r.u16();
    if (!w || !h || ![1, 4, 8, 16, 24, 32].includes(depth)) throw new Refusal(2, depth);
    try {
      c.own(id, this.screen.pixmap(w, h, depth));
    } catch {
      throw new Refusal(11);
    }
  },
  54(c, r) {
    this.free(r.u32(), 'pixmap');
  },
  55(c, r) {
    const id = c.fresh(r.u32());
    this.drawable(r.u32());
    const g = { kind: 'gc', rule: PLAIN, planes: ALL, fg: 0, bg: 1, width: 0, lineStyle: 0, cap: 1, join: 0, style: 0, fillRule: 0, tile: null, stipple: null, tsx: 0, tsy: 0, font: null, inferiors: 0, noisy: 1, clipX: 0, clipY: 0, clip: null, dashOffset: 0, dashes: [4, 4], arcMode: 1 };
    this.setGc(g, this.valuesOf(GC_VALUES, r.u32(), r));
    c.own(id, g);
  },
  56(c, r) {
    const g = this.gc(r.u32());
    this.setGc(g, this.valuesOf(GC_VALUES, r.u32(), r));
  },
  57(c, r) {
    const a = this.gc(r.u32()),
      b = this.gc(r.u32()),
      mask = r.u32();
    GC_VALUES.forEach((k, i) => {
      if (!(mask & (1 << i))) return;
      if (k === 'clipMask') k = 'clip';
      if (k === 'tile' || k === 'stipple') {
        this.screen.hold(a[k]);
        this.screen.release(b[k]);
      }
      b[k] = a[k];
    });
  },
  58(c, r) {
    const g = this.gc(r.u32());
    g.dashOffset = r.u16();
    const n = r.u16(),
      d = Array.from({ length: n }, () => r.u8());
    if (!n || d.includes(0)) throw new Refusal(2);
    g.dashes = n & 1 ? [...d, ...d] : d;
  },
  59(c, r) {
    const g = this.gc(r.u32());
    g.clipX = r.i16();
    g.clipY = r.i16();
    g.clip = [];
    while (r.left >= 8) g.clip.push(...box(r.i16(), r.i16(), r.u16(), r.u16()));
    g.clip = tidy(g.clip);
  },
  60(c, r) {
    this.free(r.u32(), 'gc');
  },
  61(c, r, noisy) {
    const w = this.win(r.u32()),
      x = r.i16(),
      y = r.i16(),
      W = r.u16() || w.w - x,
      H = r.u16() || w.h - y;
    if (!w.seen) return;
    const a = tidy(both(shift(box(x, y, W, H), w.ax, w.ay), w.clip));
    if (!a.length) return;
    this.screen.background(w, a);
    if (noisy) this.expose(w, shift(a, -w.ax, -w.ay));
  },
  62(c, r, b, op = 62) {
    const from = this.drawable(r.u32()),
      id = r.u32(),
      to = this.drawable(id),
      g = this.gc(r.u32()),
      a = [r.i16(), r.i16(), r.i16(), r.i16(), r.u16(), r.u16()],
      plane = op === 63 ? r.u32() : undefined;
    if (op === 62 && from.depth !== to.depth) throw new Refusal(8);
    const lost = this.screen.copy(from, to, g, ...a, plane);
    if (lost.length && to.kind === 'window') this.screen.background(to, both(shift(lost, to.ax, to.ay), to.clip));
    if (!g.noisy) return;
    if (!lost.length) return c.event(new Writer().u8(14, 0).u16(0).u32(id).u16(0).u8(op));
    lost.forEach(([x, y, e, f], i) => c.event(new Writer().u8(13, 0).u16(0).u32(id).u16(x, y, e - x, f - y, 0, lost.length - 1 - i).u8(op)));
  },
  63(c, r, b) {
    core[62].call(this, c, r, b, 63);
  },
  64(c, r, rel) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    const dots = pairs(r, rel).map(([x, y]) => [x, y, x + 1, y + 1]),
      plain = { ...g, style: 0 };
    if (g.rule === PLAIN) this.screen.paint(d, plain, dots);
    else for (const q of dots) this.screen.paint(d, plain, [q]);
  },
  65(c, r, rel) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32()),
      p = pairs(r, rel);
    if (p.length) this.stroke(d, g, p);
  },
  66(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32()),
      all = [];
    const simple = !(g.lineStyle & 255) && !(g.width & 0xffff) && g.rule === PLAIN;
    while (r.left >= 8) {
      const p = [[r.i16(), r.i16()], [r.i16(), r.i16()]];
      if (simple) all.push(...lines(p, { cap: g.cap & 255 })[0][0]);
      else this.stroke(d, g, p);
    }
    if (all.length) this.screen.paint(d, g, all);
  },
  67(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    while (r.left >= 8) {
      const [x, y, w, h] = [r.i16(), r.i16(), r.u16(), r.u16()];
      if (g.lineStyle & 255 || g.join & 255 || !(g.width & 0xffff)) this.stroke(d, g, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
      else {
        // The sides of a narrow one overlap, which shows when they mix with what is there.
        const r = outline(x, y, w, h, g.width & 0xffff);
        for (const q of g.rule === PLAIN ? [r] : r.map(k => [k])) this.screen.paint(d, g, q);
      }
    }
  },
  68(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    while (r.left >= 12) this.screen.paint(d, g, arc([r.i16(), r.i16(), r.u16(), r.u16(), r.i16(), r.i16()], g.width & 0xffff, false));
  },
  69(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    r.skip(1);
    const rel = r.u8();
    r.skip(2);
    const p = pairs(r, rel);
    if (p.length > 2) this.screen.paint(d, g, polygon(p, !!(g.fillRule & 255)));
  },
  70(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32()),
      all = [];
    while (r.left >= 8) {
      const q = box(r.i16(), r.i16(), r.u16(), r.u16());
      if (g.rule === PLAIN) all.push(...q);
      else this.screen.paint(d, g, q);
    }
    this.screen.paint(d, g, all);
  },
  71(c, r) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32());
    while (r.left >= 12) this.screen.paint(d, g, arc([r.i16(), r.i16(), r.u16(), r.u16(), r.i16(), r.i16()], 0, true));
  },
  72(c, r, format) {
    const d = this.drawable(r.u32()),
      g = this.gc(r.u32()),
      w = r.u16(),
      h = r.u16(),
      x = r.i16(),
      y = r.i16(),
      skip = r.u8(),
      depth = r.u8();
    r.skip(2);
    if (!w || !h) return;
    const src = r.rest(),
      bits = { 1: 1, 4: 8, 8: 8, 16: 16, 24: 32, 32: 32 }[depth],
      one = format < 2;
    if (!bits || (format !== 0 && depth !== d.depth)) throw new Refusal(8);
    const line = lineOf(w + (one ? skip : 0), one ? 1 : bits),
      planes = format === 1 ? depth : 1;
    if (src.length < line * h * planes) throw new Refusal(16);
    const out = new Uint32Array(w * h);
    const bit = (p, i, j) => (src[p * line * h + j * line + ((i + skip) >> 3)] >> ((i + skip) & 7)) & 1;
    for (let j = 0, o = 0; j < h; j++)
      for (let i = 0; i < w; i++, o++) {
        if (format === 0) out[o] = bit(0, i, j) ? g.fg : g.bg;
        else if (format === 1) for (let p = 0; p < planes; p++) out[o] = ((out[o] << 1) | bit(p, i, j)) >>> 0;
        else {
          const q = j * line;
          out[o] = bits === 1 ? (src[q + (i >> 3)] >> (i & 7)) & 1 : bits === 8 ? src[q + i] : bits === 16 ? src.readUInt16LE(q + i * 2) : src.readUInt32LE(q + i * 4);
        }
      }
    this.screen.put(d, g, x, y, w, h, out);
  },
  73(c, r, format) {
    const d = this.drawable(r.u32()),
      x = r.i16(),
      y = r.i16(),
      w = r.u16(),
      h = r.u16(),
      planes = r.u32();
    if (d.kind === 'window' && !this.screen.viewable(d)) throw new Refusal(8);
    if (d.kind === 'pixmap' && (x < 0 || y < 0 || x + w > d.w || y + h > d.h)) throw new Refusal(8);
    const px = this.screen.read(d, x, y, w, h),
      bits = format === 1 ? 1 : { 1: 1, 4: 8, 8: 8, 16: 16, 24: 32, 32: 32 }[d.depth],
      line = lineOf(w, bits),
      list = format === 1 ? Array.from({ length: d.depth }, (_, i) => d.depth - 1 - i).filter(p => (planes >>> p) & 1) : [-1],
      out = Buffer.alloc(line * h * list.length);
    list.forEach((p, k) => {
      for (let j = 0, i = 0; j < h; j++)
        for (let n = 0; n < w; n++, i++) {
          const v = p < 0 ? (px[i] & planes) >>> 0 : (px[i] >>> p) & 1,
            q = k * line * h + j * line;
          if (bits === 1) out[q + (n >> 3)] |= v << (n & 7);
          else if (bits === 8) out[q + n] = v;
          else if (bits === 16) out.writeUInt16LE(v & 65535, q + n * 2);
          else out.writeUInt32LE(v, q + n * 4);
        }
    });
    // Written by hand, since a whole screen is millions of bytes.
    c.write(Buffer.concat([new Writer().u8(1, d.depth).u16(c.seq).u32(out.length / 4, d.kind === 'window' ? VISUAL : 0).zero(20).done(), out]));
  },
  74(c, r) {
    this.poly(c, r, false);
  },
  75(c, r) {
    this.poly(c, r, true);
  },
  76(c, r, n) {
    this.image(c, r, 76, q => Array.from({ length: n }, () => q.u8()));
  },
  77(c, r, n) {
    this.image(c, r, 77, q => Array.from({ length: n }, () => (q.u8() << 8) | q.u8()));
  },
  78(c, r) {
    c.own(c.fresh(r.u32()), { kind: 'colormap' });
  },
  79(c, r) {
    this.free(r.u32(), 'colormap');
  },
  80(c, r) {
    c.own(c.fresh(r.u32()), { kind: 'colormap' });
  },
  81() {},
  82() {},
  83: c => c.reply(0, new Writer().u16(1).zero(22).u32(MAP)),
  84(c, r) {
    r.skip(4);
    const v = [r.u16(), r.u16(), r.u16()].map(q => q >> 8);
    c.reply(0, new Writer().u16(...v.map(q => q * 257), 0).u32((v[0] << 16) | (v[1] << 8) | v[2]));
  },
  85(c, r) {
    r.skip(4);
    const n = r.u16();
    r.skip(2);
    const v = this.named(r.text(n)),
      q = v.map(k => k * 257);
    c.reply(0, new Writer().u32((v[0] << 16) | (v[1] << 8) | v[2]).u16(...q, ...q));
  },
  86() {
    throw new Refusal(11);
  },
  87() {
    throw new Refusal(11);
  },
  88() {},
  89() {
    throw new Refusal(10);
  },
  90() {
    throw new Refusal(10);
  },
  91(c, r) {
    r.skip(4);
    const w = new Writer(),
      n = r.left >> 2;
    w.u16(n).zero(22);
    for (let i = 0; i < n; i++) {
      const p = r.u32();
      w.u16(((p >> 16) & 255) * 257, ((p >> 8) & 255) * 257, (p & 255) * 257, 0);
    }
    c.reply(0, w);
  },
  92(c, r) {
    r.skip(4);
    const n = r.u16();
    r.skip(2);
    const q = this.named(r.text(n)).map(k => k * 257);
    c.reply(0, new Writer().u16(...q, ...q));
  },
  93(c, r) {
    const id = c.fresh(r.u32()),
      s = this.pixmap(r.u32()),
      mid = r.u32(),
      m = mid ? this.pixmap(mid) : null,
      [a, b, d, e, f, g] = Array.from({ length: 6 }, () => r.u16() >> 8),
      fg = (a << 16) | (b << 8) | d,
      bg = (e << 16) | (f << 8) | g,
      px = this.screen.read(s, 0, 0, s.w, s.h),
      mx = m && this.screen.read(m, 0, 0, s.w, s.h);
    c.own(id, { kind: 'cursor', w: s.w, h: s.h, hx: r.u16(), hy: r.u16(), pixels: px.map((v, i) => (!mx || mx[i] ? ((v ? fg : bg) | 0xff000000) >>> 0 : 0)) });
  },
  94(c, r) {
    const id = c.fresh(r.u32()),
      sf = this.font(r.u32()),
      mf = r.u32(),
      s = sf.glyph(r.u16()),
      mc = r.u16(),
      m = mf ? this.font(mf).glyph(mc) : null,
      [a, b, d, e, f, g] = Array.from({ length: 6 }, () => r.u16() >> 8);
    if (!s) throw new Refusal(2);
    c.own(id, this.letterCursor(s, m, (a << 16) | (b << 8) | d, (e << 16) | (f << 8) | g));
  },
  95(c, r) {
    this.free(r.u32(), 'cursor');
  },
  96(c, r) {
    const q = this.get(r.u32(), 'cursor', 6),
      [a, b, d, e, f, g] = Array.from({ length: 6 }, () => r.u16() >> 8);
    if (q.fg === undefined) return;
    q.pixels = q.pixels.map(v => (v ? ((v & 0xffffff) === q.fg ? 0xff000000 | (a << 16) | (b << 8) | d : 0xff000000 | (e << 16) | (f << 8) | g) >>> 0 : 0));
  },
  97(c, r, kind) {
    r.skip(4);
    const w = r.u16(),
      h = r.u16();
    c.reply(0, new Writer().u16(kind === 0 ? Math.min(w, 64) : w, kind === 0 ? Math.min(h, 64) : h));
  },
  98(c, r) {
    const n = r.u16();
    r.skip(2);
    const e = EXTENSIONS[r.text(n)];
    c.reply(0, new Writer().u8(e ? 1 : 0, e?.major ?? 0, 0, e?.error ?? 0));
  },
  99(c) {
    const w = new Writer().zero(24),
      n = Object.keys(EXTENSIONS);
    for (const k of n) w.u8(k.length).text(k);
    c.reply(n.length, w);
  },
  100() {},
  101(c, r) {
    const first = r.u8(),
      n = r.u8();
    c.reply(WIDTH, new Writer().zero(24).u32(...symbols(first, n)));
  },
  102() {},
  103: c => c.reply(1, new Writer().u32(0).u8(0, 50).u16(400, 100).zero(2).zero(32)),
  104() {},
  105() {},
  106: c => c.reply(0, new Writer().u16(2, 1, 4)),
  107() {},
  108: c => c.reply(0, new Writer().u16(0, 0).u8(0, 0)),
  109() {},
  110: c => c.reply(0, new Writer()),
  111() {},
  112(c, r, mode) {
    c.keep = mode;
  },
  113(c, r) {
    const id = r.u32();
    if (!id) {
      for (const k of [...this.kept]) if (k.keep === 2) this.clear(k);
      return;
    }
    const o = this.objects.get(id)?.owner ?? [...this.clients].find(k => id >= k.base && id < k.base + PER_CLIENT);
    if (!o) throw new Refusal(2, id);
    this.kept.has(o) ? this.clear(o) : o.socket.destroy();
  },
  114(c, r) {
    const w = this.win(r.u32()),
      n = r.u16(),
      by = r.i16(),
      a = Array.from({ length: n }, () => r.u32()),
      old = a.map(k => w.props.get(k));
    if (old.includes(undefined)) throw new Refusal(8);
    old.forEach((v, i) => w.props.set(a[(((i + by) % n) + n) % n], v));
    a.forEach(k => this.propertyNews(w, k, 0));
  },
  115() {},
  116: c => c.reply(0, new Writer()),
  117: c => c.reply(3, new Writer().zero(24).u8(1, 2, 3)),
  118: c => c.reply(0, new Writer()),
  119: c => c.reply(4, new Writer().zero(24).bytes(MODIFIERS.flat())),
  127() {},
};

// What the requests above need from the server's insides.
Object.assign(XServer.prototype, {
  propertyNews(w, name, gone) {
    this.tell(w, M.property, () => new Writer().u8(28, 0).u16(0).u32(w.id, name, this.now()).u8(gone));
  },
  addGrab(c, win, g) {
    const clash = k => k.kind === g.kind && k.detail === g.detail && k.mods === g.mods;
    if (win.grabs.some(k => clash(k) && k.client !== c)) throw new Refusal(10);
    win.grabs = [...win.grabs.filter(k => !clash(k)), { ...g, client: c, win }];
  },
  dropGrab(c, w, kind, detail, mods) {
    w.grabs = w.grabs.filter(g => g.client !== c || g.kind !== kind || (detail && g.detail !== detail) || (mods !== 0x8000 && g.mods !== mods));
  },
});
