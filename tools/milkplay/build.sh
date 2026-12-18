#!/bin/bash
set -eu
cd "$(dirname "$0")"
prefix=${PREFIX:-/usr}
lib="$prefix/lib/x86_64-linux-gnu"
mkdir -p ../../.docker-out/milkplay
dest=${DEST:-"$(cd ../../.docker-out/milkplay && pwd)/renderer"}
g++ -std=c++17 -Wall -Wextra -O2 -I"$prefix/include" renderer.cpp -L"$lib" \
  -Wl,-rpath,"$lib" -lprojectM -lSDL2 -lGL -o "$dest"
echo "$dest"
