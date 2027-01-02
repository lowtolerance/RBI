// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// SHOT=folder saves what was drawn, every SHOT_EVERY pictures (20). That only works with a real Direct3D 9, such as Wine's.
#pragma once
#define NOMINMAX
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <stdlib.h>
#include <vector>
static void shoot(IDirect3DDevice9 *d, int n) {
  static const char *dir = getenv("SHOT"); static const int every = getenv("SHOT_EVERY") ? atoi(getenv("SHOT_EVERY")) : 20; if (!dir || n % every) return;
  IDirect3DSurface9 *b = 0, *s = 0; D3DSURFACE_DESC e; d->GetBackBuffer(0, 0, D3DBACKBUFFER_TYPE_MONO, &b); b->GetDesc(&e); d->CreateOffscreenPlainSurface(e.Width, e.Height, e.Format, D3DPOOL_SYSTEMMEM, &s, 0); d->GetRenderTargetData(b, s);
  D3DLOCKED_RECT l; s->LockRect(&l, 0, D3DLOCK_READONLY); char name[600]; snprintf(name, sizeof name, "%s/a%05d.ppm", dir, n); FILE *f = fopen(name, "wb"); if (!f) { perror(name); exit(1); } fprintf(f, "P6 %u %u 255\n", unsigned(e.Width), unsigned(e.Height)); std::vector<unsigned char> row(e.Width * 3);
  for (unsigned y = 0; y < e.Height; y++) { const unsigned *p = (const unsigned*)((const char*)l.pBits + y * l.Pitch); for (unsigned x = 0; x < e.Width; x++) for (int c = 0; c < 3; c++) row[x * 3 + c] = (unsigned char)(p[x] >> (16 - 8 * c)); fwrite(row.data(), 1, row.size(), f); } fclose(f); s->UnlockRect(); s->Release(); b->Release();
}
