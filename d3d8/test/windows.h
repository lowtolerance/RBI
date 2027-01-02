// SPDX-License-Identifier: MIT
// Just enough of Windows to build shim.cpp and sample.cpp together on Linux, for the tests. Nothing here opens a window.
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
typedef uint32_t DWORD, UINT, ULONG; typedef int32_t LONG, HRESULT, INT; typedef int BOOL, WINBOOL; typedef uint8_t BYTE; typedef uint16_t WORD; typedef void *HWND, *HMONITOR, *HINSTANCE, *HMODULE, *HANDLE, *HDC; typedef size_t SIZE_T; typedef float FLOAT; typedef void VOID; typedef const char *LPCSTR; typedef short SHORT; typedef long long LONGLONG; typedef char CHAR;
struct GUID { uint32_t a; uint16_t b, c; uint8_t d[8]; }; typedef GUID IID; typedef const GUID &REFIID, &REFGUID; struct RECT { LONG left, top, right, bottom; }; struct POINT { LONG x, y; }; struct RGNDATA; struct PALETTEENTRY { BYTE peRed, peGreen, peBlue, peFlags; }; union LARGE_INTEGER { LONGLONG QuadPart; struct { DWORD LowPart; LONG HighPart; }; }; struct MSG {}; typedef RGNDATA *LPRGNDATA;
#define WINAPI
#define CALLBACK
#define STDMETHODCALLTYPE
#define PURE = 0
#define THIS_
#define THIS void
#define TRUE 1
#define FALSE 0
#define CONST const
#define FAR
#define STDMETHOD(m) virtual HRESULT m
#define STDMETHOD_(t, m) virtual t m
#define DECLARE_INTERFACE_(a, b) struct a : public b
#define DEFINE_GUID(n, a, b, c, ...) static const GUID n = {a, b, c, {__VA_ARGS__}}
#define MAKE_HRESULT(s, f, c) HRESULT(uint32_t(s) << 31 | uint32_t(f) << 16 | uint32_t(c))
#define S_OK 0
#define S_FALSE 1
#define E_FAIL HRESULT(0x80004005)
#define E_NOINTERFACE HRESULT(0x80004002)
#define FAILED(r) ((r) < 0)
#define SUCCEEDED(r) ((r) >= 0)
#define __MSABI_LONG(x) x
#define DUMMYUNIONNAME
#define DUMMYSTRUCTNAME
#define WS_POPUP 0
#define PM_REMOVE 1
#define MONITOR_DEFAULTTOPRIMARY 0
#define DLL_PROCESS_DETACH 0
struct IUnknown { virtual HRESULT QueryInterface(REFIID, void**) = 0; virtual ULONG AddRef() = 0; virtual ULONG Release() = 0; };
inline HWND CreateWindowA(...) { return 0; } inline int GetClientRect(HWND, RECT*) { return 0; } inline int MessageBoxA(HWND, const char *s, const char *t, int) { return fprintf(stderr, "%s: %s\n", t, s); } inline void ExitProcess(int n) { exit(n); } inline HANDLE GetCurrentProcess() { return 0; } inline void TerminateProcess(HANDLE, int n) { _exit(n); }
inline HMONITOR MonitorFromPoint(POINT, int) { return 0; } inline int PeekMessageA(MSG*, HWND, int, int, int) { return 0; } inline void DispatchMessageA(MSG*) {} inline int timeBeginPeriod(int) { return 0; } inline void Sleep(DWORD ms) { timespec t = {time_t(ms / 1000), long(ms % 1000) * 1000000}; nanosleep(&t, 0); } inline void QueryPerformanceFrequency(LARGE_INTEGER *q) { q->QuadPart = 1000000000; } inline void QueryPerformanceCounter(LARGE_INTEGER *q) { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); q->QuadPart = t.tv_sec * 1000000000ll + t.tv_nsec; }
extern "C" void *rbiDirect3DCreate8(UINT); inline HMODULE LoadLibraryA(const char*) { return (HMODULE)1; } inline void *GetProcAddress(HMODULE, const char*) { return (void*)rbiDirect3DCreate8; }
#define __stdcall
#define __TEXT(x) x
#define LoadLibrary LoadLibraryA
#define HIWORD(x) (DWORD(x) >> 16)
#define LOWORD(x) (DWORD(x) & 0xffff)
#define ZeroMemory(p, n) memset(p, 0, n)
#define D3DPRESENT_RATE_DEFAULT 0
inline int ClientToScreen(HWND, POINT*) { return 0; }
