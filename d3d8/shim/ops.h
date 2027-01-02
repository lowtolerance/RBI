// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// The log both halves agree on: 32-bit words, native order. Each record: op | words<<8, then that many words.
// Nothing is logged about what a program asks, only about what it sets and draws.
enum {
  O_DEVICE = 1,    // width, height
  O_STATE,         // state, value
  O_STAGE,         // stage, type, value
  O_MATRIX,        // which, 16 floats
  O_LIGHT,         // number, then D3DLIGHT8
  O_LIGHTON,       // number, on
  O_MATERIAL,      // D3DMATERIAL8
  O_VIEWPORT,      // D3DVIEWPORT8
  O_TEXTURE,       // stage, picture or 0
  O_PICTURE,       // picture, level, width, height, levels, format it came in, then RGBA bytes
  O_VERTICES,      // buffer, its size, where, bytes, then those bytes
  O_INDICES,       // buffer, its size, where, bytes, then those bytes. Always 32-bit offsets, whatever the indices are
  O_STREAM,        // number, buffer or 0, stride
  O_INDEX,         // buffer or 0, bytes an index, base vertex
  O_SHADER,        // vertex format, or a shader's number, which is odd
  O_PIXELS,        // pixel shader or 0
  O_DRAW,          // kind, start, count
  O_DRAWINDEXED,   // kind, least, vertices, start, count
  O_DRAWUP,        // kind, count, stride, then the vertices
  O_DRAWINDEXEDUP, // kind, least, vertices, count, bytes an index, stride, index words, then indices and vertices
  O_CLEAR,         // flags, color, depth, stencil, then four words a rectangle
  O_TARGET,        // 0 for the screen, or the picture drawn into. 0xffffffff for anything else
  O_PRESENT,
  O_COPY,          // the program wrote over the screen without drawing. No contents
};
