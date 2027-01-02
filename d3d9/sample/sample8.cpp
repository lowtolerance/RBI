// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// The Direct3D 8 sample, as it is, on Direct3D 9.
#include "as8.h"
#undef GetProcAddress
#undef LoadLibraryA
static void *WINAPI create8(UINT) { auto *o = new IDirect3D8; o->a = Direct3DCreate9(D3D_SDK_VERSION); return o; }
#define LoadLibraryA(name) 0
#define GetProcAddress(m, name) create8
#define _D3D8_H
#include "../../d3d8/sample/sample.cpp"
