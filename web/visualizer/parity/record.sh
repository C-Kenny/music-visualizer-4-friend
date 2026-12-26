#!/usr/bin/env bash
# record.sh - write down what the desktop scenes draw, for the browser's parity test.
#
#   web/visualizer/parity/record.sh [Scene,Scene...]     default: every scene in scenes.txt
#
# MV_TRACE_FULL=1000000 writes every call instead of a sample (large files, to hunt a difference).
#
# Headless, in the Docker toolchain (software GL, dummy sound). The scenes are split
# over MV_PARTS containers (default 2). Results: .docker-out/traces/<Scene>.{idle,played}.txt.gz
# and two pictures per scene. Needs .port/built, which scripts/port/port.sh makes.
set -euo pipefail
cd "$(dirname "$0")/../../.."
OUT="$PWD/.docker-out/traces"; PARTS="${MV_PARTS:-2}"
mkdir -p "$OUT"
if [[ -n "${1:-}" ]]; then IFS=, read -ra scenes <<< "$1"; else mapfile -t scenes < web/visualizer/parity/scenes.txt; fi
(( PARTS > ${#scenes[@]} )) && PARTS=${#scenes[@]}
pids=()
for (( part = 0; part < PARTS; part++ )); do
  mine=(); for (( i = part; i < ${#scenes[@]}; i += PARTS )); do mine+=("${scenes[i]}"); done
  scripts/docker.sh shell /src/web/visualizer/parity/in-docker.sh "$(IFS=,; echo "${mine[*]}")" "${MV_TRACE_FULL:-1500}" > "$OUT/part-$part.log" 2>&1 &
  pids+=($!)
done
status=0; for pid in "${pids[@]}"; do wait "$pid" || status=1; done
grep -h "^\[trace\]\|STOPPED\|error:" "$OUT"/part-*.log || true
exit $status
