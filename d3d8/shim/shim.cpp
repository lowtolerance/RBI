// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// A stand-in d3d8.dll. It needs no graphics card and draws nothing: it writes down what the program sets and draws, and answers questions itself.
// It offers no shaders, so a program that can do without them does.
// D3DCAP=file names the log (d3d8.cap). D3DCAP_FRAMES ends the program after that many pictures. D3DCAP_FPS holds it to a rate (60, 0 for none).
#define NOMINMAX
#include <windows.h>
#include <initguid.h>
#include <d3d8.h>
#include <stdio.h>
#include <string.h>
#include <math.h>
#include <algorithm>
#include <vector>
#include <map>
#include <unordered_map>
#include "ops.h"
using std::min; using std::max;
#include "pixels.h"
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64;
#define M(t) t STDMETHODCALLTYPE
#define NO(what) return miss(what), D3DERR_INVALIDCALL

static FILE *out; static std::map<const char*,int> missed; static u32 pictures; static std::vector<void*> things(1); // objects by the number the log knows them by
static u32 name(void *p) { things.push_back(p); return u32(things.size() - 1); }
static void miss(const char *what) { if (!missed[what]++) { fprintf(stderr, "d3dcap: no %s\n", what); fflush(stderr); } }
static const char *env(const char *k, const char *or_) { const char *v = getenv(k); return v && *v ? v : or_; }
static void put(u32 op, std::initializer_list<u32> a, const void *p = 0, u32 bytes = 0) {
  if (!out) { const char *s = env("D3DCAP", "d3d8.cap"); out = fopen(s, "wb"); if (!out) { MessageBoxA(0, s, "d3dcap cannot write", 0); ExitProcess(1); } setvbuf(out, 0, _IOFBF, 1 << 20); }
  const u32 pad = (4 - bytes % 4) % 4, zero = 0, h = op | u32(a.size() + (bytes + pad) / 4) << 8;
  fwrite(&h, 4, 1, out); if (a.size()) fwrite(a.begin(), 4, a.size(), out); if (bytes) fwrite(p, 1, bytes, out); if (pad) fwrite(&zero, 1, pad, out);
}
static u32 bits(float f) { u32 u; memcpy(&u, &f, 4); return u; }

struct Device; static Device *only;
// What every object here has in common. Objects are never freed, since a program may still have them set; their contents are.
template<class I> struct Thing : I {
  LONG refs = 1;
  M(HRESULT) QueryInterface(REFIID, void **p) override { if (p) { *p = this; this->AddRef(); } return S_OK; }
  M(ULONG) AddRef() override { return ++refs; }
  virtual void over() {}
  M(ULONG) Release() override { if (refs > 0 && !--refs) over(); return refs; }
};
template<class I> struct Owned : Thing<I> {
  M(HRESULT) GetDevice(IDirect3DDevice8 **p) override;
  M(HRESULT) SetPrivateData(REFGUID, const void*, DWORD, DWORD) override { return D3D_OK; }
  M(HRESULT) GetPrivateData(REFGUID, void*, DWORD*) override { return D3DERR_NOTFOUND; }
  M(HRESULT) FreePrivateData(REFGUID) override { return D3DERR_NOTFOUND; }
};
template<class I> struct Resource : Owned<I> {
  DWORD priority = 0;
  M(DWORD) SetPriority(DWORD p) override { const DWORD o = priority; priority = p; return o; }
  M(DWORD) GetPriority() override { return priority; }
  M(void) PreLoad() override {}
};

