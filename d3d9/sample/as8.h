// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Lets ../../d3d8/sample/sample.cpp be built for Direct3D 9 as it stands, so that both stand-in DLLs can be given the same program.
#pragma once
#define NOMINMAX
#include <windows.h>
#include <d3d9.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <vector>
#include "shoot.h"
#define _D3D8_H_
#define D3DLIGHT8 D3DLIGHT9
#define D3DMATERIAL8 D3DMATERIAL9
#define D3DVIEWPORT8 D3DVIEWPORT9
#define IDirect3DTexture8 IDirect3DTexture9
#define IDirect3DBaseTexture8 IDirect3DBaseTexture9
#define IDirect3DVertexBuffer8 IDirect3DVertexBuffer9
#define IDirect3DIndexBuffer8 IDirect3DIndexBuffer9
// Settings that became a sampler's.
#define MOVED(name, n) static const D3DTEXTURESTAGESTATETYPE D3DTSS_##name = D3DTEXTURESTAGESTATETYPE(1000 + n)
MOVED(ADDRESSU, 1); MOVED(ADDRESSV, 2); MOVED(MAGFILTER, 5); MOVED(MINFILTER, 6); MOVED(MIPFILTER, 7);
struct IDirect3DDevice8 {
  IDirect3DDevice9 *d; int pictures = 0; INT base = 0; std::vector<IDirect3DStateBlock9*> blocks;
  HRESULT ApplyStateBlock(DWORD t) { return blocks[t - 1]->Apply(); }
  HRESULT CreateStateBlock(D3DSTATEBLOCKTYPE t, DWORD *o) { IDirect3DStateBlock9 *b = 0; const HRESULT r = d->CreateStateBlock(t, &b); blocks.push_back(b); *o = DWORD(blocks.size()); return r; }
  HRESULT BeginScene() { return d->BeginScene(); }
  HRESULT EndScene() { return d->EndScene(); }
  HRESULT Present(const RECT*, const RECT*, HWND, const RGNDATA*) { shoot(d, pictures++); static const int most = getenv("SHOT_FRAMES") ? atoi(getenv("SHOT_FRAMES")) : 0; if (most && pictures >= most) { fflush(0); TerminateProcess(GetCurrentProcess(), 0); } return d->Present(0, 0, 0, 0); }
  HRESULT Clear(DWORD n, const D3DRECT *r, DWORD f, D3DCOLOR c, float z, DWORD s) { return d->Clear(n, r, f, c, z, s); }
  HRESULT CreateIndexBuffer(UINT n, DWORD u, D3DFORMAT f, D3DPOOL p, IDirect3DIndexBuffer9 **o) { return d->CreateIndexBuffer(n, u, f, p, o, 0); }
  HRESULT CreateVertexBuffer(UINT n, DWORD u, DWORD f, D3DPOOL p, IDirect3DVertexBuffer9 **o) { return d->CreateVertexBuffer(n, u, f, p, o, 0); }
  HRESULT CreateTexture(UINT w, UINT h, UINT n, DWORD u, D3DFORMAT f, D3DPOOL p, IDirect3DTexture9 **o) { return d->CreateTexture(w, h, n, u, f, p, o, 0); }
  HRESULT SetIndices(IDirect3DIndexBuffer9 *b, UINT at) { base = INT(at); return d->SetIndices(b); }
  HRESULT SetStreamSource(UINT n, IDirect3DVertexBuffer9 *b, UINT stride) { return d->SetStreamSource(n, b, 0, stride); }
  HRESULT DrawPrimitive(D3DPRIMITIVETYPE k, UINT s, UINT n) { return d->DrawPrimitive(k, s, n); }
  HRESULT DrawPrimitiveUP(D3DPRIMITIVETYPE k, UINT n, const void *v, UINT s) { return d->DrawPrimitiveUP(k, n, v, s); }
  HRESULT DrawIndexedPrimitive(D3DPRIMITIVETYPE k, UINT least, UINT many, UINT s, UINT n) { return d->DrawIndexedPrimitive(k, base, least, many, s, n); }
  HRESULT GetViewport(D3DVIEWPORT9 *v) { return d->GetViewport(v); }
  HRESULT SetViewport(const D3DVIEWPORT9 *v) { return d->SetViewport(v); }
  HRESULT SetLight(DWORD n, const D3DLIGHT9 *l) { return d->SetLight(n, l); }
  HRESULT LightEnable(DWORD n, WINBOOL on) { return d->LightEnable(n, on); }
  HRESULT SetMaterial(const D3DMATERIAL9 *m) { return d->SetMaterial(m); }
  HRESULT SetRenderState(D3DRENDERSTATETYPE s, DWORD v) { static const bool clear = getenv("NOFOG"); if (clear && s == D3DRS_FOGENABLE) v = 0; /* Wine folds fog over behind the eye */ return d->SetRenderState(s, v); }
  HRESULT SetTexture(DWORD n, IDirect3DBaseTexture9 *t) { return d->SetTexture(n, t); }
  HRESULT SetTextureStageState(DWORD n, D3DTEXTURESTAGESTATETYPE s, DWORD v) { return s >= 1000 ? d->SetSamplerState(n, D3DSAMPLERSTATETYPE(s - 1000), v) : d->SetTextureStageState(n, s, v); }
  HRESULT SetTransform(D3DTRANSFORMSTATETYPE t, const D3DMATRIX *m) { return d->SetTransform(t, m); }
  HRESULT SetVertexShader(DWORD f) { d->SetVertexShader(0); d->SetPixelShader(0); return d->SetFVF(f); }
};
struct IDirect3D8 { IDirect3D9 *a;
  HRESULT GetAdapterDisplayMode(UINT n, D3DDISPLAYMODE *m) { return a->GetAdapterDisplayMode(n, m); }
  HRESULT CreateDevice(UINT n, D3DDEVTYPE t, HWND w, DWORD f, D3DPRESENT_PARAMETERS *p, IDirect3DDevice8 **o) { IDirect3DDevice9 *d = 0; const HRESULT r = a->CreateDevice(n, t, w, f, p, &d); if (FAILED(r)) return r; *o = new IDirect3DDevice8; (*o)->d = d; return r; } };
