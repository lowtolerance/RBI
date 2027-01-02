// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Sends a log through SCENE3, checks that both ends agree after every packet, and says what it cost.
// SCENE3_ROOT=TAF-Retro/experiments/gamecube-scene node check.mjs run.cap [packets.bin] [frames] [skip]
import { openSync, writeSync } from 'node:fs'; import { resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
import { frames } from './log.mjs';
const root = pathToFileURL(resolve(process.env.SCENE3_ROOT ?? '../../TAF-Retro/experiments/gamecube-scene') + '/').href, { Encoder } = await import(root + 'encoder.mjs'), { Scene } = await import(root + 'scene.mjs');
const [, , file, out, most = 1e9, skip = 60] = process.argv; if (out?.endsWith('.cap')) throw Error('That would write over a recording');
// Direct3D 9's log says so in its first record.
const nine = frames(file).next().value?.find(r => r.op === 'device')?.u[2] === 9, { Reader } = await import(nine ? '../../d3d9/scene/reader.mjs' : './reader.mjs');
const R = new Reader(), E = new Encoder(), S = new Scene(), fd = out && openSync(out, 'w'), sizes = [], ms = [[], []], calls = [], parts = []; let n = 0, was = {}; E.measure = process.env.PARTS === '1';
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
for (const list of frames(file)) {
  if (n >= most) break; n++; let t = performance.now(); const f = R.frame(list); ms[0].push(performance.now() - t); t = performance.now(); const p = E.frame(f); ms[1].push(performance.now() - t); calls.push(f.draws.length);
  S.next(p); const bad = what => { throw Error(`The client has different ${what} at ${n}`); }; if (E.measure) { const now = { ...E.sizes }; parts.push(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (was[k] ?? 0)]))); was = now; }
  if (S.draws.length !== E.draws.length || S.draws.some((d, i) => d.mesh !== E.draws[i].mesh || !same(d.nodes, E.draws[i].nodes) || !same(d.lamps, E.draws[i].lamps) || !same(d.paths, E.draws[i].paths) || !same(d.colors, E.draws[i].colors) || !same(d.hide, E.draws[i].hide))) bad('drawing calls'); if (S.nodes.length !== E.nodes.length || S.nodes.some((m, i) => !!m !== !!E.nodes[i] || (m && !same(m, E.nodes[i])))) bad('matrices');
  for (const d of f.draws) { const m = S.meshes.get(E.known[1].get(d.mesh.id)); if (!m || m.n !== d.mesh.n) bad('models'); if ((n % 20 === 0 || d.mesh.rev) && !same(m.pos, d.mesh.pos)) bad('places'); }
  sizes.push(p.length); if (fd) { const h = Buffer.alloc(4); h.writeUInt32LE(p.length); writeSync(fd, h); writeSync(fd, p); }
}
const late = (a, rate) => { let q = 0, k = 0; for (const b of a) { q = Math.max(0, q + b - rate / 60); if (q / rate > 0.05) k++; } return +(k / a.length * 100).toFixed(1); };
const play = sizes.slice(+skip), at = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)], sum = a => a.reduce((x, y) => x + y, 0);
console.log(JSON.stringify({ file: file.split(/[\\/]/).at(-1), frames: n, median: at(play, 0.5), mean: Math.round(sum(play) / play.length), p90: at(play, 0.9), p99: at(play, 0.99), largest: Math.max(...play), loadingKB: Math.round(sum(sizes.slice(0, +skip)) / 1000), totalKB: Math.round(sum(sizes) / 1000), draws: at(calls, 0.5), mostDraws: Math.max(...calls), readMs: +(sum(ms[0]) / n).toFixed(1), writeMs: +(sum(ms[1]) / n).toFixed(1), slowest: +at(ms[0].map((v, i) => v + ms[1][i]), 0.99).toFixed(1), late: { '56k': late(play, 6000), '256k': late(play, 32000), '1M': late(play, 125000), '4M': late(play, 500000) } }));
if (E.measure) { const P = parts.slice(+skip); console.log('Parts, packed alone, mean / median:', Object.keys(was).map(k => `${k} ${(sum(P.map(q => q[k])) / P.length).toFixed(1)} / ${at(P.map(q => q[k]), 0.5)}`).join(', ')); }
console.log('Not drawn exactly:', Object.fromEntries(R.notes));