struct Pixels { D3DFORMAT format; u32 w, h; std::vector<u8> data; u32 pitch() const { return rowBytes(format, w); } u32 rows() const { return rowCount(format, h); } bool dirty = true; void fit() { data.resize(size_t(pitch()) * rows() + 16); } };
static void lock(Pixels &p, D3DLOCKED_RECT *l, const RECT *r, DWORD flags) {
  p.fit(); u32 at = 0; if (r) at = blocked(p.format) ? r->top / 4 * p.pitch() + rowBytes(p.format, r->left) : r->top * p.pitch() + rowBytes(p.format, r->left);
  l->Pitch = p.pitch(); l->pBits = p.data.data() + at; if (!(flags & D3DLOCK_READONLY)) p.dirty = true;
}
struct Texture; struct Surface : Owned<IDirect3DSurface8> {
  Pixels own, *px = &own; Texture *of = 0; DWORD usage = 0; D3DPOOL pool = D3DPOOL_DEFAULT; bool screen = false;
  M(ULONG) AddRef() override; M(ULONG) Release() override;
  M(HRESULT) GetContainer(REFIID, void **p) override;
  M(HRESULT) GetDesc(D3DSURFACE_DESC *d) override { memset(d, 0, sizeof *d); d->Format = px->format; d->Type = D3DRTYPE_SURFACE; d->Usage = usage; d->Pool = pool; d->Size = px->pitch() * px->rows(); d->Width = px->w; d->Height = px->h; return D3D_OK; }
  M(HRESULT) LockRect(D3DLOCKED_RECT *l, const RECT *r, DWORD f) override { if (!l) return D3DERR_INVALIDCALL; lock(*px, l, r, f); if (screen && !(f & D3DLOCK_READONLY)) put(O_COPY, {}); return D3D_OK; }
  M(HRESULT) UnlockRect() override { return D3D_OK; }
};
struct Texture : Resource<IDirect3DTexture8> {
  u32 id = name(static_cast<Texture*>(this)); std::vector<Pixels> level; std::vector<Surface*> face; DWORD usage, lod = 0; D3DPOOL pool; bool named = false; u32 palette = 0;
  void over() override { for (auto &p : level) { std::vector<u8>().swap(p.data); } }
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_TEXTURE; }
  M(DWORD) SetLOD(DWORD n) override { const DWORD o = lod; lod = n; if (n) miss("texture detail limits"); return o; }
  M(DWORD) GetLOD() override { return lod; }
  M(DWORD) GetLevelCount() override { return DWORD(level.size()); }
  Surface *at(u32 n) { if (!face[n]) { auto *s = face[n] = new Surface; s->refs = 0; s->px = &level[n]; s->of = this; s->usage = usage; s->pool = pool; } return face[n]; }
  M(HRESULT) GetLevelDesc(UINT n, D3DSURFACE_DESC *d) override { return n < level.size() ? at(n)->GetDesc(d) : D3DERR_INVALIDCALL; }
  M(HRESULT) GetSurfaceLevel(UINT n, IDirect3DSurface8 **p) override { if (n >= level.size()) return D3DERR_INVALIDCALL; *p = at(n); (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) LockRect(UINT n, D3DLOCKED_RECT *l, const RECT *r, DWORD f) override { if (n >= level.size() || !l) return D3DERR_INVALIDCALL; lock(level[n], l, r, f); return D3D_OK; }
  M(HRESULT) UnlockRect(UINT) override { return D3D_OK; }
  M(HRESULT) AddDirtyRect(const RECT*) override { return D3D_OK; }
  void flush(const PALETTEENTRY *pal) {
    if (usage & D3DUSAGE_RENDERTARGET) { if (!named) { named = true; put(O_PICTURE, {id, 0, level[0].w, level[0].h, u32(level.size()), u32(level[0].format)}); } return; }
    for (u32 n = 0; n < level.size(); n++) { auto &p = level[n]; if (!p.dirty) continue; p.dirty = false; p.fit(); std::vector<u32> o(size_t(p.w) * p.h); unpack(p.format, p.w, p.h, p.data.data(), p.pitch(), pal, o.data()); put(O_PICTURE, {id, n, p.w, p.h, u32(level.size()), u32(p.format)}, o.data(), u32(o.size() * 4)); }
  }
};
ULONG STDMETHODCALLTYPE Surface::AddRef() { if (of) of->AddRef(); return ++refs; }
ULONG STDMETHODCALLTYPE Surface::Release() { Texture *t = of; const LONG n = refs > 0 ? --refs : 0; if (t) t->Release(); else if (!n && !screen) std::vector<u8>().swap(own.data); return n; }
HRESULT STDMETHODCALLTYPE Surface::GetContainer(REFIID, void **p) { if (!of) return E_NOINTERFACE; *p = of; of->AddRef(); return D3D_OK; }
// Vertices and indices. The program writes here, and what it may have changed goes to the log when something is next drawn from it.
struct Bytes {
  u32 id = 0; std::vector<u8> data; u32 from = ~0u, to = 0; u32 size; DWORD usage, fvf = 0; D3DPOOL pool; D3DFORMAT format = D3DFMT_INDEX16;
  HRESULT lock(u32 at, u32 n, BYTE **p, DWORD f) { if (at > size || !p) return D3DERR_INVALIDCALL; if (!n || at + n > size) n = size - at; *p = data.data() + at; if (!(f & D3DLOCK_READONLY)) { from = min(from, at); to = max(to, at + n); } return D3D_OK; }
  void flush(u32 op) { if (from >= to) return; put(op, {id, size, from, to - from}, data.data() + from, to - from); from = ~0u; to = 0; }
};
struct Vertices : Resource<IDirect3DVertexBuffer8>, Bytes {
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_VERTEXBUFFER; }
  M(HRESULT) Lock(UINT at, UINT n, BYTE **p, DWORD f) override { return lock(at, n, p, f); }
  M(HRESULT) Unlock() override { return D3D_OK; }
  M(HRESULT) GetDesc(D3DVERTEXBUFFER_DESC *d) override { d->Format = D3DFMT_VERTEXDATA; d->Type = D3DRTYPE_VERTEXBUFFER; d->Usage = usage; d->Pool = pool; d->Size = size; d->FVF = fvf; return D3D_OK; }
};
struct Indices : Resource<IDirect3DIndexBuffer8>, Bytes {
  M(D3DRESOURCETYPE) GetType() override { return D3DRTYPE_INDEXBUFFER; }
  M(HRESULT) Lock(UINT at, UINT n, BYTE **p, DWORD f) override { return lock(at, n, p, f); }
  M(HRESULT) Unlock() override { return D3D_OK; }
  M(HRESULT) GetDesc(D3DINDEXBUFFER_DESC *d) override { d->Format = format; d->Type = D3DRTYPE_INDEXBUFFER; d->Usage = usage; d->Pool = pool; d->Size = size; return D3D_OK; }
};

static void caps(D3DCAPS8 *c) {
  memset(c, 0, sizeof *c); c->DeviceType = D3DDEVTYPE_HAL; c->Caps2 = D3DCAPS2_CANRENDERWINDOWED | D3DCAPS2_DYNAMICTEXTURES; c->PresentationIntervals = D3DPRESENT_INTERVAL_ONE | D3DPRESENT_INTERVAL_IMMEDIATE;
  c->DevCaps = D3DDEVCAPS_EXECUTESYSTEMMEMORY | D3DDEVCAPS_TLVERTEXSYSTEMMEMORY | D3DDEVCAPS_TLVERTEXVIDEOMEMORY | D3DDEVCAPS_TEXTUREVIDEOMEMORY | D3DDEVCAPS_DRAWPRIMTLVERTEX | D3DDEVCAPS_CANRENDERAFTERFLIP | D3DDEVCAPS_DRAWPRIMITIVES2 | D3DDEVCAPS_DRAWPRIMITIVES2EX | D3DDEVCAPS_HWTRANSFORMANDLIGHT | D3DDEVCAPS_HWRASTERIZATION;
  c->PrimitiveMiscCaps = D3DPMISCCAPS_MASKZ | D3DPMISCCAPS_CULLNONE | D3DPMISCCAPS_CULLCW | D3DPMISCCAPS_CULLCCW | D3DPMISCCAPS_COLORWRITEENABLE | D3DPMISCCAPS_BLENDOP | D3DPMISCCAPS_TSSARGTEMP;
  c->RasterCaps = D3DPRASTERCAPS_ZTEST | D3DPRASTERCAPS_FOGVERTEX | D3DPRASTERCAPS_FOGTABLE | D3DPRASTERCAPS_MIPMAPLODBIAS | D3DPRASTERCAPS_ZFOG | D3DPRASTERCAPS_WFOG | D3DPRASTERCAPS_ZBIAS | D3DPRASTERCAPS_COLORPERSPECTIVE;
  c->ZCmpCaps = c->AlphaCmpCaps = 0xff; c->SrcBlendCaps = c->DestBlendCaps = 0x1fff; c->ShadeCaps = D3DPSHADECAPS_COLORGOURAUDRGB | D3DPSHADECAPS_SPECULARGOURAUDRGB | D3DPSHADECAPS_ALPHAGOURAUDBLEND | D3DPSHADECAPS_FOGGOURAUD;
  c->TextureCaps = D3DPTEXTURECAPS_PERSPECTIVE | D3DPTEXTURECAPS_ALPHA | D3DPTEXTURECAPS_PROJECTED | D3DPTEXTURECAPS_MIPMAP; // no cubes, no volumes
  c->TextureFilterCaps = D3DPTFILTERCAPS_MINFPOINT | D3DPTFILTERCAPS_MINFLINEAR | D3DPTFILTERCAPS_MIPFPOINT | D3DPTFILTERCAPS_MIPFLINEAR | D3DPTFILTERCAPS_MAGFPOINT | D3DPTFILTERCAPS_MAGFLINEAR; c->TextureAddressCaps = D3DPTADDRESSCAPS_WRAP | D3DPTADDRESSCAPS_MIRROR | D3DPTADDRESSCAPS_CLAMP | D3DPTADDRESSCAPS_INDEPENDENTUV;
  c->LineCaps = 0x1f; c->MaxTextureWidth = c->MaxTextureHeight = 2048; c->MaxTextureRepeat = 8192; c->MaxTextureAspectRatio = 2048; c->MaxAnisotropy = 1; c->MaxVertexW = 1e10f; c->GuardBandLeft = c->GuardBandTop = -8192; c->GuardBandRight = c->GuardBandBottom = 8192; c->StencilCaps = 0xff; c->FVFCaps = 8;
  c->TextureOpCaps = 0x3ffffff & ~(D3DTEXOPCAPS_BUMPENVMAP | D3DTEXOPCAPS_BUMPENVMAPLUMINANCE | D3DTEXOPCAPS_PREMODULATE | D3DTEXOPCAPS_DOTPRODUCT3); c->MaxTextureBlendStages = 8; c->MaxSimultaneousTextures = 4;
  c->VertexProcessingCaps = D3DVTXPCAPS_TEXGEN | D3DVTXPCAPS_MATERIALSOURCE7 | D3DVTXPCAPS_DIRECTIONALLIGHTS | D3DVTXPCAPS_POSITIONALLIGHTS | D3DVTXPCAPS_LOCALVIEWER; c->MaxActiveLights = 8; c->MaxPointSize = 1; c->MaxPrimitiveCount = 0xfffff; c->MaxVertexIndex = 0xffffff; c->MaxStreams = 8; c->MaxStreamStride = 255;
}

