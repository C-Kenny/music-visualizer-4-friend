#!/usr/bin/env bash
# flatten-sketch.sh - copy every .pde of the sketch into one flat folder.
#
# Usage:
#   bash scripts/build/flatten-sketch.sh <sketch-dir> <build-dir>
#   e.g. bash scripts/build/flatten-sketch.sh Music_Visualizer_CK .build/Music_Visualizer_CK
#
# Processing only compiles the .pde files sitting directly in the sketch
# folder, but the code lives in Music_Visualizer_CK/src/<any sub folders>.
# This is the ONE place that knows how to flatten it: run.sh, show.sh,
# the smoke test, Docker and the release build all call it, so a new sub
# folder under src/ needs no script changes.
#
# Two .pde files with the same name in different folders would overwrite
# each other when flattened, so that stops the build with both paths.
# Only .pde files are copied; data/, libraries/ and code/ are the caller's job
# (some link them, release builds copy them).
set -euo pipefail

SKETCH_DIR="${1:?usage: $0 <sketch-dir> <build-dir>}"
BUILD_DIR="${2:?usage: $0 <sketch-dir> <build-dir>}"
mkdir -p "$BUILD_DIR"

declare -A first_seen_at=()
copied=0
while IFS= read -r -d '' source_file; do
  name="$(basename "$source_file")"
  if [[ -n "${first_seen_at[$name]:-}" ]]; then
    echo "flatten-sketch: two files are both called $name:" >&2
    echo "  ${first_seen_at[$name]}" >&2
    echo "  $source_file" >&2
    echo "Processing needs every .pde in one folder, so rename one of them." >&2
    exit 1
  fi
  first_seen_at[$name]="$source_file"
  cp "$source_file" "$BUILD_DIR/"
  copied=$((copied + 1))
done < <(
  find "$SKETCH_DIR" -maxdepth 1 -name '*.pde' -print0
  [[ -d "$SKETCH_DIR/src" ]] && find "$SKETCH_DIR/src" -name '*.pde' -print0
)

if [[ $copied -eq 0 ]]; then
  echo "flatten-sketch: no .pde files found under $SKETCH_DIR" >&2
  exit 1
fi
