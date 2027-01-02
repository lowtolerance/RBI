// Pointer, keyboard, grabs and focus: who hears about what.
import { Refusal, Writer } from './bytes.mjs';
import { KEYS, MODIFIERS, WIDTH } from './keys.mjs';

const ANY = 0x8000,
  NORMAL = 0,
  GRAB = 1,
  UNGRAB = 2,
  BUTTONS = 0x1f00;
const up = (w, top = null) => {
  const out = [];
  for (; w && w !== top; w = w.parent) out.push(w);
  return out;
};
const inside = (w, top) => {
  for (; w; w = w.parent) if (w === top) return true;
  return false;
};

export class Input {
  x = 0;
  y = 0;
  buttons = 0;
  down = new Set();
  locks = 0;
  focus = 'pointer'; // null, 'pointer' or a window
  revert = 1;
  pointerGrab = null;
  keyGrab = null;
  held = { pointer: null, keyboard: null }; // events kept back by a synchronous grab
  hinted = new Set();
  constructor(server) {
    this.s = server;
    this.over = server.screen.root;
    this.x = server.screen.w >> 1;
    this.y = server.screen.h >> 1;
  }
  get state() {
    let m = this.locks;
    MODIFIERS.forEach((keys, i) => {
      if (i !== 1 && i !== 4 && keys.some(k => k && this.down.has(k))) m |= 1 << i;
    });
    return m | this.buttons;
  }

