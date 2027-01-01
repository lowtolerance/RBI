import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Mesh,TEXTURE,TINT,MODULATE,UNIT,Engine,Encoder,quantize} from './index.mjs';

const surface=()=>({w:8,h:8,b:new Uint16Array(64)});
function tri(slot,color,z=0,q=1){
  return [2,slot,2097151, 0,0,z,0,0,1,color, 128,0,z,64,0,q,color, 0,128,z,0,0,1,color];
}
function draw(slot,tex=-1,eq=TINT,flags=3){
  return [3,slot,tex,eq,0,255,0,0,0,flags,0,0,0];
}
const texture=[0,0,2,1,31,992];
test('perspective correct 2:1 reciprocal W and texture persistence',()=>{
  const gpu=new Mesh(), s=surface();
  gpu.run(s,[texture,tri(0,0xffffff),draw(0,0,TEXTURE)]);
  assert.equal(s.b[3],31);
  gpu.run(s,[tri(1,0xffffff,0,2),draw(1,0,MODULATE)]);
  assert.equal(s.b[3],992);
});
test('depth rejection, clip volume, translation, and geometry deltas',()=>{
  const gpu=new Mesh(),s=surface();
  gpu.run(s,[tri(0,0xff0000,15),tri(1,0xff00,16),draw(0),draw(1)]);
  assert.equal(s.b[0],31);
  const m=UNIT.slice();m[3]=8192;
  gpu.run(s,[[1,...m],[2,1,1,16],draw(1)]);
  assert.equal(s.b[0],31);assert.equal(s.b[4],992);
  s.b.fill(0);
  gpu.run(s,[tri(2,0xffffff,-1),draw(2)]);
  assert.equal(s.b.some(Boolean),false);
  const d=draw(1);d[10]=-1600;gpu.run(s,[d]);assert.equal(s.b.some(Boolean),false);
});
test('constant combiner, linear fog, alpha blend, and cutout',()=>{
  const gpu=new Mesh(),s=surface(),d=draw(0,-1,0x104);
  d[4]=0xff0000;d[6]=0xff;d[8]=100;d[5]=128;
  gpu.run(s,[tri(0,0x00ff00,50),d]);
  assert.equal(s.b[0],8+8*1024);
  gpu.run(s,[texture,draw(0,0,TEXTURE,8)]);
  assert.equal(s.b[0],8+8*1024);
});
test('decoder rejects unknown or excessive work and undeclared capability',()=>{
  const gpu=new Mesh(),s=surface();
  for(const cmd of [[2,0,1,2],[0,0,65,4],[3,0], [5], [1,0], [2,0,2097151]])
    assert.throws(()=>gpu.run(s,[cmd]));
  const encoder=new Encoder();
  const packet=encoder.frame({groups:[[{k:'mesh',at:0,commands:[tri(0,0xff00),draw(0)]}]]});
  assert.throws(()=>new Engine({size:[8,8],surfaces:[[8,8]]}).frame(packet),/MESH1/);
});
test('ordered wire round trip with retained texture and translated mesh',()=>{
  const e=new Engine({size:[8,8],mesh:1,surfaces:[[8,8]],colors:Array.from({length:32768},(_,i)=>i)});
  const w=new Encoder();
  const list=quantize([['sheet',0,-1,0,8,0,0,256,0,0,256,1,-1,0,0,0]],1,8,8);
  const frame=commands=>e.frame(w.frame({list,groups:[[{k:'mesh',at:0,commands}]]})).picture;
  assert.equal(frame([texture,tri(0,0xffffff),draw(0,0,TEXTURE)])[4],992);
  const d=draw(0,0,TEXTURE);d[10]=32;
  assert.equal(frame([d])[4],31);
});
