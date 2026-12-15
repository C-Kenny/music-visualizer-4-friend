#!/usr/bin/env bash
# scene-count.sh - print how many scenes the sketch registers, without running it:
# the fixed-ID scenes plus one per `r.add(new ...)` line in SceneRegistry.pde.
# Usage: scripts/test/scene-count.sh [repo root, default: current directory]
set -euo pipefail
REGISTRY="${1:-.}/Music_Visualizer_CK/src/core/SceneRegistry.pde"
fixed="$(sed -n 's/^final int FIXED_ID_SCENE_COUNT = \([0-9]*\);.*/\1/p' "$REGISTRY")"
[[ -n "$fixed" ]] || { echo "[scene-count] FIXED_ID_SCENE_COUNT not found in $REGISTRY" >&2; exit 1; }
added="$(grep -cE '^[[:space:]]*r\.add\(' "$REGISTRY" || true)"
echo $((fixed + added))
