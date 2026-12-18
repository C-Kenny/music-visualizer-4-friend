#!/bin/bash
# Build the projectM 4 helper (renderer4.cpp). projectM 4 is not packaged in
# Debian 13; build it from source first and point PM4_PREFIX at its install:
#   git clone --depth 1 --branch v4.1.8 --recurse-submodules \
#     https://github.com/projectM-visualizer/projectm.git pm4
#   cmake -S pm4 -B pm4/build -G Ninja -DCMAKE_BUILD_TYPE=Release \
#     -DCMAKE_INSTALL_PREFIX="$PWD/pm4-install" -DENABLE_PLAYLIST=OFF -DBUILD_TESTING=OFF
#   ninja -C pm4/build install
# Needs cmake, ninja, g++, libgl-dev, libsdl2-dev, libglm-dev (all present
# on the dev machine 2026-12-18).
set -eu
cd "$(dirname "$0")"
prefix=${PM4_PREFIX:?set PM4_PREFIX to the projectM 4 install prefix}
mkdir -p ../../.docker-out/milkplay
dest=${DEST:-"$(cd ../../.docker-out/milkplay && pwd)/renderer4"}
g++ -std=c++17 -Wall -Wextra -O2 -I"$prefix/include" renderer4.cpp -L"$prefix/lib" \
  -Wl,-rpath,"$prefix/lib" -lprojectM-4 -lSDL2 -lGL -o "$dest"
echo "$dest"
