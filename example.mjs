// One loopback board. No login, external connections, media files or emulator.
import { createServer } from 'node:net';
import { Encoder, quantize, terminal } from './index.mjs';

const config = { size:[160,96], colors:[0x071329] };
const server = createServer(socket => {
  socket.setNoDelay(true);
  let session = 1, sequence = 0, encoder, timer, pending = '', started = false;
  const reset = () => {
    clearTimeout(timer);
    started = false;
    sequence = 0;
    encoder = new Encoder();
    socket.write(terminal.setup(config, [], session));
  };
  const next = () => {
    if (socket.destroyed) return;
    if (++sequence > 300) {
      socket.end(terminal.end(session) + '\r\nRBI demo finished.\r\n');
      return;
    }
    const t = sequence / 15, x = Math.round(80 + 53*Math.cos(t)), y = Math.round(48 + 28*Math.sin(t));
    const draw = [
      ['fill',0,96,0], ['line',80,48,x,y,0x438295,1,1],
      ['disc',80,48,7,0xffae46], ['disc',x,y,4,0x77fff4],
    ];
    const bytes = encoder.frame({list:quantize(draw,1,...config.size)});
    const state = { kind: sequence === 1 ? 'snapshot' : 'delta', bytes: Buffer.of(x,y) };
    const ok = socket.write(terminal.frame(bytes,session,sequence,state));
    const sentSession = session;
    function schedule() {
      if (sentSession === session && !socket.destroyed) timer=setTimeout(next,1000/30);
    }
    if (ok) schedule();
    else socket.once('drain',schedule);
  };
  const timeout = setTimeout(() => socket.end('Use Relay with the TAF Auto profile.\r\n'), 4000);
  socket.on('data', data => {
    pending = (pending + data.toString('latin1')).slice(-4096);
    const end = pending.indexOf('\x1b\\');
    if (end < 0) return;
    const msg = pending.slice(0,end+2);
    pending = pending.slice(end+2);
    const start = msg.lastIndexOf('\x1bP');
    if (!encoder && start >= 0 && terminal.advertised(msg.slice(start))) return reset();
    const answer = terminal.reply(msg.slice(msg.lastIndexOf('\x1b_')));
    if (!encoder || answer?.session !== session) return;
    if (answer.type === 'reset') {
      if (++session > 3) return socket.end('RBI setup failed.\r\n');
      reset();
    } else if (!started) {
      clearTimeout(timeout);
      started = true;
      next();
    }
  });
  socket.on('error', () => socket.destroy());
  socket.on('close', () => { clearTimeout(timer); clearTimeout(timeout); });
  socket.write(terminal.probe);
});
server.listen(0,'127.0.0.1', () => {
  console.log('Relay • Raw TCP • 127.0.0.1 • port ' + server.address().port + ' • TAF Auto');
  console.log('Each connection runs for 300 frames. Press Ctrl+C to stop the listener.');
});
