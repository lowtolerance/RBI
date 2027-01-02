#!/bin/sh
# Builds everything for 64-bit Windows, records the samples through the stand-in DLL, and has Wine's own Direct3D 9 draw them for comparing.
# test/build.sh out
set -e
here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p "$1/inc"; out=$(cd "$1" && pwd); CC="x86_64-w64-mingw32-g++ -std=c++17 -O2 -w -fpermissive -static"; printf '#pragma once\n' > "$out/inc/d3d8.h" # sample.cpp asks for it, and as8.h stands in
export WINEDEBUG=-all WINEPREFIX="${WINEPREFIX:-$out/wine}"; run() { if [ -n "$DISPLAY" ]; then wine "$@"; else xvfb-run -a wine "$@"; fi; }
$CC "$here/sample/compile.cpp" -o "$out/compile.exe"; (cd "$here/sample" && run "$out/compile.exe" shaders.txt shaders.h)
$CC -shared "$here/shim/shim.cpp" "$here/shim/d3d9.def" -o "$out/d3d9.dll" -luser32 -lwinmm
for s in sample sample8; do $CC -I"$out/inc" "$here/sample/$s.cpp" -o "$out/$s.exe" -ld3d9; done; cd "$out"
for s in sample:shaders:121:20 sample:hall:1201:60 sample8:tiles:121:20 sample8:room:1801:60; do
  exe=${s%%:*}; s=${s#*:}; name=${s%%:*}; s=${s#*:}; n=${s%%:*}; mkdir -p "$name"; [ $exe = sample8 ] && export NOFOG=1
  D3DCAP=$name.cap D3DCAP_FRAMES=$n D3DCAP_FPS=0 WINEDLLOVERRIDES=d3d9=n run $exe.exe $name; WINEDLLOVERRIDES=d3d9=b SHOT=$name SHOT_EVERY=${s#*:} SHOT_FRAMES=$n run $exe.exe $name
done
