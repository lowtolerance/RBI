# RGB15 experimental surface repair

Require the exact RGB15 token in the client’s RBI1 reply before using
`setup.rgb15 = 1`. Keep the previous paint path for other clients.
An RBI frame may contain **one** RGB15 edit across all edit groups. Existing
paint and mesh instructions can supply its prediction. A sender can compare
whole candidate packets with `Encoder.frame(candidate, false)` before committing
the selected frame.

```js
import { encodeRgb15, decodeRgb15 } from './index.mjs';

const data = encodeRgb15(prediction, target, width, height);
const edit = { k: 'rgb15', at: surfaceIndex, data };
const verified = decodeRgb15(prediction, data, width, height);
```

Both surfaces are row-major `Uint16Array` buffers containing RGB555, with
red in bits 0–4 and bit 15 clear. Pass the **full** retained width and height,
including any padding outside the viewport. The limit is 262,144 pixels.
The base is the surface immediately before this edit, after any preceding
edits in drawing order. The decoder checks both surfaces before copying the
result into retained storage. Failure invalidates the stream. Reset it before
resuming because earlier edits and packet history may already have advanced.

## Packet format

Opcode 21 carries the surface index and payload byte count as canonical
unsigned 32-bit wire integers, followed by the exact payload. Its size is
9 through 9 + 2 × width × height bytes. A mode byte precedes two little-endian
32-bit checksums for the base and result. Start each checksum at 0x811c9dc5.
For width, height, then each pixel value in order, XOR the whole integer into
the accumulator and multiply by 0x01000193 modulo 2³². This diagnostic cannot
authenticate input.

| Mode | Body |
| --- | --- |
| 0 | No change, empty body |
| 1 | All pixels as little-endian 16-bit integers |
| 2 | Range-coded repair |
| 3 | Two signed offset bytes followed by a range-coded repair |
| 4 | Two signed offset bytes only |

Offsets select the source at (x + dx, y + dy) in the original prediction.
Each component is within ±16 and the shifted region must overlap. Uncovered
pixels retain their original values. The range coder reuses matching pixels
from the prediction and nearby reconstructed colors, then codes remaining
green and chroma differences. Its model resets on each edit. The exact bit
layout is experimental and defined by `rgb15.mjs`.

Run the codec and packet tests with `node --test rgb15.test.mjs`.
