#!/usr/bin/env bash
# alloc-profile.sh - how much memory does each scene allocate per drawn frame?
#
#   scripts/docker.sh alloc <scene>[,<scene>...]     (the normal way: headless, in Docker)
#   scripts/docker.sh alloc all                      every scene, ranked
#
# Garbage made every frame turns into garbage-collection pauses, and a pause
# longer than a frame (6.9 ms at 144 Hz) is a visible hitch. For each scene:
# run the sketch once in test mode at a pretend 144 fps (MV_FIXED_FPS, the
# speed test's mode: pretend time, synthetic audio) with Java Flight Recorder
# sampling allocations. Two test-mode pictures are saved at pretend seconds
# START and END; their file times mark a window of exactly (END-START)*144
# draws. AllocReport.java adds up the allocation samples in that window:
# bytes per drawn frame caused by the scene, the whole render thread, MB/s,
# GC pauses, and the top allocation sites (with the generated Java line).
#
# Settings (environment):
#   ALLOC_FPS          pretend frame rate          (default 144)
#   ALLOC_WINDOW       start,end pretend seconds   (default 3,10)
#   ALLOC_RESOLUTION   render size                 (default 640x360)
#   ALLOC_THROTTLE     JFR allocation samples/s    (default 2000/s; JFR's profile uses 300/s)
#   ALLOC_TOP          allocation sites per scene  (default 8)
#   ALLOC_OUT          results folder              (default .docker-out/alloc)
#   ALLOC_JAVA_OPTIONS extra JVM flags for the sketch, e.g. "-XX:+UseZGC" to
#                      compare garbage collectors (the GC line shows pauses)
#
# Results: <out>/<scene>.txt per scene and <out>/ranking.txt (sorted by scene
# bytes per drawn frame). Exit status: 0 = every scene measured, 2 = a run failed.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/test/)

SKETCH_NAME="Music_Visualizer_CK"
FPS="${ALLOC_FPS:-144}"
WINDOW="${ALLOC_WINDOW:-3,10}"
RESOLUTION="${ALLOC_RESOLUTION:-640x360}"
THROTTLE="${ALLOC_THROTTLE:-2000/s}"
TOP_SITES="${ALLOC_TOP:-8}"
OUT_ROOT="${ALLOC_OUT:-$(pwd)/.docker-out/alloc}"
RUN_TIMEOUT_SECONDS="${ALLOC_RUN_TIMEOUT_SECONDS:-600}"
JDK_BIN="${JDK_BIN:-/opt/processing/lib/app/resources/jdk/bin}"
SILENT_SONG="$(pwd)/$SKETCH_NAME/data/smoke-test.wav"
FIRST_SCENE=0
EXIT_RUN_FAILED=2
EXIT_USAGE=64

