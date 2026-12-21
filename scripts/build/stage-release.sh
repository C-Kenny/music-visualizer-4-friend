#!/usr/bin/env bash
# stage-release.sh - build the flat sketch folder Processing's exporter needs.
#
# Usage:
#   bash scripts/build/stage-release.sh <repo-root> <build-dir>
#   e.g. bash scripts/build/stage-release.sh . .build/Music_Visualizer_CK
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
bash "$(dirname "$0")/flatten-sketch.sh" "$SKETCH" "$BUILD"
# Stamp only the disposable copy. Never embed branch names or local paths.
build_id="${MV_VERSION:-development}"
if [[ "${GITHUB_REF_TYPE:-}" == tag ]]; then
  build_id="${GITHUB_REF_NAME#v}"
elif [[ -n "${GITHUB_SHA:-}" ]]; then
  build_id="git-${GITHUB_SHA:0:12}"
fi
[[ "$build_id" =~ ^[A-Za-z0-9._+-]+$ ]] || { echo "Invalid build ID" >&2; exit 1; }
sed -i "s/RELEASE_BUILD_ID = \"development\"/RELEASE_BUILD_ID = \"$build_id\"/" "$BUILD/FrameMetrics.pde"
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
# Third-party notices travel with every build: MIT, BSD and LGPL all ask that
# the copyright and licence text go along with copies of the code. data/ is
# carried into each per-OS bundle, so this one copy covers tar.gz, zip and .deb.
mkdir -p "$BUILD/data/licenses"
cp "$SKETCH/libraries/THIRD_PARTY_LICENSES.md" "$BUILD/data/licenses/processing-libraries.md"
cp "$SKETCH/code/THIRD_PARTY_LICENSES.md" "$BUILD/data/licenses/bundled-jars.md"
[ -f "$REPO_ROOT/LICENSE" ] && cp "$REPO_ROOT/LICENSE" "$BUILD/data/licenses/music-visualizer.txt"
[ -d "$REPO_ROOT/web/remote" ] && mkdir -p "$BUILD/data/web" && cp -r "$REPO_ROOT/web/remote" "$BUILD/data/web/remote"
# Linux tar.gz users get the app-menu installer too: from the extracted folder,
# bash Music_Visualizer_CK/data/install-desktop-entry.sh (issue #59).
cp "$REPO_ROOT/scripts/install-desktop-entry.sh" "$BUILD/data/install-desktop-entry.sh"

# Keep the legacy dev-layout symlink so sketchPath("../../media/...") also
# resolves during the staging phase (4th-priority fallback in resourcePath()).
[ -d "$REPO_ROOT/media" ] && ln -sfn "$REPO_ROOT/media" "$BUILD/../media"

echo "[stage-release] staged $(ls "$BUILD"/*.pde | wc -l) .pde files into $BUILD"
