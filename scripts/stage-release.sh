#!/usr/bin/env bash
# stage-release.sh - build the flat sketch folder Processing's exporter needs.
#
# Usage:
#   bash scripts/stage-release.sh <repo-root> <build-dir>
#   e.g. bash scripts/stage-release.sh . .build/Music_Visualizer_CK
#
# One copy of the staging rules, shared by the Release Build workflow
# (.github/workflows/release.yml) and the local `scripts/docker.sh export`, so
# a local build is exactly what CI ships. <repo-root> is only read; everything
# is written under <build-dir> (and a media symlink next to it).
set -euo pipefail

REPO_ROOT="$(cd "${1:?usage: $0 <repo-root> <build-dir>}" && pwd)"
BUILD="${2:?usage: $0 <repo-root> <build-dir>}"
SKETCH="$REPO_ROOT/Music_Visualizer_CK"

rm -rf "$BUILD" && mkdir -p "$BUILD"
BUILD="$(cd "$BUILD" && pwd)"

# Processing wants every .pde in one folder (same flattening as run.sh).
for source_folder in "" src/core src/scenes src/scenes/games src/fractals; do
  cp "$SKETCH/$source_folder"/*.pde "$BUILD/" 2>/dev/null || true
done
cp -r "$SKETCH/data" "$BUILD/data"
cp -r "$SKETCH/libraries" "$BUILD/libraries"
[ -d "$SKETCH/code" ] && cp -r "$SKETCH/code" "$BUILD/code"

# Strip dev-only runtime state that may have been committed by accident
# (crash logs, admin tokens, scene prefs) - packaged builds start clean.
rm -f "$BUILD/data/crash_log.txt" "$BUILD/data/crash_log.txt.old"
rm -f "$BUILD"/.devadmintoken "$BUILD"/featureflags.json "$BUILD"/pins.json "$BUILD"/bans.json
rm -f "$BUILD"/.scene_prefs "$BUILD"/.display "$BUILD"/scores.txt "$BUILD"/data/scores.txt

# Bundle external resources INSIDE data/ so Processing's exporter carries them
# into the per-OS app bundle. resourcePath() in UserPaths.pde finds them at
# sketchPath("data/<x>") at runtime. Only *used* media is copied: the full
# media/ is ~2.7GB, but only the cubemap dirs and the h3 emblem are referenced.
mkdir -p "$BUILD/data/media/skyboxes"
[ -f "$REPO_ROOT/media/h3_emblem.jpg" ] && cp "$REPO_ROOT/media/h3_emblem.jpg" "$BUILD/data/media/h3_emblem.jpg"
for skybox_dir in "$REPO_ROOT"/media/skyboxes/*/; do
  if [ -f "$skybox_dir/px.png" ]; then
    cp -r "$skybox_dir" "$BUILD/data/media/skyboxes/"
  fi
done
[ -d "$REPO_ROOT/featureflags-ui" ] && cp -r "$REPO_ROOT/featureflags-ui" "$BUILD/data/featureflags-ui"

# Keep the legacy dev-layout symlink so sketchPath("../../media/...") also
# resolves during the staging phase (4th-priority fallback in resourcePath()).
[ -d "$REPO_ROOT/media" ] && ln -sfn "$REPO_ROOT/media" "$BUILD/../media"

echo "[stage-release] staged $(ls "$BUILD"/*.pde | wc -l) .pde files into $BUILD"
