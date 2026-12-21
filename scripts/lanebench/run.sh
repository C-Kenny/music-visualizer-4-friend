#!/usr/bin/env bash
# scripts/lanebench/run.sh - measure how well the instrument lanes
# (analyzer.kick / .bassLine / .vocals / .snare / .hats) follow the real
# instruments. Uses the beat bench excerpts and their Demucs stems.
#
#   scripts/lanebench/run.sh run [name] [ids...]   run InstrumentLanes.pde over every song (default name: current)
#   scripts/lanebench/run.sh score [name]          score a run, write .beatbench/lanes/report_<name>.txt
#   scripts/lanebench/run.sh all [name]            run + score
#   scripts/lanebench/run.sh compare <a> <b>       per-lane mean scores of two runs side by side
#
# Needs: .beatbench/audio/NN.wav and .beatbench/stems/NN/*.wav (scripts/beatbench/run.sh
# prepare + stems). Runs on the host (Java 17+, python3 with numpy and scipy).
# LANES_PDE=<file> benches another copy of the lane code (for trying changes);
# JAVA_OPTIONS="-D..." passes settings to it.
# All output stays in the gitignored .beatbench/lanes/. Song names never appear
# in any output, only index numbers.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA_DIR="${BEATBENCH_DATA:-$REPO_ROOT/.beatbench}"
BENCH_DIR="$REPO_ROOT/scripts/lanebench"
LANES_PDE="${LANES_PDE:-$REPO_ROOT/Music_Visualizer_CK/src/core/InstrumentLanes.pde}"
OUT_DIR="$DATA_DIR/lanes"

build() {
  BUILD_DIR="$OUT_DIR/build/$1"   # one per run name, so runs can go in parallel
  mkdir -p "$BUILD_DIR"
  if [[ ! -f "$BUILD_DIR/minim/library/minim.jar" ]]; then
    unzip -q -o "$REPO_ROOT/Music_Visualizer_CK/libraries/minim.zip" 'minim/library/*.jar' -d "$BUILD_DIR"
  fi
  python3 "$BENCH_DIR/pde_to_java.py" "$LANES_PDE" "$BUILD_DIR/LaneSketch.java"
  rm -rf "$BUILD_DIR/classes" && mkdir -p "$BUILD_DIR/classes"
  javac -nowarn -d "$BUILD_DIR/classes" -cp "$BUILD_DIR/minim/library/minim.jar" \
    "$BENCH_DIR/ProcessingShim.java" "$BENCH_DIR/LaneBench.java" "$BUILD_DIR/LaneSketch.java"
}

run_lanes() {
  local name="$1"; shift
  build "$name"
  mkdir -p "$OUT_DIR/run/$name"
  # shellcheck disable=SC2086  # JAVA_OPTIONS is a list of -D settings
  java ${JAVA_OPTIONS:-} -cp "$BUILD_DIR/minim/library/minim.jar:$BUILD_DIR/classes" LaneBench \
    "$DATA_DIR/audio" "$DATA_DIR/stems" "$OUT_DIR/run/$name" "$@"
}

case "${1:-help}" in
  run)   shift; name="${1:-current}"; shift || true; run_lanes "$name" "$@" ;;
  score) python3 "$BENCH_DIR/score.py" "$DATA_DIR" "${2:-current}" ;;
  all)   name="${2:-current}"; run_lanes "$name"; python3 "$BENCH_DIR/score.py" "$DATA_DIR" "$name" ;;
  compare) python3 "$BENCH_DIR/score.py" "$DATA_DIR" --compare "${2:?first run}" "${3:?second run}" ;;
  *)     sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
esac
