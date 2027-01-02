# VECTOR1 · experimental

Pictures sent as shapes, paints and words. For sources that draw in two dimensions: a canvas, a chart library, a vector file, a windowing toolkit. It names none of them.

The server keeps no picture. It compares this frame's calls with the last frame's and sends the difference. The client draws on surfaces that stay as they are until something draws over them, so a source that never clears works too.

[vector.mjs](vector.mjs) is the client, [vector-encoder.mjs](vector-encoder.mjs) the server half and [vector-raster.mjs](vector-raster.mjs) the drawing. First used by [Carrier](https://github.com/lowtolerance/Carrier/tree/experimental/canvas-by-instruction/experiments/canvas-by-instruction), where the measurements are.

```js
import { Player, VectorEncoder } from './index.mjs';

const writer = new VectorEncoder(), display = new Player();
const ball = x => [
  { kind: 'size', surface: 1, n: [320, 200] },
  { kind: 'fill', surface: 1, m: [1, 0, 0, 1, 0, 0], shape: [['a', x, 90, 12, 12, 0, 0, Math.PI * 2, 0]], color: [255, 200, 0], style: {} },
];
for (let x = 20; x < 300; x += 2) display.frame(writer.frame(ball(x), { shown: [1] }));
// display.surfaces.get(1) is {w, h, data, words}, data being RGBA.
```

## What keeps it small

- **Shapes start at nought.** One that moved is the same shape in another place, even if the source wrote out new coordinates.
- **Steady movement is free.** Each number of each call may count from where its last step would have taken it.
- **Calls are paired across frames**, by what they use and where they are, so one that appears or goes does not disturb the rest.
- **Things change in place.** A curve with new points, a gradient with new colors or a score with new digits keeps its number and sends what differs.
- **Raw pixels** go the cheapest of five ways: new colors for the same pattern, movements and patches from [paint.mjs](paint.mjs), differences, a color table, or as they are.

## Packet

One byte, 1 for raw Deflate with the last 32 KB as the dictionary and 0 for plain. Then, with `u` an unsigned number of 7 bits a byte, low bits first, and `v` a signed one (0, -1, 1, -2 and so on):

| Part | Contents |
| --- | --- |
| Forget | A count, then u pool and u number. Pools: strings, styles, pictures, paints, shapes, surfaces |
| On view | u 0, or 1 and then a count and surface numbers |
| Strings | A count, then each: number, length, UTF-8 |
| Styles | A count, then each: number, blending, line end, line join, text side, text height, flags (1 even-odd, 2 smooth), width, miter, v dash start, and a counted dash list. Lengths in 1/1024 |
| Pictures | A count, then each: number, way, and what that way needs |
| Paints | A count, then each: number, kind (linear, radial, conic, pattern), and its numbers. Gradients start at nought as shapes do |
| Shapes | A count, then each: number, and either 0, unit, commands and numbers, or 1 and differences from before |
| Calls | How many, then runs of same, skipped and new. Then which columns changed, which count from the last step, and the numbers a column at a time. New calls follow, also by column |

A number that is used again replaces what it stood for. Numbers start at 1.

**Call:** 24 whole numbers: kind, surface, thing, paint, style, clip, four of the matrix in 1/16384, x and y in 1/64 pixel, the paint's place from there, red, green, blue, strength in 1/4096, and six of its own in 1/1024 or whole.

| Kind | Draws |
| --- | --- |
| rect, clear | Width and height |
| fill, stroke | A shape |
| clip | Nothing. It narrows the clip it names, and later calls in the packet may name it by its place among clips |
| image, copy | Part of a picture or surface: x, y, width, height, then the size to make it |
| text | A string, by its font size. It stays a string: the client uses its own letters |
| put | Part of a picture as it is, holes and all |
| size | Makes a surface, or empties it |

**Shape commands:** m, l, q, c, z as in SVG. a is an arc (center, two radii, turn, start, end, backward), r a rectangle, t an arc between two lines, M a matrix for the commands after it.

## Words

A surface has words beside its pixels: text, place, size, side and color. They go when something more than 60% solid covers their middle, and all go when it covers the surface. A terminal can show them as real characters, which also keeps them readable, searchable and speakable.

## Limits

`LIMITS` in vector.mjs: 4 MiB a packet, 48 MiB unpacked, 60,000 calls, surfaces up to 4,096 a side, and 16 million pixels in all surfaces and pictures. The player checks every number it looks things up with. After a bad packet it refuses all others, and the stream has to start again with a new encoder.

It does not bound drawing time. A small packet can ask for a lot of overlapping paint.

## In a terminal

[Relay](https://github.com/lowtolerance/Relay/blob/experimental/vector1/rbi/VECTOR1.md) draws this natively on its branch of the same name and lists `VECTOR1` in its XTVERSION reply. Framing, receipts and recovery are [RBI1's](PROTOCOL.md). The setup is:

    {"setup":{"vector":1,"at":[10,2,60,20],"back":1052732},"images":[]}

`at` is where the picture goes, as column, row, columns and rows. Without it, the picture fills the grid. `back` is the color behind it as one number, and black if left out. Each frame's packet is one of the packets above. The first surface on view is shown.

After a reset, send a new setup and then a packet from a new encoder that holds everything: each surface's size, its pixels as a `put`, and its words.

## Among text: PLACE1

A client that also lists `PLACE1` can show surfaces in the middle of a text screen, whole or in part. The setup says so, and then has neither `at` nor `back`:

    {"setup":{"vector":1,"place":1},"images":[]}

Nothing shows until the host says where, which it may do at any time after the client is ready:

    ESC _ RBI1;P;session;place;place... ST

Each place is whole numbers with commas between: surface, x, y, columns, rows, color behind it, and then x, y, columns and rows for each window. The first set is where the whole picture goes, which may reach beyond the screen. The windows are the parts of it to show, on the screen and inside the picture. So a menu over the middle leaves four windows, and a picture scrolled half away leaves one. No windows, or no places, shows nothing, and the pictures go on unseen.

The message has no number and gets no answer. Send it with the text it belongs to. Up to 16 places and 64 windows. Placed pictures stay through scrolling, clearing and resizing of the text, except that a resize hides them until the next message. A full reset or a switch of screens ends them.

[TAF](https://github.com/lowtolerance/TAF/blob/experimental/rbi-pictures/docs/pictures.md) sends this, and [Carrier](https://github.com/lowtolerance/Carrier/tree/experimental/canvas-in-page) uses it for canvases on web pages.

## Scenes as well: PLACE2

A client that lists `SCENE3` and `PLACE2` takes 3D scenes in the same stream, for pages that have both. The setup then says so:

    {"setup":{"vector":1,"place":1,"scenes":1},"images":[]}

Everything about places stays as above. Only the packets differ. Each starts with an unsigned number, 7 bits to a byte with the low bits first, that says what it is for:

| Number | Then | Meaning |
| ---: | --- | --- |
| 0 | a VECTOR1 packet | Shapes |
| 1 | id, a SCENE3 packet | The next step of a scene |
| 2 | id, width, height, a SCENE3 packet | A new scene, from a new encoder. Replaces one with the same id |
| 3 | id | A scene that is over |

Width and height are the canvas's, up to 8,192. The scene fills as much of the middle of its 640 x 480 as has that shape, and only that part is shown. Ids stand where surfaces do in a place, and should not be used by surfaces too. A client holds four scenes at once. One out of sight goes on without being drawn. Scenes have no sound here.

[scene3/among.mjs](scene3/among.mjs) writes and reads these labels.

## Not there yet

- No shadows or filters, and no letter shapes. Turned or stretched words are only placed.
- The player here is JavaScript and takes 20 to 120 ms for a busy 640 x 400 picture. Relay's takes 4 to 9.
- Without PLACE1, only one surface can be shown in a terminal.
- Edges are within about 1/64 pixel of where the source put them.
