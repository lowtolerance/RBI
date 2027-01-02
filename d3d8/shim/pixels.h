// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Direct3D 8 picture formats, all turned into RGBA bytes.
#pragma once
static bool blocked(D3DFORMAT f) { return f == D3DFMT_DXT1 || f == D3DFMT_DXT2 || f == D3DFMT_DXT3 || f == D3DFMT_DXT4 || f == D3DFMT_DXT5; }
static unsigned size(D3DFORMAT f) { switch (f) { case D3DFMT_A8R8G8B8: case D3DFMT_X8R8G8B8: case D3DFMT_D24S8: case D3DFMT_D24X8: case D3DFMT_D32: return 4; case D3DFMT_R8G8B8: return 3; case D3DFMT_R5G6B5: case D3DFMT_X1R5G5B5: case D3DFMT_A1R5G5B5: case D3DFMT_A4R4G4B4: case D3DFMT_X4R4G4B4: case D3DFMT_A8L8: case D3DFMT_A8R3G3B2: case D3DFMT_D16: return 2; case D3DFMT_L8: case D3DFMT_A8: case D3DFMT_P8: case D3DFMT_A4L4: case D3DFMT_R3G3B2: return 1; default: return 0; } }
static bool known(D3DFORMAT f) { return blocked(f) || (size(f) && f != D3DFMT_D24S8 && f != D3DFMT_D24X8 && f != D3DFMT_D32 && f != D3DFMT_D16); }
static unsigned rowBytes(D3DFORMAT f, unsigned w) { return blocked(f) ? (w + 3) / 4 * (f == D3DFMT_DXT1 ? 8 : 16) : f == D3DFMT_R8G8B8 ? (w * 3 + 3) & ~3u : w * (size(f) ? size(f) : 4); }
static unsigned rowCount(D3DFORMAT f, unsigned h) { return blocked(f) ? (h + 3) / 4 : h; }
static unsigned rgba(unsigned r, unsigned g, unsigned b, unsigned a) { return r | g << 8 | b << 16 | a << 24; }
static unsigned wide(unsigned v, int bits) { return (v * 255 * 2 + (1u << bits) - 1) / (((1u << bits) - 1) * 2); }
static void dxt(D3DFORMAT f, const unsigned char *s, unsigned o[16]) {
  unsigned char a[16]; memset(a, 255, 16); const bool one = f == D3DFMT_DXT1;
  if (!one) { if (f == D3DFMT_DXT2 || f == D3DFMT_DXT3) for (int i = 0; i < 16; i++) a[i] = (unsigned char)((s[i / 2] >> (i & 1 ? 4 : 0) & 15) * 17); else { unsigned k[8] = {s[0], s[1]}; for (int i = 1; i < (s[0] > s[1] ? 7 : 5); i++) k[i + 1] = s[0] > s[1] ? ((7 - i) * k[0] + i * k[1]) / 7 : ((5 - i) * k[0] + i * k[1]) / 5; if (s[0] <= s[1]) { k[6] = 0; k[7] = 255; } unsigned long long q = 0; for (int i = 0; i < 6; i++) q |= (unsigned long long)s[2 + i] << (8 * i); for (int i = 0; i < 16; i++) a[i] = (unsigned char)k[q >> (3 * i) & 7]; } s += 8; }
  const unsigned c0 = s[0] | s[1] << 8, c1 = s[2] | s[3] << 8; unsigned k[4][4]; for (int n = 0; n < 2; n++) { const unsigned c = n ? c1 : c0; k[n][0] = wide(c >> 11, 5); k[n][1] = wide(c >> 5 & 63, 6); k[n][2] = wide(c & 31, 5); k[n][3] = 255; }
  for (int i = 0; i < 4; i++) { if (c0 > c1 || !one) { k[2][i] = (2 * k[0][i] + k[1][i]) / 3; k[3][i] = (k[0][i] + 2 * k[1][i]) / 3; } else { k[2][i] = (k[0][i] + k[1][i]) / 2; k[3][i] = 0; } }
  for (int i = 0; i < 16; i++) { const unsigned *q = k[s[4 + i / 4] >> (i % 4 * 2) & 3]; o[i] = rgba(q[0], q[1], q[2], one ? q[3] : a[i]); }
}
static void unpack(D3DFORMAT f, unsigned w, unsigned h, const unsigned char *s, unsigned pitch, const PALETTEENTRY *pal, unsigned *o) {
  if (blocked(f)) { const unsigned n = f == D3DFMT_DXT1 ? 8 : 16; for (unsigned y = 0; y < h; y += 4) for (unsigned x = 0; x < w; x += 4) { unsigned q[16]; dxt(f, s + y / 4 * pitch + x / 4 * n, q); for (unsigned j = 0; j < 4 && y + j < h; j++) for (unsigned i = 0; i < 4 && x + i < w; i++) o[(y + j) * w + x + i] = q[j * 4 + i]; } return; }
  for (unsigned y = 0; y < h; y++, s += pitch) for (unsigned x = 0; x < w; x++) {
    const unsigned b = size(f), v = b == 1 ? s[x] : b == 2 ? ((const unsigned short*)s)[x] : b == 4 ? ((const unsigned*)s)[x] : 0; unsigned q = 0;
    switch (f) {
      case D3DFMT_A8R8G8B8: q = rgba(v >> 16 & 255, v >> 8 & 255, v & 255, v >> 24); break; case D3DFMT_X8R8G8B8: q = rgba(v >> 16 & 255, v >> 8 & 255, v & 255, 255); break; case D3DFMT_R8G8B8: q = rgba(s[x * 3 + 2], s[x * 3 + 1], s[x * 3], 255); break;
      case D3DFMT_R5G6B5: q = rgba(wide(v >> 11, 5), wide(v >> 5 & 63, 6), wide(v & 31, 5), 255); break; case D3DFMT_X1R5G5B5: case D3DFMT_A1R5G5B5: q = rgba(wide(v >> 10 & 31, 5), wide(v >> 5 & 31, 5), wide(v & 31, 5), f == D3DFMT_X1R5G5B5 || v >> 15 ? 255 : 0); break;
      case D3DFMT_A4R4G4B4: case D3DFMT_X4R4G4B4: q = rgba((v >> 8 & 15) * 17, (v >> 4 & 15) * 17, (v & 15) * 17, f == D3DFMT_X4R4G4B4 ? 255 : (v >> 12) * 17); break; case D3DFMT_A8R3G3B2: case D3DFMT_R3G3B2: q = rgba(wide(v >> 5 & 7, 3), wide(v >> 2 & 7, 3), (v & 3) * 85, f == D3DFMT_R3G3B2 ? 255 : v >> 8); break;
      case D3DFMT_L8: q = rgba(v, v, v, 255); break; case D3DFMT_A8: q = rgba(0, 0, 0, v); break; case D3DFMT_A8L8: q = rgba(v & 255, v & 255, v & 255, v >> 8); break; case D3DFMT_A4L4: q = rgba((v & 15) * 17, (v & 15) * 17, (v & 15) * 17, (v >> 4) * 17); break; case D3DFMT_P8: q = rgba(pal[v].peRed, pal[v].peGreen, pal[v].peBlue, pal[v].peFlags); break; default: break;
    } o[y * w + x] = q; }
}