if [[ $# -lt 1 ]]; then
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit "$EXIT_USAGE"
fi
if [[ ! -f /.dockerenv && "${MV_SPEED_ALLOW_HOST:-}" != "1" ]]; then
  echo "[alloc] opens a sketch window: run it with scripts/docker.sh alloc (or set MV_SPEED_ALLOW_HOST=1)" >&2
  exit "$EXIT_USAGE"
fi

IFS=',' read -r window_start window_end <<< "$WINDOW"
if [[ "$*" == "all" ]]; then
  scene_count="$(bash scripts/test/scene-count.sh .)"
  scene_list=($(seq "$FIRST_SCENE" $((scene_count - 1))))
else
  IFS=',' read -r -a scene_list <<< "$*"
fi
rm -rf "$OUT_ROOT"; mkdir -p "$OUT_ROOT"
echo "$SILENT_SONG" > "$SKETCH_NAME/.devsong"
touch "$SKETCH_NAME/.devmode"

# The recorder's own "profile" settings with denser allocation sampling.
SETTINGS_FILE="$OUT_ROOT/alloc.jfc"
sed "s#<setting name=\"throttle\" control=\"allocation-profiling\">[^<]*<#<setting name=\"throttle\" control=\"allocation-profiling\">$THROTTLE<#" \
  "$JDK_BIN/../lib/jfr/profile.jfc" > "$SETTINGS_FILE"

# One plain build to get the generated Java source: stack traces name its lines.
SOURCE_BUILD="$OUT_ROOT/build"
mkdir -p "$SOURCE_BUILD/$SKETCH_NAME"
bash scripts/build/flatten-sketch.sh "$SKETCH_NAME" "$SOURCE_BUILD/$SKETCH_NAME"
ln -s "$(pwd)/$SKETCH_NAME/data" "$SOURCE_BUILD/$SKETCH_NAME/data"
ln -s "$(pwd)/$SKETCH_NAME/libraries" "$SOURCE_BUILD/$SKETCH_NAME/libraries"
[[ -d "$SKETCH_NAME/code" ]] && ln -s "$(pwd)/$SKETCH_NAME/code" "$SOURCE_BUILD/$SKETCH_NAME/code"
processing cli --sketch="$SOURCE_BUILD/$SKETCH_NAME" --output="$SOURCE_BUILD/out" --force --build > "$SOURCE_BUILD.log" 2>&1 || true
GENERATED_SOURCE="$SOURCE_BUILD/out/source/$SKETCH_NAME.java"
[[ -f "$GENERATED_SOURCE" ]] || echo "[alloc] note: no generated source (see $SOURCE_BUILD.log); sites show line numbers only"

file_time_ns() { stat -c '%.9Y' "$1" | tr -d '.'; }

overall_status=0
: > "$OUT_ROOT/ranking.unsorted"
for scene in "${scene_list[@]}"; do
  scene="$(echo "$scene" | tr -d '[:space:]')"
  [[ -n "$scene" ]] || continue
  capture_dir="$OUT_ROOT/$scene.pictures"
  log_file="$OUT_ROOT/$scene.log"
  recording="$OUT_ROOT/$scene.jfr"
  mkdir -p "$capture_dir"
  echo "$scene" > "$SKETCH_NAME/.devscene"
  started=$SECONDS
  JDK_JAVA_OPTIONS="${ALLOC_JAVA_OPTIONS:-} -XX:StartFlightRecording=filename=$recording,settings=$SETTINGS_FILE,dumponexit=true" \
  MV_FIXED_FPS="$FPS" MV_SPEED_CAPTURE_DIR="$capture_dir" MV_SPEED_CAPTURE_SECONDS="$window_start,$window_end" \
    timeout "$RUN_TIMEOUT_SECONDS" ./run.sh --resolution="$RESOLUTION" > "$log_file" 2>&1 || true
  scene_name="$(grep -m1 'DEVSCENE: starting on' "$log_file" | sed 's/DEVSCENE: starting on //' || true)"
  pictures=("$capture_dir"/*.png)
  if ! grep -q "^\[SPEEDTEST\] done" "$log_file" || [[ ${#pictures[@]} -ne 2 || ! -f "$recording" ]]; then
    echo "[alloc] $scene did not finish - see $log_file"
    grep -m5 -E "Exception|Error" "$log_file" | sed 's/^/[alloc]   /' || true
    overall_status=$EXIT_RUN_FAILED
    continue
  fi
  draws_in_window="$(python3 -c "print(round(($window_end - $window_start) * $FPS))")"
  report_file="$OUT_ROOT/$scene.txt"
  {
    echo "== $scene_name ($RESOLUTION, pretend $FPS fps, $draws_in_window draws measured)"
    "$JDK_BIN/java" "scripts/test/AllocReport.java" "$recording" \
      "$(file_time_ns "${pictures[0]}")" "$(file_time_ns "${pictures[1]}")" \
      "$draws_in_window" "$FPS" "$GENERATED_SOURCE" "$TOP_SITES"
  } > "$report_file" 2>&1 || overall_status=$EXIT_RUN_FAILED
  grep -v '^ALLOC ' "$report_file"
  summary="$(grep '^ALLOC ' "$report_file" || true)"
  scene_bytes="$(echo "$summary" | sed -n 's/.*sceneBytesPerDraw=\([0-9]*\).*/\1/p')"
  echo "${scene_bytes:-0} $scene $scene_name $summary" >> "$OUT_ROOT/ranking.unsorted"
  rm -rf "$capture_dir"
  echo "[alloc] $scene took $((SECONDS - started))s"
done
sort -rn "$OUT_ROOT/ranking.unsorted" > "$OUT_ROOT/ranking.txt"
rm -f "$OUT_ROOT/ranking.unsorted" "$SKETCH_NAME/.devscene" "$SKETCH_NAME/.devsong"
echo "== ranking (scene bytes per drawn frame): $OUT_ROOT/ranking.txt"
cat "$OUT_ROOT/ranking.txt"
exit "$overall_status"
