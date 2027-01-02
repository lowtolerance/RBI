// Reading requests and building replies, little end first.
export class Reader {
  constructor(b, i = 0) {
    this.b = b;
    this.i = i;
  }
  u8() {
    return this.b.readUInt8(this.i++);
  }
  u16() {
    return this.b.readUInt16LE((this.i += 2) - 2);
  }
  i16() {
    return this.b.readInt16LE((this.i += 2) - 2);
  }
  u32() {
    return this.b.readUInt32LE((this.i += 4) - 4);
  }
  i32() {
    return this.b.readInt32LE((this.i += 4) - 4);
  }
  skip(n) {
    this.i += n;
    return this;
  }
  get left() {
    return this.b.length - this.i;
  }
  text(n) {
    return this.b.toString('latin1', this.i, (this.i += n));
  }
  rest() {
    return this.b.subarray(this.i);
  }
}
export class Writer {
  a = [];
  u8(...v) {
    for (const n of v) this.a.push(n & 255);
    return this;
  }
  u16(...v) {
    for (const n of v) this.a.push(n & 255, (n >> 8) & 255);
    return this;
  }
  u32(...v) {
    for (const n of v) this.a.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
    return this;
  }
  zero(n) {
    for (let i = 0; i < n; i++) this.a.push(0);
    return this;
  }
  bytes(b) {
    for (const v of b) this.a.push(v);
    return this;
  }
  text(s) {
    for (let i = 0; i < s.length; i++) this.a.push(s.charCodeAt(i) & 255);
    return this;
  }
  /** Fill up to a multiple of n. */
  pad(n = 4) {
    while (this.a.length % n) this.a.push(0);
    return this;
  }
  done() {
    return Buffer.from(this.a);
  }
}
/** An X error: its number and the value at fault. */
export class Refusal extends Error {
  constructor(code, value = 0) {
    super(`X error ${code} for ${value}`);
    this.code = code;
    this.value = value;
  }
}
