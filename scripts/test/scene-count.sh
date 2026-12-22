#!/usr/bin/env bash
# scene-count.sh - print how many scenes the sketch registers, without running it:
# the fixed-ID scenes plus one per `r.add(new ...)` line in SceneRegistry.pde.
# Usage: scripts/test/scene-count.sh [repo root, default: current directory]
set -euo pipefail
REGISTRY="${1:-.}/Music_Visualizer_CK/src/core/SceneRegistry.pde"
fixed="$(sed -n 's/^final int FIXED_ID_SCENE_COUNT = \([0-9]*\);.*/\1/p' "$REGISTRY")"
[[ -n "$fixed" ]] || { echo "[scene-count] FIXED_ID_SCENE_COUNT not found in $REGISTRY" >&2; exit 1; }
added="$(grep -cE '^[[:space:]]*r\.add\(' "$REGISTRY" || true)"
# The fixed range includes retired IDs. Enumerate only live slots for alloc all.
core="$(dirname "$REGISTRY")"
ids="$(awk -v fixed="$fixed" -v added="$added" '
  /^static final int SCENE_/ { id[$4] = $6 + 0 }
  /^[[:space:]]*r[.]retire[(]/ { split($0, parts, /[()]/); retired[id[parts[2]]] = 1 }
  END { for (i = 0; i < fixed + added; i++) if (!(i in retired)) print i }
' "$core/SceneIds.pde" "$REGISTRY")"
if [[ "${2:-}" == --ids ]]; then
  echo "$ids"
else
  echo "$ids" | wc -l
fi
