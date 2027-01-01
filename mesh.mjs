// MESH1. Fixed-function, bounded, ordered edit. No executable shader input.
// Coordinates use Q4 screen pixels, depth in 0..65535, UV in Q5 texels,
// q is proportional to reciprocal clip W. Color is 0xRRGGBB.
// Color equation (A-B)*C+D; source nibbles from least to most significant:
// 0 black, 1 white, 2 interpolated tint, 3 texture, 4 constant.
export const MODULATE = 0x302;
export const TINT = 0x102;
export const TEXTURE = 0x103;
export const UNIT = [4096,0,0,0, 0,4096,0,0, 0,0,4096,0];
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
function check(n,max,min=0) {
  if (!Number.isSafeInteger(n) || n<min || n>max) throw RangeError('MESH1 bounds');
  return n;
}
function channel(s,tint,tex,color) {
  return s===0?0:s===1?255:s===2?tint:s===3?tex:color;
}
function shade(eq,v,t,k,fog,f,alpha,dst) {
  const x=channel(eq&15,v,t,k), y=channel(eq>>4&15,v,t,k);
  const z=channel(eq>>8&15,v,t,k), w=channel(eq>>12,v,t,k);
  const lit=clamp((x-y)*z/255+w,0,255);
  return Math.round(( (lit+(fog-lit)*f)*alpha+dst*(255-alpha))/255)>>3;
}
export class Mesh {
  constructor(previous) {
    // Updates replace immutable entries. A host may discard a trial.
    this.textures=previous ? previous.textures.slice() : [];
    this.geometry=previous ? previous.geometry.slice() : [];
    this.matrix=previous ? previous.matrix.slice() : UNIT.slice();
  }
  run(surface,commands) {
    const {w,h,b}=surface;
    check(w*h,1048576,1);
    const depth=this.depth?.length===b.length?this.depth:(this.depth=new Uint32Array(b.length));
    depth.fill(65536);
    let budget=1048576, uploads=0, fragments=0, triangles=0;
    check(commands.length,2048);
    for (const a of commands) {
      const op=a[0],slot=a[1];
      if (op===0) {
        check(slot,255);
        const width=check(a[2],64,1),height=check(a[3],64,1);
        check(uploads+=width*height,65536);
        if (a.length!==4+width*height) throw Error('MESH1 texture length');
        const data=new Uint16Array(width*height);
        for(let i=0;i<data.length;i++) data[i]=check(a[i+4],65535);
        this.textures[slot]={width,height,data};
      } else if (op===1) {
        if (a.length!==13) throw Error('MESH1 matrix');
        this.matrix=a.slice(1).map(v=>check(v,16777216,-16777216));
      } else if (op===2) {
        check(slot,2047);
        const mask=check(a[2],2097151,1), prev=this.geometry[slot];
        if (!prev && mask!==2097151) throw Error('MESH1 missing geometry');
        const v=prev?prev.slice():new Array(21);
        let n=3;
        for (let i=0;i<21;i++) if(mask&(1<<i)){
          const value=(prev?.[i]??0)+a[n++];
          v[i]=i%7===6?check(value,16777215):i%7===5?check(value,16777215,1):check(value,8388608,-8388608);
        }
        if(n!==a.length)throw Error('MESH1 vertex delta');
        this.geometry[slot]=v;
      } else if (op===3) {
        if(a.length!==13)throw Error('MESH1 draw');
        const v=this.geometry[check(slot,2047)],tex=this.textures[check(a[2],255,-1)];
        if(!v || (a[2]>=0&&!tex))throw Error('MESH1 missing resource');
        const eq=check(a[3],65535), constant=check(a[4],0xffffff), alpha=check(a[5],255);
        for(let j=0;j<16;j+=4)check(eq>>j&15,4);
        const fog=check(a[6],0xffffff),near=check(a[7],65535),far=check(a[8],65535,near);
        const flags=check(a[9],15),ox=check(a[10],131072,-131072),oy=check(a[11],131072,-131072);
        const bias=check(a[12],65535,-65535);
        const m=this.matrix;
        const vertex=i=>{
          const x=v[i]/16,y=v[i+1]/16,z=v[i+2],c=v[i+6];
          const transform=j=>(m[j]*x+m[j+1]*y+m[j+2]*z+m[j+3])/4096;
          return [transform(0)+ox/16,transform(4)+oy/16,transform(8)+bias,
            v[i+3]/32,v[i+4]/32,v[i+5],c>>16,c>>8&255,c&255];
        };
        const p=vertex(0),q=vertex(7),r=vertex(14);
        const dx=q[0]-p[0],dy=q[1]-p[1],ex=r[0]-p[0],ey=r[1]-p[1],det=dx*ey-dy*ex;
        if(Math.abs(det)<1e-8)continue;
        const x0=Math.max(0,Math.floor(Math.min(p[0],q[0],r[0]))),y0=Math.max(0,Math.floor(Math.min(p[1],q[1],r[1])));
        const x1=Math.min(w,Math.ceil(Math.max(p[0],q[0],r[0]))),y1=Math.min(h,Math.ceil(Math.max(p[1],q[1],r[1])));
        if(x1<=x0||y1<=y0)continue;
        if((budget-=(x1-x0)*(y1-y0))<0)throw Error('MESH1 work limit');
        triangles++;
        for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
          const sx=x+.5-p[0],sy=y+.5-p[1];
          const j=(sx*ey-sy*ex)/det,k=(sy*dx-sx*dy)/det,i=1-j-k;
          if(i<0||j<0||k<0)continue;
          const z=Math.round(i*p[2]+j*q[2]+k*r[2]),pos=y*w+x;
          if(z<0||z>65535||((flags&1)&&z>=depth[pos]))continue;
          let t=32767;
          if(tex){
            const u=i*p[5],v=j*q[5],l=k*r[5],d=u+v+l;
            let tx=Math.floor((u*p[3]+v*q[3]+l*r[3])/d),ty=Math.floor((u*p[4]+v*q[4]+l*r[4])/d);
            const W=tex.width,H=tex.height;
            tx=flags&4?((tx%W)+W)%W:clamp(tx,0,W-1);
            ty=flags&4?((ty%H)+H)%H:clamp(ty,0,H-1);
            t=tex.data[ty*W+tx];
            if((flags&8)&&!(t&32768))continue;
          }
          const f=far===near?0:clamp((z-near)/(far-near),0,1),dst=b[pos];
          let rgb=0;
          for(let c=0;c<3;c++){
            const shift=16-c*8,off=5*c;
            const tint=i*p[c+6]+j*q[c+6]+k*r[c+6];
            rgb|=shade(eq,tint,(t>>off&31)*255/31,constant>>shift&255,fog>>shift&255,f,alpha,(dst>>off&31)*255/31)<<off;
          }
          b[pos]=rgb;
          if(flags&2)depth[pos]=z;
          fragments++;
        }
      } else throw Error('MESH1 opcode');
    }
    return {triangles,fragments,uploads};
  }
}

export function readMesh(r) {
  const at=check(r.u(),63), count=check(r.u(),2048);
  let left=131072;
  const commands=Array.from({length:count},()=>{
    const n=check(r.u(),Math.min(left,4100),1);
    left-=n;
    return Array.from({length:n},()=>r.v());
  });
  return {k:'mesh',at,commands};
}
