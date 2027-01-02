# Direct3D 9 by instruction

An experiment, January 2027, on top of [Direct3D 8](../d3d8/README.md). Can a Direct3D 9 program be an RBI target, **shaders included**, with no code for the program and no change to SCENE3?

A stand-in `d3d9.dll` writes down what a program sets and draws, shader code too. Without shaders, everything goes the way of Direct3D 8. Shaders are never sent: they are run here on formulas, and what they come to is ordinary matrices, coordinates, pictures and steps. The format was not changed. **Relay needs one fix**, on its branch `experimental/scene3-channel-swaps`: SCENE3 lets each step rearrange a corner's color, and Relay kept only one arrangement for a whole drawing call.

## Results

640 x 480, 60 pictures a second, packets only. The first 60 pictures are left out, except in totals. Compared with Wine 9's own Direct3D 9 on Mesa's software renderer, which shares no code with this. **Not yet compared with a real card.**

| | `sample8 tiles` | `sample8 room` | `sample shaders` | `sample hall` | Irrlicht |
| --- | ---: | ---: | ---: | ---: | ---: |
| Shaders | none | none | 48 pairs, 1.1 to 3.0 | 2.0, all lighting by pixel | its own, 1.1, 1.4 and 2.0 |
| Average color error | 0.41% | 0.50% | 0.40% | 0.38% | 1.81% |
| Worst picture compared | 0.50% | 0.78% | 0.47% | 1.19% | 4.77% |
| Bytes a picture, median and average | 141 and 142 | 1,538 and 1,567 | 2,460 and 2,459 | 4,020 and 4,086 | 5,051 and 5,439 |
| All of it, KB | 26 | 2,799 | 323 | 4,905 | 9,824 |
| Pictures over 50 ms late at 1 Mbit | 0% | 0.3% | 70.5% | 99.7% | 99.7% |
| The same at 4 Mbit | 0% | 0% | 0% | 0% | 1.9% |
| Reading and packing, ms a picture | 4 | 6 | 39 | 46 | 35 |
| Drawing, ms a picture, two x86 cores | 8 | 13 | 8 | 17 | 26 |

- `sample8` is the Direct3D 8 sample built for 9. Built with one compiler, **both versions make the same packets, byte for byte.** So the first two columns say how good the Direct3D 8 work is as well. They were compared without fog, because Wine bends fog on surfaces that reach behind the eye. In front of it, Wine's fog and the formula agree.
- **Irrlicht 1.8.5** is somebody else's engine and its own Direct3D 9 driver, unchanged. Nearly all of its error is on three bumpy things (below).
- **Reading is too slow to play live when there are shaders**: about 1 ms a call, and 60 pictures a second leave 16.
- In the hall, 12 walkers with bones take 2.8 KB of the 4 KB. Without them it is 1,184 bytes.

## How shaders become scenes

`shader.mjs` runs the code once for each drawing call, with formulas for numbers. Constants are known by then, so what is left says how each result follows from what a corner brings and from pictures.

- **Places.** If the place on the screen is a sum of the corner's own numbers, it is a matrix, taken apart into a lens and an ordinary one. Otherwise three numbers a corner are worked out here, such as after bones or waves, and the matrix is what comes after them. Skinning, waves and quads turned to the eye all end up there without being known by name.
- **Coordinates** are a matrix where they can be.
- **Strips.** Whatever follows from one sum, such as `saturate(dot(n, sun))`, `pow(..., 40)` or mist by distance, becomes a picture 256 texels wide, sent once, with a matrix that finds the place in it. So light and shine are worked out for every pixel, by the client, for the price of a matrix.
- **The rest** is multiplied out to products of pictures, a color from the corners and a constant, and added up in steps. Bump mapping is nine such products. What is neither a picture, a strip nor the corner's own color is worked out at the corners and sent as colors.
- What does not fit in 16 steps or eight numbers a corner is done again with the longest part worked out from averages.

## Not drawn, or only roughly

`check.mjs` lists these for each recording. Besides what the Direct3D 8 notes say:

- **Two bump lights on one thing.** The second is worked out at the corners, so it is smooth. Irrlicht's do this.
- **Coordinates out of a picture** (parallax, distortion) use the picture's average. Irrlicht's third bumpy thing does this.
- Directions are not made one long again between corners, so shine on coarse models is a little dim. Pictures of directions are taken to hold one length, which is measured.
- Powers of pictures go to the nearest that squaring gives.
- **Pictures the program draws into** are still skipped. Many programs from 2004 on draw everything that way first and would show nothing.
- Cube and volume textures, more than one target, instancing, textures for vertices, the place on the screen, differences between pixels, and shaders that leave loops early for some corners.
- sRGB reading and writing, alpha blended its own way, depth pushed by slope.

The DLL claims shader 2.0. `D3DCAP_SHADERS` changes that: with 0, programs that can do without shaders will.

## Limits

- Recordings only. Nobody has played through this, and no commercial game has been tried.
- The DLL was built for 32 and 64-bit Windows. Only the 64-bit one has run, under Wine and not on Windows.

## Try it

On Linux, with `g++-mingw-w64-x86-64 wine xvfb`:

    test/build.sh out                                                     # build, record, and draw with Wine's Direct3D 9
    export SCENE3_ROOT=/path/to/TAF-Retro/experiments/gamecube-scene      # branch experimental/scene3-swarms
    node ../d3d8/scene/check.mjs out/hall.cap hall.bin
    g++ -std=c++20 -O2 -pthread -I/path/to/Relay/src ../d3d8/scene/draw.cpp -lz -o draw     # the branch named above
    ./draw hall.bin out/hall pictures
    node --test test/*.test.mjs                                           # needs none of the above

For another program, put `d3d9.dll` beside it and start it with `D3DCAP=run.cap`.

| File | What it does |
| --- | --- |
| `shim/shim.cpp` | The stand-in DLL. Its log is Direct3D 8's with more kinds of record |
| `scene/symbols.mjs` | Formulas |
| `scene/shader.mjs` | Shader code, versions 1.1 to 3.0, on formulas |
| `scene/lower.mjs` | Formulas to steps, strips and colors |
| `scene/reader.mjs` | The log to scenes |
| `sample/shaders.txt`, `shaders.h`, `compile.cpp` | The sample's shaders, and what Wine's compiler makes of them |
| `sample/sample.cpp`, `sample8.cpp`, `irrlicht.cpp` | 48 shader tiles and a hall, the Direct3D 8 sample, and the Irrlicht scene |

To build Irrlicht with mingw-w64 it needs `IRR_COMPILE_WITH_DX9_DEV_PACK`.

Recordings and packets hold a program's artwork. Keep them private.

MIT, like the rest of this repository. Irrlicht and its media are not included.
