// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// A stand-in d3d9.dll, after ../../d3d8/shim/shim.cpp, whose log it writes. It needs no graphics card and draws nothing.
// D3DCAP=file names the log (d3d9.cap). D3DCAP_FRAMES ends the program after that many pictures. D3DCAP_FPS holds it to a rate (60, 0 for none).
// D3DCAP_SHADERS is the shader version it claims: 0, 1, 2 or 3 (2).
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <d3d9.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <algorithm>
#include <vector>
#include <map>
#include "../../d3d8/shim/ops.h"
using std::min; using std::max;
#include "../../d3d8/shim/pixels.h"
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
#define M(t) t STDMETHODCALLTYPE
#define NO(what) return miss(what), D3DERR_INVALIDCALL

static FILE *out; static std::map<const char*,int> missed; static u32 pictures; static std::vector<void*> things(1); // objects by the number the log knows them by
static u32 name(void *p) { things.push_back(p); return u32(things.size() - 1); }
static void miss(const char *what) { if (!missed[what]++) { fprintf(stderr, "d3dcap: no %s\n", what); fflush(stderr); } }
static const char *env(const char *k, const char *or_) { const char *v = getenv(k); return v && *v ? v : or_; }
static void put(u32 op, std::initializer_list<u32> a, const void *p = 0, u32 bytes = 0) {
  if (!out) { const char *s = env("D3DCAP", "d3d9.cap"); out = fopen(s, "wb"); if (!out) { MessageBoxA(0, s, "d3dcap cannot write", 0); ExitProcess(1); } setvbuf(out, 0, _IOFBF, 1 << 20); }
  const u32 pad = (4 - bytes % 4) % 4, zero = 0, h = op | u32(a.size() + (bytes + pad) / 4) << 8;
  fwrite(&h, 4, 1, out); if (a.size()) fwrite(a.begin(), 4, a.size(), out); if (bytes) fwrite(p, 1, bytes, out); if (pad) fwrite(&zero, 1, pad, out);
}
static u32 bits(float f) { u32 u; memcpy(&u, &f, 4); return u; }

struct Device; static Device *only;
// Objects are never freed, since a program may still have them set; their contents are.
template<class I> struct Thing : I {
  LONG refs = 1;
  M(HRESULT) QueryInterface(REFIID, void **p) override { if (p) { *p = this; this->AddRef(); } return S_OK; }
  M(ULONG) AddRef() override { return ++refs; }
  virtual void over() {}
  M(ULONG) Release() override { if (refs > 0 && !--refs) over(); return refs; }
};
template<class I> struct Owned : Thing<I> { M(HRESULT) GetDevice(IDirect3DDevice9 **p) override; };
template<class I> struct Resource : Owned<I> {
  DWORD priority = 0;
  M(HRESULT) SetPrivateData(REFGUID, const void*, DWORD, DWORD) override { return D3D_OK; }
  M(HRESULT) GetPrivateData(REFGUID, void*, DWORD*) override { return D3DERR_NOTFOUND; }
  M(HRESULT) FreePrivateData(REFGUID) override { return D3DERR_NOTFOUND; }
  M(DWORD) SetPriority(DWORD p) override { const DWORD o = priority; priority = p; return o; }
  M(DWORD) GetPriority() override { return priority; }
  M(void) PreLoad() override {}
};
static bool deep(D3DFORMAT f) { return f == D3DFMT_D16 || f == D3DFMT_D24S8 || f == D3DFMT_D24X8 || f == D3DFMT_D32; }
static bool swapped(D3DFORMAT f) { return f == D3DFMT_A8B8G8R8 || f == D3DFMT_X8B8G8R8; } // new in 9, and already in the log's order

