# X11 by instruction · experimental

A small X server, in plain JavaScript, that describes what applications draw instead of sending the picture. Programs connect to it as to any X server. It answers their questions itself, keeps the screen, and writes RBI packets with the fills, copies, patterns and letters that changed.

It runs xterm and NEdit under twm with the same pixels as Xvfb. Window Maker, xfig, xcalc, Tk programs and a Qt 5 editor also start and draw, but have not been compared.

## Try it

```sh
node x11/demo.mjs :20 twm xterm      # counts packets and bytes, shows nothing
node x11/check.mjs pictures          # one session here and on Xvfb, every pixel compared
node x11/fuzz.mjs 1 800              # random drawing requests, compared the same way
```

The checks need Xvfb, twm, xterm, nedit, xfonts-base and xfonts-75dpi.

**Relay cannot show this yet.** The packets use two additions described below, and the engine inside Relay does not have them. `check.mjs` decodes every packet with this repository's engine and compares that too.

## What it costs

One session at 1024×768. "Differences" is the same screen sent by `repaint` in [paint.mjs](../paint.mjs), in 16-bit color.

| Step | Bytes | Differences |
| --- | ---: | ---: |
| Start twm | 27,819 | — |
| Type a command in xterm | 836 | 2,290 |
| Print 300 lines in xterm | 1,635 | 7,016 |
| Print 40 lines, smooth font | 3,513 | 12,552 |
| Select text with the mouse | 448 | 5,925 |
| Drag a window | 1,039 | 40,241 |
| Open NEdit | 4,812 | 9,633 |
| Scroll NEdit, 8 notches | 1,332 | 26,491 |
| Open a menu in NEdit | 2,355 | 11,167 |

Starting twm is large because it loads smooth cursors. Each letter's artwork is sent the first time it is drawn.

## What RBI gained

Both are general. Nothing in them knows about X.

- **A desk** ([desk.mjs](../desk.mjs)), turned on with `desk: true` in the setup and sent as edit 20. Surfaces hold full 32-bit color and are made and dropped at any time. Operations: fill, copy, tile, stencil, new pixels, letter artwork, and letters tinted with one color, smooth edges included. All sixteen X mixing rules work.
- **`view`**, a drawing list operation that puts a desk surface on the picture. The mouse pointer is a second one on top, so moving it costs only its new position.

The reader limits surfaces, pixels, letters and artwork, and refuses packets that end early.

## How it fits together

| File | Role |
| --- | --- |
| [server.mjs](server.mjs) | Connections, requests, windows, properties, selections |
| [screen.mjs](screen.mjs) | Window tree, what is visible, drawing as desk operations |
| [input.mjs](input.mjs) | Pointer, keyboard, grabs, focus |
| [render.mjs](render.mjs) | The RENDER extension |
| [fonts.mjs](fonts.mjs), [geometry.mjs](geometry.mjs), [region.mjs](region.mjs) | PCF fonts, lines and shapes, visible areas |
| [drive.mjs](drive.mjs) | A tiny X client that types, clicks and reads the screen |

`new XServer({width, height}).listen(path)` opens a local socket that only the same user can connect to. There is no TCP. Call `frame()` at your own pace for the next packet, or null. `input.motion`, `input.button` and `input.key` take the far side's input.

## Not done

- RENDER trapezoids, gradients and transforms. xclock and xeyes need the first. GTK 3 and GTK 4 programs do not draw yet.
- The paint differ for programs that upload whole windows. Uploads are only cut to the part that changed, so scrolling in Qt is expensive.
- Extensions other than RENDER, BIG-REQUESTS and XTEST. No shaped windows, no OpenGL.
- Thick sloping lines, slices of ellipses and thin curves are close, not exact. So are some outlines with no width or height.
- Scaled fonts, non-US keyboards, color stripes at letter edges, big-endian clients.
- Late joining. A client has to see the stream from its start.

Xvfb breaks ties in sloping lines differently from a normal X server unless started with `-linebias 216`, which the checks do. The rules for thin lines, round line ends and whole ellipses follow the X.Org server's `mi` code.
