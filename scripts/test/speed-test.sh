#!/usr/bin/env bash
# speed-test.sh - does a scene look the same at 60 and 144 fps?
#
#   scripts/docker.sh speed <scene>[,<scene>...]     (the normal way: headless, in Docker)
#
# For each scene: run the sketch twice in test mode (MV_FIXED_FPS=60, then
# 144; every draw is exactly 1/fps of pretend time and audio is a synthetic
# signal indexed by pretend time), save the scene picture at the same pretend
# moments, then compare each pair with speed-compare.py. A scene that moves by
# elapsed time PASSes; one that still moves "per frame" runs 2.4 times further
# at 144 fps and FAILs. Scenes are numbers or names, as in .devscene
# ("WormScene", "worm", "54").
#
# It opens a window, so it refuses to run outside the container unless
# MV_SPEED_ALLOW_HOST=1 (the user may be on the main monitor).
#
# Settings (environment):
#   SPEED_CAPTURE_SECONDS  pretend seconds to compare at   (default 2.25,4.25,6.25,8.25: between beats)
#   SPEED_RESOLUTION       render size                     (default 640x360; small = fast in software GL)
#   SPEED_THRESHOLD        pass/fail score, see speed-compare.py (default there)
#   SPEED_OUT              results folder                  (default .docker-out/speed)
#   MV_FORCE_EVERY_FRAME=1 draw every scene on every frame, even unconverted ones
#
# Exit status: 0 all scenes PASS, 1 any FAIL, 2 a run did not finish.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/test/)

SKETCH_NAME="Music_Visualizer_CK"
# Both rates must land on the same sample times, between beats.
case "${SPEED_PROFILE:-standard}" in
  standard) LOW_FPS=60; HIGH_FPS=144; moments=2.25,4.25,6.25,8.25 ;;
  laptop)   LOW_FPS=30; HIGH_FPS=60;  moments=2.2,4.2,6.2 ;;
  *) echo "SPEED_PROFILE must be standard or laptop" >&2; exit 2 ;;
esac
CAPTURE_SECONDS="${SPEED_CAPTURE_SECONDS:-$moments}"
RESOLUTION="${SPEED_RESOLUTION:-640x360}"
OUT_ROOT="${SPEED_OUT:-$(pwd)/.docker-out/speed}"
RUN_TIMEOUT_SECONDS="${SPEED_RUN_TIMEOUT_SECONDS:-600}"
# The bundled silent wav keeps the file picker away; analysis ignores it and
# listens to the pretend-time test signal instead (SpeedTestMode.pde).
SILENT_SONG="$(pwd)/$SKETCH_NAME/data/smoke-test.wav"
EXIT_RUN_FAILED=2
EXIT_USAGE=64

if [[ $# -lt 1 ]]; then
  sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit "$EXIT_USAGE"
fi
if [[ ! -f /.dockerenv && "${MV_SPEED_ALLOW_HOST:-}" != "1" ]]; then
  echo "[speed] opens a sketch window: run it with scripts/docker.sh speed (or set MV_SPEED_ALLOW_HOST=1)" >&2
  exit "$EXIT_USAGE"
fi

IFS=',' read -r -a scene_list <<< "$*"
mkdir -p "$OUT_ROOT"
echo "$SILENT_SONG" > "$SKETCH_NAME/.devsong"
touch "$SKETCH_NAME/.devmode"

# One run of the sketch at one pretend frame rate. Returns 0 when every
# capture was written.
render_scene_at() {
  local scene="$1" fps="$2" capture_dir="$3"
  local log_file="$capture_dir.log"
  rm -rf "$capture_dir"; mkdir -p "$capture_dir"
  echo "$scene" > "$SKETCH_NAME/.devscene"
  local started=$SECONDS run_status=0
  MV_FIXED_FPS="$fps" MV_SPEED_CAPTURE_DIR="$capture_dir" MV_SPEED_CAPTURE_SECONDS="$CAPTURE_SECONDS" \
    timeout "$RUN_TIMEOUT_SECONDS" ./run.sh --resolution="$RESOLUTION" > "$log_file" 2>&1 || run_status=$?
  if grep -q "DEVSCENE: no scene matches" "$log_file"; then
    echo "[speed] $scene: no such scene (names are listed in $log_file)"
    return 1
  fi
  if ! grep -q "^\[SPEEDTEST\] done" "$log_file"; then
    echo "[speed] $scene at $fps fps did not finish (exit $run_status) - see $log_file"
    grep -m5 -E "Exception|Error" "$log_file" | sed 's/^/[speed]   /' || true
    return 1
  fi
  echo "[speed] $scene at $fps fps: $(grep -m1 'DEVSCENE: starting on' "$log_file" | sed 's/DEVSCENE: starting on //'), $((SECONDS - started))s"
}

overall_status=0
for scene in "${scene_list[@]}"; do
  scene="$(echo "$scene" | tr -d '[:space:]')"
  [[ -n "$scene" ]] || continue
  scene_dir="$OUT_ROOT/$scene"
  scene_started=$SECONDS
  if ! render_scene_at "$scene" "$LOW_FPS" "$scene_dir/fps$LOW_FPS" \
     || ! render_scene_at "$scene" "$HIGH_FPS" "$scene_dir/fps$HIGH_FPS"; then
    overall_status=$EXIT_RUN_FAILED
    continue
  fi
  compare_status=0
  threshold_args=()
  [[ -n "${SPEED_THRESHOLD:-}" ]] && threshold_args=(--threshold "$SPEED_THRESHOLD")
  python3 scripts/test/speed-compare.py --label "$scene" "${threshold_args[@]}" \
    "$scene_dir/fps$LOW_FPS" "$scene_dir/fps$HIGH_FPS" || compare_status=$?
  echo "[speed] $scene took $((SECONDS - scene_started))s; pictures in $scene_dir"
  if (( compare_status != 0 && overall_status == 0 )); then overall_status=1; fi
done
rm -f "$SKETCH_NAME/.devscene" "$SKETCH_NAME/.devsong"
exit "$overall_status"
