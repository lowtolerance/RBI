# GEO1 retained geometry

GEO1 draws indexed objects onto a persistent RGB555 surface. Object, matrix
and texture slots survive between packets in one scene. Changing a camera
or moving an instance usually needs one matrix delta and a draw. Surface
pixels persist until changed, so the sender also accounts for exposed
backgrounds.

Require the complete `GEO1` capability token alongside `RBI1` and request
`geo: 1` in setup. Other edits and capabilities remain independent. Each
packet may contain one geometry edit across all groups. It runs in order
at its position in the group. Reset clears every slot. Invalid commands,
missing resources and excessive work invalidate the stream.

## Example

This example defines a square with four shared vertices and two triangles.
The second edit moves its drawing position two pixels to the right. Use
the normal paint or repair path when earlier pixels need erasing.

```js
import { Encoder, Geometry, GEO_UNIT, geoMatrix } from './index.mjs';

const writer = new Encoder();
const gpu = new Geometry();
const surface = { w: 32, h: 32, b: new Uint16Array(32 * 32) };
const square = [0, 0, 4, 2, 0,0,0, 8,0,0, 8,8,0, 0,8,0, 0,1,2, 0,2,3];
const draw = [2, 0, 5, 31, 0];
const update = commands => {
  gpu.run(surface, commands);
  return writer.frame({ groups: [[{ k: 'geo', at: 0, commands }]] });
};
const first = update([square, geoMatrix(5, GEO_UNIT), draw]);
const moved = GEO_UNIT.slice();
moved[3] = 2 * 4096;
const second = update([geoMatrix(5, moved, gpu.matrices[5]), draw]);
```

Display the surface using the ordinary sheet operation and an RGB555
palette. To compare plans, use `new Geometry(gpu)`, a scratch surface,
and `writer.frame(frame, false)`. Commit only the selected resources,
surface and encoder history. The matrix helper accepts the prior matrix
for that instance, returns a delta command, and returns null for an
unchanged matrix. Filter out null commands. When reusing a slot for a
different object, continue using the matrix already in the slot as the
delta base.

## Wire layout

Opcode 22 carries the unsigned surface index (0–63) and command count.
Each command starts with its unsigned field count followed by that many
zigzag signed integers, including the command number. Integers use
canonical unsigned 32-bit variable-length encoding with low groups of
seven bits first and bit 7 indicating continuation.

| Command | Fields after the command number |
| --- | --- |
| 0 | Object slot, vertex count, triangle count, all XYZ triples, then triangle index triples |
| 1 | Matrix slot, 16-bit nonzero mask, one delta for each set bit in increasing bit order |
| 2 | Object slot, matrix slot, flat RGB555 color, flags |
| 3 | Texture slot, width, height, row-major texels |
| 4 | Object slot, vertex count, triangle count, all XYZUV tuples, then triangle index triples |
| 5 | Object slot with UVs, matrix slot, texture slot, flags |

Object and matrix slots range from 0 to 255 and texture slots from 0
to 127. Object or texture uploads replace their slots. A draw uses the
resources current at that command. Each object has 1–128 vertices and
1–256 triangles. Indices start at zero. XYZ coordinates are signed
16-bit integers. UV coordinates range from −8,388,607 to 8,388,607 in
units of 1/32 texel. Textures are 1–64 texels per side. Red occupies
bits 0–4, green 5–9, blue 10–14. Texture bit 15 marks coverage.

Matrices contain 16 row-major Q12 coefficients from −1,073,741,823 to
1,073,741,823. Mask bit zero selects the first coefficient. The first
definition adds all 16 values to zero and requires mask 65535. Every
subsequent definition adds deltas to retained values, including when
all bits are set. The maximum absolute delta is 2,147,483,646.

## Projection and rasterization

Multiply the column vector (x,y,z,1) by the matrix to obtain (X,Y,Z,W).
Divide X, Y and Z by W. Include viewport mapping in the matrix. X grows
rightward and Y downward in pixels. Round projected X and Y to the nearest
sixteenth using JavaScript Math.round. Exclude a triangle if any vertex
has W ≤ 0 or an absolute rounded screen coordinate over 1,048,576 pixels.
Senders should clip geometry crossing the camera plane first.

Draw triangles in index order. Both windings are accepted. Degenerate
triangles are skipped. Test pixel centers with inclusive triangle edges,
so adjacent faces may both draw a shared edge. Interpolate Z/W linearly
on screen, round using Math.round, and reject depths outside 0–65535.
For textured draws interpolate U/W, V/W and 1/W, divide the first two
by the last, and floor the resulting texel coordinates. Apply the address
mode to both axes. A covered sample replaces the destination color.

| Flag bit value | Effect |
| --- | --- |
| 1 | Require a strictly smaller depth than the stored value |
| 2 | Write depth after coverage succeeds |
| 4 | Wrap both axes instead of clamping, textured draws only |
| 8 | Skip texels with bit 15 clear, textured draws only |

Each edit starts with depth 65536. Unknown flags are invalid. The renderer
prepares and validates each edit before writing pixels or replacing retained
resources. Its return value reports submitted draws, transformed vertices,
submitted triangles, candidate samples and written fragments. The last
count includes repeated writes to a pixel.

| Limit per edit | Maximum |
| --- | ---: |
| Surface pixels including padding | 262,144 |
| Commands | 256 |
| Fields per command | 4,100 |
| Total command fields | 16,384 |
| Transformed vertices across draws | 2,048 |
| Submitted triangles across draws | 256 |
| Candidate samples | 16,384 |

Charge every surviving triangle its clipped bounding box area, rounding
the lower coordinates down and upper coordinates up to whole pixels.
This includes pixels that fail edge, depth or coverage tests.

## Adaptive senders

Use `encoder.prepare(frame)` to compress alternatives against one history.
Compare each returned `packet.length`, then call the winner's `commit()`
once to return that packet and advance the dictionary, list and audio
history. Keep lists and packets immutable. Attempting to commit an older
alternative fails. Commit the matching sender-side Geometry fork and
resource maps only for a chosen geometry packet. A slot first defined in
a discarded candidate must be defined again before a later draw can use it.
The existing `frame(frame, false)` dry run remains available.
