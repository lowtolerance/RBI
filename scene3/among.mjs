// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// PLACE2: one stream for shapes and scenes among text. Each packet starts with what it is for. VECTOR1.md describes it.
const u = (b, v) => { while (v > 127) { b.push(v % 128 | 128); v = Math.floor(v / 128); } b.push(v); }, join = (head, packet) => { const b = new Uint8Array(head.length + packet.length); b.set(head); b.set(packet, head.length); return b; };
/** The setup's first part. Say where things are with P messages, as for PLACE1. */
export const AMONG = { vector: 1, place: 1, scenes: 1 };
/** How many scenes a client holds at once. */
export const SCENES = 4;
/** A VECTOR1 packet. */
export const shapes = packet => join([0], packet);
/** A SCENE3 packet for one canvas. With a size it starts a new scene, and has to come from a new encoder. */
export function scene(id, packet, size) { const b = [size ? 2 : 1]; u(b, id); if (size) { u(b, Math.max(1, Math.min(8192, Math.round(size[0])))); u(b, Math.max(1, Math.min(8192, Math.round(size[1])))); } return join(b, packet); }
/** A canvas that is gone. */
export function over(id) { const b = [3]; u(b, id); return Uint8Array.from(b); }
/** Takes a packet apart again: { op, id, size, packet }. */
export function open(b) { let i = 1; const n = () => { let v = 0, k = 1, c; do { c = b[i++]; v += (c & 127) * k; k *= 128; } while (c & 128); return v; }, op = b[0]; if (!op) return { op, packet: b.subarray(1) }; const id = n(); return { op, id, ...(op === 2 && { size: [n(), n()] }), packet: b.subarray(i) }; }
