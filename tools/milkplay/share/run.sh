#!/bin/bash
set -eu
cd "$(dirname "$0")"
prefix=${PREFIX:-/usr}
lib="$prefix/lib/x86_64-linux-gnu"
tmp=$(mktemp -d)
trap 'rm -f "$tmp/share"; rmdir "$tmp"' EXIT
g++ -std=c++17 -Wall -Wextra -O2 -I"$prefix/include" share.cpp -L"$lib" -Wl,-rpath,"$lib" -lprojectM -lGL -lEGL -lgbm -ldl -o "$tmp/share"
ulimit -c 0
export EGL_PLATFORM=surfaceless
for preset in ../orbit.milk "$@"; do
  for width in 2560 3840; do
    [[ "$width" == 2560 && -n "${MV_BENCH_4K_ONLY:-}" ]] && continue
    flock /tmp/preset-lab-gpu.lock timeout 180 "$tmp/share" "$width" "$(realpath "$preset")"
  done
done
