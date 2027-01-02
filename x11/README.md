# X11 by instruction · experimental

A small X server, in plain JavaScript, that describes what applications draw instead of sending the picture. Programs connect to it as to any X server. It answers their questions itself, keeps the screen, and writes RBI packets with the fills, copies, patterns and letters that changed.

It runs xterm, NEdit, Mousepad, GTK 3's widget factory and a Qt 5 editor, FeatherPad, under twm with the same pixels as Xvfb. Window Maker, gedit, GTK 3's demo, xfig, xcalc, xclock, xeyes and Tk programs also start and draw, but have not been compared.

## Try it

```sh
node x11/demo.mjs :20 twm xterm      # counts packets and bytes, shows nothing
node x11/check.mjs pictures          # one session here and on Xvfb, every pixel compared
node x11/check.mjs pictures gtk      # the same for two GTK 3 programs
node x11/check.mjs pictures qt       # and for a Qt 5 one
node x11/fuzz.mjs 1 800              # random drawing requests, compared the same way
node x11/fuzz-render.mjs 1 800       # random RENDER requests
```

The checks need Xvfb, twm, xterm, nedit, xfonts-base and xfonts-75dpi, the GTK one gtk-3-examples and mousepad, and the Qt one featherpad.

`check.mjs` also decodes every packet with the reference player and compares that.

## In Relay

With Relay's [experimental/desk1](https://github.com/lowtolerance/Relay/blob/experimental/desk1/rbi/DESK1.md) branch and its **TAF Auto** profile, open an SSH session to a Linux computer that has Node, twm, xterm and the X bitmap fonts (`xfonts-base` on Debian and Ubuntu):

```sh
node x11/relay.mjs twm xterm                     # the desktop, in this session
node x11/relay.mjs --size 1024x768 wmaker xterm  # a fixed size, and other programs
node x11/relay.mjs --listen 6020 twm xterm       # stays up between calls. Call 127.0.0.1 port 6020 as Raw TCP
```

It ends with Ctrl+Alt+Backspace, or when all the programs have ended. `--listen` only takes calls from the same computer, and does not ask who is calling, so anybody with an account there can open it. Use the SSH way, or an SSH tunnel on a computer of your own. Twm needs `RandomPlacement` in `~/.twmrc` unless you like placing each window yourself.

## What it costs

One session at 1024×768. "Differences" is the same screen sent by `repaint` in [paint.mjs](../paint.mjs), in 16-bit color.

| Step | Bytes | Differences |
| --- | ---: | ---: |
| Start twm | 183 | — |
| Type a command in xterm | 796 | 2,403 |
| Print 300 lines in xterm | 1,221 | 7,024 |
| Print 40 lines, smooth font | 3,472 | 12,667 |
| Select text with the mouse | 394 | 5,970 |
| Drag a window | 1,001 | 37,374 |
| Open NEdit | 4,234 | 14,085 |
| Scroll NEdit, 8 notches | 1,320 | 26,464 |
| Open a menu in NEdit | 2,336 | 10,721 |

Each letter's artwork is sent the first time it is drawn.

GTK 3 draws a whole area again to change a small part of it, and Qt draws its own pixels and uploads them. So each part of a frame is tried both ways, as drawing and as changed pixels, and the smaller is sent ([thrift.mjs](../thrift.mjs)). The same recorded sessions, with and without that:

| Step | Bytes | Drawing only | Differences |
| --- | ---: | ---: | ---: |
| Open the GTK 3 widget factory | 40,302 | 48,951 | 40,161 |
| Press a button in it | 516 | 13,646 | 385 |
| Drag a slider in it | 14,891 | 82,876 | 7,027 |
| Show another page | 33,664 | 42,564 | 48,768 |
| Open Mousepad | 9,370 | 14,399 | 23,062 |
| Type in Mousepad | 3,196 | 5,109 | 3,066 |
| Scroll it, 8 notches | 1,023 | 1,185 | 27,799 |
| Open its menu | 1,558 | 1,663 | 10,786 |
| Open FeatherPad (Qt 5) | 40,380 | 45,102 | 43,154 |
| Type in it | 2,464 | 9,392 | 3,314 |
| Scroll it, 8 notches | 27,263 | 248,745 | 23,865 |
| Select text in it | 22,285 | 43,885 | 13,642 |

"Differences" comes from another run of the same steps, and is in 16-bit color, while the rest keeps every color, so the two are not quite the same job. It is still about half the size for sliders, selected text, and a few small steps in the widget factory that are not listed. A bar in the widget factory moves all the time, and is part of its numbers.

Looking both ways takes time: about 2 ms for an average GTK frame, and 100 to 300 ms for the few that draw a whole window anew.

## What RBI gained

Both are general. Nothing in them knows about X.

- **DESK1** ([DESK1.md](../DESK1.md), [desk.mjs](../desk.mjs)), a stream of its own. Surfaces hold full 32-bit color and are made and dropped at any time. Operations: fill, copy, tile, stencil, new pixels, letter artwork, and letters tinted with one color, smooth edges included. All sixteen X mixing rules work. One more, blend, paints with a color, a surface or a gradient through shapes, letters or another surface.
- **The same desk inside an ordinary RBI picture**, turned on with `desk: true` in the setup, sent as edit 20 and shown by the drawing list's `view`. For a picture that mixes desktop parts with others.

The mouse pointer is sent as a shape and worn by the viewer's own pointer, so moving it costs nothing on the way back.

The reader limits surfaces, pixels, letters and artwork, and refuses packets that end early.

## How it fits together

| File | Role |
| --- | --- |
| [server.mjs](server.mjs) | Connections, requests, windows, properties, selections |
| [screen.mjs](screen.mjs) | Window tree, what is visible, drawing as desk operations |
| [input.mjs](input.mjs) | Pointer, keyboard, grabs, focus |
| [relay.mjs](relay.mjs) | Serves the desktop to Relay, and turns its keys and mouse into X's |
| [render.mjs](render.mjs) | The RENDER extension |
| [fonts.mjs](fonts.mjs), [geometry.mjs](geometry.mjs), [region.mjs](region.mjs) | PCF fonts, lines and shapes, visible areas |
| [drive.mjs](drive.mjs) | A tiny X client that types, clicks and reads the screen |

`new XServer({width, height}).listen(path)` opens a local socket that only the same user can connect to. There is no TCP. Call `frames()` at your own pace for the next packets, if any, and `snapshot()` for somebody new. `input.motion`, `input.button` and `input.key` take the far side's input.

## Not done

- XInput 2. GTK 4 programs do not start without it.
- RENDER's conical gradients, convolution filters, perspective, separate covers for each color, and the mixing rules of PDF.
- The saturate rule onto a picture with transparency, which can be far off, mostly with trapezoids. In 3,200 random RENDER requests (`fuzz-render.mjs`, seeds 1 to 4), 24 were off by more than one step of color. 23 were this, and one was a shrunken or turned picture through a sharp-edged shape. Some others are off by one step, often with gradients.
- Extensions other than RENDER, BIG-REQUESTS and XTEST. No shaped windows, no OpenGL.
- Thick sloping lines, slices of ellipses and thin curves are close, not exact. So are some outlines with no width or height.
- Scaled fonts, non-US keyboards, color stripes at letter edges, big-endian clients.
- Copying between the desktop and the viewer's computer, and changing the desktop's size while it runs.

Xvfb breaks ties in sloping lines differently from a normal X server unless started with `-linebias 216`, which the checks do. The rules for thin lines, round line ends and whole ellipses follow the X.Org server's `mi` code.
