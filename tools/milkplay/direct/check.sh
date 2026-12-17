#!/bin/bash
set -eu
cd "$(dirname "$0")"
prefix=${PREFIX:-/usr}
lib="$prefix/lib/x86_64-linux-gnu"
bin=$(mktemp)
trap 'rm -f "$bin"' EXIT
g++ -O2 -Wall -std=c++17 -I"$prefix/include" bench.cpp -L"$lib" -Wl,-rpath,"$lib" -lprojectM -lSDL2 -lGL -ldl -o "$bin"
ulimit -c 0
export EGL_PLATFORM=surfaceless
for src in "$@"; do
    for width in 2560 3840; do
        flock /tmp/preset-lab-gpu.lock timeout 180 "$bin" "$src" "$width"
    done
done