struct Pixels { D3DFORMAT format; u32 w, h; std::vector<u8> data; u32 pitch() const { return rowBytes(format, w); } u32 rows() const { return rowCount(format, h); } bool dirty = true; void fit() { data.resize(size_t(pitch()) * rows() + 16); } };
static void lock(Pixels &p, D3DLOCKED_RECT *l, const RECT *r, DWORD flags) {
  p.fit(); u32 at = 0; if (r) at = blocked(p.format) ? r->top / 4 * p.pitch() + rowBytes(p.format, r->left) : r->top * p.pitch() + rowBytes(p.format, r->left);
  l->Pitch = p.pitch(); l->pBits = p.data.data() + at; if (!(flags & D3DLOCK_READONLY)) p.dirty = true;
}
struct Texture; struct Surface : Resource<IDirect3DSurface9> {
  Pixels own, *px = &own; Texture *of = 0; DWORD usage = 0; D3DPOOL pool = D3DPOOL_DEFAULT; bool screen = false;
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_SURFACE; }
  M(ULONG) AddRef() override; M(ULONG) Release() override;
  M(HRESULT) GetContainer(REFIID, void **p) override;
  M(HRESULT) GetDesc(D3DSURFACE_DESC *d) override { memset(d, 0, sizeof *d); d->Format = px->format; d->Type = D3DRTYPE_SURFACE; d->Usage = usage; d->Pool = pool; d->Width = px->w; d->Height = px->h; return D3D_OK; }
  M(HRESULT) LockRect(D3DLOCKED_RECT *l, const RECT *r, DWORD f) override { if (!l) return D3DERR_INVALIDCALL; lock(*px, l, r, f); if (screen && !(f & D3DLOCK_READONLY)) put(O_COPY, {}); return D3D_OK; }
  M(HRESULT) UnlockRect() override { return D3D_OK; }
  M(HRESULT) GetDC(HDC*) override { NO("drawing with Windows' own GDI"); }
  M(HRESULT) ReleaseDC(HDC) override { return D3D_OK; }
};
struct Texture : Resource<IDirect3DTexture9> {
  u32 id = name(static_cast<Texture*>(this)); std::vector<Pixels> level; std::vector<Surface*> face; DWORD usage, lod = 0; D3DPOOL pool; bool named = false; u32 palette = 0; D3DTEXTUREFILTERTYPE gen = D3DTEXF_LINEAR;
  void over() override { for (auto &p : level) std::vector<u8>().swap(p.data); }
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_TEXTURE; }
  M(DWORD) SetLOD(DWORD n) override { const DWORD o = lod; lod = n; if (n) miss("texture detail limits"); return o; }
  M(DWORD) GetLOD() override { return lod; }
  M(DWORD) GetLevelCount() override { return usage & D3DUSAGE_AUTOGENMIPMAP ? 1 : DWORD(level.size()); }
  M(HRESULT) SetAutoGenFilterType(D3DTEXTUREFILTERTYPE f) override { gen = f; return D3D_OK; }
  M(D3DTEXTUREFILTERTYPE) GetAutoGenFilterType() override { return gen; }
  M(void) GenerateMipSubLevels() override {}
  Surface *at(u32 n) { if (!face[n]) { auto *s = face[n] = new Surface; s->refs = 0; s->px = &level[n]; s->of = this; s->usage = usage; s->pool = pool; } return face[n]; }
  M(HRESULT) GetLevelDesc(UINT n, D3DSURFACE_DESC *d) override { return n < level.size() ? at(n)->GetDesc(d) : D3DERR_INVALIDCALL; }
  M(HRESULT) GetSurfaceLevel(UINT n, IDirect3DSurface9 **p) override { if (n >= level.size()) return D3DERR_INVALIDCALL; *p = at(n); (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) LockRect(UINT n, D3DLOCKED_RECT *l, const RECT *r, DWORD f) override { if (n >= level.size() || !l) return D3DERR_INVALIDCALL; lock(level[n], l, r, f); return D3D_OK; }
  M(HRESULT) UnlockRect(UINT) override { return D3D_OK; }
  M(HRESULT) AddDirtyRect(const RECT*) override { return D3D_OK; }
  void flush(const PALETTEENTRY *pal) {
    if (usage & (D3DUSAGE_RENDERTARGET | D3DUSAGE_DEPTHSTENCIL)) { if (!named) { named = true; put(O_PICTURE, {id, 0, level[0].w, level[0].h, u32(level.size()), u32(level[0].format)}); } return; }
    const u32 levels = usage & D3DUSAGE_AUTOGENMIPMAP ? 2 : u32(level.size()); // how many is only ever asked as one or more
    for (u32 n = 0; n < level.size(); n++) { auto &p = level[n]; if (!p.dirty) continue; p.dirty = false; p.fit(); std::vector<u32> o(size_t(p.w) * p.h);
      if (swapped(p.format)) { for (u32 y = 0; y < p.h; y++) for (u32 x = 0; x < p.w; x++) { const u32 v = ((const u32*)(p.data.data() + y * p.pitch()))[x]; o[y * p.w + x] = p.format == D3DFMT_X8B8G8R8 ? v | 0xff000000 : v; } }
      else unpack(p.format, p.w, p.h, p.data.data(), p.pitch(), pal, o.data()); put(O_PICTURE, {id, n, p.w, p.h, levels, u32(p.format)}, o.data(), u32(o.size() * 4)); }
  }
};
ULONG STDMETHODCALLTYPE Surface::AddRef() { if (of) of->AddRef(); return ++refs; }
ULONG STDMETHODCALLTYPE Surface::Release() { Texture *t = of; const LONG n = refs > 0 ? --refs : 0; if (t) t->Release(); else if (!n && !screen) std::vector<u8>().swap(own.data); return n; }
HRESULT STDMETHODCALLTYPE Surface::GetContainer(REFIID, void **p) { if (!of) return E_NOINTERFACE; *p = of; of->AddRef(); return D3D_OK; }
// Vertices and indices. What the program may have changed goes to the log when something is next drawn from it.
struct Bytes {
  u32 id = 0; std::vector<u8> data; u32 from = ~0u, to = 0; u32 size; DWORD usage, fvf = 0; D3DPOOL pool; D3DFORMAT format = D3DFMT_INDEX16;
  HRESULT lock(u32 at, u32 n, void **p, DWORD f) { if (at > size || !p) return D3DERR_INVALIDCALL; if (!n || at + n > size) n = size - at; *p = data.data() + at; if (!(f & D3DLOCK_READONLY)) { from = min(from, at); to = max(to, at + n); } return D3D_OK; }
  void flush(u32 op) { if (from >= to) return; put(op, {id, size, from, to - from}, data.data() + from, to - from); from = ~0u; to = 0; }
};
struct Vertices : Resource<IDirect3DVertexBuffer9>, Bytes {
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_VERTEXBUFFER; }
  M(HRESULT) Lock(UINT at, UINT n, void **p, DWORD f) override { return lock(at, n, p, f); }
  M(HRESULT) Unlock() override { return D3D_OK; }
  M(HRESULT) GetDesc(D3DVERTEXBUFFER_DESC *d) override { d->Format = D3DFMT_VERTEXDATA; d->Type = D3DRTYPE_VERTEXBUFFER; d->Usage = usage; d->Pool = pool; d->Size = size; d->FVF = fvf; return D3D_OK; }
};
struct Indices : Resource<IDirect3DIndexBuffer9>, Bytes {
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_INDEXBUFFER; }
  M(HRESULT) Lock(UINT at, UINT n, void **p, DWORD f) override { return lock(at, n, p, f); }
  M(HRESULT) Unlock() override { return D3D_OK; }
  M(HRESULT) GetDesc(D3DINDEXBUFFER_DESC *d) override { d->Format = format; d->Type = D3DRTYPE_INDEXBUFFER; d->Usage = usage; d->Pool = pool; d->Size = size; return D3D_OK; }
};
struct Layout : Owned<IDirect3DVertexDeclaration9> {
  u32 id = name(static_cast<Layout*>(this)); std::vector<D3DVERTEXELEMENT9> e;
  M(HRESULT) GetDeclaration(D3DVERTEXELEMENT9 *p, UINT *n) override { if (p) memcpy(p, e.data(), e.size() * sizeof *p); if (n) *n = UINT(e.size()); return D3D_OK; }
};
// Shader code ends with one word, and comments may hold that word too.
static u32 codeLength(const DWORD *p) { u32 n = 1; for (;;) { const u32 t = p[n]; if ((t & 0xffff) == 0xffff) return n + 1; if ((t & 0xffff) == 0xfffe) { n += 1 + (t >> 16 & 0x7fff); continue; } n++; if (p[0] >> 8 & 0xff && (p[0] >> 8 & 0xff) >= 2) n += t >> 24 & 15; else while (p[n] >> 31) n++; if ((t & 0xffff) == 81 && (p[0] >> 8 & 0xff) < 2) n += 4; } }
template<class I> struct Code : Owned<I> {
  u32 id = name(static_cast<Code*>(this)); std::vector<DWORD> code;
  M(HRESULT) GetFunction(void *p, UINT *n) override { if (!n) return D3DERR_INVALIDCALL; if (p) memcpy(p, code.data(), code.size() * 4); *n = UINT(code.size() * 4); return D3D_OK; }
};
typedef Code<IDirect3DVertexShader9> VertexCode; typedef Code<IDirect3DPixelShader9> PixelCode;
struct Query : Owned<IDirect3DQuery9> {
  D3DQUERYTYPE type; M(D3DQUERYTYPE) GetType() override { return type; }
  M(DWORD) GetDataSize() override { return type == D3DQUERYTYPE_TIMESTAMP || type == D3DQUERYTYPE_TIMESTAMPFREQ ? 8 : 4; }
  M(HRESULT) Issue(DWORD) override { return D3D_OK; }
  M(HRESULT) GetData(void *p, DWORD n, DWORD) override { if (!p || !n) return S_OK; u64 v = type == D3DQUERYTYPE_OCCLUSION ? 10000 : type == D3DQUERYTYPE_EVENT ? 1 : type == D3DQUERYTYPE_TIMESTAMPFREQ ? 60000000 : type == D3DQUERYTYPE_TIMESTAMP ? pictures * 1000000ull : 0; memcpy(p, &v, min<DWORD>(n, 8)); return S_OK; }
};

