#!/usr/bin/env bash
# capture-scene.sh - pictures of a scene reacting to a real song, for judging how it looks.
#
#   scripts/docker.sh capture <scene>[,<scene>...] [--song FILE] [--start SECONDS]   (the normal way)
#
# Runs the sketch once per scene in test mode (MV_FIXED_FPS=60: every draw is
# 1/60 s of pretend time). The analysis hears the song by pretend time
# (CaptureSong.pde), so the picture at second 12 is what the scene draws 12 s
# into the song, however slowly the headless renderer runs. Without a song
# the synthetic test pulse is used. Each scene gets its PNGs plus sheet.png,
# all of them in one grid labelled by second.
#
# The shared scene HUD panel and the song name are hidden (MV_CAPTURE_HIDE_HUD),
# and file and folder names never contain the song's name. A scene that draws
# its own readout without sceneHUD() still shows it: look before sharing.
#
# It opens a window, so it refuses to run outside the container unless
# MV_SPEED_ALLOW_HOST=1 (the user may be on the main monitor).
#
# Settings (environment):
#   MV_CAPTURE_SONG        song path as the sketch sees it  (scripts/docker.sh sets it from --song)
#   MV_CAPTURE_SONG_START  seconds into the song to begin   (default 0)
#   CAPTURE_SECONDS        pretend seconds to capture at    (default 2,4,6,8,10,12)
#   CAPTURE_RESOLUTION     render size                      (default 960x540)
#   CAPTURE_OUT            results folder                   (default .docker-out/capture)
#
# Exit status: 0 every scene captured, 2 a run did not finish.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/test/)

SKETCH_NAME="Music_Visualizer_CK"
CAPTURE_FPS=60
CAPTURE_SECONDS="${CAPTURE_SECONDS:-2,4,6,8,10,12}"
RESOLUTION="${CAPTURE_RESOLUTION:-960x540}"
OUT_ROOT="${CAPTURE_OUT:-$(pwd)/.docker-out/capture}"
RUN_TIMEOUT_SECONDS="${CAPTURE_RUN_TIMEOUT_SECONDS:-900}"
# The bundled silent wav keeps the file picker away; analysis ignores it and
# listens to the song (or the test pulse) by pretend time instead.
SILENT_SONG="$(pwd)/$SKETCH_NAME/data/smoke-test.wav"
EXIT_RUN_FAILED=2
EXIT_USAGE=64

if [[ $# -lt 1 ]]; then
  sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit "$EXIT_USAGE"
fi
if [[ ! -f /.dockerenv && "${MV_SPEED_ALLOW_HOST:-}" != "1" ]]; then
  echo "[capture] opens a sketch window: run it with scripts/docker.sh capture (or set MV_SPEED_ALLOW_HOST=1)" >&2
  exit "$EXIT_USAGE"
fi
if [[ -n "${MV_CAPTURE_SONG:-}" && ! -r "$MV_CAPTURE_SONG" ]]; then
  echo "[capture] song not readable: $MV_CAPTURE_SONG" >&2
  exit "$EXIT_USAGE"
fi
audio_source="test pulse"
[[ -n "${MV_CAPTURE_SONG:-}" ]] && audio_source="song from ${MV_CAPTURE_SONG_START:-0} s"

IFS=',' read -r -a scene_list <<< "$*"
mkdir -p "$OUT_ROOT"
echo "$SILENT_SONG" > "$SKETCH_NAME/.devsong"
touch "$SKETCH_NAME/.devmode"

overall_status=0
for scene in "${scene_list[@]}"; do
  scene="$(echo "$scene" | tr -d '[:space:]')"
  [[ -n "$scene" ]] || continue
  scene_dir="$OUT_ROOT/$scene"
  log_file="$scene_dir.log"
  rm -rf "$scene_dir"; mkdir -p "$scene_dir"
  echo "$scene" > "$SKETCH_NAME/.devscene"
  started=$SECONDS run_status=0
  MV_FIXED_FPS="$CAPTURE_FPS" MV_CAPTURE_HIDE_HUD=1 MV_SPEED_CAPTURE_DIR="$scene_dir" MV_SPEED_CAPTURE_SECONDS="$CAPTURE_SECONDS" \
    timeout "$RUN_TIMEOUT_SECONDS" ./run.sh --resolution="$RESOLUTION" > "$log_file" 2>&1 || run_status=$?
  if grep -q "DEVSCENE: no scene matches" "$log_file"; then
    echo "[capture] $scene: no such scene (names are listed in $log_file)"
    overall_status=$EXIT_RUN_FAILED; continue
  fi
  if ! grep -q "^\[SPEEDTEST\] done" "$log_file"; then
    echo "[capture] $scene did not finish (exit $run_status) - see $log_file"
    grep -m5 -E "Exception|Error|\[CAPTURE\] ERROR" "$log_file" | sed 's/^/[capture]   /' || true
    overall_status=$EXIT_RUN_FAILED; continue
  fi
  python3 scripts/test/contact-sheet.py "$scene_dir" "$scene_dir/sheet.png"
  echo "[capture] $scene ($audio_source): $((SECONDS - started))s; pictures in $scene_dir"
done
rm -f "$SKETCH_NAME/.devscene" "$SKETCH_NAME/.devsong"
exit "$overall_status"
