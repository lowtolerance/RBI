# MESH1 experimental surface edit

Require the full MESH1 token in the terminal's RBI1 capability reply before
using this extension. Declare mesh equal to 1 in setup. Clients that only
offer RBI1 can continue using paint, sheet and shape commands. A stream reset
discards all resource slots. A missing resource or invalid command invalidates
the current stream. No shader source, bytecode or host addresses cross the wire.

A packet can contain one mesh edit. The encoder accepts an object with k
equal to mesh, surface index at, and commands. Opcode 20 carries unsigned
surface index and command count, then one unsigned length per command followed
by that command's signed wire integers. Matrix, geometry and texture slots
persist per scene. Depth clears to 65536 at each edit. Targets are RGB555,
red in bits 0–4. Use sheet with the corresponding palette to display them.

| Command | Signed fields following opcode |
| --- | --- |
| 0 | Slot 0–255, width, height, row-major RGB555 pixels with optional bit 15 for coverage |
| 1 | Twelve Q12 entries of a row-major affine 3 by 4 matrix operating on pixel coordinates and depth |
| 2 | Geometry slot 0–2047, changed-field mask, then deltas in increasing bit order |
| 3 | Geometry slot, texture slot or −1, equation, constant, opacity, fog color, fog start and end depth, flags, x and y offsets, depth bias |

Each geometry slot holds three vertices. Each vertex stores x and y in
sixteenths of a pixel, depth, u and v in 32nds of a texel, positive reciprocal
W weight and RGB888 tint. First definition requires mask 2097151. Subsequent
updates add deltas to retained fields. Draw offsets are in sixteenths.
Interpolated depth must lie within 0 through 65535 and samples outside the
surface are discarded. The caller must clip vertices crossing the camera plane
before projection. Texture coordinates are interpolated with reciprocal W.
Nearest filtering is used. Flags 1, 2, 4 and 8 select depth less-than test,
depth write, wrap instead of clamp, and alpha cutout respectively.

The low-to-high nibbles of the equation select A, B, C and D for
(A − B) × C + D in normalized channels. Values 0–4 select black, white,
vertex tint, texture and constant. Fog is linear with depth and disabled
when endpoints coincide. Opacity 0–255 applies source-over blending after fog.
The format supports one equation per draw. It is independent of console state.

Maximum dimensions per texture are 64 by 64. One edit accepts up to 2,048
commands, 131,072 integer fields, 65,536 uploaded texels, 1,048,576 surface
pixels and 1,048,576 candidate raster samples. A sender evaluating optional
edits can fork retained state with new Mesh(previous) and draw against a
scratch surface. Only commit the chosen dictionary and resources.