static void caps(D3DCAPS9 *c) {
  static const int shaders = atoi(env("D3DCAP_SHADERS", "2"));
  memset(c, 0, sizeof *c); c->DeviceType = D3DDEVTYPE_HAL; c->Caps2 = D3DCAPS2_DYNAMICTEXTURES | D3DCAPS2_CANAUTOGENMIPMAP; c->PresentationIntervals = D3DPRESENT_INTERVAL_ONE | D3DPRESENT_INTERVAL_IMMEDIATE;
  c->DevCaps = D3DDEVCAPS_EXECUTESYSTEMMEMORY | D3DDEVCAPS_TLVERTEXSYSTEMMEMORY | D3DDEVCAPS_TLVERTEXVIDEOMEMORY | D3DDEVCAPS_TEXTUREVIDEOMEMORY | D3DDEVCAPS_DRAWPRIMTLVERTEX | D3DDEVCAPS_CANRENDERAFTERFLIP | D3DDEVCAPS_DRAWPRIMITIVES2 | D3DDEVCAPS_DRAWPRIMITIVES2EX | D3DDEVCAPS_HWTRANSFORMANDLIGHT | D3DDEVCAPS_HWRASTERIZATION | (shaders ? D3DDEVCAPS_PUREDEVICE : 0);
  c->PrimitiveMiscCaps = D3DPMISCCAPS_MASKZ | D3DPMISCCAPS_CULLNONE | D3DPMISCCAPS_CULLCW | D3DPMISCCAPS_CULLCCW | D3DPMISCCAPS_COLORWRITEENABLE | D3DPMISCCAPS_BLENDOP | D3DPMISCCAPS_TSSARGTEMP;
  c->RasterCaps = D3DPRASTERCAPS_ZTEST | D3DPRASTERCAPS_FOGVERTEX | D3DPRASTERCAPS_FOGTABLE | D3DPRASTERCAPS_MIPMAPLODBIAS | D3DPRASTERCAPS_ZFOG | D3DPRASTERCAPS_WFOG | D3DPRASTERCAPS_DEPTHBIAS | D3DPRASTERCAPS_COLORPERSPECTIVE | D3DPRASTERCAPS_SCISSORTEST;
  c->ZCmpCaps = c->AlphaCmpCaps = 0xff; c->SrcBlendCaps = c->DestBlendCaps = 0x1fff; c->ShadeCaps = D3DPSHADECAPS_COLORGOURAUDRGB | D3DPSHADECAPS_SPECULARGOURAUDRGB | D3DPSHADECAPS_ALPHAGOURAUDBLEND | D3DPSHADECAPS_FOGGOURAUD;
  c->TextureCaps = D3DPTEXTURECAPS_PERSPECTIVE | D3DPTEXTURECAPS_ALPHA | D3DPTEXTURECAPS_PROJECTED | D3DPTEXTURECAPS_MIPMAP; // no cubes, no volumes
  c->TextureFilterCaps = D3DPTFILTERCAPS_MINFPOINT | D3DPTFILTERCAPS_MINFLINEAR | D3DPTFILTERCAPS_MIPFPOINT | D3DPTFILTERCAPS_MIPFLINEAR | D3DPTFILTERCAPS_MAGFPOINT | D3DPTFILTERCAPS_MAGFLINEAR; c->TextureAddressCaps = D3DPTADDRESSCAPS_WRAP | D3DPTADDRESSCAPS_MIRROR | D3DPTADDRESSCAPS_CLAMP | D3DPTADDRESSCAPS_INDEPENDENTUV; c->StretchRectFilterCaps = c->TextureFilterCaps;
  c->LineCaps = 0x1f; c->MaxTextureWidth = c->MaxTextureHeight = 2048; c->MaxTextureRepeat = 8192; c->MaxTextureAspectRatio = 2048; c->MaxAnisotropy = 1; c->MaxVertexW = 1e10f; c->GuardBandLeft = c->GuardBandTop = -8192; c->GuardBandRight = c->GuardBandBottom = 8192; c->StencilCaps = 0xff; c->FVFCaps = 8;
  c->TextureOpCaps = 0x3ffffff & ~(D3DTEXOPCAPS_BUMPENVMAP | D3DTEXOPCAPS_BUMPENVMAPLUMINANCE | D3DTEXOPCAPS_PREMODULATE | D3DTEXOPCAPS_DOTPRODUCT3); c->MaxTextureBlendStages = 8; c->MaxSimultaneousTextures = 8;
  c->VertexProcessingCaps = D3DVTXPCAPS_TEXGEN | D3DVTXPCAPS_MATERIALSOURCE7 | D3DVTXPCAPS_DIRECTIONALLIGHTS | D3DVTXPCAPS_POSITIONALLIGHTS | D3DVTXPCAPS_LOCALVIEWER; c->MaxActiveLights = 8; c->MaxPointSize = 1; c->MaxPrimitiveCount = 0xfffff; c->MaxVertexIndex = 0xffffff; c->MaxStreams = 8; c->MaxStreamStride = 255;
  c->DevCaps2 = D3DDEVCAPS2_STREAMOFFSET | D3DDEVCAPS2_VERTEXELEMENTSCANSHARESTREAMOFFSET; c->NumSimultaneousRTs = 1; c->NumberOfAdaptersInGroup = 1;
  c->DeclTypes = D3DDTCAPS_UBYTE4 | D3DDTCAPS_UBYTE4N | D3DDTCAPS_SHORT2N | D3DDTCAPS_SHORT4N | D3DDTCAPS_USHORT2N | D3DDTCAPS_USHORT4N | D3DDTCAPS_UDEC3 | D3DDTCAPS_DEC3N | D3DDTCAPS_FLOAT16_2 | D3DDTCAPS_FLOAT16_4;
  if (shaders) { const int v = shaders > 3 ? 3 : shaders; c->VertexShaderVersion = D3DVS_VERSION(v, v == 1 ? 1 : 0); c->PixelShaderVersion = D3DPS_VERSION(v, v == 1 ? 4 : 0); c->MaxVertexShaderConst = 256; c->PixelShader1xMaxValue = 8; }
  if (shaders >= 2) { c->VS20Caps.Caps = D3DVS20CAPS_PREDICATION; c->VS20Caps.NumTemps = 32; c->VS20Caps.StaticFlowControlDepth = 4; c->PS20Caps.NumTemps = 32; c->PS20Caps.NumInstructionSlots = 512; c->PS20Caps.Caps = D3DPS20CAPS_ARBITRARYSWIZZLE | D3DPS20CAPS_NODEPENDENTREADLIMIT | D3DPS20CAPS_NOTEXINSTRUCTIONLIMIT; c->MaxVShaderInstructionsExecuted = c->MaxPShaderInstructionsExecuted = 65535; c->MaxVertexShader30InstructionSlots = c->MaxPixelShader30InstructionSlots = shaders > 2 ? 512 : 0; }
}

struct Api : Thing<IDirect3D9> {
  M(HRESULT) RegisterSoftwareDevice(void*) override { return D3D_OK; }
  M(UINT) GetAdapterCount() override { return 1; }
  M(HRESULT) GetAdapterIdentifier(UINT, DWORD, D3DADAPTER_IDENTIFIER9 *i) override { memset(i, 0, sizeof *i); strcpy(i->Driver, "d3dcap"); strcpy(i->DeviceName, "\\\\.\\DISPLAY1"); strcpy(i->Description, "Render by Instruction"); i->VendorId = 0x10de; i->DeviceId = 0x0330; return D3D_OK; }
  static bool mode(UINT n, D3DFORMAT f, D3DDISPLAYMODE *m) { static const int s[][2] = {{640,480},{800,600},{1024,768},{1280,720}}; if (n > 3) return false; m->Width = s[n][0]; m->Height = s[n][1]; m->RefreshRate = 60; m->Format = f; return true; }
  M(UINT) GetAdapterModeCount(UINT, D3DFORMAT f) override { return f == D3DFMT_X8R8G8B8 || f == D3DFMT_R5G6B5 ? 4 : 0; }
  M(HRESULT) EnumAdapterModes(UINT, D3DFORMAT f, UINT n, D3DDISPLAYMODE *m) override { return mode(n, f, m) ? D3D_OK : D3DERR_INVALIDCALL; }
  M(HRESULT) GetAdapterDisplayMode(UINT, D3DDISPLAYMODE *m) override { mode(2, D3DFMT_X8R8G8B8, m); return D3D_OK; }
  M(HRESULT) CheckDeviceType(UINT, D3DDEVTYPE, D3DFORMAT, D3DFORMAT, WINBOOL) override { return D3D_OK; }
  M(HRESULT) CheckDeviceFormat(UINT, D3DDEVTYPE, D3DFORMAT, DWORD usage, D3DRESOURCETYPE t, D3DFORMAT f) override {
    if (usage & D3DUSAGE_DEPTHSTENCIL) return deep(f) && t != D3DRTYPE_TEXTURE ? D3D_OK : D3DERR_NOTAVAILABLE; if (usage & (D3DUSAGE_QUERY_VERTEXTEXTURE | D3DUSAGE_QUERY_SRGBREAD | D3DUSAGE_QUERY_SRGBWRITE)) return D3DERR_NOTAVAILABLE;
    return (t == D3DRTYPE_TEXTURE || t == D3DRTYPE_SURFACE) && (known(f) || swapped(f)) ? D3D_OK : D3DERR_NOTAVAILABLE; }
  M(HRESULT) CheckDeviceMultiSampleType(UINT, D3DDEVTYPE, D3DFORMAT, WINBOOL, D3DMULTISAMPLE_TYPE n, DWORD *q) override { if (q) *q = n ? 0 : 1; return n ? D3DERR_NOTAVAILABLE : D3D_OK; }
  M(HRESULT) CheckDepthStencilMatch(UINT, D3DDEVTYPE, D3DFORMAT, D3DFORMAT, D3DFORMAT) override { return D3D_OK; }
  M(HRESULT) CheckDeviceFormatConversion(UINT, D3DDEVTYPE, D3DFORMAT, D3DFORMAT) override { return D3D_OK; }
  M(HRESULT) GetDeviceCaps(UINT, D3DDEVTYPE, D3DCAPS9 *c) override { caps(c); return D3D_OK; }
  M(HMONITOR) GetAdapterMonitor(UINT) override { POINT p = {0, 0}; return MonitorFromPoint(p, MONITOR_DEFAULTTOPRIMARY); }
  M(HRESULT) CreateDevice(UINT, D3DDEVTYPE, HWND, DWORD, D3DPRESENT_PARAMETERS*, IDirect3DDevice9**) override;
};