  // ---- Entry points
  motion(x, y) {
    this.#take('pointer', { type: 6, x: Math.max(0, Math.min(this.s.screen.w - 1, x)), y: Math.max(0, Math.min(this.s.screen.h - 1, y)) });
  }
  button(n, pressed) {
    this.#take('pointer', { type: pressed ? 4 : 5, detail: n });
  }
  key(code, pressed) {
    if (code >= 8 && code < 256) this.#take('keyboard', { type: pressed ? 2 : 3, detail: code });
  }
  #take(device, e) {
    if (this.held[device]) return void this.held[device].push(e);
    if (e.type === 6) this.#move(e);
    else if (device === 'pointer') this.#press(e);
    else this.#type(e);
  }

  find(x, y) {
    let w = this.s.screen.root,
      ax = 0,
      ay = 0;
    for (;;) {
      let next = null;
      for (let i = w.children.length - 1; i >= 0 && !next; i--) {
        const c = w.children[i],
          l = ax + c.x,
          t = ay + c.y;
        if (c.mapped && x >= l && y >= t && x < l + c.w + 2 * c.bw && y < t + c.h + 2 * c.bw) next = c;
      }
      if (!next) return w;
      w = next;
      ax += w.x + w.bw;
      ay += w.y + w.bw;
      if (x < ax || y < ay || x >= ax + w.w || y >= ay + w.h) return w;
    }
  }
  #move({ x, y }) {
    if (x === this.x && y === this.y) return;
    this.x = x;
    this.y = y;
    this.refresh();
    const held = this.buttons & BUTTONS;
    this.#send({ type: 6, detail: 0 }, 0x40 | (held ? 0x2000 : 0) | held, this.over);
  }
  /** The window under the pointer may have changed without the pointer moving. */
  refresh() {
    const w = this.find(this.x, this.y);
    if (w === this.over) return;
    const old = this.over;
    this.over = w;
    this.#cross(this.s.windowAlive(old) ? old : null, w, NORMAL);
  }
  #event({ type, detail }, w, last) {
    const [ax, ay] = this.s.screen.place(w);
    let child = 0;
    for (let c = this.over; c && c !== w; c = c.parent) if (c.parent === w) child = c.id;
    return new Writer().u8(type, detail).u16(0).u32(this.s.now(), this.s.screen.root.id, w.id, child).u16(this.x, this.y, this.x - ax, this.y - ay, last ?? this.state).u8(1, 0);
  }
  #tell(client, w, e, mask) {
    if (e.type === 6 && mask & 0x80) {
      if (this.hinted.has(client)) return;
      this.hinted.add(client);
      e = { ...e, detail: 1 };
    }
    client.event(this.#event(e, w, e.state));
  }
  /** Up from a window until somebody is listening. */
  #offer(e, bits, from, only, top = null) {
    for (let w = from; w; w = w.parent) {
      let hit = null;
      for (const [c, m] of w.masks)
        if (m & bits && (!only || only === c)) {
          this.#tell(c, w, e, m);
          hit ??= { client: c, win: w, mask: m };
        }
      if (hit) return hit;
      if (w.dontProp & bits || w === top) return null;
    }
    return null;
  }
  /** A key goes to the window under the pointer if that is inside the focus, and to the focus otherwise. */
  #offerKey(e, bits, only) {
    const f = this.focus;
    if (!f) return null;
    if (f === 'pointer') return this.#offer(e, bits, this.over, only);
    return this.#offer(e, bits, inside(this.over, f) ? this.over : f, only, f);
  }
  #send(e, bits, from) {
    const g = e.type < 4 ? this.keyGrab : this.pointerGrab;
    if (!g) return this.#offer(e, bits, from);
    if (g.owner) {
      // Keys go where they would without the grab, if that belongs to the same client.
      const hit = e.type < 4 ? this.#offerKey(e, bits, g.client) : this.#offer(e, bits, from, g.client);
      if (hit) return hit;
    }
    if (e.type < 4 || g.mask & bits) this.#tell(g.client, g.win, e, g.mask);
    return null;
  }
  #press(e, skip = null) {
    const bit = 1 << (7 + e.detail),
      press = e.type === 4,
      before = this.state;
    if (e.detail < 1 || e.detail > 9) return;
    this.hinted.clear();
    const event = { ...e, state: e.state ?? before };
    if (press && !(before & BUTTONS & bit && e.detail <= 5)) {
      const passive = this.pointerGrab ? null : this.#passive('button', e.detail, before, up(this.over).reverse(), skip);
      if (e.detail <= 5) this.buttons |= bit;
      if (passive) {
        this.#start({ ...passive, passive: true });
        this.#tell(passive.client, passive.win, event, 0);
        if (passive.sync) this.held.pointer = [];
        if (passive.syncKeys) this.held.keyboard = [];
        this.kept = event;
        return;
      }
      const had = this.pointerGrab,
        hit = this.#send(event, 4, this.over);
      if (!had && hit) this.pointerGrab = { client: hit.client, win: hit.win, mask: hit.mask, owner: !!(hit.mask & 0x1000000), passive: true, quiet: true };
    } else if (!press) {
      if (e.detail <= 5) this.buttons &= ~bit;
      this.#send(event, 8, this.over);
      if (!(this.buttons & BUTTONS) && this.pointerGrab?.passive) this.ungrab();
    }
    this.#stepped('pointer', event);
  }
  #stepped(device, e) {
    if (this.step?.[device]) {
      this.step[device] = false;
      if (device === 'pointer' ? this.pointerGrab : this.keyGrab) {
        this.held[device] = [];
        this.kept = e;
      }
    }
  }
  #type(e, skip = null) {
    const press = e.type === 2,
      before = this.state;
    this.hinted.clear();
    const event = { ...e, state: before };
    if (press) {
      const path = this.focus && this.focus !== 'pointer' ? up(this.focus).reverse() : [];
      const below = this.focus === 'pointer' ? up(this.over).reverse() : inside(this.over, this.focus) ? up(this.over, this.focus).reverse() : [];
      const passive = this.keyGrab ? null : this.#passive('key', e.detail, before, [...path, ...below], skip);
      if (MODIFIERS[1].includes(e.detail)) this.locks ^= 2;
      if (MODIFIERS[4].includes(e.detail)) this.locks ^= 16;
      this.down.add(e.detail);
      if (passive) {
        this.keyGrab = { ...passive, passive: true, code: e.detail };
        this.#focused(this.focus, passive.win, GRAB);
        this.#tell(passive.client, passive.win, event, 0);
        if (passive.sync) this.held.pointer = [];
        if (passive.syncKeys) this.held.keyboard = [];
        this.kept = event;
        return;
      }
    } else this.down.delete(e.detail);
    const bits = press ? 1 : 2;
    if (this.keyGrab) this.#send(event, bits, this.over);
    else this.#offerKey(event, bits);
    if (!press && this.keyGrab?.passive && this.keyGrab.code === e.detail) this.ungrabKeys();
    this.#stepped('keyboard', event);
  }
  #passive(kind, detail, state, path, skip) {
    const mods = state & 0xff;
    let past = !skip;
    for (const w of path) {
      if (past) {
        const g = w.grabs.find(g => g.kind === kind && (!g.detail || g.detail === detail) && (g.mods === ANY || g.mods === mods));
        if (g) return g;
      }
      if (w === skip) past = true;
    }
    return null;
  }

  // ---- Grabs
  #start(g) {
    const was = this.pointerGrab?.quiet ? null : this.pointerGrab;
    this.pointerGrab = g;
    this.#cross(was ? was.win : this.over, g.win, GRAB);
  }
  grab(g) {
    const old = this.pointerGrab;
    if (old && old.client !== g.client) return 1;
    if (!this.s.screen.viewable(g.win)) return 3;
    if (this.held.pointer && old?.client !== g.client) return 4;
    this.#start(g);
    this.held.pointer = g.sync ? (this.held.pointer ?? []) : null;
    if (g.syncKeys) this.held.keyboard ??= [];
    return 0;
  }
  ungrab() {
    const g = this.pointerGrab;
    if (!g) return;
    this.pointerGrab = null;
    if (!g.quiet) this.#cross(this.s.windowAlive(g.win) ? g.win : null, this.over, UNGRAB);
    this.#thaw('pointer');
    if (!this.keyGrab) this.#thaw('keyboard');
  }
  grabKeys(g) {
    if (this.keyGrab && this.keyGrab.client !== g.client) return 1;
    if (!this.s.screen.viewable(g.win)) return 3;
    const old = this.keyGrab?.win ?? this.focus;
    this.keyGrab = g;
    this.#focused(old, g.win, GRAB);
    if (g.syncKeys) this.held.keyboard ??= [];
    return 0;
  }
  ungrabKeys() {
    const g = this.keyGrab;
    if (!g) return;
    this.keyGrab = null;
    this.#focused(this.s.windowAlive(g.win) ? g.win : null, this.focus, UNGRAB);
    this.#thaw('keyboard');
  }
  #thaw(device) {
    const list = this.held[device];
    this.held[device] = null;
    for (let e; (e = list?.shift()); ) {
      if (this.held[device]) {
        this.held[device].push(e, ...list);
        break;
      }
      this.#take(device, e);
    }
  }
  allow(client, mode) {
    const device = mode < 3 ? 'pointer' : 'keyboard',
      grab = device === 'pointer' ? this.pointerGrab : this.keyGrab;
    if (mode > 5) {
      if (mode === 7) this.step = { pointer: true, keyboard: true };
      this.#thaw('pointer');
      return this.#thaw('keyboard');
    }
    if (!this.held[device] || (grab && grab.client !== client)) return;
    if (mode % 3 === 2 && grab) {
      // Give the event back as if the grab had never been.
      const e = this.kept,
        list = this.held[device];
      this.held[device] = null;
      if (device === 'pointer') {
        this.buttons &= ~(e.type === 4 && e.detail <= 5 ? 1 << (7 + e.detail) : 0);
        this.ungrab();
        this.#press({ ...e }, grab.win);
      } else {
        this.ungrabKeys();
        this.#type({ ...e }, grab.win);
      }
      this.held[device] ? this.held[device].push(...list) : list.forEach(q => this.#take(device, q));
      return;
    }
    if (mode % 3 === 1) this.step = { ...this.step, [device]: true };
    this.#thaw(device);
  }

  // ---- Coming and going
  #cross(from, to, mode) {
    if (from === to) return;
    const say = (type, w, detail) => {
      const g = this.pointerGrab,
        bit = type === 7 ? 0x10 : 0x20,
        list = g ? [[g.client, (w === g.win ? g.mask : 0) | (g.owner ? (w.masks.get(g.client) ?? 0) : 0)]] : w.masks;
      for (const [c, m] of list) {
        if (!(m & bit)) continue;
        const b = this.#event({ type, detail }, w).a.slice(0, 30);
        c.event(new Writer().bytes(b).u8(mode, 2 | (this.focus === 'pointer' || (this.focus && inside(w, this.focus)) ? 1 : 0)));
      }
    };
    this.#trail(from, to, (w, d) => say(8, w, d), (w, d) => say(7, w, d));
  }
  #trail(from, to, out, into) {
    if (!from) return into(to, 3);
    if (inside(to, from)) {
      out(from, 2);
      for (const w of up(to.parent, from).reverse()) into(w, 1);
      into(to, 0);
    } else if (inside(from, to)) {
      out(from, 0);
      for (const w of up(from.parent, to)) out(w, 1);
      into(to, 2);
    } else {
      const shared = up(from).find(w => inside(to, w));
      out(from, 3);
      for (const w of up(from.parent, shared)) out(w, 4);
      for (const w of up(to.parent, shared).reverse()) into(w, 4);
      into(to, 3);
    }
  }
  #focused(from, to, mode) {
    if (from === to) return;
    const say = (type, w, detail) => {
      for (const [c, m] of w.masks) if (m & 0x200000) c.event(new Writer().u8(type, detail).u16(0).u32(w.id).u8(mode));
    };
    const real = w => w && w !== 'pointer',
      { root } = this.s.screen,
      p = this.over,
      // Windows below w that hold the pointer hear of it too, with a detail of their own.
      below = w => (p !== w && inside(p, w) ? up(p, w) : []),
      out = (w, d) => say(10, w, d),
      into = (w, d) => say(9, w, d),
      leave = list => list.forEach(w => out(w, 5)),
      enter = list => [...list].reverse().forEach(w => into(w, 5));
    if (real(from) && real(to)) {
      if (!(inside(to, from) && from !== to && (inside(p, to) || inside(to, p)))) leave(below(from));
      this.#trail(from, to, out, into);
      if (!(inside(from, to) && (inside(p, from) || inside(from, p)))) enter(below(to));
      return;
    }
    if (real(from)) {
      leave(below(from));
      up(from).forEach((w, i) => out(w, i ? 4 : 3));
    } else {
      if (from) leave(up(p));
      out(root, from ? 6 : 7);
    }
    if (real(to)) {
      const path = up(to).reverse();
      path.forEach((w, i) => into(w, i === path.length - 1 ? 3 : 4));
      enter(below(to));
    } else {
      into(root, to ? 6 : 7);
      if (to) enter(up(p));
    }
  }
  setFocus(w, revert) {
    if (w && w !== 'pointer' && !this.s.screen.viewable(w)) throw new Refusal(8, w.id);
    const old = this.focus;
    this.focus = w;
    this.revert = revert;
    this.#focused(old, w, this.keyGrab ? 3 : NORMAL);
  }
  /** Windows that can no longer be seen let go of grabs and focus. */
  settle() {
    const { screen } = this.s,
      gone = w => w && w !== 'pointer' && !(this.s.windowAlive(w) && screen.viewable(w));
    if (gone(this.pointerGrab?.win)) this.ungrab();
    if (gone(this.keyGrab?.win)) this.ungrabKeys();
    if (gone(this.focus)) {
      let to = null;
      if (this.revert === 1) to = 'pointer';
      else if (this.revert === 2) {
        to = this.focus.parent;
        while (to && gone(to)) to = to.parent;
        to ??= 'pointer';
      }
      const old = this.focus;
      this.focus = to;
      this.#focused(this.s.windowAlive(old) ? old : null, to, NORMAL);
    }
    this.refresh();
  }
  leave(client) {
    if (this.pointerGrab?.client === client) this.ungrab();
    if (this.keyGrab?.client === client) this.ungrabKeys();
    this.hinted.delete(client);
  }
}
/** Key symbols for numbers first to first + n. */
export const symbols = (first, n) => Array.from({ length: n * WIDTH }, (_, i) => KEYS[first + Math.floor(i / WIDTH)]?.[i % WIDTH] ?? 0);
export { KEYS, MODIFIERS, WIDTH };
