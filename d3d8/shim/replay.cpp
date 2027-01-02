// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Plays a log from shim.cpp on real Direct3D 8 and saves what it drew, for comparing.
// replay run.cap folder [every n pictures] [from] [to]
#define NOMINMAX
#include <windows.h>
#include <d3d8.h>
#include <stdio.h>
#include <string.h>
#include <vector>
#include <map>
#include "ops.h"
typedef unsigned int u32; typedef unsigned char u8;
static IDirect3DDevice8 *dev; static u32 W, H; static int bad;
static void ok(HRESULT r, const char *what) { if (FAILED(r) && bad++ < 20) printf("%s: %lx\n", what, (unsigned long)r); }
static void save(const char *dir, int n) {
  IDirect3DSurface8 *b, *s; D3DSURFACE_DESC d; ok(dev->GetBackBuffer(0, D3DBACKBUFFER_TYPE_MONO, &b), "back buffer"); b->GetDesc(&d); ok(dev->CreateImageSurface(W, H, d.Format, &s), "image"); ok(dev->CopyRects(b, 0, 0, s, 0), "copy");
  D3DLOCKED_RECT l; ok(s->LockRect(&l, 0, D3DLOCK_READONLY), "lock"); char name[600]; snprintf(name, sizeof name, "%s/a%05d.ppm", dir, n); FILE *f = fopen(name, "wb"); if (!f) { perror(name); exit(1); } fprintf(f, "P6 %u %u 255\n", W, H);
  std::vector<u8> row(W * 3); for (u32 y = 0; y < H; y++) { const u32 *p = (const u32*)((const u8*)l.pBits + y * l.Pitch); for (u32 x = 0; x < W; x++) { row[x*3] = u8(p[x] >> 16); row[x*3+1] = u8(p[x] >> 8); row[x*3+2] = u8(p[x]); } fwrite(row.data(), 1, W * 3, f); } fclose(f); s->UnlockRect(); s->Release(); b->Release();
}
int main(int n, char **v) {
  FILE *f = fopen(v[1], "rb"); if (!f) { perror(v[1]); return 1; } const int every = n > 3 ? atoi(v[3]) : 60, from = n > 4 ? atoi(v[4]) : 0, to = n > 5 ? atoi(v[5]) : 1 << 30; int at = 0, saved = 0;
  HMODULE m = LoadLibraryA("C:\\Windows\\SysWOW64\\d3d8.dll"); auto create = (IDirect3D8*(WINAPI*)(UINT))GetProcAddress(m, "Direct3DCreate8"); IDirect3D8 *d = create ? create(220) : 0; if (!d) { puts("no Direct3D 8"); return 1; }
  D3DADAPTER_IDENTIFIER8 who; d->GetAdapterIdentifier(0, 2, &who); D3DDISPLAYMODE mode = {}; d->GetAdapterDisplayMode(0, &mode); printf("%s\n", who.Description);
  std::map<u32, IDirect3DTexture8*> tex; std::map<u32, IDirect3DVertexBuffer8*> vbs; std::map<u32, IDirect3DIndexBuffer8*> ibs; std::vector<u32> b; u32 h; IDirect3DSurface8 *screen = 0, *depth = 0; bool scene = false;
  const auto begin = [&] { if (!scene) { ok(dev->BeginScene(), "begin"); scene = true; } };
  while (fread(&h, 4, 1, f) == 1) {
    const u32 op = h & 255, k = h >> 8; b.resize(k + 1); if (k && fread(b.data(), 4, k, f) != k) break; u32 *q = b.data();
    switch (op) {
      case O_DEVICE: {
        if (dev) { puts("a second device is not replayed"); return 1; } W = q[0]; H = q[1]; HWND w = CreateWindowA("STATIC", "rbi replay", WS_POPUP, 0, 0, W, H, 0, 0, 0, 0); D3DPRESENT_PARAMETERS p = {}; p.BackBufferWidth = W; p.BackBufferHeight = H; p.BackBufferFormat = mode.Format; p.BackBufferCount = 1; p.SwapEffect = D3DSWAPEFFECT_COPY; p.Windowed = 1; p.hDeviceWindow = w; p.EnableAutoDepthStencil = 1; p.AutoDepthStencilFormat = D3DFMT_D24S8;
        const HRESULT r = d->CreateDevice(0, D3DDEVTYPE_HAL, w, D3DCREATE_HARDWARE_VERTEXPROCESSING | D3DCREATE_FPU_PRESERVE, &p, &dev); if (FAILED(r)) { printf("cannot open Direct3D 8: %lx\n", (unsigned long)r); return 1; } dev->GetRenderTarget(&screen); dev->GetDepthStencilSurface(&depth); break; }
      case O_STATE: dev->SetRenderState((D3DRENDERSTATETYPE)q[0], q[1]); break;
      case O_STAGE: dev->SetTextureStageState(q[0], (D3DTEXTURESTAGESTATETYPE)q[1], q[2]); break;
      case O_MATRIX: ok(dev->SetTransform((D3DTRANSFORMSTATETYPE)q[0], (D3DMATRIX*)(q + 1)), "matrix"); break;
      case O_LIGHT: ok(dev->SetLight(q[0], (D3DLIGHT8*)(q + 1)), "light"); break;
      case O_LIGHTON: dev->LightEnable(q[0], q[1]); break;
      case O_MATERIAL: dev->SetMaterial((D3DMATERIAL8*)q); break;
      case O_VIEWPORT: ok(dev->SetViewport((D3DVIEWPORT8*)q), "viewport"); break;
      case O_TEXTURE: dev->SetTexture(q[0], q[1] ? tex[q[1]] : 0); break;
      case O_PICTURE: { auto *&t = tex[q[0]]; if (k == 6) { if (!t) ok(dev->CreateTexture(q[2], q[3], 1, D3DUSAGE_RENDERTARGET, mode.Format, D3DPOOL_DEFAULT, &t), "target"); break; } if (!t) ok(dev->CreateTexture(q[2] << q[1], q[3] << q[1], q[4], 0, D3DFMT_A8R8G8B8, D3DPOOL_MANAGED, &t), "texture"); if (!t) break;
        D3DLOCKED_RECT l; if (FAILED(t->LockRect(q[1], &l, 0, 0))) break; for (u32 y = 0; y < q[3]; y++) for (u32 x = 0; x < q[2]; x++) { const u32 c = q[6 + y * q[2] + x]; ((u32*)((u8*)l.pBits + y * l.Pitch))[x] = (c & 0xff00ff00) | (c & 255) << 16 | (c >> 16 & 255); } t->UnlockRect(q[1]); break; }
      case O_VERTICES: { auto *&t = vbs[q[0]]; if (!t) ok(dev->CreateVertexBuffer(q[1], 0, 0, D3DPOOL_MANAGED, &t), "vertices"); BYTE *p; if (t && SUCCEEDED(t->Lock(q[2], q[3], &p, 0))) { memcpy(p, q + 4, q[3]); t->Unlock(); } break; }
      case O_INDICES: { auto *&t = ibs[q[0]]; if (!t) ok(dev->CreateIndexBuffer(q[1], 0, D3DFMT_INDEX16, D3DPOOL_MANAGED, &t), "indices"); BYTE *p; if (t && SUCCEEDED(t->Lock(q[2], q[3], &p, 0))) { memcpy(p, q + 4, q[3]); t->Unlock(); } break; }
      case O_STREAM: dev->SetStreamSource(q[0], q[1] ? vbs[q[1]] : 0, q[2]); break;
      case O_INDEX: if (q[1] == 4) { puts("32-bit indices are not replayed"); return 1; } dev->SetIndices(q[0] ? ibs[q[0]] : 0, q[2]); break;
      case O_SHADER: if (!(q[0] & 1)) dev->SetVertexShader(q[0]); break;
      case O_PIXELS: break;
      case O_DRAW: begin(); ok(dev->DrawPrimitive((D3DPRIMITIVETYPE)q[0], q[1], q[2]), "draw"); break;
      case O_DRAWINDEXED: begin(); ok(dev->DrawIndexedPrimitive((D3DPRIMITIVETYPE)q[0], q[1], q[2], q[3], q[4]), "draw indexed"); break;
      case O_DRAWUP: begin(); ok(dev->DrawPrimitiveUP((D3DPRIMITIVETYPE)q[0], q[1], q + 3, q[2]), "draw up"); break;
      case O_DRAWINDEXEDUP: begin(); ok(dev->DrawIndexedPrimitiveUP((D3DPRIMITIVETYPE)q[0], q[1], q[2], q[3], q + 7, q[4] == 4 ? D3DFMT_INDEX32 : D3DFMT_INDEX16, q + 7 + q[6], q[5]), "draw indexed up"); break;
      case O_CLEAR: ok(dev->Clear((k - 4) / 4, k > 4 ? (D3DRECT*)(q + 4) : 0, q[0], q[1], *(float*)(q + 2), q[3]), "clear"); break;
      case O_TARGET: if (!q[0]) dev->SetRenderTarget(screen, depth); else if (tex[q[0]]) { IDirect3DSurface8 *s; tex[q[0]]->GetSurfaceLevel(0, &s); ok(dev->SetRenderTarget(s, depth), "target"); s->Release(); } break;
      case O_PRESENT: if (scene) { dev->EndScene(); scene = false; } if (at % every == 0 && at >= from && at <= to) { save(v[2], at); saved++; } ok(dev->Present(0, 0, 0, 0), "present"); if (++at > to) goto done; break;
      default: break;
    }
  }
done: printf("%d pictures, %d saved, %d complaints\n", at, saved, bad); return bad > 0;
}