struct Api : Thing<IDirect3D8> {
  M(HRESULT) RegisterSoftwareDevice(void*) override { return D3D_OK; }
  M(UINT) GetAdapterCount() override { return 1; }
  M(HRESULT) GetAdapterIdentifier(UINT, DWORD, D3DADAPTER_IDENTIFIER8 *i) override { memset(i, 0, sizeof *i); strcpy(i->Driver, "d3dcap"); strcpy(i->Description, "Render by Instruction"); i->VendorId = 0x10de; i->DeviceId = 0x0110; return D3D_OK; }
  static bool mode(UINT n, D3DDISPLAYMODE *m) { static const int s[][2] = {{640,480},{800,600},{1024,768}}; if (n > 5) return false; m->Width = s[n % 3][0]; m->Height = s[n % 3][1]; m->RefreshRate = 60; m->Format = n < 3 ? D3DFMT_X8R8G8B8 : D3DFMT_R5G6B5; return true; }
  M(UINT) GetAdapterModeCount(UINT) override { return 6; }
  M(HRESULT) EnumAdapterModes(UINT, UINT n, D3DDISPLAYMODE *m) override { return mode(n, m) ? D3D_OK : D3DERR_INVALIDCALL; }
  M(HRESULT) GetAdapterDisplayMode(UINT, D3DDISPLAYMODE *m) override { mode(2, m); return D3D_OK; }
  M(HRESULT) CheckDeviceType(UINT, D3DDEVTYPE, D3DFORMAT, D3DFORMAT, WINBOOL) override { return D3D_OK; }
  M(HRESULT) CheckDeviceFormat(UINT, D3DDEVTYPE, D3DFORMAT, DWORD usage, D3DRESOURCETYPE t, D3DFORMAT f) override {
    if (usage & D3DUSAGE_DEPTHSTENCIL) return f == D3DFMT_D16 || f == D3DFMT_D24S8 || f == D3DFMT_D24X8 || f == D3DFMT_D32 ? D3D_OK : D3DERR_NOTAVAILABLE;
    return (t == D3DRTYPE_TEXTURE || t == D3DRTYPE_SURFACE) && known(f) ? D3D_OK : D3DERR_NOTAVAILABLE; }
  M(HRESULT) CheckDeviceMultiSampleType(UINT, D3DDEVTYPE, D3DFORMAT, WINBOOL, D3DMULTISAMPLE_TYPE n) override { return n ? D3DERR_NOTAVAILABLE : D3D_OK; }
  M(HRESULT) CheckDepthStencilMatch(UINT, D3DDEVTYPE, D3DFORMAT, D3DFORMAT, D3DFORMAT) override { return D3D_OK; }
  M(HRESULT) GetDeviceCaps(UINT, D3DDEVTYPE, D3DCAPS8 *c) override { caps(c); return D3D_OK; }
  M(HMONITOR) GetAdapterMonitor(UINT) override { POINT p = {0, 0}; return MonitorFromPoint(p, MONITOR_DEFAULTTOPRIMARY); }
  M(HRESULT) CreateDevice(UINT, D3DDEVTYPE, HWND, DWORD, D3DPRESENT_PARAMETERS*, IDirect3DDevice8**) override;
};

