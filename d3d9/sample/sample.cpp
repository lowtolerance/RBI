// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Direct3D 9 with shaders, to test with. No D3DX, no files: shaders.h is made from shaders.txt.
// sample shaders   48 tiles, each with its own pair of shaders
// sample hall      a hall with everything lit by pixel shaders, a walking crowd with bones, mist and sparks
#include "as8.h"
#undef GetProcAddress
#undef LoadLibraryA
#define LoadLibraryA(name) 0
#define GetProcAddress(m, name) 0
#define main main8
#define tile tile8
#define tiles tiles8
#include "../../d3d8/sample/sample.cpp"
#undef main
#undef tile
#undef tiles
#include "shaders.h"
static IDirect3DDevice9 *D; static IDirect3DTexture9 *bumps, *grass; static IDirect3DVertexDeclaration9 *decl;
template<class T> static T *shader(const DWORD *code); template<> IDirect3DVertexShader9 *shader(const DWORD *c) { static std::vector<std::pair<const DWORD*, IDirect3DVertexShader9*>> had; for (auto &h : had) if (h.first == c) return h.second; IDirect3DVertexShader9 *s = 0; if (FAILED(D->CreateVertexShader(c, &s))) { puts("vertex shader refused"); exit(1); } had.push_back({c, s}); return s; }
template<> IDirect3DPixelShader9 *shader(const DWORD *c) { static std::vector<std::pair<const DWORD*, IDirect3DPixelShader9*>> had; for (auto &h : had) if (h.first == c) return h.second; IDirect3DPixelShader9 *s = 0; if (FAILED(D->CreatePixelShader(c, &s))) { puts("pixel shader refused"); exit(1); } had.push_back({c, s}); return s; }
static void use(const DWORD *v, const DWORD *p) { D->SetVertexShader(v ? shader<IDirect3DVertexShader9>(v) : 0); D->SetPixelShader(p ? shader<IDirect3DPixelShader9>(p) : 0); }
static Mat flip(const Mat &a) { Mat o; for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) o.m[i][j] = a.m[j][i]; return o; }
static void vc(int n, const Mat &m) { const Mat t = flip(m); D->SetVertexShaderConstantF(n, &t.m[0][0], 4); }
static void vc(int n, float x, float y = 0, float z = 0, float w = 0) { const float v[] = {x, y, z, w}; D->SetVertexShaderConstantF(n, v, 1); }
static void pc(int n, float x, float y = 0, float z = 0, float w = 0) { const float v[] = {x, y, z, w}; D->SetPixelShaderConstantF(n, v, 1); }
static void shape(bool round) { D->SetVertexDeclaration(decl); D->SetStreamSource(0, round ? globe : box, 0, sizeof(V)); D->SetIndices(round ? globeI : boxI); D->DrawIndexedPrimitive(D3DPT_TRIANGLELIST, 0, 0, round ? globeV : 24, 0, round ? globeT : 12); }
static void more() {
  const D3DVERTEXELEMENT9 e[] = {{0, 0, D3DDECLTYPE_FLOAT3, 0, D3DDECLUSAGE_POSITION, 0}, {0, 12, D3DDECLTYPE_FLOAT3, 0, D3DDECLUSAGE_NORMAL, 0}, {0, 24, D3DDECLTYPE_D3DCOLOR, 0, D3DDECLUSAGE_COLOR, 0}, {0, 28, D3DDECLTYPE_FLOAT2, 0, D3DDECLUSAGE_TEXCOORD, 0}, {0, 36, D3DDECLTYPE_FLOAT2, 0, D3DDECLUSAGE_TEXCOORD, 1}, D3DDECL_END()}; D->CreateVertexDeclaration(e, &decl);
  bumps = paint(64, 64, 0, D3DFMT_A8R8G8B8, [](int x, int y) { const auto h = [](int x, int y) { return sinf(x * 0.3926991f) * sinf(y * 0.3926991f) * 1.6f; }; const float a = h(x - 1, y) - h(x + 1, y), b = h(x, y - 1) - h(x, y + 1), k = 127.5f / sqrtf(a * a + b * b + 1); return rgb(int(127.5f + a * k), int(127.5f + b * k), int(127.5f + k)); });
  grass = paint(64, 64, 0, D3DFMT_X8R8G8B8, [](int x, int y) { const int n = (x * 53 ^ y * 91 ^ (x * y)) % 64; return rgb(40 + n / 2, 110 + n, 30 + n / 3); });
}
struct Pair { const DWORD *v, *p; int shape; IDirect3DTexture9 **a, **b; }; // shape: 0 a cube, 1 a ball
static void tile(int n) {
  static const Pair all[48] = {
    {vPlain, pTex, 0, &brick, &spots}, {vPlain, pColor, 0, &brick, &spots}, {vPlain, pTwice, 0, &brick, &spots}, {vPlain, pInvert, 0, &brick, &spots}, {vPlain, pBlend, 0, &brick, &spots}, {vPlain, pGray, 0, &spots, &spots}, {vPlain, pSwizzle, 0, &brick, &spots}, {vPlain, pOnly, 0, &brick, &spots},
    {vPlain, pClip, 0, &leaf, &spots}, {vPlain, pDissolve, 0, &brick, &spots}, {vPlain, pContrast, 0, &brick, &spots}, {vScroll, pDetail, 0, &brick, &grass}, {vPlain, pSplat, 0, &brick, &spots}, {vPlain, pThreshold, 0, &brick, &spots}, {vScroll, pTex, 0, &grass, &spots}, {vFog, pColor, 0, &brick, &spots},
    {vLit, pColor, 1, &brick, &spots}, {vLitColor, pColor, 1, &brick, &spots}, {vPixel, pSun, 1, &brick, &spots}, {vPixel, pSunNormalized, 1, &brick, &spots}, {vNormalized, pHalf, 1, &brick, &spots}, {vPixel, pShine, 1, &brick, &spots}, {vPixel, pShineEye, 1, &brick, &spots}, {vPixel, pLamp, 1, &brick, &spots},
    {vPixel, pRim, 1, &brick, &spots}, {vPixel, pToon, 1, &brick, &spots}, {vPixel, pMist, 0, &brick, &spots}, {vProject, pProject, 0, &brick, &ball}, {vEnv, pEnv, 1, &brick, &ball}, {vReflect, pFresnel, 1, &brick, &ball}, {vBump, pBump, 0, &brick, &bumps}, {vBump, pBumpTex, 0, &brick, &bumps},
    {vBump, pBumpShine, 0, &brick, &bumps}, {vSkin, pColor, 1, &brick, &spots}, {vBones, pColor, 1, &brick, &spots}, {vWave, pColor, 1, &brick, &spots}, {vThree, pThree, 0, &brick, &spots}, {vFlow, pColor, 0, &brick, &spots}, {vTable, pTable, 0, &brick, &spots}, {vPlain, p11Modulate, 0, &brick, &spots},
    {vPlain, p11Mixed, 0, &brick, &spots}, {vPlain, p11Bump, 0, &brick, &bumps}, {vPlain, p11Cnd, 0, &brick, &spots}, {vPlain, p14, 0, &brick, &grass}, {0, pColor, 0, &brick, &spots}, {vPlain, 0, 0, &brick, &spots}, {vLit, 0, 1, &brick, &spots}, {0, 0, 0, &brick, &spots} };
  const float a = tick * 0.02f; const Mat eye = move(0, 0, 4), spin = turnY(a) * turnX(0.5f), P = lens(0.9f, 1, 1, 20), vp = eye * P; const Pair &q = all[n]; d->SetTexture(0, *q.a); d->SetTexture(1, *q.b); d->SetTexture(2, grass); ts(2, D3DTSS_MINFILTER, D3DTEXF_LINEAR); ts(2, D3DTSS_MAGFILTER, D3DTEXF_LINEAR); ts(2, D3DTSS_MIPFILTER, D3DTEXF_LINEAR);
  const float lx = 0.5f, ly = 0.7f, lz = -0.5f, k = 1 / sqrtf(lx * lx + ly * ly + lz * lz); d->SetTransform(D3DTS_VIEW, &eye); d->SetTransform(D3DTS_WORLD, &spin); d->SetTransform(D3DTS_PROJECTION, &P);
  vc(0, spin * vp); vc(4, spin); vc(8, lx * k, ly * k, lz * k); vc(9, 0, 0, -4); vc(10, a, sinf(a)); vc(11, 0.15f, 0.15f, 0.2f, 1); vc(40, vp); const Mat b0 = flip(spin), b1 = flip(turnZ(0.5f * sinf(a * 2)) * spin * move(0.3f * sinf(a), 0, 0)); D->SetVertexShaderConstantF(16, &b0.m[0][0], 3); D->SetVertexShaderConstantF(19, &b1.m[0][0], 3); const int turns[] = {3, 0, 0, 0}; D->SetVertexShaderConstantI(0, turns, 1); const WINBOOL yes = TRUE; D->SetVertexShaderConstantB(0, &yes, 1);
  pc(0, 0.5f + 0.5f * sinf(a * 3), 0.25f, 0.5f, 1); pc(1, lx * k, ly * k, lz * k); pc(2, 0, 0, -4); pc(3, 1.6f * sinf(a * 2), 1.2f, -1.6f); pc(4, a, sinf(a * 3));
  if (q.v == vFog) { rs(D3DRS_FOGENABLE, 1); rs(D3DRS_FOGCOLOR, 0x8090a0); D->SetRenderState(D3DRS_FOGENABLE, 1); } if (q.p == pClip) rs(D3DRS_CULLMODE, D3DCULL_NONE);
  use(q.v, q.p); shape(q.shape); use(0, 0);
}
static void tiles() {
  const D3DVIEWPORT9 whole = {0, 0, 640, 480, 0, 1}; d->SetViewport(&whole); d->Clear(0, 0, D3DCLEAR_TARGET | D3DCLEAR_ZBUFFER, 0x304050, 1, 0);
  for (int n = 0; n < 48; n++) { const D3DVIEWPORT9 w = {DWORD(n % 8 * 80), DWORD(n / 8 * 80), 80, 80, 0, 1}; plain(); d->SetViewport(&w); tile(n); }
}
// The hall: one sun and mist worked out for every pixel, a lamp, and a crowd whose bones move.
static void hall() {
  static IDirect3DVertexBuffer9 *floor, *dust; static IDirect3DIndexBuffer9 *floorI; const int G = 16; if (!floor) { V *v; WORD *i; D->CreateVertexBuffer((G + 1) * (G + 1) * sizeof(V), 0, 0, D3DPOOL_MANAGED, &floor, 0); D->CreateIndexBuffer(G * G * 12, 0, D3DFMT_INDEX16, D3DPOOL_MANAGED, &floorI, 0); floor->Lock(0, 0, (void**)&v, 0); for (int y = 0; y <= G; y++) for (int x = 0; x <= G; x++) { V o = {x * 2.5f - 20, 0, y * 2.5f - 20, 0, 1, 0, rgb(x * 15, 255 - x * 15, 0), x * 1.f, y * 1.f, x / 16.f, y / 16.f}; *v++ = o; } floor->Unlock(); floorI->Lock(0, 0, (void**)&i, 0); for (int y = 0; y < G; y++) for (int x = 0; x < G; x++) { const int a = y * (G + 1) + x; const WORD t[] = {WORD(a), WORD(a + G + 1), WORD(a + 1), WORD(a + 1), WORD(a + G + 1), WORD(a + G + 2)}; for (WORD q : t) *i++ = q; } floorI->Unlock(); D->CreateVertexBuffer(3000 * sizeof(V), D3DUSAGE_DYNAMIC | D3DUSAGE_WRITEONLY, 0, D3DPOOL_DEFAULT, &dust, 0); }
  const float t = tick / 60.f; d->Clear(0, 0, D3DCLEAR_TARGET | D3DCLEAR_ZBUFFER, 0x808fa0, 1, 0); plain(); rs(D3DRS_TEXTUREFACTOR, ~0u); for (int n = 0; n < 3; n++) { ts(n, D3DTSS_MINFILTER, D3DTEXF_LINEAR); ts(n, D3DTSS_MAGFILTER, D3DTEXF_LINEAR); ts(n, D3DTSS_MIPFILTER, D3DTEXF_LINEAR); }
  const float yaw = t * 0.35f, ex = 11 * sinf(t * 0.3f), ez = 11 * cosf(t * 0.23f), ey = 2.4f; const Mat view = move(-ex, -ey, -ez) * turnY(-yaw) * turnX(0.06f * sinf(t)), P = lens(1.1f, 4 / 3.f, 0.1f, 200), vp = view * P; const float lx = 0.45f, ly = 0.75f, lz = -0.48f; vc(8, lx, ly, lz); vc(9, ex, ey, ez); vc(10, t, sinf(t)); vc(11, 0.2f, 0.2f, 0.28f, 1); vc(40, vp); pc(1, lx, ly, lz); pc(2, ex, ey, ez); pc(3, 6 * sinf(t), 2, 6 * cosf(t)); pc(0, 0.5f, 0.56f, 0.63f, 1); pc(5, view._13, view._23, view._33, view._43);
  const auto put = [&](const Mat &m) { vc(0, m * vp); vc(4, m); };
  // The floor: two pictures by the corner's color, sun and mist.
  D->SetVertexDeclaration(decl); d->SetTexture(0, brick); d->SetTexture(1, grass); put(Mat()); use(vHall, pFloor); D->SetStreamSource(0, floor, 0, sizeof(V)); D->SetIndices(floorI); D->DrawIndexedPrimitive(D3DPT_TRIANGLELIST, 0, 0, (G + 1) * (G + 1), 0, G * G * 2);
  // Columns and balls: shine where the sun is.
  for (int n = 0; n < 24; n++) { const float a = n * 0.2618f; d->SetTexture(0, n & 1 ? brick : ball); put(scale(0.5f, n & 1 ? 2.5f : 0.9f, n & 1 ? 0.5f : 0.9f) * scale(n & 1 ? 1 : 1.8f, 1, 1) * move(15 * cosf(a), n & 1 ? 2.5f : 0.9f, 15 * sinf(a))); use(vHall, pHall); shape(!(n & 1)); }
  // The crowd. Two bones each, the upper one swaying.
  d->SetTexture(0, brick); for (int n = 0; n < 12; n++) { const float a = n * 0.5236f + t * 0.1f, r = 5 + n % 3 * 1.5f; const Mat at = scale(0.4f, 1, 0.4f) * turnY(-a) * move(r * cosf(a), 1, r * sinf(a)), b0 = flip(at), b1 = flip(turnZ(0.4f * sinf(t * 3 + n)) * at); D->SetVertexShaderConstantF(16, &b0.m[0][0], 3); D->SetVertexShaderConstantF(19, &b1.m[0][0], 3); use(vSkin, pColor); shape(1); }
  // Crates with bumps, turning.
  d->SetTexture(1, bumps); for (int n = 0; n < 6; n++) { put(scale(0.7f, 0.7f, 0.7f) * turnY(t * (n & 1 ? 0.5f : 0) + n) * move(9 * cosf(n * 1.047f + 0.5f), 0.7f, 9 * sinf(n * 1.047f + 0.5f))); use(vBump, pBumpTex); shape(0); }
  // Sparks that always face the eye, turned there by the shader.
  for (int k = 0; k < 2; k++) { Spark s = {{0, 0.5f, 0}, {chance() * 0.06f - 0.03f, 0.1f + chance() * 0.05f, chance() * 0.06f - 0.03f}, 90}; sparks.push_back(s); }
  V *v; dust->Lock(0, 0, (void**)&v, D3DLOCK_DISCARD); int n = 0; for (size_t k = 0; k < sparks.size();) { Spark &s = sparks[k]; if (!--s.life) { sparks.erase(sparks.begin() + k); continue; } for (int c = 0; c < 3; c++) s.p[c] += s.v[c]; s.v[1] -= 0.003f; if (s.p[1] < 0.1f) s.v[1] = fabsf(s.v[1]) * 0.6f; static const int q[] = {0, 1, 2, 2, 1, 3}; for (int c : q) { V o = {s.p[0], s.p[1], s.p[2], 0, 1, 0, rgb(255, 90 + s.life, 30), float(c & 1), float(c >> 1), c & 1 ? 0.14f : -0.14f, c & 2 ? -0.14f : 0.14f}; *v++ = o; } n++; k++; } dust->Unlock();
  d->SetTexture(0, glow); rs(D3DRS_ALPHABLENDENABLE, 1); rs(D3DRS_SRCBLEND, D3DBLEND_ONE); rs(D3DRS_DESTBLEND, D3DBLEND_ONE); rs(D3DRS_ZWRITEENABLE, 0); vc(0, vp); vc(12, view._11, view._21, view._31); vc(13, view._12, view._22, view._32); use(vSpark, pColor); D->SetStreamSource(0, dust, 0, sizeof(V)); if (n) D->DrawPrimitive(D3DPT_TRIANGLELIST, 0, n * 2); use(0, 0);
}
int main(int n, char **v) {
  const bool walk = n > 1 && !strcmp(v[1], "hall"); HWND w = CreateWindowA("STATIC", "sample", WS_POPUP, 0, 0, 640, 480, 0, 0, 0, 0); IDirect3D9 *a = Direct3DCreate9(D3D_SDK_VERSION); D3DPRESENT_PARAMETERS p = {}; p.BackBufferWidth = 640; p.BackBufferHeight = 480; p.BackBufferFormat = D3DFMT_X8R8G8B8; p.SwapEffect = D3DSWAPEFFECT_DISCARD; p.Windowed = 1; p.hDeviceWindow = w; p.EnableAutoDepthStencil = 1; p.AutoDepthStencilFormat = D3DFMT_D24S8;
  if (FAILED(a->CreateDevice(0, D3DDEVTYPE_HAL, w, D3DCREATE_HARDWARE_VERTEXPROCESSING, &p, &D))) { puts("no device"); return 1; } d = new IDirect3DDevice8; d->d = D; make(); more();
  for (;; tick++) { MSG q; while (PeekMessageA(&q, 0, 0, 0, PM_REMOVE)) DispatchMessageA(&q); d->BeginScene(); walk ? hall() : tiles(); d->EndScene(); d->Present(0, 0, 0, 0); }
}
