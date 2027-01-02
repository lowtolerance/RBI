# Builds the stand-in DLL, the replay program and the sample with Visual C++, for 32-bit Windows. -Headers names a folder with d3d8.h, which Windows SDKs no longer have: mingw-w64's works.
param($Headers='..\inc',$Out='..\build')
$ErrorActionPreference='Stop'; $here=$PSScriptRoot; $Headers=(Resolve-Path (Join-Path $here $Headers)).Path; $Out=(New-Item -ItemType Directory -Force (Join-Path $here $Out)).FullName
$vs=& "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -Last 1
'#define WINBOOL BOOL',"#define __MSABI_LONG(x) x##L" | Set-Content "$Out\msvc.h" -Encoding ascii
$flags="/nologo /O2 /EHsc /std:c++17 /w /MT /D__i386__ /DCINTERFACE_OFF /FI`"$Out\msvc.h`" /I`"$Headers`""
@("@echo off","call `"$vs\VC\Auxiliary\Build\vcvarsall.bat`" x86 >nul","cd /d `"$Out`"",
"cl $flags /LD `"$here\shim\shim.cpp`" /Fe:d3d8.dll /link /DEF:`"$here\shim\d3d8.def`" user32.lib winmm.lib || exit /b 1",
"cl $flags `"$here\shim\replay.cpp`" user32.lib || exit /b 1",
"cl $flags `"$here\sample\sample.cpp`" user32.lib || exit /b 1") | Set-Content "$Out\build.bat" -Encoding ascii
$ErrorActionPreference='Continue'; & cmd /c "`"$Out\build.bat`" 2>&1"; "built: $LASTEXITCODE"
