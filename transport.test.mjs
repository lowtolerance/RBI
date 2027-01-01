import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';
import { Engine, Encoder, quantize, terminal as t } from './index.mjs';

// Independent unpacking of a complete trusted test message.
function body(wire, type, session, seq) {
  const chunks = wire.split('\x1b\\');
  assert.equal(chunks.pop(), '');
  const prefix = ['RBI1',type,session,seq,''].join(';');
  const joined = chunks.map((s,i) => {
    const header = '\x1b_' + prefix + i + ';' + Number(i+1<chunks.length) + ';';
    assert(s.startsWith(header));
    assert(s.length <= header.length + 4096);
    return s.slice(header.length);
  }).join('');
  const message = Buffer.from(joined, 'base64');
  const payload = message.subarray(0,-4);
  assert.equal(message.readUInt32LE(payload.length),crc32(payload,crc32(prefix)));
  return payload;
}
test('XTVERSION and receipts require a complete, exact token',()=>{
  assert(t.advertised('\x1bP>|TAF Relay Native IDX1 RBI1\x1b\\'));
  for (const x of ['RBI10','RBI','IDX1','X-RBI1']) assert(!t.advertised('\x1bP>|Test '+x+'\x1b\\'));
  assert.deepEqual(t.reply('\x1b_RBI1;A;5;0\x1b\\'),{type:'ready',session:5,sequence:0});
  assert.deepEqual(t.reply('\x1b_RBI1;N;5;23\x1b\\'),{type:'reset',session:5,sequence:23});
  assert.equal(t.reply('\x1b_RBI1;A;5;23\x1b\\'),null);
  assert.equal(t.reply('\x1b_RBI1;N;0;0\x1b\\'),null);
  assert.equal(t.end(5),'\x1b_RBI1;E;5\x1b\\');
});
test('palette differences reproduce every value and leave the sender unchanged',()=>{
  const colors=Array.from({length:65536},(_,i)=>i*129);
  const setup={size:[40,30],colors};
  const data=JSON.parse(inflateSync(body(t.setup(setup,[],7),'S',7,0)));
  let x=0;
  assert.deepEqual(data.colorDeltas.map(d=>x+=d),colors);
  assert.equal(setup.colors.length,65536);
});
test('state is optional, opaque, chunkable and independent of the engine dictionary',()=>{
  const encoder=new Encoder(), engine=new Engine({size:[64,48],colors:[0x101010]});
  for(let i=1;i<=3;i++){
    const list=quantize([['fill',0,48,0],['disc',20+i,20,6,0xffaa55]],1,64,48);
    const packet=encoder.frame({list});
    const state=i===3?undefined:{kind:i===1?'snapshot':'delta',bytes:Buffer.alloc(i===1?65536:1,255)};
    let data=body(t.frame(packet,7,i,state),['','K','D','F'][i],7,i);
    if(state) {
      const n=data.readUInt32LE(0);
      assert.deepEqual(data.subarray(4,4+n),state.bytes);
      data=data.subarray(4+n);
    }
    assert.deepEqual(data,packet);
    assert.equal(engine.frame(data).picture[20*64+20+i],0xffaa55);
  }
});
test('invalid IDs, sequence rollover, state type and oversize data fail locally',()=>{
  const b=Buffer.of(0,1);
  for(const n of [0,-1,4294967296,1.5,NaN]) {
    assert.throws(()=>t.frame(b,1,n)); assert.throws(()=>t.frame(b,n,1));
  }
  assert.throws(()=>t.frame(b,1,1,{kind:'command',bytes:b}));
  assert.throws(()=>t.frame(b,1,1,{kind:'snapshot',bytes:Buffer.alloc(65537)}));
  assert.throws(()=>t.frame(Buffer.alloc(4194305),1,1));
});
