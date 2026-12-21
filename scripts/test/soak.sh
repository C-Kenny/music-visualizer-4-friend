#!/usr/bin/env bash
# soak.sh - long-run soak test: does memory, thread or file use grow over a show?
#
#   scripts/docker.sh soak [--minutes N] [--cycles N] [--dwell S] [--scenes a,b]   (the normal way)
#
# Runs the sketch for a long time (default 30 minutes) with the silent test song
# playing, stepping through every scene again and again with real scene
# switches (onExit, onEnter, crossfade), like the performer's bumpers. Before
# leaving each scene the sketch forces a garbage collection and writes one CSV
# row (SoakProbe.pde): heap after the collection, GC totals, threads, open
# files, process memory, Processing's GL object counts, and the buffers /
# images / shaders the scene made during its visit. soak-report.py then turns
# the CSV and the log into a PASS/FAIL verdict.
#
# The first full cycle is warm-up (caches, lazy set-up); growth is measured
# from the second cycle on, so a useful run covers at least 2 cycles, ideally 3.
#
# It opens a window, so it refuses to run outside the container unless
# MV_SOAK_ALLOW_HOST=1 (the user may be on the main monitor).
#
# Settings (environment):
#   SOAK_MINUTES      total run time                        (default 30)
#   SOAK_CYCLES       stop after this many full cycles      (default: run for SOAK_MINUTES)
#   SOAK_DWELL        seconds on each scene                 (default 6)
#   SOAK_SCENES       only these scenes, numbers or names   (default: all)
#   SOAK_RESOLUTION   render size                           (default 640x360: fast in software GL)
#   SOAK_OUT          results folder                        (default .docker-out/soak)
#   SOAK_REPORT_ARGS  extra soak-report.py arguments, e.g. "--heap-mb-per-cycle 8"
#
# Exit status: soak-report.py's (0 PASS, 1 FAIL), 2 when the run did not finish.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/test/)

SKETCH_NAME="Music_Visualizer_CK"
SECONDS_PER_MINUTE=60
MINUTES="${SOAK_MINUTES:-30}"
DWELL="${SOAK_DWELL:-6}"
RESOLUTION="${SOAK_RESOLUTION:-640x360}"
OUT_ROOT="${SOAK_OUT:-$(pwd)/.docker-out/soak}"
# Extra time past the planned run for startup and the clean exit, before the
# run counts as hung.
RUN_MARGIN_SECONDS=300
SILENT_SONG="$(pwd)/$SKETCH_NAME/data/smoke-test.wav"
EXIT_RUN_FAILED=2
EXIT_USAGE=64

if [[ ! -f /.dockerenv && "${MV_SOAK_ALLOW_HOST:-}" != "1" ]]; then
  echo "[soak] opens a sketch window: run it with scripts/docker.sh soak (or set MV_SOAK_ALLOW_HOST=1)" >&2
  exit "$EXIT_USAGE"
fi

total_seconds=$(python3 -c "print(int(float('$MINUTES') * $SECONDS_PER_MINUTE))")
mkdir -p "$OUT_ROOT"
csv_file="$OUT_ROOT/soak.csv"
log_file="$OUT_ROOT/soak.log"
rm -f "$csv_file" "$log_file" "$OUT_ROOT/crash_log.txt" "$OUT_ROOT/report.txt"
echo "$SILENT_SONG" > "$SKETCH_NAME/.devsong"
touch "$SKETCH_NAME/.devmode"
rm -f "$SKETCH_NAME/.devscene" "$SKETCH_NAME/crash_log.txt"

echo "[soak] running ${MINUTES} min (${total_seconds} s)${SOAK_CYCLES:+ or $SOAK_CYCLES cycles}, ${DWELL} s per scene, $RESOLUTION"
run_status=0
MV_SOAK=1 MV_SOAK_CSV="$csv_file" MV_SOAK_DWELL_SECONDS="$DWELL" MV_SOAK_SECONDS="$total_seconds" \
  MV_SOAK_CYCLES="${SOAK_CYCLES:-}" MV_SOAK_SCENES="${SOAK_SCENES:-}" \
  timeout "$((total_seconds + RUN_MARGIN_SECONDS))" ./run.sh --resolution="$RESOLUTION" > "$log_file" 2>&1 \
  || run_status=$?
[[ -f "$SKETCH_NAME/crash_log.txt" ]] && cp "$SKETCH_NAME/crash_log.txt" "$OUT_ROOT/crash_log.txt"
rm -f "$SKETCH_NAME/.devsong"

finished=1
if ! grep -q "^\[SOAK\] done" "$log_file"; then
  echo "[soak] the run did not finish (exit $run_status) - see $log_file"
  grep -m5 -E "Exception|Error" "$log_file" | sed 's/^/[soak]   /' || true
  finished=0
fi
[[ -s "$csv_file" ]] || { echo "[soak] no samples written"; exit "$EXIT_RUN_FAILED"; }

report_status=0
# shellcheck disable=SC2086  # SOAK_REPORT_ARGS is a list of arguments on purpose
python3 scripts/test/soak-report.py "$csv_file" --log "$log_file" ${SOAK_REPORT_ARGS:-} \
  | tee "$OUT_ROOT/report.txt" || report_status=$?
echo "[soak] CSV, log and report in $OUT_ROOT"
(( finished == 1 )) || exit "$EXIT_RUN_FAILED"
exit "$report_status"
