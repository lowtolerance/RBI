# RBI · Render by Instruction

RBI lets a host describe what to draw and play on a remote display. The client retains artwork, tile maps, drawing lists and audio voices between frames. To scroll a background or move a sprite, the host can change a few numbers while the client reuses the pixels it already has.

This experimental project includes a JavaScript reference engine, the matching encoder, an optional terminal transport and a local demonstration. [Relay's experimental client](https://github.com/lowtolerance/Relay/tree/experimental/rbi) uses a fixed, bounded build of the renderer inside its native Windows application.

## Run the demo

Use Node 24 or later. The reference tests and example have no npm dependencies.

```sh
node --test
node example.mjs
```

The example prints a temporary loopback port. In the experimental Relay client, choose **Raw TCP**, **127.0.0.1**, the printed port and **TAF Auto**. Each connection sends an orbit for 300 frames and returns to text. Ctrl+Shift+I shows the RBI sequence and state size. Press Ctrl+C in the host shell to stop listening.

The example attaches a two-byte position to each frame. It labels the first position a snapshot and the rest updates. Applications can leave the state field out. See [RBI1 terminal framing](PROTOCOL.md) for negotiation, state delivery and recovery.

## Use the engine directly

```js
import { Engine, Encoder, quantize } from './index.mjs';

const setup = { size: [160, 96], colors: [0x071329] };
const writer = new Encoder();
const display = new Engine(setup);
for (let x = 10; x < 150; ++x) {
  const list = quantize([
    ['fill', 0, 96, 0],
    ['disc', x, 48, 5, 0x77fff4]
  ], 1, ...setup.size);
  const packet = writer.frame({ list });
  const { picture, samples } = display.frame(packet);
  // picture is a reused array of 0xRRGGBB pixels. Copy it to retain a frame.
}
```

Create an independent encoder and engine per ordered stream. Start each with matching setup and images. Replaying a stream requires the initial setup and all intervening packet data, including any edits to the compression dictionary. Save timestamps separately if playback timing matters.

| File | Role |
| --- | --- |
| [engine.mjs](engine.mjs) and [encoder.mjs](encoder.mjs) | Frame decoder and packet writer, tile storage, sprites and waveform voices |
| [wire.mjs](wire.mjs) | Ordered opcode table, integer encoding and quantization scales |
| [canvas.mjs](canvas.mjs) and [layers.mjs](layers.mjs) | Drawing, planes, per-line and per-column scrolling, transforms and blending |
| [paint.mjs](paint.mjs) and [shapes.mjs](shapes.mjs) | Persistent surfaces, differences, projected shapes and lighting |
| [player.mjs](player.mjs) | Samples, FM voices, echo and reverb |
| [vector.mjs](vector.mjs), [vector-encoder.mjs](vector-encoder.mjs) and [vector-raster.mjs](vector-raster.mjs) | Experimental: shapes, paints and words instead of pixels ([VECTOR1](VECTOR1.md)) |
| [d3d8](d3d8/README.md), [d3d9](d3d9/README.md), [webgl](webgl/README.md) | Experimental: programs and pages that draw in 3D, sent as SCENE3 scenes |
| [scene3](scene3) | The SCENE3 encoder and decoder those use |
| [transport.mjs](transport.mjs) | Capability probe, setup, frame messages, state, receipts and teardown |

The Node engine is a reference for trusted producers and fixtures. Its packet parser assumes well-formed inputs and does not impose Relay’s resource limits. A network client should bound both memory and execution time. The caller supplies decoders for compressed audio streams and clips.

## Origin

The engine, encoder and their original 35 tests come from [TAF's render-by-instruction draft](https://github.com/lowtolerance/TAF/tree/897dceeb47a5836feb5ad99480a2c9174484a95c/packages/taf-scene-draft). The terminal framing and state fields are an experimental addition. [TAF-Retro translators](https://github.com/lowtolerance/TAF-Retro/tree/e7815a193721bc70d29717e20066b15728212657/experiments/general-stream) run on the server and have separate licensing. This tree contains no emulator, ROM, commercial game data or recorded sessions.

[MIT license](LICENSE). The package is marked private to prevent accidental npm publication.
