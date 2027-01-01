# SCENE1 · whole scenes

The host sends models, matrices, textures and shading steps. The client keeps them and draws every picture itself. No pixels are sent and nothing is repaired, so the result is close to the source, not exact.

A SCENE1 stream is separate from the ordinary engine. It shares only the RBI1 framing in [PROTOCOL.md](PROTOCOL.md).

## Start

Require the complete `SCENE1` token alongside `RBI1`, then send a setup of `{"scene":1,"size":[320,240]}`, or `[640,480]`. Each RBI1 frame carries one packet. After a reset request, make a new encoder and a new setup. The first packet of any stream is complete in itself.

```js
import { SceneEncoder, terminal } from './index.mjs';

const encoder = new SceneEncoder();
send(terminal.setup({ scene: 1, size: [320, 240] }, [], id));
send(terminal.frame(encoder.frame({ draws, gamma: 0 }), id, 1));
```

[scene.test.mjs](scene.test.mjs) holds small complete drawing calls. In a browser, give `Scene.next` the textures, meshes and drops of a `View` from [scene-view.mjs](scene-view.mjs), then pass its result to `View.draw`.

## Packet

Packets are raw DEFLATE. The last 32 KB unpacked so far is the dictionary for the next. Inside, **u** is an unsigned integer in groups of seven bits, low group first, bit 7 meaning more. **s** is an integer n sent as u, 2n or −2n−1. **f** is a little-endian float. **word** is four bytes, high first. New things are numbered from zero in the order they arrive, and numbers are never used twice.

| Part | Contents |
| --- | --- |
| Flags | u. Bit 0: show the picture through a square root curve. Bit 1: a list of things to forget follows |
| Forget | Four lists: textures, meshes, styles, views. Each is a count, then ascending numbers as u differences |
| Textures | u count, then each texture |
| Meshes | u count, then each mesh |
| Styles | u count, then each as u length and JSON |
| Views | u count, then each as 16 f of projection and 6 f: scale x and y, center x and y, two spare |
| Lamps | u count, then each: u slot, three u of ambient color, u count of lights with three s of direction and three u of color, u flag, and if set six f for sphere mapping |
| Drawing list | Changes to the last list, below |
| New matrices | u count, then each: u slot, two s powers of two, nine s for the turn, three s for the position. The first power scales the nine, the second the three |
| Movements | u count, then each: u of 2k plus a flag, and six s or, with the flag, twelve. If there are any, one byte for every matrix slot follows: 0, or one more than the movement it takes |
| Dots | Below |

**Texture:** u width, u height, u wrap, u kind. Wrap is x plus three times y, from 0 edge, 1 repeat, 2 mirror. Kinds 0 and 1 have a palette: u count less one, RGBA words, then four or eight bits a pixel, rows padded to a byte. Kind 2 is four planes, each byte the difference from its neighbors: half the sum of left and above, rounded down, or the only one there is.

**Mesh:** u corner count, then x, y, z, s and t as five lists of s differences, four lists of color bytes, and u flag with, if set, a byte a corner for its matrix. Then u triangle count and every index as an s difference. With lighting on, the first three color bytes are a signed direction.

**Drawing list:** each u step is four times a count plus a kind. Kind 0 keeps that many old calls, 1 skips them, 2 adds new ones. A plain 3 ends the list. A new call is u style, s mesh or −1, two s textures or −1, then a change. After the list come u edits, each a u gap and a change.

**Change:** a u mask, then these in order.

| Bit | Field | Starts as |
| ---: | --- | --- |
| 1, 2 | Flat and environment color, words | White |
| 4 | Mix, u in 256ths | 0 |
| 8, 16 | Scale x, y and shift x, y for each texture, s in 128ths | 1, 1, 0, 0 |
| 32, 64 | Lamp slot and view number, u | None |
| 128 | Rectangle, ten s differences: corners in quarters, s and t in 32nds, four slopes in 1024ths | Zeros |
| 256 | Matrix slots, u count then u each | None |

**Movement:** six numbers are three of a turn in 32768ths and three of a shift in units of 2^(k−8). For a turn (x, y, z), use the rotation of the quaternion (1, x, y, z). Twelve are nine changes from the identity in 16384ths and a shift. Each new matrix is the old one times the movement. Matrices use row vectors and rows stored one after another. Calculate in doubles, left to right, and round to float once, because both ends carry these numbers forward.

A matrix slot no call uses is empty after the packet.

**Dots:** u cloud number, 0 for none. Then four s: a and b in 65536ths, x and y in 64ths. Each dot turns about (160, 120) by 1 + a and b, then shifts. Then u runs, each u kept, u dropped, u added, with each new dot as u x and y in quarters and u color.

## Style

| Key | Meaning |
| --- | --- |
| `clear` | Clears depth. Nothing else is read |
| `cloud`, `scissor` | Draws a cloud of dots, one unit square each |
| `scissor` | Left, top, right, bottom |
| `s.stages` | One or two steps of (a − b) × c + d, four names for color and four for alpha, clamped to 0 to 1 |
| `s.how` | `solid`, `mix` by alpha or `add` by alpha |
| `s.cut` | Skips a pixel by alpha: under `half`, a `trace` (1/16), `level` (of 255) or random `noise` |
| `s.fog`, `fog` | Mixes in the fog color by shade alpha (`shade`) or its own (`fixed`) |
| `s.test`, `s.write`, `s.zmode`, `s.flatz` | Depth test and write, 3 for surfaces laid on others, or one depth for the whole call |
| `s.cull` | 1 front, 2 back, 3 both |
| `s.smooth`, `s.flat`, `s.lit`, `s.sphere` | Three-point filtering, one color a triangle, lamps, and mirror mapping (1, or 2 for linear) |
| `scale`, `fogz` | Scale for s and t, and fog from depth as a factor and an offset |

Names are `last`, `tex0`, `tex1`, `flat`, `shade`, `env`, `one`, `zero`, `lod`, `mixf` and, for color only, `noise` and the `.a` forms. Shade is interpolated across the screen, textures in perspective. [scene-view.mjs](scene-view.mjs) is the reference for the rest.

Color stays from one picture to the next. Every packet has to be drawn, in order.

## Sound

With `"sound":2` in the setup, every packet starts with sound: a count of pieces, up to 8, then each as a length and that many bytes. Counts and lengths are u. Each piece is 20 ms of Opus, 48 kHz stereo, decoded in order. The ordinary packet follows. If at most one byte is left, there is no scene and the picture stays. Sound sits outside the DEFLATE stream so it cannot push artwork out of the dictionary.

`joinSound(pieces, packet)` and `splitSound(bytes)` do this. The caller brings the Opus coder.

## Limits

These files trust what they are given. A network client has to check everything. [Relay's limits](https://github.com/lowtolerance/Relay/blob/experimental/rbi-scene/rbi/SCENE1.md) are the ones to stay under. `SceneEncoder` retires artwork unused for longest at half of them. It does not limit a single picture.

## Check it

`node --test` covers the two JavaScript halves. Relay's tests compare its native client with them.

There is no way to join midway, and no measure of play over the internet.
