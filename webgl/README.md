# WebGL by instruction

An experiment, January 2027, on top of [Direct3D 9](../d3d9/README.md). Can a web page's WebGL canvas be an RBI target, with no code for the page or its library and no change to SCENE3?

Yes. Three.js, Babylon.js and PixiJS run unmodified, and their pictures come out within 0.5% of Chromium's. **Relay needs nothing new beyond its branch `experimental/scene3-channel-swaps`**, which later ones include.

## Results

640 x 480, 300 pictures each, packets only. The first 30 are left out, except under start. Compared every 30 pictures with Chromium on SwiftShader. Pages and tool: [Carrier's experiments/webgl-by-instruction](https://github.com/lowtolerance/Carrier/tree/experimental/webgl-by-instruction/experiments/webgl-by-instruction).

| | Boxes | Three.js | PixiJS | Babylon.js | Features | Game | Two passes | Everything |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| What | 25, plain WebGL | 45 calls, 40 copies | 200 sprites | 4 things | 48 squares | 39 calls | a picture first | see below |
| Average color error | 0.28% | 0.43% | 0.04% | 0.19% | 0.21% | 0.32% | 0.48% | 1.87% |
| Worst picture compared | 0.32% | 0.45% | 0.04% | 0.22% | 0.23% | 0.41% | 0.50% | 2.57% |
| Bytes a picture, median | 552 | 1,866 | 3,548 | 448 | 1,406 | 1,105 | 28 | 2,260 |
| Largest after the start | 1,224 | 2,373 | 3,596 | 645 | 3,115 | 7,447 | 717 | 4,241 |
| Start, KB | 19 | 66 | 105 | 20 | 76 | 49 | 11 | 95 |
| Server, ms a picture | 10 | 26 | 4 | 6 | 17 | 22 | 1 | 35 |
| Drawing at the client, ms | 11 | 11 | 12 | 10 | 12 | 8 | 5 | 13 |

- Versions: Three.js 0.188, PixiJS 8.24, Babylon.js 9.40.
- **Everything** is a Three.js scene with physical materials, fog, filmic tones, a colored lamp, glass, flat shading, bones, points, lines, sprites, bumps and shadows. Its error is mostly the last two, which are missing.
- Server times are for reading and packing, without the page's own work, on a shared machine with two cores.

## How it works

`context.mjs` is the WebGL that a page sees, versions 1 and 2. It writes calls into one list. `createWebGL()` in `index.mjs` takes lists and gives packets. Shaders are never sent.

- **Shaders.** `glsl.mjs` reads GLSL ES 1.00 and 3.00 and runs it on the formulas that Direct3D 9 uses. Each shader runs once, with its uniforms unknown (`plan.mjs`). A drawing call then only fills in numbers.
- **What an attribute is for** follows from how the shader uses it and what it holds: a place, a direction, a color or something else.
- **Places, coordinates, strips and steps** come out as in Direct3D 9. Strips now hold three colors, and follow a direction's length, so a turning thing keeps its strip.
- **Lifted colors.** Nearly all libraries compute light in linear numbers and raise the result for the screen. That of a picture times light is the raised picture times the raised light, so the picture is changed once (`glass.mjs`).
- **Shading nobody could send**, such as filmic tones, is worked out for each corner with the picture black and then white. In between, colors follow a curve. A few large faces are cut finer for it.
- **Patterns** that follow from one pair of coordinates are drawn once, as a picture.
- **Batches** in which each corner names its picture, as in PixiJS, get one sheet with all of them.
- **Effects.** When a sheet over the whole canvas shows a picture the page has just drawn, what is in that picture is shown instead, with the last step's brightness. Other changes that such a step makes are left out.

`reader.notes` says what was not exact.

## Among text

`../scene3/among.mjs` puts scenes and 2D canvases in one stream for a client that lists `PLACE2`. [VECTOR1.md](../VECTOR1.md) describes it, and [Carrier](https://github.com/lowtolerance/Carrier/tree/experimental/webgl-in-page) uses it to show WebGL canvases in place on a page.

## Not drawn, or only roughly

- **Shadows**, mirrors and anything else a page draws into a picture and then uses on a thing. Shadows are simply absent.
- **Bumps** on materials too rich for 16 steps. Simple ones work.
- Blur, glow and other effects over the finished picture.
- Shaders that draw a whole world on one sheet, as on Shadertoy: these become a coarse mesh of colors.
- Cube pictures are looked up at the corners. Textures with depth, compressed textures, stencil, several targets, and results written back to buffers are missing. Reading pixels back gives zeros.
- Directions are not made one long again between corners, so small highlights on coarse models are a little square.
- Canvases of other shapes are fitted into 640 x 480.

## Limits

- **The server pays by the drawing call**, about 0.3 to 1 ms each, and more where thousands of corners are shaded one by one. Pages with hundreds of calls will be slow.
- The Direct3D 9 code underneath changed a little. Its tests pass, but its recordings were not measured again.
- Few pages have been tried, and no large ones.

| File | What it does |
| --- | --- |
| `context.mjs` | The page's side. One function that stands alone, so it can be sent into a sealed page as text |
| `glsl.mjs` | The shader language |
| `plan.mjs` | A shader pair as a list of the steps that matter |
| `glass.mjs` | Formulas that bend colors |
| `pictures.mjs` | Kinds of pixels, and sheets |
| `reader.mjs` | WebGL's state and calls to scenes |
| `index.mjs` | All of it behind one function |
| `../scene3/` | The SCENE3 encoder and decoder, from TAF-Retro's `experimental/scene3-swarms`, unchanged but for file names |

`node --test` runs the tests. MIT, like the rest of this repository.