typedef std::vector<u32> Words; typedef std::map<u64, Words> Settings;
struct Block : Owned<IDirect3DStateBlock9> { Settings s; M(HRESULT) Capture() override; M(HRESULT) Apply() override; };
struct Chain : Owned<IDirect3DSwapChain9> {
  M(HRESULT) Present(const RECT*, const RECT*, HWND, const RGNDATA*, DWORD) override; M(HRESULT) GetFrontBufferData(IDirect3DSurface9*) override { miss("reading the screen"); return D3D_OK; }
  M(HRESULT) GetBackBuffer(UINT, D3DBACKBUFFER_TYPE, IDirect3DSurface9**) override; M(HRESULT) GetRasterStatus(D3DRASTER_STATUS *s) override { s->InVBlank = TRUE; s->ScanLine = 0; return D3D_OK; }
  M(HRESULT) GetDisplayMode(D3DDISPLAYMODE*) override; M(HRESULT) GetPresentParameters(D3DPRESENT_PARAMETERS*) override;
};
struct Device : Thing<IDirect3DDevice9> {
  Api *api; HWND window; DWORD flags; D3DPRESENT_PARAMETERS pp; Surface *back, *depth, *target, *zbuf; bool scene = false; Chain chain;
  // Everything that can be set, by op and number. Objects are held by name.
  Settings now, *recording = 0; PALETTEENTRY pal[256] = {}; u32 palette = 0; std::map<u32, std::vector<PALETTEENTRY>> pals;
  // Shader constants change so often that they have arrays of their own. 0 to 5: floats, ints and bools, for vertices and then pixels.
  enum { VF, VI, VB, PF, PI, PB }; static constexpr u32 many[6] = {256, 16, 16, 224, 16, 16}, wide[6] = {4, 4, 1, 4, 4, 1}; std::vector<u32> consts[6]; u32 first[6], last[6];
  static u64 key(u32 op, u32 n = 0) { return u64(op) << 32 | n; }
  template<class T> T *held(u32 op, u32 n, u32 at = 0) { auto i = now.find(key(op, n)); return i == now.end() ? 0 : static_cast<T*>(things[i->second[at]]); }
  static constexpr u32 K = 200; // ops from here are constants, in settings only
  HRESULT set(u32 op, u32 n, Words w) {
    if (recording) { (*recording)[key(op, n)] = std::move(w); return D3D_OK; }
    if (op >= K) { constant(op - K, n, w.data()); return D3D_OK; }
    auto &o = now[key(op, n)]; if (o == w) return D3D_OK; o = w; log(op, n, w); return D3D_OK;
  }
  void constant(u32 k, u32 n, const u32 *v) { u32 *o = &consts[k][n * wide[k]]; if (!memcmp(o, v, wide[k] * 4)) return; memcpy(o, v, wide[k] * 4); first[k] = min(first[k], n); last[k] = max(last[k], n + 1); }
  template<class T> HRESULT constants(u32 k, UINT at, const T *v, UINT n) { if (at + n > many[k]) { if (at >= many[k]) return D3DERR_INVALIDCALL; n = many[k] - at; } const u32 *p = reinterpret_cast<const u32*>(v); for (u32 i = 0; i < n; i++, p += wide[k]) { if (recording) set(K + k, at + i, Words(p, p + wide[k])); else constant(k, at + i, p); } return D3D_OK; }
  template<class T> HRESULT tellConstants(u32 k, UINT at, T *v, UINT n) { if (at + n > many[k]) return D3DERR_INVALIDCALL; memcpy(v, &consts[k][at * wide[k]], n * wide[k] * 4); return D3D_OK; }
  void log(u32 op, u32 n, const Words &w) {
    const void *p = w.data(); const u32 b = u32(w.size() * 4);
    switch (op) {
      case O_STAGE: put(op, {n >> 8, n & 255}, p, b); break;
      case O_MATERIAL: case O_VIEWPORT: case O_SCISSOR: put(op, {}, p, b); break;
      case O_TEXTURE: case O_STREAM: case O_INDEX: case O_SHADER: case O_PIXELS: case O_USELAYOUT: case O_FORMAT: break; // named when something is drawn
      default: put(op, {n}, p, b);
    }
  }
  std::map<u32, Words> told; void tell(u32 op, u32 n, Words w) { auto &o = told[op << 8 | n]; if (o == w) return; o = w; put(op, {}, o.data(), u32(o.size() * 4)); }
  void defaults() {
    static const u32 rs[][2] = {{D3DRS_ZENABLE,1},{D3DRS_FILLMODE,3},{D3DRS_SHADEMODE,2},{D3DRS_ZWRITEENABLE,1},{D3DRS_ALPHATESTENABLE,0},{D3DRS_LASTPIXEL,1},{D3DRS_SRCBLEND,2},{D3DRS_DESTBLEND,1},{D3DRS_CULLMODE,3},{D3DRS_ZFUNC,4},{D3DRS_ALPHAREF,0},{D3DRS_ALPHAFUNC,8},{D3DRS_DITHERENABLE,0},{D3DRS_ALPHABLENDENABLE,0},{D3DRS_FOGENABLE,0},{D3DRS_SPECULARENABLE,0},{D3DRS_FOGCOLOR,0},{D3DRS_FOGTABLEMODE,0},{D3DRS_FOGSTART,0},{D3DRS_FOGEND,0x3f800000},{D3DRS_FOGDENSITY,0x3f800000},{D3DRS_RANGEFOGENABLE,0},{D3DRS_STENCILENABLE,0},{D3DRS_STENCILFAIL,1},{D3DRS_STENCILZFAIL,1},{D3DRS_STENCILPASS,1},{D3DRS_STENCILFUNC,8},{D3DRS_STENCILREF,0},{D3DRS_STENCILMASK,~0u},{D3DRS_STENCILWRITEMASK,~0u},{D3DRS_TEXTUREFACTOR,~0u},{D3DRS_WRAP0,0},{D3DRS_WRAP1,0},{D3DRS_WRAP2,0},{D3DRS_WRAP3,0},{D3DRS_WRAP4,0},{D3DRS_WRAP5,0},{D3DRS_WRAP6,0},{D3DRS_WRAP7,0},{D3DRS_CLIPPING,1},{D3DRS_LIGHTING,1},{D3DRS_AMBIENT,0},{D3DRS_FOGVERTEXMODE,0},{D3DRS_COLORVERTEX,1},{D3DRS_LOCALVIEWER,1},{D3DRS_NORMALIZENORMALS,0},{D3DRS_DIFFUSEMATERIALSOURCE,1},{D3DRS_SPECULARMATERIALSOURCE,2},{D3DRS_AMBIENTMATERIALSOURCE,0},{D3DRS_EMISSIVEMATERIALSOURCE,0},{D3DRS_VERTEXBLEND,0},{D3DRS_CLIPPLANEENABLE,0},{D3DRS_POINTSIZE,0x3f800000},{D3DRS_POINTSIZE_MIN,0x3f800000},{D3DRS_POINTSPRITEENABLE,0},{D3DRS_POINTSCALEENABLE,0},{D3DRS_POINTSCALE_A,0x3f800000},{D3DRS_POINTSCALE_B,0},{D3DRS_POINTSCALE_C,0},{D3DRS_MULTISAMPLEANTIALIAS,1},{D3DRS_MULTISAMPLEMASK,~0u},{D3DRS_INDEXEDVERTEXBLENDENABLE,0},{D3DRS_COLORWRITEENABLE,15},{D3DRS_BLENDOP,1},{D3DRS_SCISSORTESTENABLE,0},{D3DRS_SLOPESCALEDEPTHBIAS,0},{D3DRS_TWOSIDEDSTENCILMODE,0},{D3DRS_BLENDFACTOR,~0u},{D3DRS_SRGBWRITEENABLE,0},{D3DRS_DEPTHBIAS,0},{D3DRS_SEPARATEALPHABLENDENABLE,0},{D3DRS_SRCBLENDALPHA,2},{D3DRS_DESTBLENDALPHA,1},{D3DRS_BLENDOPALPHA,1}};
    now.clear(); told.clear(); put(O_DEVICE, {pp.BackBufferWidth, pp.BackBufferHeight, 9}); for (u32 k = 0; k < 6; k++) { consts[k].assign(many[k] * wide[k], 0); first[k] = ~0u; last[k] = 0; }
    for (auto &q : rs) set(O_STATE, q[0], {q[1]});
    for (u32 s = 0; s < 8; s++) { const u32 t[][2] = {{1,s ? 1u : 4u},{2,2},{3,1},{4,s ? 1u : 2u},{5,2},{6,1},{7,0},{8,0},{9,0},{10,0},{11,s},{22,0},{23,0},{24,0},{26,1},{27,1},{28,1},{32,0}}; for (auto &q : t) set(O_STAGE, s << 8 | q[0], {q[1]}); }
    for (u32 s = 0; s < 16; s++) { const u32 t[][2] = {{13,1},{14,1},{15,0},{16,1},{17,1},{18,0},{19,0},{20,0},{21,1},{25,1},{SRGB,0}}; for (auto &q : t) set(O_STAGE, s << 8 | q[0], {q[1]}); }
    Words one(16); for (int i = 0; i < 16; i += 5) one[i] = bits(1); for (u32 m : {2u,3u,16u,17u,18u,19u,20u,21u,22u,23u,256u}) set(O_MATRIX, m, one);
    set(O_MATERIAL, 0, Words(17)); set(O_VIEWPORT, 0, {0, 0, pp.BackBufferWidth, pp.BackBufferHeight, 0, bits(1)}); set(O_SCISSOR, 0, {0, 0, pp.BackBufferWidth, pp.BackBufferHeight}); set(O_SHADER, 0, {0}); set(O_PIXELS, 0, {0}); set(O_USELAYOUT, 0, {0}); set(O_FORMAT, 0, {0});
  }
  // A sampler's settings by the numbers they had as stage settings. What Direct3D 8 did not have gets a number of its own.
  static constexpr u32 SRGB = 40, O_FORMAT = 199; static u32 sampler(u32 t) { static const u32 to[] = {0, 13, 14, 25, 15, 16, 17, 18, 19, 20, 21, SRGB}; return t < 12 ? to[t] : 0; }
  void screens() {
    if (!pp.BackBufferWidth || !pp.BackBufferHeight) { RECT r = {0, 0, 640, 480}; GetClientRect(pp.hDeviceWindow ? pp.hDeviceWindow : window, &r); pp.BackBufferWidth = max(1L, long(r.right)); pp.BackBufferHeight = max(1L, long(r.bottom)); } if (!known(pp.BackBufferFormat)) pp.BackBufferFormat = D3DFMT_X8R8G8B8; if (!pp.BackBufferCount) pp.BackBufferCount = 1;
    back = new Surface; back->screen = true; back->own.format = pp.BackBufferFormat; back->own.w = pp.BackBufferWidth; back->own.h = pp.BackBufferHeight; back->usage = D3DUSAGE_RENDERTARGET;
    depth = 0; if (pp.EnableAutoDepthStencil) { depth = new Surface; depth->own = back->own; depth->own.format = pp.AutoDepthStencilFormat; depth->usage = D3DUSAGE_DEPTHSTENCIL; } target = back; zbuf = depth;
  }
  Device(Api *a, HWND w, DWORD f, D3DPRESENT_PARAMETERS *p) : api(a), window(w), flags(f), pp(*p) { a->AddRef(); screens(); *p = pp; defaults(); only = this; }
  M(HRESULT) TestCooperativeLevel() override { return D3D_OK; }
  M(UINT) GetAvailableTextureMem() override { return 256 << 20; }
  M(HRESULT) EvictManagedResources() override { return D3D_OK; }
  M(HRESULT) GetDirect3D(IDirect3D9 **p) override { *p = api; api->AddRef(); return D3D_OK; }
  M(HRESULT) GetDeviceCaps(D3DCAPS9 *c) override { caps(c); return D3D_OK; }
  M(HRESULT) GetDisplayMode(UINT, D3DDISPLAYMODE *m) override { m->Width = pp.BackBufferWidth; m->Height = pp.BackBufferHeight; m->RefreshRate = 60; m->Format = D3DFMT_X8R8G8B8; return D3D_OK; }
  M(HRESULT) GetCreationParameters(D3DDEVICE_CREATION_PARAMETERS *p) override { p->AdapterOrdinal = 0; p->DeviceType = D3DDEVTYPE_HAL; p->hFocusWindow = window; p->BehaviorFlags = flags; return D3D_OK; }
  M(HRESULT) SetCursorProperties(UINT, UINT, IDirect3DSurface9*) override { miss("hardware cursor"); return D3D_OK; }
  M(void) SetCursorPosition(int, int, DWORD) override {}
  M(WINBOOL) ShowCursor(WINBOOL) override { return FALSE; }
  M(HRESULT) CreateAdditionalSwapChain(D3DPRESENT_PARAMETERS*, IDirect3DSwapChain9**) override { NO("second window"); }
  M(HRESULT) GetSwapChain(UINT n, IDirect3DSwapChain9 **p) override { if (n) return D3DERR_INVALIDCALL; *p = &chain; chain.AddRef(); return D3D_OK; }
  M(UINT) GetNumberOfSwapChains() override { return 1; }
  M(HRESULT) Reset(D3DPRESENT_PARAMETERS *p) override { pp = *p; screens(); *p = pp; defaults(); return D3D_OK; }
  M(HRESULT) Present(const RECT*, const RECT*, HWND, const RGNDATA*) override {
    put(O_PRESENT, {}); pictures++; static const u32 most = atoi(env("D3DCAP_FRAMES", "0")), rate = atoi(env("D3DCAP_FPS", "60"));
    if (most && pictures >= most) { fclose(out); fprintf(stderr, "d3dcap: %u pictures\n", pictures); for (auto &q : missed) fprintf(stderr, "d3dcap: asked for %s, %d times\n", q.first, q.second); fflush(stderr); TerminateProcess(GetCurrentProcess(), 0); }
    if (rate) { static LARGE_INTEGER f, next; LARGE_INTEGER t; if (!f.QuadPart) { QueryPerformanceFrequency(&f); QueryPerformanceCounter(&next); timeBeginPeriod(1); } next.QuadPart += f.QuadPart / rate; for (;;) { QueryPerformanceCounter(&t); const double ms = double(next.QuadPart - t.QuadPart) * 1000 / f.QuadPart; if (ms <= 0) { if (ms < -100) next = t; break; } Sleep(ms > 2 ? DWORD(ms - 1) : 0); } }
    return D3D_OK; }
  M(HRESULT) GetBackBuffer(UINT, UINT, D3DBACKBUFFER_TYPE, IDirect3DSurface9 **p) override { *p = back; back->AddRef(); return D3D_OK; }
  M(HRESULT) GetRasterStatus(UINT, D3DRASTER_STATUS *s) override { s->InVBlank = TRUE; s->ScanLine = 0; return D3D_OK; }
  M(HRESULT) SetDialogBoxMode(WINBOOL) override { return D3D_OK; }
  M(void) SetGammaRamp(UINT, DWORD, const D3DGAMMARAMP*) override { miss("gamma"); }
  M(void) GetGammaRamp(UINT, D3DGAMMARAMP *r) override { for (int i = 0; i < 256; i++) r->red[i] = r->green[i] = r->blue[i] = WORD(i * 257); }
  M(HRESULT) CreateTexture(UINT w, UINT h, UINT n, DWORD usage, D3DFORMAT f, D3DPOOL pool, IDirect3DTexture9 **p, HANDLE*) override {
    if (!known(f) && !swapped(f) && !(usage & D3DUSAGE_DEPTHSTENCIL)) { miss("textures in a format it asked for"); return D3DERR_INVALIDCALL; } auto *t = new Texture; t->usage = usage; t->pool = pool; if (usage & D3DUSAGE_AUTOGENMIPMAP) n = 1; u32 a = w, b = h; for (u32 i = 0; !n || i < n; i++) { Pixels q; q.format = f; q.w = a; q.h = b; t->level.push_back(q); if (a == 1 && b == 1) break; a = max(1u, a / 2); b = max(1u, b / 2); } t->face.resize(t->level.size()); *p = t; return D3D_OK; }
  M(HRESULT) CreateVolumeTexture(UINT, UINT, UINT, UINT, DWORD, D3DFORMAT, D3DPOOL, IDirect3DVolumeTexture9**, HANDLE*) override { NO("volume textures"); }
  M(HRESULT) CreateCubeTexture(UINT, UINT, DWORD, D3DFORMAT, D3DPOOL, IDirect3DCubeTexture9**, HANDLE*) override { NO("cube textures"); }
  M(HRESULT) CreateVertexBuffer(UINT n, DWORD usage, DWORD fvf, D3DPOOL pool, IDirect3DVertexBuffer9 **p, HANDLE*) override { if (!n) return D3DERR_INVALIDCALL; auto *b = new Vertices; b->id = name(b); b->size = n; b->data.resize(n); b->usage = usage; b->fvf = fvf; b->pool = pool; *p = b; return D3D_OK; }
  M(HRESULT) CreateIndexBuffer(UINT n, DWORD usage, D3DFORMAT f, D3DPOOL pool, IDirect3DIndexBuffer9 **p, HANDLE*) override { if (!n) return D3DERR_INVALIDCALL; auto *b = new Indices; b->id = name(b); b->size = n; b->data.resize(n); b->usage = usage; b->format = f; b->pool = pool; *p = b; return D3D_OK; }
  HRESULT surface(UINT w, UINT h, D3DFORMAT f, DWORD usage, D3DPOOL pool, IDirect3DSurface9 **p) { auto *s = new Surface; s->own.format = f; s->own.w = w; s->own.h = h; s->usage = usage; s->pool = pool; *p = s; return D3D_OK; }
  M(HRESULT) CreateRenderTarget(UINT w, UINT h, D3DFORMAT f, D3DMULTISAMPLE_TYPE, DWORD, WINBOOL, IDirect3DSurface9 **p, HANDLE*) override { return surface(w, h, f, D3DUSAGE_RENDERTARGET, D3DPOOL_DEFAULT, p); }
  M(HRESULT) CreateDepthStencilSurface(UINT w, UINT h, D3DFORMAT f, D3DMULTISAMPLE_TYPE, DWORD, WINBOOL, IDirect3DSurface9 **p, HANDLE*) override { return surface(w, h, f, D3DUSAGE_DEPTHSTENCIL, D3DPOOL_DEFAULT, p); }
  M(HRESULT) CreateOffscreenPlainSurface(UINT w, UINT h, D3DFORMAT f, D3DPOOL pool, IDirect3DSurface9 **p, HANDLE*) override { return surface(w, h, f, 0, pool, p); }
  HRESULT copy(Surface *a, const RECT *r, Surface *b, LONG x, LONG y) {
    if (a == b || a->px->format != b->px->format) return D3DERR_INVALIDCALL; a->px->fit(); b->px->fit(); b->px->dirty = true; RECT all = {0, 0, LONG(a->px->w), LONG(a->px->h)}; if (!r) r = &all;
    const int k = blocked(a->px->format) ? 4 : 1; const u32 w = rowBytes(a->px->format, r->right - r->left); for (int j = 0; j < (r->bottom - r->top + k - 1) / k; j++) { const size_t s = size_t(r->top / k + j) * a->px->pitch() + rowBytes(a->px->format, r->left), d = size_t(y / k + j) * b->px->pitch() + rowBytes(b->px->format, x); if (s + w <= a->px->data.size() && d + w <= b->px->data.size()) memcpy(&b->px->data[d], &a->px->data[s], w); } return D3D_OK; }
  M(HRESULT) UpdateSurface(IDirect3DSurface9 *a, const RECT *r, IDirect3DSurface9 *b, const POINT *at) override { return copy(static_cast<Surface*>(a), r, static_cast<Surface*>(b), at ? at->x : 0, at ? at->y : 0); }
  M(HRESULT) UpdateTexture(IDirect3DBaseTexture9 *from, IDirect3DBaseTexture9 *to) override { auto *a = static_cast<Texture*>(static_cast<IDirect3DTexture9*>(from)), *b = static_cast<Texture*>(static_cast<IDirect3DTexture9*>(to)); size_t skip = 0; while (skip < a->level.size() && (a->level[skip].w != b->level[0].w || a->level[skip].h != b->level[0].h)) skip++; for (size_t i = 0; i < b->level.size() && i + skip < a->level.size(); i++) { a->level[i + skip].fit(); b->level[i].data = a->level[i + skip].data; b->level[i].dirty = true; } return D3D_OK; }
  M(HRESULT) GetRenderTargetData(IDirect3DSurface9*, IDirect3DSurface9*) override { miss("reading the screen"); return D3D_OK; }
  M(HRESULT) GetFrontBufferData(UINT, IDirect3DSurface9*) override { miss("reading the screen"); return D3D_OK; }
  M(HRESULT) StretchRect(IDirect3DSurface9 *from, const RECT*, IDirect3DSurface9 *to, const RECT*, D3DTEXTUREFILTERTYPE) override { if (static_cast<Surface*>(to)->screen) { put(O_COPY, {}); miss("copying to the screen"); } else miss(static_cast<Surface*>(from)->screen ? "reading the screen" : "copies between drawn pictures"); return D3D_OK; }
  M(HRESULT) ColorFill(IDirect3DSurface9 *to, const RECT*, D3DCOLOR) override { if (static_cast<Surface*>(to)->screen) put(O_COPY, {}); miss("filling a surface"); return D3D_OK; }
  M(HRESULT) SetRenderTarget(DWORD n, IDirect3DSurface9 *t) override {
    if (n) { if (t) miss("more than one target"); return t ? D3DERR_INVALIDCALL : D3D_OK; } if (!t) return D3DERR_INVALIDCALL; target = static_cast<Surface*>(t); if (target->of) target->of->flush(pal); put(O_TARGET, {target == back ? 0 : target->of ? target->of->id : ~0u}); set(O_VIEWPORT, 0, {0, 0, target->px->w, target->px->h, 0, bits(1)}); set(O_SCISSOR, 0, {0, 0, target->px->w, target->px->h}); return D3D_OK; }
  M(HRESULT) GetRenderTarget(DWORD n, IDirect3DSurface9 **p) override { *p = n ? 0 : target; if (n) return D3DERR_NOTFOUND; target->AddRef(); return D3D_OK; }
  M(HRESULT) SetDepthStencilSurface(IDirect3DSurface9 *z) override { zbuf = static_cast<Surface*>(z); return D3D_OK; }
  M(HRESULT) GetDepthStencilSurface(IDirect3DSurface9 **p) override { *p = zbuf; if (!zbuf) return D3DERR_NOTFOUND; zbuf->AddRef(); return D3D_OK; }
  M(HRESULT) BeginScene() override { if (scene) return D3DERR_INVALIDCALL; scene = true; return D3D_OK; }
  M(HRESULT) EndScene() override { if (!scene) return D3DERR_INVALIDCALL; scene = false; return D3D_OK; }
  M(HRESULT) Clear(DWORD n, const D3DRECT *r, DWORD f, D3DCOLOR c, float z, DWORD s) override { put(O_CLEAR, {u32(f), u32(c), bits(z), u32(s)}, r, r ? n * 16 : 0); return D3D_OK; }
  M(HRESULT) SetTransform(D3DTRANSFORMSTATETYPE t, const D3DMATRIX *m) override { const u32 *p = reinterpret_cast<const u32*>(m); return set(O_MATRIX, t, Words(p, p + 16)); }
  M(HRESULT) GetTransform(D3DTRANSFORMSTATETYPE t, D3DMATRIX *m) override { auto i = now.find(key(O_MATRIX, t)); if (i == now.end()) { memset(m, 0, 64); m->_11 = m->_22 = m->_33 = m->_44 = 1; } else memcpy(m, i->second.data(), 64); return D3D_OK; }
  M(HRESULT) MultiplyTransform(D3DTRANSFORMSTATETYPE t, const D3DMATRIX *m) override { D3DMATRIX a, o; GetTransform(t, &a); for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) { o.m[i][j] = 0; for (int k = 0; k < 4; k++) o.m[i][j] += m->m[i][k] * a.m[k][j]; } return SetTransform(t, &o); }
  template<class T> HRESULT block(u32 op, u32 n, const T *v) { const u32 *p = reinterpret_cast<const u32*>(v); return set(op, n, Words(p, p + sizeof *v / 4)); }
  template<class T> HRESULT copy(u32 op, u32 n, T *v) { auto i = now.find(key(op, n)); if (i == now.end()) { memset(v, 0, sizeof *v); return D3DERR_INVALIDCALL; } memcpy(v, i->second.data(), sizeof *v); return D3D_OK; }
  M(HRESULT) SetViewport(const D3DVIEWPORT9 *v) override { return block(O_VIEWPORT, 0, v); }
  M(HRESULT) GetViewport(D3DVIEWPORT9 *v) override { return copy(O_VIEWPORT, 0, v); }
  M(HRESULT) SetMaterial(const D3DMATERIAL9 *m) override { return block(O_MATERIAL, 0, m); }
  M(HRESULT) GetMaterial(D3DMATERIAL9 *m) override { return copy(O_MATERIAL, 0, m); }
  M(HRESULT) SetLight(DWORD n, const D3DLIGHT9 *l) override { return block(O_LIGHT, n, l); }
  M(HRESULT) GetLight(DWORD n, D3DLIGHT9 *l) override { return copy(O_LIGHT, n, l); }
  M(HRESULT) LightEnable(DWORD n, WINBOOL on) override { if (!recording && !now.count(key(O_LIGHT, n))) { D3DLIGHT9 l = {}; l.Type = D3DLIGHT_DIRECTIONAL; l.Diffuse.r = l.Diffuse.g = l.Diffuse.b = 1; l.Direction.z = 1; SetLight(n, &l); } return set(O_LIGHTON, n, {u32(!!on)}); }
  M(HRESULT) GetLightEnable(DWORD n, WINBOOL *on) override { return copy(O_LIGHTON, n, on); }
  M(HRESULT) SetClipPlane(DWORD, const float*) override { miss("clip planes"); return D3D_OK; }
  M(HRESULT) GetClipPlane(DWORD, float *p) override { memset(p, 0, 16); return D3D_OK; }
  M(HRESULT) SetRenderState(D3DRENDERSTATETYPE s, DWORD v) override { return set(O_STATE, s, {u32(v)}); }
  M(HRESULT) GetRenderState(D3DRENDERSTATETYPE s, DWORD *v) override { return copy(O_STATE, s, v); }
  M(HRESULT) BeginStateBlock() override { if (recording) return D3DERR_INVALIDCALL; recording = new Settings; return D3D_OK; }
  M(HRESULT) EndStateBlock(IDirect3DStateBlock9 **p) override { if (!recording) return D3DERR_INVALIDCALL; auto *b = new Block; b->s.swap(*recording); delete recording; recording = 0; *p = b; return D3D_OK; }
  // All of it, or the parts about pixels or vertices. Where the two meet, both are kept.
  M(HRESULT) CreateStateBlock(D3DSTATEBLOCKTYPE type, IDirect3DStateBlock9 **p) override {
    auto *b = new Block; for (auto &q : now) { const u32 op = u32(q.first >> 32); const bool geometry = op == O_MATRIX || op == O_LIGHT || op == O_LIGHTON || op == O_MATERIAL || op == O_VIEWPORT || op == O_SCISSOR || op == O_STREAM || op == O_INDEX || op == O_TEXTURE || op == O_SHADER || op == O_USELAYOUT || op == O_FORMAT, pixel = op == O_PIXELS; if (type == D3DSBT_ALL || (!geometry && !(pixel && type == D3DSBT_VERTEXSTATE)) || (type == D3DSBT_VERTEXSTATE && (op == O_LIGHT || op == O_LIGHTON || op == O_SHADER || op == O_USELAYOUT || op == O_FORMAT))) b->s[q.first] = q.second; }
    for (u32 k = 0; k < 6; k++) if (type == D3DSBT_ALL || (k < 3) == (type == D3DSBT_VERTEXSTATE)) for (u32 n = 0; n < many[k]; n++) { const u32 *v = &consts[k][n * wide[k]]; b->s[key(K + k, n)] = Words(v, v + wide[k]); } *p = b; return D3D_OK; }
  M(HRESULT) SetClipStatus(const D3DCLIPSTATUS9*) override { return D3D_OK; }
  M(HRESULT) GetClipStatus(D3DCLIPSTATUS9 *s) override { memset(s, 0, sizeof *s); return D3D_OK; }
  M(HRESULT) GetTexture(DWORD n, IDirect3DBaseTexture9 **p) override { *p = held<Texture>(O_TEXTURE, n); if (*p) (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) SetTexture(DWORD n, IDirect3DBaseTexture9 *t) override { if (n > 15) { if (t) miss("textures for vertices"); return D3D_OK; } return set(O_TEXTURE, n, {t ? static_cast<Texture*>(static_cast<IDirect3DTexture9*>(t))->id : 0}); }
  M(HRESULT) GetTextureStageState(DWORD s, D3DTEXTURESTAGESTATETYPE t, DWORD *v) override { return copy(O_STAGE, s << 8 | t, v); }
  M(HRESULT) SetTextureStageState(DWORD s, D3DTEXTURESTAGESTATETYPE t, DWORD v) override { return s < 8 ? set(O_STAGE, s << 8 | t, {u32(v)}) : D3DERR_INVALIDCALL; }
  M(HRESULT) GetSamplerState(DWORD s, D3DSAMPLERSTATETYPE t, DWORD *v) override { return copy(O_STAGE, s << 8 | sampler(t), v); }
  M(HRESULT) SetSamplerState(DWORD s, D3DSAMPLERSTATETYPE t, DWORD v) override { const u32 k = sampler(t); return s < 16 && k ? set(O_STAGE, s << 8 | k, {u32(v)}) : D3D_OK; }
  M(HRESULT) ValidateDevice(DWORD *n) override { *n = 1; return D3D_OK; }
  M(HRESULT) SetPaletteEntries(UINT n, const PALETTEENTRY *e) override { pals[n].assign(e, e + 256); if (n == palette) repaint(); return D3D_OK; }
  M(HRESULT) GetPaletteEntries(UINT n, PALETTEENTRY *e) override { if (pals.count(n)) memcpy(e, pals[n].data(), 1024); return D3D_OK; }
  M(HRESULT) SetCurrentTexturePalette(UINT n) override { if (n != palette) { palette = n; repaint(); } return D3D_OK; }
  M(HRESULT) GetCurrentTexturePalette(UINT *n) override { *n = palette; return D3D_OK; }
  u32 painted = 0; void repaint() { if (pals.count(palette)) memcpy(pal, pals[palette].data(), 1024); painted++; }
  M(HRESULT) SetScissorRect(const RECT *r) override { return block(O_SCISSOR, 0, r); }
  M(HRESULT) GetScissorRect(RECT *r) override { return copy(O_SCISSOR, 0, r); }
  M(HRESULT) SetSoftwareVertexProcessing(WINBOOL) override { return D3D_OK; }
  M(WINBOOL) GetSoftwareVertexProcessing() override { return FALSE; }
  M(HRESULT) SetNPatchMode(float) override { return D3D_OK; }
  M(float) GetNPatchMode() override { return 0; }
  // Everything a drawing call is about to use.
  void ready(bool buffers, bool indexed, INT base = 0) {
    for (u32 n = 0; n < 16; n++) { Texture *t = held<Texture>(O_TEXTURE, n); if (t) { if (t->level[0].format == D3DFMT_P8 && t->palette != painted) { t->palette = painted; for (auto &p : t->level) p.dirty = true; } t->flush(pal); } tell(O_TEXTURE, n, {n, t ? t->id : 0}); }
    if (buffers) for (u32 n = 0; n < 8; n++) { auto i = now.find(key(O_STREAM, n)); if (i == now.end()) continue; auto *v = static_cast<Vertices*>(things[i->second[0]]); if (v) v->flush(O_VERTICES); tell(O_STREAM, n, {n, v ? v->id : 0, i->second[1], i->second[2]}); }
    if (indexed) { auto i = now.find(key(O_INDEX, 0)); if (i != now.end()) { auto *v = static_cast<Indices*>(things[i->second[0]]); if (v) v->flush(O_INDICES); tell(O_INDEX, 0, {v ? v->id : 0, v && v->format == D3DFMT_INDEX32 ? 4u : 2u, u32(base)}); } }
    const u32 code = now[key(O_SHADER)][0]; tell(O_SHADER, 0, {code ? code << 1 | 1 : now[key(O_FORMAT)][0], now[key(O_FORMAT)][0]}); tell(O_PIXELS, 0, now[key(O_PIXELS)]); tell(O_USELAYOUT, 0, now[key(O_USELAYOUT)]);
    static const u32 ops[6] = {O_VERTEXFLOATS, O_VERTEXINTS, O_VERTEXBOOLS, O_PIXELFLOATS, O_PIXELINTS, O_PIXELBOOLS}; for (u32 k = 0; k < 6; k++) if (first[k] < last[k]) { put(ops[k], {first[k]}, &consts[k][first[k] * wide[k]], (last[k] - first[k]) * wide[k] * 4); first[k] = ~0u; last[k] = 0; }
  }
  static u32 corners(u32 kind, u32 n) { return kind == 1 ? n : kind == 2 ? n * 2 : kind == 3 ? n + 1 : kind == 4 ? n * 3 : n + 2; }
  M(HRESULT) DrawPrimitive(D3DPRIMITIVETYPE k, UINT start, UINT n) override { ready(true, false); put(O_DRAW, {u32(k), start, n}); return D3D_OK; }
  M(HRESULT) DrawIndexedPrimitive(D3DPRIMITIVETYPE k, INT base, UINT least, UINT many, UINT start, UINT n) override { ready(true, true, base); put(O_DRAWINDEXED, {u32(k), least, many, start, n}); return D3D_OK; }
  M(HRESULT) DrawPrimitiveUP(D3DPRIMITIVETYPE k, UINT n, const void *v, UINT stride) override { ready(false, false); put(O_DRAWUP, {u32(k), n, stride}, v, corners(k, n) * stride); now.erase(key(O_STREAM, 0)); return D3D_OK; }
  M(HRESULT) DrawIndexedPrimitiveUP(D3DPRIMITIVETYPE k, UINT least, UINT many, UINT n, const void *x, D3DFORMAT f, const void *v, UINT stride) override {
    ready(false, false); const u32 size = f == D3DFMT_INDEX32 ? 4 : 2, ib = (corners(k, n) * size + 3) & ~3u, vb = (least + many) * stride; std::vector<u8> b(ib + vb); memcpy(b.data(), x, corners(k, n) * size); memcpy(b.data() + ib + least * stride, static_cast<const u8*>(v) + least * stride, many * stride);
    put(O_DRAWINDEXEDUP, {u32(k), least, many, n, size, stride, ib / 4}, b.data(), u32(b.size())); now.erase(key(O_STREAM, 0)); now.erase(key(O_INDEX, 0)); return D3D_OK; }
  M(HRESULT) ProcessVertices(UINT, UINT, UINT, IDirect3DVertexBuffer9*, IDirect3DVertexDeclaration9*, DWORD) override { NO("ProcessVertices"); }
  M(HRESULT) CreateVertexDeclaration(const D3DVERTEXELEMENT9 *e, IDirect3DVertexDeclaration9 **p) override { auto *l = new Layout; while (e->Stream != 0xff && l->e.size() < 64) l->e.push_back(*e++); l->e.push_back(*e); put(O_LAYOUT, {l->id}, l->e.data(), u32((l->e.size() - 1) * 8)); *p = l; return D3D_OK; }
  M(HRESULT) SetVertexDeclaration(IDirect3DVertexDeclaration9 *l) override { set(O_FORMAT, 0, {0}); return set(O_USELAYOUT, 0, {l ? static_cast<Layout*>(l)->id : 0}); }
  M(HRESULT) GetVertexDeclaration(IDirect3DVertexDeclaration9 **p) override { *p = held<Layout>(O_USELAYOUT, 0); if (*p) (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) SetFVF(DWORD f) override { if (!f) return D3D_OK; set(O_USELAYOUT, 0, {0}); return set(O_FORMAT, 0, {u32(f)}); }
  M(HRESULT) GetFVF(DWORD *f) override { return copy(O_FORMAT, 0, f); }
  template<class C, class I> HRESULT shader(u32 op, const DWORD *code, I **p) { if (!code) return D3DERR_INVALIDCALL; auto *s = new C; s->code.assign(code, code + codeLength(code)); put(op, {s->id}, s->code.data(), u32(s->code.size() * 4)); *p = s; return D3D_OK; }
  M(HRESULT) CreateVertexShader(const DWORD *code, IDirect3DVertexShader9 **p) override { return shader<VertexCode>(O_VERTEXCODE, code, p); }
  M(HRESULT) SetVertexShader(IDirect3DVertexShader9 *s) override { return set(O_SHADER, 0, {s ? static_cast<VertexCode*>(s)->id : 0}); }
  M(HRESULT) GetVertexShader(IDirect3DVertexShader9 **p) override { *p = held<VertexCode>(O_SHADER, 0); if (*p) (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) SetVertexShaderConstantF(UINT at, const float *v, UINT n) override { return constants(VF, at, v, n); }
  M(HRESULT) GetVertexShaderConstantF(UINT at, float *v, UINT n) override { return tellConstants(VF, at, v, n); }
  M(HRESULT) SetVertexShaderConstantI(UINT at, const int *v, UINT n) override { return constants(VI, at, v, n); }
  M(HRESULT) GetVertexShaderConstantI(UINT at, int *v, UINT n) override { return tellConstants(VI, at, v, n); }
  M(HRESULT) SetVertexShaderConstantB(UINT at, const WINBOOL *v, UINT n) override { return constants(VB, at, v, n); }
  M(HRESULT) GetVertexShaderConstantB(UINT at, WINBOOL *v, UINT n) override { return tellConstants(VB, at, v, n); }
  M(HRESULT) SetStreamSource(UINT n, IDirect3DVertexBuffer9 *v, UINT offset, UINT stride) override { return set(O_STREAM, n, {v ? static_cast<Vertices*>(v)->id : 0, stride, offset}); }
  M(HRESULT) GetStreamSource(UINT n, IDirect3DVertexBuffer9 **v, UINT *offset, UINT *s) override { *v = held<Vertices>(O_STREAM, n); auto i = now.find(key(O_STREAM, n)); *s = i == now.end() ? 0 : i->second[1]; if (offset) *offset = i == now.end() ? 0 : i->second[2]; if (*v) (*v)->AddRef(); return D3D_OK; }
  M(HRESULT) SetStreamSourceFreq(UINT, UINT f) override { if (f != 1) miss("instancing"); return D3D_OK; }
  M(HRESULT) GetStreamSourceFreq(UINT, UINT *f) override { *f = 1; return D3D_OK; }
  M(HRESULT) SetIndices(IDirect3DIndexBuffer9 *v) override { return set(O_INDEX, 0, {v ? static_cast<Indices*>(v)->id : 0}); }
  M(HRESULT) GetIndices(IDirect3DIndexBuffer9 **v) override { *v = held<Indices>(O_INDEX, 0); if (*v) (*v)->AddRef(); return D3D_OK; }
  M(HRESULT) CreatePixelShader(const DWORD *code, IDirect3DPixelShader9 **p) override { return shader<PixelCode>(O_PIXELCODE, code, p); }
  M(HRESULT) SetPixelShader(IDirect3DPixelShader9 *s) override { return set(O_PIXELS, 0, {s ? static_cast<PixelCode*>(s)->id : 0}); }
  M(HRESULT) GetPixelShader(IDirect3DPixelShader9 **p) override { *p = held<PixelCode>(O_PIXELS, 0); if (*p) (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) SetPixelShaderConstantF(UINT at, const float *v, UINT n) override { return constants(PF, at, v, n); }
  M(HRESULT) GetPixelShaderConstantF(UINT at, float *v, UINT n) override { return tellConstants(PF, at, v, n); }
  M(HRESULT) SetPixelShaderConstantI(UINT at, const int *v, UINT n) override { return constants(PI, at, v, n); }
  M(HRESULT) GetPixelShaderConstantI(UINT at, int *v, UINT n) override { return tellConstants(PI, at, v, n); }
  M(HRESULT) SetPixelShaderConstantB(UINT at, const WINBOOL *v, UINT n) override { return constants(PB, at, v, n); }
  M(HRESULT) GetPixelShaderConstantB(UINT at, WINBOOL *v, UINT n) override { return tellConstants(PB, at, v, n); }
  M(HRESULT) DrawRectPatch(UINT, const float*, const D3DRECTPATCH_INFO*) override { NO("patches"); }
  M(HRESULT) DrawTriPatch(UINT, const float*, const D3DTRIPATCH_INFO*) override { NO("patches"); }
  M(HRESULT) DeletePatch(UINT) override { return D3D_OK; }
  M(HRESULT) CreateQuery(D3DQUERYTYPE t, IDirect3DQuery9 **p) override { if (t != D3DQUERYTYPE_EVENT && t != D3DQUERYTYPE_OCCLUSION && t != D3DQUERYTYPE_TIMESTAMP && t != D3DQUERYTYPE_TIMESTAMPFREQ && t != D3DQUERYTYPE_TIMESTAMPDISJOINT) return D3DERR_NOTAVAILABLE; if (!p) return D3D_OK; auto *q = new Query; q->type = t; *p = q; return D3D_OK; }
};
constexpr u32 Device::many[6], Device::wide[6];
template<class I> HRESULT STDMETHODCALLTYPE Owned<I>::GetDevice(IDirect3DDevice9 **p) { *p = only; only->AddRef(); return D3D_OK; }
HRESULT STDMETHODCALLTYPE Block::Apply() { const Settings b = s; for (auto &q : b) only->set(u32(q.first >> 32), u32(q.first), q.second); return D3D_OK; }
HRESULT STDMETHODCALLTYPE Block::Capture() { for (auto &q : s) { const u32 op = u32(q.first >> 32), n = u32(q.first); if (op >= Device::K) { const u32 k = op - Device::K, *v = &only->consts[k][n * Device::wide[k]]; q.second.assign(v, v + Device::wide[k]); continue; } auto i = only->now.find(q.first); if (i != only->now.end()) q.second = i->second; } return D3D_OK; }
HRESULT STDMETHODCALLTYPE Chain::Present(const RECT *a, const RECT *b, HWND w, const RGNDATA *r, DWORD) { return only->Present(a, b, w, r); }
HRESULT STDMETHODCALLTYPE Chain::GetBackBuffer(UINT n, D3DBACKBUFFER_TYPE t, IDirect3DSurface9 **p) { return only->GetBackBuffer(0, n, t, p); }
HRESULT STDMETHODCALLTYPE Chain::GetDisplayMode(D3DDISPLAYMODE *m) { return only->GetDisplayMode(0, m); }
HRESULT STDMETHODCALLTYPE Chain::GetPresentParameters(D3DPRESENT_PARAMETERS *p) { *p = only->pp; return D3D_OK; }
HRESULT STDMETHODCALLTYPE Api::CreateDevice(UINT, D3DDEVTYPE, HWND w, DWORD f, D3DPRESENT_PARAMETERS *p, IDirect3DDevice9 **o) { *o = new Device(this, w ? w : p->hDeviceWindow, f, p); return D3D_OK; }

extern "C" {
void *WINAPI rbiDirect3DCreate9(UINT) { return static_cast<IDirect3D9*>(new Api); }
HRESULT WINAPI rbiDirect3DCreate9Ex(UINT, void **p) { miss("Direct3D 9Ex"); if (p) *p = 0; return D3DERR_NOTAVAILABLE; }
int WINAPI rbiBeginEvent(D3DCOLOR, const WCHAR*) { return 0; }
int WINAPI rbiEndEvent() { return 0; }
void WINAPI rbiSetMarker(D3DCOLOR, const WCHAR*) {}
void WINAPI rbiSetOptions(DWORD) {}
void WINAPI rbiDebugSetMute() {}
BOOL WINAPI DllMain(HINSTANCE, DWORD why, void*) { if (why == DLL_PROCESS_DETACH && out) fflush(out); return TRUE; }
}
