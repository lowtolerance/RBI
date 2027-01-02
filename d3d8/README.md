# Direct3D 8 by instruction

An experiment, January 2027. Can a Direct3D 8 program be an RBI target, with no code for the program and no change to SCENE3?

A stand-in `d3d8.dll` writes down what a program sets and draws. It needs no graphics card. `scene/reader.mjs` turns that into [SCENE3](https://github.com/lowtolerance/TAF-Retro/blob/experimental/scene3-swarms/experiments/gamecube-scene/SCENE3.md) scenes, the encoder made for GameCube turns those into packets, and Relay's own renderer draws them. **Neither the format nor Relay was changed.** Fixed-function Direct3D only: no shaders yet.

**Compared with Wine's Direct3D 9**, which takes the same sample and gets the same packets from us ([../d3d9](../d3d9/README.md)): `tiles` is 0.41% off on average and `room` 0.50%, without fog. Not yet compared with a real card. `shim/replay.cpp` exists for that and builds, but has not been run.

## Results

640 x 480, 60 pictures a second, packets only: no framing, no sound. The first 60 pictures are left out, except in totals. All pictures were accepted by Relay's renderer, and after every packet both ends held the same calls, matrices, lamps, colors and corners.

| | Irrlicht's Quake 3 map | `sample room` | `sample tiles` |
| --- | ---: | ---: | ---: |
| Pictures | 1,801 | 1,801 | 121 |
| Bytes a picture, median and average | 2,992 and 3,278 | 1,538 and 1,567 | 141 and 142 |
| The same without following anything (below) | 19,885 and 13,735 | 2,621 and 2,618 | |
| Loading, KB | 2,735 | 72 | 17 |
| All of it, KB | 8,442 | 2,800 | 26 |
| Pictures over 50 ms late at 1 Mbit | 99% | 0.3% | 0% |
| The same at 4 Mbit | 0.2% | 0% | 0% |
| Reading and packing, ms a picture | 14 | 5 | 4 |
| Drawing, ms a picture, two ARM cores | 37 | 22 | 13 |

**Irrlicht 1.8.5** is somebody else's engine, through its own Direct3D 8 driver: its Quake 3 map, three animated models, water, about 100 fire particles, a moving lamp and letters. It sends every corner again for every picture, which makes 970 KB of calls a picture.

**Drawing is the slow part.** 37 ms is 27 pictures a second. Relay draws on the processor, through a translation of its x86 code here. On a Ryzen 3 3200G under Windows, `room` took 14 ms instead of 22, before the latest speedups in Relay.

## How it keeps traffic down

None of this needs the program to cooperate. All of it is ordinary SCENE3.

- **Walls** (`walls.mjs`). Programs skip what is out of view by sending other triangle lists for the same corners. The client gets each triangle once. One that is left out is hidden only if it would otherwise be seen, with `SWARM1`'s hidden triangles.
- **Loose quads** (`flock.mjs`). Particles and letters are rebuilt for every picture, in a list that closes up as they die. Each is followed and keeps its place in the model, so only how it strays from steady movement is sent.
- **Moving models.** Same shape, other corners: sent as changes. Corners given once for each triangle are made one, and places are no finer than a third of a pixel.

Following things changes the picture by 0.04% on average, against sending everything as it comes.

What is left in Irrlicht is nearly all movement: about 1.7 KB for the fire, 0.3 to 1.4 KB for each animated model in view.

## What maps onto what

| Direct3D 8 | SCENE3 |
| --- | --- |
| Texture stages, 21 of 25 operations | Steps. All but a few need one each |
| Inverted arguments, two constants | A step more |
| World, view and projection | Matrices and views, turned round once, since Direct3D looks the other way |
| Suns and point lamps with materials | Lamps, with the material folded into their color |
| Vertex colors with ambient or glowing materials | A step that adds the part that does not vary |
| Linear, exponential and squared fog | The same three kinds |
| Clearing part of the picture, or only depth, midway | A flat sheet |
| Corners already placed on the screen | A flat view, or one with depth worked out from `rhw` |

## Not drawn, or only roughly

The reader counts each of these and `check.mjs` lists them. The DLL reports what it was asked for and lacks.

- **Shaders.** The DLL says it has none, so programs with a fallback use it. Others will not start.
- **Pictures the program draws into artwork**, such as shadows and mirrors. Skipped.
- Bump mapping, dot products and premodulation. Cube and volume textures.
- Stencil, clip planes, points and lines, blending corners between matrices.
- Reflections are approximated from the direction alone. Spot lamps are right only with a narrow bright middle and a falloff of 1. Shine is approximated, and only from suns.
- Lamps stop at their range in Direct3D and do not here.
- A texture's smaller copies are averaged by the client, not taken from the program.
- Screens other than 640 x 480 are stretched to it.
- `reader.mjs` trusts its input. Relay checks everything it gets.

## Limits

- Recordings only. Nobody has played through this.
- No commercial game has been tried.
- On Windows, the DLL, sample, reader and drawing program were built and run. Irrlicht was run only on Linux, against the same DLL source.

## Try it

On Linux, with mingw-w64's headers:

    test/build.sh /usr/share/mingw-w64/include out
    export SCENE3_ROOT=/path/to/TAF-Retro/experiments/gamecube-scene     # branch experimental/scene3-swarms
    node scene/check.mjs out/room.cap room.bin
    g++ -std=c++20 -O2 -pthread -I/path/to/Relay/src scene/draw.cpp -lz -o draw     # Relay's branch of the same name
    ./draw room.bin none pictures                                         # a picture a second
    node --test test/*.test.mjs                                           # needs none of the above

On Windows, `build.ps1 -Headers folder` uses Visual C++. Put `d3d8.dll` beside a 32-bit program and start it with `D3DCAP=run.cap`. Then, with the screen on and somebody logged in:

    replay run.cap reference 60                                           # real Direct3D 8
    draw run.bin reference

| File | What it does |
| --- | --- |
| `shim/shim.cpp`, `pixels.h`, `ops.h` | The stand-in DLL |
| `shim/replay.cpp` | Plays a log on real Direct3D 8 |
| `scene/log.mjs`, `reader.mjs`, `stages.mjs`, `vertices.mjs`, `walls.mjs`, `flock.mjs` | Log to scenes |
| `scene/check.mjs`, `draw.cpp` | Measures and compares |
| `sample/sample.cpp` | 48 tiles, one feature each, and a room |
| `sample/irrlicht.cpp` | The Irrlicht scene. Irrlicht needs `_IRR_COMPILE_WITH_DIRECT3D_8_`, and on Linux its driver's Windows guards removed and the driver added to `CIrrDeviceLinux` |
| `test/windows.h` | Enough of Windows to build the above on Linux |

Recordings and packets hold a program's artwork. Keep them private.

MIT, like the rest of this repository. Irrlicht, its media and the Direct3D headers are not included.
