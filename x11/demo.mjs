// Runs programs on this X server and reports what each part cost. node x11/demo.mjs :20 twm xterm
import { spawn } from 'node:child_process';
import { XServer } from './server.mjs';

const [name = ':20', ...programs] = process.argv.slice(2),
  x = await new XServer().listen('/tmp/.X11-unix/X' + name.slice(1)),
  kids = programs.map(p => spawn(p, { shell: true, stdio: 'inherit', env: { ...process.env, DISPLAY: name } }));
let bytes = 0,
  frames = 0;
setInterval(() => {
  const p = x.frame();
  if (!p) return;
  bytes += p.length;
  frames++;
}, 33);
setInterval(() => console.log(`${frames} frames, ${bytes} bytes`), 2000).unref();
console.log(`X server on ${name}. Ctrl+C stops it.`);
process.on('SIGINT', () => {
  kids.forEach(k => k.kill());
  x.close();
  process.exit();
});
