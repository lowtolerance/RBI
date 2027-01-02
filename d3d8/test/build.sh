#!/bin/sh
# Builds the sample and the stand-in DLL as one Linux program, and records both of its scenes. No Windows, no Wine, no graphics card.
# test/build.sh folder-with-d3d8.h out       The folder: mingw-w64's include folder, or a copy of its d3d8.h, d3d8types.h and d3d8caps.h
set -e
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$2/inc"; cp "$1/d3d8.h" "$1/d3d8types.h" "$1/d3d8caps.h" "$here/windows.h" "$2/inc"; for f in objbase initguid; do echo '#include <windows.h>' > "$2/inc/$f.h"; done
g++ -std=c++17 -O1 -w -I"$2/inc" -I"$here/../shim" "$here/../shim/shim.cpp" "$here/../sample/sample.cpp" -o "$2/sample"; cd "$2"
D3DCAP_FPS=0 D3DCAP_FRAMES=121 D3DCAP=tiles.cap ./sample tiles; D3DCAP_FPS=0 D3DCAP_FRAMES=1801 D3DCAP=room.cap ./sample room
