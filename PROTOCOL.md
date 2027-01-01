# RBI1 terminal framing · experimental

RBI1 transports one ordered scene per terminal. It wraps the [TAF packet format](wire.mjs) at [897dcee](https://github.com/lowtolerance/TAF/commit/897dceeb47a5836feb5ad99480a2c9174484a95c). It is a proposed extension. The two upstream experimental branches currently produce raw packets without terminal negotiation.

## Session lifecycle

1. Send XTVERSION (`ESC [ > q`, without spaces). Require a distinct `RBI1` token in the DCS identification response. Relay advertises both `IDX1` and `RBI1` on TAF Auto. On timeout or a missing token, keep the existing display path.
2. Choose a fresh nonzero unsigned 32-bit session ID. Send `setup(config, images, id)`. Wait for the complete ready receipt before sending frames. An unsupported configuration must fall back to another mutually supported display mode.
3. Send `frame(packet, id, seq, optionalState)` with sequence numbers starting at one and increasing by one. Apply backpressure to the producer. Presentations may be coalesced after decoding. Dropping intermediate packets breaks the dictionary and the drawing list.
4. Send `end(id)` to remove the image and flush scene audio. A new scene starts with a new setup. Use a new session before 32-bit sequence rollover.

Relay sends a reset request on a gap, a duplicate, a bad checksum, a decode error or a later frame for a retired session. Stop sending that sequence. Recreate the encoder, send a fresh setup and a self-contained initial frame with all required artwork and memory edits, or replay from the beginning. A game-state snapshot cannot populate the graphics or compression caches. Resize and terminal clear also retire the scene. A fresh setup cancels pending chunks.

## Bytes

`ESC` is byte 27. `ST` is ESC followed by a backslash. Fields are ASCII with canonical unsigned decimal numbers. Whitespace in the display below only separates the escape delimiters.

```text
ESC _ RBI1;kind;session;sequence;part;more;base64 ST
ESC _ RBI1;A;session;0 ST
ESC _ RBI1;N;session;lastAccepted ST
ESC _ RBI1;E;session ST
```

A is a ready receipt, N a request to reset and E an end marker. No round trip is required for individual frames. A receiver must not answer a receipt. The test harness adds its own per-frame checksums to measure actual decoding.

| Kind | Sequence | Binary body before checksum |
| --- | --- | --- |
| S | 0 | zlib-compressed UTF-8 JSON with `setup` and `images` |
| F | 1 and up | One unchanged engine packet |
| K | 1 and up | uint32 LE length, snapshot bytes, one engine packet |
| D | 1 and up | uint32 LE length, delta bytes, one engine packet |

Append a little-endian CRC32 over the ASCII prefix `RBI1;kind;session;sequence;` followed by the binary body. Encode the result once as standard padded Base64. Split into consecutive 4096-character chunks beginning with part 0. Only the last part may be shorter or padded. The more flag is 1 except on the last part, where it is 0. The checksum detects accidental corruption. It provides no authentication or confidentiality.

Arrays and typed arrays in setup serialize as JSON arrays. An optional top-level `colorDeltas` replaces `setup.colors` when it compresses better. Recover the exact color array by taking a running sum from zero. The encoder never mutates the source table. Packets retain the engine's original raw DEFLATE dictionary across frames, separate from setup compression.

## Optional application state

Pass `{kind:'snapshot', bytes:Uint8Array.of(7,42)}` as the fourth argument of `frame`. Later frames can carry `{kind:'delta', bytes:Uint8Array.of(8)}` or omit state. The application defines the schema and interpretation. A receiver can skip the opaque bytes without parsing them. A delta consumer should start from a snapshot and retain the correct session and sequence. Send a new snapshot after restarting a stream.

Relay publishes a state's bytes with its decoded image. The reader-thread observer can see every accepted frame in order, even when the window presents fewer frames. It must copy retained data and return promptly. Relay's ordinary recording format saves visible pixels and text. It does not serialize application state or audio. Send only data this viewer is allowed to know, including to spectators. Keep authoritative game logic and private state on the server.

## Relay bounds

- One full-grid image with up to 524,288 pixels and dimensions up to 2048. Setup JSON, compressed setup and individual engine packets have a 4 MiB limit each. State uses 1 to 65,536 bytes when present.
- The fixed QuickJS client limits its heap to 64 MiB, with interrupt deadlines of 750 ms for setup and 200 ms per frame. It exposes bounded zlib and Opus calls. These limits are rejection thresholds, not timing guarantees. Boards cannot provide executable code.
- Output is opaque RGB plus optional signed 16-bit mono or stereo audio, up to 65,536 individual samples per packet. Opus streams and clips have independent histories. Audio output follows Relay's user sound setting.
- Raw TCP and Telnet are unencrypted. Use loopback for the demo and an authenticated, encrypted session for sensitive traffic. The draft provides no late-join renderer checkpoint or independent input channel. Keyboard input uses the existing terminal connection.
