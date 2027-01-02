// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// WebGL by instruction: what a page's WebGL canvases draw, as SCENE3 packets. context.mjs is the page's side.
import { webgl } from './context.mjs';
import { Reader, check } from './reader.mjs';
import { Encoder } from '../scene3/encoder.mjs';
export { webgl, Reader, Encoder };
const { OPS } = webgl({});
// source(from) gives { w, h, px } for a picture or another canvas. back: the page's color behind the canvas.
export function createWebGL({ source, back = [0, 0, 0] } = {}) {
  const all = new Map(), canvas = id => { let c = all.get(id); if (!c) { c = { reader: new Reader(), encoder: new Encoder(), fresh: true, drew: false }; c.reader.ops = OPS; c.reader.source = source; c.reader.page = back; c.encoder.level = 6; all.set(id, c); } return c; };
  const renew = c => { c.reader.shown = false; c.encoder = new Encoder(); c.encoder.level = 6; c.fresh = true; };
  return {
    /** Questions the page waits for. */
    ask(what, v) { if (what === 'compile') return check(v); const c = canvas(v.canvas); if (what === 'link') return c.reader.link(v); c.reader.note(what === 'unread' ? 'pixels read back' : String(v.text).slice(0, 80)); return {}; },
    /** One list from the page. */
    take(id, buffer) { const c = canvas(id), n = c.reader.main.draws.length; const t = performance.now(); c.reader.take(new Uint32Array(buffer)); c.ms = (c.ms ?? 0) + performance.now() - t; if (c.reader.main.draws.length !== n || c.reader.main.cleared) c.drew = true; },
    has: id => all.has(id), drop(id) { all.delete(id); }, get ids() { return [...all.keys()]; },
    /** The next packet starts a new stream. */
    again() { for (const c of all.values()) renew(c); },
    /** The same for one canvas, which then sends what it shows even if nothing new is drawn. */
    renew(id) { const c = all.get(id); if (c) renew(c); },
    /** What one canvas shows now, or undefined if it has not changed. */
    packet(id) { const c = all.get(id); if (!c || !(c.drew || (c.fresh && c.last))) return; const t = performance.now(), size = c.reader.canvas.join(); if (c.size !== size) { if (c.size) renew(c); c.size = size; } const scene = c.drew ? c.reader.scene() : { ...c.last }, fresh = c.fresh; c.last = scene; c.drew = c.fresh = false; if (fresh) scene.keep = false; const bytes = c.encoder.frame(scene), ms = (c.ms ?? 0) + performance.now() - t; c.ms = 0; return { bytes, ms, notes: Object.fromEntries(c.reader.notes), fresh, width: c.reader.canvas[0], height: c.reader.canvas[1], calls: scene.draws.length }; },
    notes: id => Object.fromEntries(all.get(id)?.reader.notes ?? []),
  };
}