typedef std::vector<u32> Words;
struct Device : Thing<IDirect3DDevice8> {
  Api *api; HWND window; DWORD flags; D3DPRESENT_PARAMETERS pp; Surface *back, *depth, *target, *zbuf; bool scene = false;
  // Everything that can be set, by op and number. Textures and buffers are held by name.
  std::map<u64, Words> now; std::vector<std::map<u64, Words>> blocks; std::map<u64, Words> *recording = 0; PALETTEENTRY pal[256] = {}; u32 palette = 0; std::map<u32, std::vector<PALETTEENTRY>> pals; u32 shaders = 1;
  static u64 key(u32 op, u32 n = 0) { return u64(op) << 32 | n; }
  template<class T> T *held(u32 op, u32 n, u32 at = 0) { auto i = now.find(key(op, n)); return i == now.end() ? 0 : static_cast<T*>(things[i->second[at]]); }
  HRESULT set(u32 op, u32 n, Words w) {
    if (recording) { (*recording)[key(op, n)] = std::move(w); return D3D_OK; }
    auto &o = now[key(op, n)]; if (o == w) return D3D_OK; o = w; log(op, n, w); return D3D_OK;
  }
  void log(u32 op, u32 n, const Words &w) {
    const void *p = w.data(); const u32 b = u32(w.size() * 4);
    switch (op) {
      case O_STAGE: put(op, {n >> 8, n & 255}, p, b); break;
      case O_MATERIAL: case O_VIEWPORT: case O_SHADER: case O_PIXELS: put(op, {}, p, b); break;
      case O_TEXTURE: case O_STREAM: case O_INDEX: break; // named when something is drawn
      default: put(op, {n}, p, b);
    }
  }
  std::map<u32, Words> told; void tell(u32 op, u32 n, Words w) { auto &o = told[op << 8 | n]; if (o == w) return; o = w; put(op, {}, o.data(), u32(o.size() * 4)); }
  void defaults() {
    static const u32 rs[][2] = {{D3DRS_ZENABLE,1},{D3DRS_FILLMODE,3},{D3DRS_SHADEMODE,2},{D3DRS_LINEPATTERN,0},{D3DRS_ZWRITEENABLE,1},{D3DRS_ALPHATESTENABLE,0},{D3DRS_LASTPIXEL,1},{D3DRS_SRCBLEND,2},{D3DRS_DESTBLEND,1},{D3DRS_CULLMODE,3},{D3DRS_ZFUNC,4},{D3DRS_ALPHAREF,0},{D3DRS_ALPHAFUNC,8},{D3DRS_DITHERENABLE,0},{D3DRS_ALPHABLENDENABLE,0},{D3DRS_FOGENABLE,0},{D3DRS_SPECULARENABLE,0},{D3DRS_ZVISIBLE,0},{D3DRS_FOGCOLOR,0},{D3DRS_FOGTABLEMODE,0},{D3DRS_FOGSTART,0},{D3DRS_FOGEND,0x3f800000},{D3DRS_FOGDENSITY,0x3f800000},{D3DRS_EDGEANTIALIAS,0},{D3DRS_ZBIAS,0},{D3DRS_RANGEFOGENABLE,0},{D3DRS_STENCILENABLE,0},{D3DRS_STENCILFAIL,1},{D3DRS_STENCILZFAIL,1},{D3DRS_STENCILPASS,1},{D3DRS_STENCILFUNC,8},{D3DRS_STENCILREF,0},{D3DRS_STENCILMASK,~0u},{D3DRS_STENCILWRITEMASK,~0u},{D3DRS_TEXTUREFACTOR,~0u},{D3DRS_WRAP0,0},{D3DRS_WRAP1,0},{D3DRS_WRAP2,0},{D3DRS_WRAP3,0},{D3DRS_WRAP4,0},{D3DRS_WRAP5,0},{D3DRS_WRAP6,0},{D3DRS_WRAP7,0},{D3DRS_CLIPPING,1},{D3DRS_LIGHTING,1},{D3DRS_AMBIENT,0},{D3DRS_FOGVERTEXMODE,0},{D3DRS_COLORVERTEX,1},{D3DRS_LOCALVIEWER,1},{D3DRS_NORMALIZENORMALS,0},{D3DRS_DIFFUSEMATERIALSOURCE,1},{D3DRS_SPECULARMATERIALSOURCE,2},{D3DRS_AMBIENTMATERIALSOURCE,0},{D3DRS_EMISSIVEMATERIALSOURCE,0},{D3DRS_VERTEXBLEND,0},{D3DRS_CLIPPLANEENABLE,0},{D3DRS_SOFTWAREVERTEXPROCESSING,0},{D3DRS_POINTSIZE,0x3f800000},{D3DRS_POINTSIZE_MIN,0x3f800000},{D3DRS_POINTSPRITEENABLE,0},{D3DRS_POINTSCALEENABLE,0},{D3DRS_POINTSCALE_A,0x3f800000},{D3DRS_POINTSCALE_B,0},{D3DRS_POINTSCALE_C,0},{D3DRS_MULTISAMPLEANTIALIAS,1},{D3DRS_MULTISAMPLEMASK,~0u},{D3DRS_INDEXEDVERTEXBLENDENABLE,0},{D3DRS_COLORWRITEENABLE,15},{D3DRS_BLENDOP,1}};
    now.clear(); told.clear(); put(O_DEVICE, {pp.BackBufferWidth, pp.BackBufferHeight});
    for (auto &q : rs) set(O_STATE, q[0], {q[1]});
    for (u32 s = 0; s < 8; s++) { const u32 t[][2] = {{1,s ? 1u : 4u},{2,2},{3,1},{4,s ? 1u : 2u},{5,2},{6,1},{7,0},{8,0},{9,0},{10,0},{11,s},{13,1},{14,1},{15,0},{16,1},{17,1},{18,0},{19,0},{20,0},{21,1},{22,0},{23,0},{24,0},{25,1},{26,1},{27,1},{28,1}}; for (auto &q : t) set(O_STAGE, s << 8 | q[0], {q[1]}); }
    Words one(16); for (int i = 0; i < 16; i += 5) one[i] = bits(1); for (u32 m : {2u,3u,16u,17u,18u,19u,20u,21u,22u,23u,256u}) set(O_MATRIX, m, one);
    set(O_MATERIAL, 0, Words(17)); set(O_VIEWPORT, 0, {0, 0, pp.BackBufferWidth, pp.BackBufferHeight, 0, bits(1)}); set(O_SHADER, 0, {0}); set(O_PIXELS, 0, {0});
  }
  void screens() {
    if (!pp.BackBufferWidth || !pp.BackBufferHeight) { RECT r = {0, 0, 640, 480}; GetClientRect(pp.hDeviceWindow ? pp.hDeviceWindow : window, &r); pp.BackBufferWidth = max(1L, long(r.right)); pp.BackBufferHeight = max(1L, long(r.bottom)); } if (!known(pp.BackBufferFormat)) pp.BackBufferFormat = D3DFMT_X8R8G8B8; if (!pp.BackBufferCount) pp.BackBufferCount = 1;
    back = new Surface; back->screen = true; back->own.format = pp.BackBufferFormat; back->own.w = pp.BackBufferWidth; back->own.h = pp.BackBufferHeight; back->usage = D3DUSAGE_RENDERTARGET;
    depth = 0; if (pp.EnableAutoDepthStencil) { depth = new Surface; depth->own = back->own; depth->own.format = pp.AutoDepthStencilFormat; depth->usage = D3DUSAGE_DEPTHSTENCIL; } target = back; zbuf = depth;
  }
  Device(Api *a, HWND w, DWORD f, D3DPRESENT_PARAMETERS *p) : api(a), window(w), flags(f), pp(*p) { a->AddRef(); screens(); *p = pp; defaults(); only = this; }
  M(HRESULT) TestCooperativeLevel() override { return D3D_OK; }
  M(UINT) GetAvailableTextureMem() override { return 128 << 20; }
  M(HRESULT) ResourceManagerDiscardBytes(DWORD) override { return D3D_OK; }
  M(HRESULT) GetDirect3D(IDirect3D8 **p) override { *p = api; api->AddRef(); return D3D_OK; }
  M(HRESULT) GetDeviceCaps(D3DCAPS8 *c) override { caps(c); return D3D_OK; }
  M(HRESULT) GetDisplayMode(D3DDISPLAYMODE *m) override { m->Width = pp.BackBufferWidth; m->Height = pp.BackBufferHeight; m->RefreshRate = 60; m->Format = D3DFMT_X8R8G8B8; return D3D_OK; }
  M(HRESULT) GetCreationParameters(D3DDEVICE_CREATION_PARAMETERS *p) override { p->AdapterOrdinal = 0; p->DeviceType = D3DDEVTYPE_HAL; p->hFocusWindow = window; p->BehaviorFlags = flags; return D3D_OK; }
  M(HRESULT) SetCursorProperties(UINT, UINT, IDirect3DSurface8*) override { miss("hardware cursor"); return D3D_OK; }
  M(void) SetCursorPosition(UINT, UINT, DWORD) override {}
  M(WINBOOL) ShowCursor(WINBOOL) override { return FALSE; }
  M(HRESULT) CreateAdditionalSwapChain(D3DPRESENT_PARAMETERS*, IDirect3DSwapChain8**) override { NO("second window"); }
  M(HRESULT) Reset(D3DPRESENT_PARAMETERS *p) override { pp = *p; screens(); *p = pp; defaults(); return D3D_OK; }
  M(HRESULT) Present(const RECT*, const RECT*, HWND, const RGNDATA*) override {
    put(O_PRESENT, {}); pictures++; static const u32 most = atoi(env("D3DCAP_FRAMES", "0")), rate = atoi(env("D3DCAP_FPS", "60"));
    if (most && pictures >= most) { fclose(out); fprintf(stderr, "d3dcap: %u pictures\n", pictures); for (auto &q : missed) fprintf(stderr, "d3dcap: asked for %s, %d times\n", q.first, q.second); fflush(stderr); TerminateProcess(GetCurrentProcess(), 0); }
    if (rate) { static LARGE_INTEGER f, next; LARGE_INTEGER t; if (!f.QuadPart) { QueryPerformanceFrequency(&f); QueryPerformanceCounter(&next); timeBeginPeriod(1); } next.QuadPart += f.QuadPart / rate; for (;;) { QueryPerformanceCounter(&t); const double ms = double(next.QuadPart - t.QuadPart) * 1000 / f.QuadPart; if (ms <= 0) { if (ms < -100) next = t; break; } Sleep(ms > 2 ? DWORD(ms - 1) : 0); } }
    return D3D_OK; }
  M(HRESULT) GetBackBuffer(UINT, D3DBACKBUFFER_TYPE, IDirect3DSurface8 **p) override { *p = back; back->AddRef(); return D3D_OK; }
  M(HRESULT) GetRasterStatus(D3DRASTER_STATUS *s) override { s->InVBlank = TRUE; s->ScanLine = 0; return D3D_OK; }
  M(void) SetGammaRamp(DWORD, const D3DGAMMARAMP*) override { miss("gamma"); }
  M(void) GetGammaRamp(D3DGAMMARAMP *r) override { for (int i = 0; i < 256; i++) r->red[i] = r->green[i] = r->blue[i] = WORD(i * 257); }
  M(HRESULT) CreateTexture(UINT w, UINT h, UINT n, DWORD usage, D3DFORMAT f, D3DPOOL pool, IDirect3DTexture8 **p) override {
    if (!known(f) && !(usage & D3DUSAGE_DEPTHSTENCIL)) return D3DERR_INVALIDCALL; auto *t = new Texture; t->usage = usage; t->pool = pool; u32 a = w, b = h; for (u32 i = 0; !n || i < n; i++) { Pixels q; q.format = f; q.w = a; q.h = b; t->level.push_back(q); if (a == 1 && b == 1) break; a = max(1u, a / 2); b = max(1u, b / 2); } t->face.resize(t->level.size()); *p = t; return D3D_OK; }
  M(HRESULT) CreateVolumeTexture(UINT, UINT, UINT, UINT, DWORD, D3DFORMAT, D3DPOOL, IDirect3DVolumeTexture8**) override { NO("volume textures"); }
  M(HRESULT) CreateCubeTexture(UINT, UINT, DWORD, D3DFORMAT, D3DPOOL, IDirect3DCubeTexture8**) override { NO("cube textures"); }
  M(HRESULT) CreateVertexBuffer(UINT n, DWORD usage, DWORD fvf, D3DPOOL pool, IDirect3DVertexBuffer8 **p) override { if (!n) return D3DERR_INVALIDCALL; auto *b = new Vertices; b->id = name(b); b->size = n; b->data.resize(n); b->usage = usage; b->fvf = fvf; b->pool = pool; *p = b; return D3D_OK; }
  M(HRESULT) CreateIndexBuffer(UINT n, DWORD usage, D3DFORMAT f, D3DPOOL pool, IDirect3DIndexBuffer8 **p) override { if (!n) return D3DERR_INVALIDCALL; auto *b = new Indices; b->id = name(b); b->size = n; b->data.resize(n); b->usage = usage; b->format = f; b->pool = pool; *p = b; return D3D_OK; }
  HRESULT surface(UINT w, UINT h, D3DFORMAT f, DWORD usage, D3DPOOL pool, IDirect3DSurface8 **p) { auto *s = new Surface; s->own.format = f; s->own.w = w; s->own.h = h; s->usage = usage; s->pool = pool; *p = s; return D3D_OK; }
  M(HRESULT) CreateRenderTarget(UINT w, UINT h, D3DFORMAT f, D3DMULTISAMPLE_TYPE, WINBOOL, IDirect3DSurface8 **p) override { return surface(w, h, f, D3DUSAGE_RENDERTARGET, D3DPOOL_DEFAULT, p); }
  M(HRESULT) CreateDepthStencilSurface(UINT w, UINT h, D3DFORMAT f, D3DMULTISAMPLE_TYPE, IDirect3DSurface8 **p) override { return surface(w, h, f, D3DUSAGE_DEPTHSTENCIL, D3DPOOL_DEFAULT, p); }
  M(HRESULT) CreateImageSurface(UINT w, UINT h, D3DFORMAT f, IDirect3DSurface8 **p) override { return surface(w, h, f, 0, D3DPOOL_SYSTEMMEM, p); }
  M(HRESULT) CopyRects(IDirect3DSurface8 *from, const RECT *r, UINT n, IDirect3DSurface8 *to, const POINT *at) override {
    Surface *a = static_cast<Surface*>(from), *b = static_cast<Surface*>(to); if (a == b || a->px->format != b->px->format) return D3DERR_INVALIDCALL; if (a->screen) miss("reading the screen"); if (b->screen) { put(O_COPY, {}); miss("copying to the screen"); }
    a->px->fit(); b->px->fit(); b->px->dirty = true; RECT all = {0, 0, LONG(a->px->w), LONG(a->px->h)}; if (!r) { r = &all; n = 1; }
    for (UINT i = 0; i < n; i++) { const POINT o = at ? at[i] : POINT{r[i].left, r[i].top}; const int k = blocked(a->px->format) ? 4 : 1; const u32 w = rowBytes(a->px->format, r[i].right - r[i].left); for (int y = 0; y < (r[i].bottom - r[i].top + k - 1) / k; y++) { const size_t s = size_t(r[i].top / k + y) * a->px->pitch() + rowBytes(a->px->format, r[i].left), d = size_t(o.y / k + y) * b->px->pitch() + rowBytes(b->px->format, o.x); if (s + w <= a->px->data.size() && d + w <= b->px->data.size()) memcpy(&b->px->data[d], &a->px->data[s], w); } }
    return D3D_OK; }
  M(HRESULT) UpdateTexture(IDirect3DBaseTexture8 *from, IDirect3DBaseTexture8 *to) override { auto *a = static_cast<Texture*>(static_cast<IDirect3DTexture8*>(from)), *b = static_cast<Texture*>(static_cast<IDirect3DTexture8*>(to)); size_t skip = 0; while (skip < a->level.size() && (a->level[skip].w != b->level[0].w || a->level[skip].h != b->level[0].h)) skip++; for (size_t i = 0; i < b->level.size() && i + skip < a->level.size(); i++) { a->level[i + skip].fit(); b->level[i].data = a->level[i + skip].data; b->level[i].dirty = true; } return D3D_OK; }
  M(HRESULT) GetFrontBuffer(IDirect3DSurface8*) override { miss("reading the screen"); return D3D_OK; }
  M(HRESULT) SetRenderTarget(IDirect3DSurface8 *t, IDirect3DSurface8 *z) override {
    if (t) target = static_cast<Surface*>(t); zbuf = static_cast<Surface*>(z); if (target->of) target->of->flush(pal); put(O_TARGET, {target == back ? 0 : target->of ? target->of->id : ~0u}); set(O_VIEWPORT, 0, {0, 0, target->px->w, target->px->h, 0, bits(1)}); return D3D_OK; }
  M(HRESULT) GetRenderTarget(IDirect3DSurface8 **p) override { *p = target; target->AddRef(); return D3D_OK; }
  M(HRESULT) GetDepthStencilSurface(IDirect3DSurface8 **p) override { *p = zbuf; if (!zbuf) return D3DERR_NOTFOUND; zbuf->AddRef(); return D3D_OK; }
  M(HRESULT) BeginScene() override { if (scene) return D3DERR_INVALIDCALL; scene = true; return D3D_OK; }
  M(HRESULT) EndScene() override { if (!scene) return D3DERR_INVALIDCALL; scene = false; return D3D_OK; }
  M(HRESULT) Clear(DWORD n, const D3DRECT *r, DWORD f, D3DCOLOR c, float z, DWORD s) override { put(O_CLEAR, {f, c, bits(z), s}, r, r ? n * 16 : 0); return D3D_OK; }
  M(HRESULT) SetTransform(D3DTRANSFORMSTATETYPE t, const D3DMATRIX *m) override { const u32 *p = reinterpret_cast<const u32*>(m); return set(O_MATRIX, t, Words(p, p + 16)); }
  M(HRESULT) GetTransform(D3DTRANSFORMSTATETYPE t, D3DMATRIX *m) override { auto i = now.find(key(O_MATRIX, t)); if (i == now.end()) { memset(m, 0, 64); m->_11 = m->_22 = m->_33 = m->_44 = 1; } else memcpy(m, i->second.data(), 64); return D3D_OK; }
  M(HRESULT) MultiplyTransform(D3DTRANSFORMSTATETYPE t, const D3DMATRIX *m) override { D3DMATRIX a, o; GetTransform(t, &a); for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) { o.m[i][j] = 0; for (int k = 0; k < 4; k++) o.m[i][j] += m->m[i][k] * a.m[k][j]; } return SetTransform(t, &o); }
  template<class T> HRESULT block(u32 op, u32 n, const T *v) { const u32 *p = reinterpret_cast<const u32*>(v); return set(op, n, Words(p, p + sizeof *v / 4)); }
  template<class T> HRESULT copy(u32 op, u32 n, T *v) { auto i = now.find(key(op, n)); if (i == now.end()) { memset(v, 0, sizeof *v); return D3DERR_INVALIDCALL; } memcpy(v, i->second.data(), sizeof *v); return D3D_OK; }
  M(HRESULT) SetViewport(const D3DVIEWPORT8 *v) override { return block(O_VIEWPORT, 0, v); }
  M(HRESULT) GetViewport(D3DVIEWPORT8 *v) override { return copy(O_VIEWPORT, 0, v); }
  M(HRESULT) SetMaterial(const D3DMATERIAL8 *m) override { return block(O_MATERIAL, 0, m); }
  M(HRESULT) GetMaterial(D3DMATERIAL8 *m) override { return copy(O_MATERIAL, 0, m); }
  M(HRESULT) SetLight(DWORD n, const D3DLIGHT8 *l) override { return block(O_LIGHT, n, l); }
  M(HRESULT) GetLight(DWORD n, D3DLIGHT8 *l) override { return copy(O_LIGHT, n, l); }
  M(HRESULT) LightEnable(DWORD n, WINBOOL on) override { if (!recording && !now.count(key(O_LIGHT, n))) { D3DLIGHT8 l = {}; l.Type = D3DLIGHT_DIRECTIONAL; l.Diffuse.r = l.Diffuse.g = l.Diffuse.b = 1; l.Direction.z = 1; SetLight(n, &l); } return set(O_LIGHTON, n, {u32(!!on)}); }
  M(HRESULT) GetLightEnable(DWORD n, WINBOOL *on) override { return copy(O_LIGHTON, n, on); }
  M(HRESULT) SetClipPlane(DWORD, const float*) override { miss("clip planes"); return D3D_OK; }
  M(HRESULT) GetClipPlane(DWORD, float *p) override { memset(p, 0, 16); return D3D_OK; }
  M(HRESULT) SetRenderState(D3DRENDERSTATETYPE s, DWORD v) override { return set(O_STATE, s, {u32(v)}); }
  M(HRESULT) GetRenderState(D3DRENDERSTATETYPE s, DWORD *v) override { return copy(O_STATE, s, v); }
  M(HRESULT) BeginStateBlock() override { if (recording) return D3DERR_INVALIDCALL; recording = new std::map<u64, Words>; return D3D_OK; }
  M(HRESULT) EndStateBlock(DWORD *t) override { if (!recording) return D3DERR_INVALIDCALL; blocks.push_back(*recording); delete recording; recording = 0; *t = DWORD(blocks.size()); return D3D_OK; }
  M(HRESULT) ApplyStateBlock(DWORD t) override { if (!t || t > blocks.size()) return D3DERR_INVALIDCALL; const auto b = blocks[t - 1]; for (auto &q : b) set(u32(q.first >> 32), u32(q.first), q.second); return D3D_OK; }
  M(HRESULT) CaptureStateBlock(DWORD t) override { if (!t || t > blocks.size()) return D3DERR_INVALIDCALL; for (auto &q : blocks[t - 1]) { auto i = now.find(q.first); if (i != now.end()) q.second = i->second; } return D3D_OK; }
  M(HRESULT) DeleteStateBlock(DWORD t) override { if (t && t <= blocks.size()) blocks[t - 1].clear(); return D3D_OK; }
  // All of it, or the parts about pixels or vertices. Where the two meet, both are kept.
  M(HRESULT) CreateStateBlock(D3DSTATEBLOCKTYPE type, DWORD *t) override { std::map<u64, Words> b; for (auto &q : now) { const u32 op = u32(q.first >> 32); const bool geometry = op == O_MATRIX || op == O_LIGHT || op == O_LIGHTON || op == O_MATERIAL || op == O_VIEWPORT || op == O_STREAM || op == O_INDEX || op == O_TEXTURE || op == O_SHADER; if (type == D3DSBT_ALL || !geometry || (type == D3DSBT_VERTEXSTATE && (op == O_LIGHT || op == O_LIGHTON || op == O_SHADER))) b[q.first] = q.second; } blocks.push_back(b); *t = DWORD(blocks.size()); return D3D_OK; }
  M(HRESULT) SetClipStatus(const D3DCLIPSTATUS8*) override { return D3D_OK; }
  M(HRESULT) GetClipStatus(D3DCLIPSTATUS8 *s) override { memset(s, 0, sizeof *s); return D3D_OK; }
  M(HRESULT) GetTexture(DWORD n, IDirect3DBaseTexture8 **p) override { *p = held<Texture>(O_TEXTURE, n); if (*p) (*p)->AddRef(); return D3D_OK; }
  M(HRESULT) SetTexture(DWORD n, IDirect3DBaseTexture8 *t) override { return set(O_TEXTURE, n, {t ? static_cast<Texture*>(static_cast<IDirect3DTexture8*>(t))->id : 0}); }
  M(HRESULT) GetTextureStageState(DWORD s, D3DTEXTURESTAGESTATETYPE t, DWORD *v) override { return copy(O_STAGE, s << 8 | t, v); }
  M(HRESULT) SetTextureStageState(DWORD s, D3DTEXTURESTAGESTATETYPE t, DWORD v) override { return s < 8 ? set(O_STAGE, s << 8 | t, {u32(v)}) : D3DERR_INVALIDCALL; }
  M(HRESULT) ValidateDevice(DWORD *n) override { *n = 1; return D3D_OK; }
  M(HRESULT) GetInfo(DWORD, void*, DWORD) override { return S_FALSE; }
  M(HRESULT) SetPaletteEntries(UINT n, const PALETTEENTRY *e) override { pals[n].assign(e, e + 256); if (n == palette) repaint(); return D3D_OK; }
  M(HRESULT) GetPaletteEntries(UINT n, PALETTEENTRY *e) override { if (pals.count(n)) memcpy(e, pals[n].data(), 1024); return D3D_OK; }
  M(HRESULT) SetCurrentTexturePalette(UINT n) override { if (n != palette) { palette = n; repaint(); } return D3D_OK; }
  M(HRESULT) GetCurrentTexturePalette(UINT *n) override { *n = palette; return D3D_OK; }
  u32 painted = 0; void repaint() { if (pals.count(palette)) memcpy(pal, pals[palette].data(), 1024); painted++; }
  // Everything a drawing call is about to use.
  void ready(bool buffers, bool indexed) {
    for (u32 n = 0; n < 8; n++) { Texture *t = held<Texture>(O_TEXTURE, n); if (t) { if (t->level[0].format == D3DFMT_P8 && t->palette != painted) { t->palette = painted; for (auto &p : t->level) p.dirty = true; } t->flush(pal); } tell(O_TEXTURE, n, {n, t ? t->id : 0}); }
    if (buffers) for (u32 n = 0; n < 8; n++) { auto i = now.find(key(O_STREAM, n)); if (i == now.end()) continue; auto *v = static_cast<Vertices*>(things[i->second[0]]); if (v) v->flush(O_VERTICES); tell(O_STREAM, n, {n, v ? v->id : 0, i->second[1]}); }
    if (indexed) { auto i = now.find(key(O_INDEX, 0)); if (i != now.end()) { auto *v = static_cast<Indices*>(things[i->second[0]]); if (v) v->flush(O_INDICES); tell(O_INDEX, 0, {v ? v->id : 0, v && v->format == D3DFMT_INDEX32 ? 4u : 2u, i->second[1]}); } }
  }
  static u32 corners(u32 kind, u32 n) { return kind == 1 ? n : kind == 2 ? n * 2 : kind == 3 ? n + 1 : kind == 4 ? n * 3 : n + 2; }
  M(HRESULT) DrawPrimitive(D3DPRIMITIVETYPE k, UINT start, UINT n) override { ready(true, false); put(O_DRAW, {u32(k), start, n}); return D3D_OK; }
  M(HRESULT) DrawIndexedPrimitive(D3DPRIMITIVETYPE k, UINT least, UINT many, UINT start, UINT n) override { ready(true, true); put(O_DRAWINDEXED, {u32(k), least, many, start, n}); return D3D_OK; }
  M(HRESULT) DrawPrimitiveUP(D3DPRIMITIVETYPE k, UINT n, const void *v, UINT stride) override { ready(false, false); put(O_DRAWUP, {u32(k), n, stride}, v, corners(k, n) * stride); now.erase(key(O_STREAM, 0)); return D3D_OK; }
  M(HRESULT) DrawIndexedPrimitiveUP(D3DPRIMITIVETYPE k, UINT least, UINT many, UINT n, const void *x, D3DFORMAT f, const void *v, UINT stride) override {
    ready(false, false); const u32 size = f == D3DFMT_INDEX32 ? 4 : 2, ib = (corners(k, n) * size + 3) & ~3u, vb = (least + many) * stride; std::vector<u8> b(ib + vb); memcpy(b.data(), x, corners(k, n) * size); memcpy(b.data() + ib + least * stride, static_cast<const u8*>(v) + least * stride, many * stride);
    put(O_DRAWINDEXEDUP, {u32(k), least, many, n, size, stride, ib / 4}, b.data(), u32(b.size())); now.erase(key(O_STREAM, 0)); now.erase(key(O_INDEX, 0)); return D3D_OK; }
  M(HRESULT) ProcessVertices(UINT, UINT, UINT, IDirect3DVertexBuffer8*, DWORD) override { NO("ProcessVertices"); }
  M(HRESULT) CreateVertexShader(const DWORD *decl, const DWORD *code, DWORD *h, DWORD) override { if (code) NO("vertex shaders"); miss("vertex declarations"); (void)decl; *h = (shaders++ << 1) | 1; return D3D_OK; }
  M(HRESULT) SetVertexShader(DWORD h) override { return set(O_SHADER, 0, {u32(h)}); }
  M(HRESULT) GetVertexShader(DWORD *h) override { return copy(O_SHADER, 0, h); }
  M(HRESULT) DeleteVertexShader(DWORD) override { return D3D_OK; }
  M(HRESULT) SetVertexShaderConstant(DWORD, const void*, DWORD) override { return D3D_OK; }
  M(HRESULT) GetVertexShaderConstant(DWORD, void*, DWORD) override { return D3DERR_INVALIDCALL; }
  M(HRESULT) GetVertexShaderDeclaration(DWORD, void*, DWORD*) override { return D3DERR_INVALIDCALL; }
  M(HRESULT) GetVertexShaderFunction(DWORD, void*, DWORD*) override { return D3DERR_INVALIDCALL; }
  M(HRESULT) SetStreamSource(UINT n, IDirect3DVertexBuffer8 *v, UINT stride) override { return set(O_STREAM, n, {v ? static_cast<Vertices*>(v)->id : 0, stride}); }
  M(HRESULT) GetStreamSource(UINT n, IDirect3DVertexBuffer8 **v, UINT *s) override { *v = held<Vertices>(O_STREAM, n); auto i = now.find(key(O_STREAM, n)); *s = i == now.end() ? 0 : i->second[1]; if (*v) (*v)->AddRef(); return D3D_OK; }
  M(HRESULT) SetIndices(IDirect3DIndexBuffer8 *v, UINT base) override { return set(O_INDEX, 0, {v ? static_cast<Indices*>(v)->id : 0, base}); }
  M(HRESULT) GetIndices(IDirect3DIndexBuffer8 **v, UINT *b) override { *v = held<Indices>(O_INDEX, 0); auto i = now.find(key(O_INDEX, 0)); *b = i == now.end() ? 0 : i->second[1]; if (*v) (*v)->AddRef(); return D3D_OK; }
  M(HRESULT) CreatePixelShader(const DWORD*, DWORD*) override { NO("pixel shaders"); }
  M(HRESULT) SetPixelShader(DWORD h) override { return set(O_PIXELS, 0, {u32(h)}); }
  M(HRESULT) GetPixelShader(DWORD *h) override { return copy(O_PIXELS, 0, h); }
  M(HRESULT) DeletePixelShader(DWORD) override { return D3D_OK; }
  M(HRESULT) SetPixelShaderConstant(DWORD, const void*, DWORD) override { return D3D_OK; }
  M(HRESULT) GetPixelShaderConstant(DWORD, void*, DWORD) override { return D3DERR_INVALIDCALL; }
  M(HRESULT) GetPixelShaderFunction(DWORD, void*, DWORD*) override { return D3DERR_INVALIDCALL; }
  M(HRESULT) DrawRectPatch(UINT, const float*, const D3DRECTPATCH_INFO*) override { NO("patches"); }
  M(HRESULT) DrawTriPatch(UINT, const float*, const D3DTRIPATCH_INFO*) override { NO("patches"); }
  M(HRESULT) DeletePatch(UINT) override { return D3D_OK; }
};
template<class I> HRESULT STDMETHODCALLTYPE Owned<I>::GetDevice(IDirect3DDevice8 **p) { *p = only; only->AddRef(); return D3D_OK; }
HRESULT STDMETHODCALLTYPE Api::CreateDevice(UINT, D3DDEVTYPE, HWND w, DWORD f, D3DPRESENT_PARAMETERS *p, IDirect3DDevice8 **o) { *o = new Device(this, w, f, p); return D3D_OK; }

extern "C" {
void *WINAPI rbiDirect3DCreate8(UINT) { return static_cast<IDirect3D8*>(new Api); }
void WINAPI rbiDebugSetMute() {}
BOOL WINAPI DllMain(HINSTANCE, DWORD why, void*) { if (why == DLL_PROCESS_DETACH && out) fflush(out); return TRUE; }
}
