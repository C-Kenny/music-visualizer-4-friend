#!/bin/bash
set -eu
cd "$(dirname "$0")"
lib=${PREFIX:-/usr}/lib/x86_64-linux-gnu
if [[ ! -e "$lib/libprojectM.so" || ! -f "${PREFIX:-/usr}/include/libprojectM/projectM.hpp" ]]; then
    echo "SKIP: optional Debian libprojectm-dev 3.1.12 unavailable" >&2
    exit 77
fi
tmp=$(mktemp -d)
trap 'rm -f "$tmp/probe"; rmdir "$tmp"' EXIT
g++ -std=c++17 -Wall -Wextra -I"${PREFIX:-/usr}/include" probe.cpp -L"$lib" -Wl,-rpath,"$lib" -lprojectM -lSDL2 -lGL -o "$tmp/probe"
ulimit -c 0
EGL_PLATFORM=surfaceless timeout 15 "$tmp/probe" "$PWD/orbit.milk"
