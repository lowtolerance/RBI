# DESK1 · experimental

Desktops, sent as what changes them. For sources that fill, copy and write letters: a window system, a toolkit, a remote screen. It names none of them.

Both ends keep the same surfaces. The host carries out each operation on its own copy and sends it, and the viewer does the same. [desk.mjs](desk.mjs) holds both halves. [Relay](https://github.com/lowtolerance/Relay/blob/experimental/desk1/rbi/DESK1.md) draws it natively.

```js
import { DeskPlayer, DeskStream } from './index.mjs';

const ALL = 0xffffffff, stream = new DeskStream(), viewer = new DeskPlayer();
const ops = [
  ['make', 0, 320, 200, 24],
  ['fill', 0, 0x336699, 3, ALL, [0, 0, 320, 200]],
  ['letter', 1, 2, 2, Uint8Array.of(255, 128, 128, 255)],
  ['text', 0, 0xffffffff, 3, [1, 10, 10, 1, 14, 10], [0, 0, 320, 200]],
];
for (const packet of stream.packets(ops, [[0, 0, 0, 0]])) viewer.frame(packet);
viewer.show(); // { w, h, pixels }, 0xRRGGBB
```

**Spending less.** A program may redraw a whole window to change one button, or upload its picture after every scroll. `DeskLog` in [thrift.mjs](thrift.mjs) keeps what a frame began with, splits the frame into parts that do not touch, and tries the heavier ones both ways: as the operations that made them, or as what changed in the pixels, written as copies, fills and puts. The smaller one is sent. The format and the viewer are the same either way.

```js
const desk = new Desk(), log = new DeskLog(desk, 2); // 2: a surface number you never use
log.add(['make', 0, 320, 200, 24]);                   // carries it out on desk as well
log.packets(stream, [[0, 0, 0, 0]], null);            // everything since the last call
```

To let somebody in later, start a new `DeskStream` and make, put and letter everything there is. `XServer.snapshot()` in [x11/server.mjs](x11/server.mjs) does this.

## Packet

One byte, 1 for raw Deflate with the last 32 KB unpacked as the dictionary and 0 for plain. Then, with `u` an unsigned number of 7 bits a byte, low bits first, and `v` a signed one (0, -1, 1, -2 and so on):

| Part | Contents |
| --- | --- |
| Head | One byte. 1: what is on view follows. 2: the pointer follows |
| On view | u count, then each: u surface, v x, v y, one byte, 1 to lay it over by its own opacity. The first gives the size |
| Pointer | u 0 to hide it, or a surface number plus 1, then v x and v y of the point that clicks. At most 256 by 256 |
| Operations | One byte each, then what it needs, until a 0 |

| | Operation | Needs |
| --- | --- | --- |
| 1 | make | u surface, width, height, bits a pixel. Starts at 0 |
| 2 | drop | u surface |
| 3 | fill | u surface, mixing, color, rectangles |
| 4 | copy | u surface, u from, mixing, v x and y to add to find each source pixel, rectangles. Reads what was there before |
| 5 | tile | u surface, u from, mixing, v x and y of the pattern's corner, rectangles |
| 6 | stencil | As tile, then a color for set pixels, one byte and, if that is 1, a color for the rest. Then rectangles |
| 7 | put | u surface, x, y, width, height, and pixels |
| 8 | letter | u number, width, height, one byte. 1: a bit a pixel. 0: a byte a pixel |
| 9 | free | u count, then v each letter, from the one before |
| 10 | text | u surface, one byte of mixing rule and 16 if new rectangles follow the color, color, perhaps rectangles, u count, u letters, v across, v down |
| 11 | blend | u surface, one byte of rule and 16 if new rectangles come last, a brush to paint with, a brush to paint through, v x, v y, u width, u height, perhaps rectangles |

**Blend** paints a box. Only what is inside the last rectangles sent, by text or blend, changes. Rules, for premultiplied colors: 0 clear, 1 replace, 2 keep, 3 over, 4 under, 5 in, 6 keep in, 7 out, 8 keep out, 9 atop, 10 under atop, 11 either, 12 add, 13 add what there is room for. [brush.mjs](brush.mjs) has the arithmetic, which both ends must follow to the last bit.

**Brush:** one byte, then what it needs.

| | Brush | Needs |
| --- | --- | --- |
| 0 | none | To paint through: everything |
| 1 | color | A color |
| 2 | surface | u surface, and a place |
| 3, 4 | linear, radial | A place, then v numbers in 1/65536 pixel: two points, or two circles as x, y and radius. Then u how many stops, and each: u from the one before in 1/65536, and alpha, red, green and blue in two bytes each, high first, not premultiplied |
| 5, 6 | shapes | Only to paint through. 5 has smooth edges, 6 sharp. u how many trapezoids, then ten runs of v in 1/65536 pixel: top, bottom, and x, y, x, y of a line on the left and one on the right. Top and the first x of each side count from the trapezoid before, and the others from top, bottom or that x |
| 7 | letters | Only to paint through. u how many, then runs: u letter, v left, v top, each from the one before |

**Place:** one byte: 0 nothing beyond the edges, 1 repeat, 2 stretch the edge, 3 repeat in a mirror, plus 4 to smooth and 8 if a matrix follows. Then v x and v y to add to a pixel's place, and perhaps six v, in 1/65536, two rows of three.

**Mixing:** one byte. The low four bits are one of the sixteen ways to combine new and old bits, 3 being to replace. 16 more means u follows, a mask of the bits that may change.

**Color:** u 0 and four bytes, alpha first, or the place from 1 in a list of the last 64, which it then heads. Premultiplied.

**Rectangles:** u count, then all x, all y, all widths and all heights, each v from the one before of its kind, in earlier packets too.

**Letters across:** v from the one before, less how far that same letter moved the pen last time.

**Pixels:** one byte. 1 or 2: u how many colors, the colors, then a bit or a byte for each pixel, or nothing for a single color. 3: four runs of bytes, alpha, red, green and blue, each from what its neighbors suggest.

## In a terminal

A terminal that can lists `DESK1` in its XTVERSION reply. Framing, receipts and recovery are [RBI1's](PROTOCOL.md). The setup is `{"setup":{"desk":1,"at":[x,y,columns,rows]},"images":[]}`, and without `at` the picture fills the grid. The viewer's own pointer takes the shape given.

Input uses what terminals have: `?1003` and `?1016` for the mouse in pixels, and the Kitty keyboard flags 1, 2 and 8 for keys going down and up. [x11/relay.mjs](x11/relay.mjs) is an example. It also asks `CSI 5 n` after each picture and sends no more than six that are unanswered, so a slow line does not fall behind.

## Limits

`LIMITS` in desk.mjs. 100,000 trapezoids and 1,024 stops in a brush. 4 MiB a packet, 48 MiB unpacked. `DeskStream` splits larger work over several packets.
