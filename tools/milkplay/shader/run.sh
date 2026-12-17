#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'rm -f "$dir/bench"; rmdir "$dir"' EXIT
g++ -std=c++17 -Wall -Wextra -O2 bench.cpp -lSDL2 -lGL -o "$dir/bench"
EGL_PLATFORM=surfaceless SDL_VIDEODRIVER=offscreen flock /tmp/preset-lab-gpu.lock timeout 180 "$dir/bench"
