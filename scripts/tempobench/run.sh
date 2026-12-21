#!/usr/bin/env bash
# scripts/tempobench/run.sh - measure how fast and how reliably BeatClock LOCKS
# onto the tempo, on the beat bench songs and on synthetic DJ transitions.
#
#   scripts/tempobench/run.sh mixes             build the transition test mixes (once)
#   scripts/tempobench/run.sh songs  [name]     replay every bench excerpt, then score
#   scripts/tempobench/run.sh mixes-run [name]  replay the transition mixes, then score
#   scripts/tempobench/run.sh pulse             the synthetic 120 BPM idle pulse, two ways
#   scripts/tempobench/run.sh score <name>      score again without replaying
# Tuning: JAVA_OPTIONS="-Dbeat.tempoSwitchChecks=2" sets any non-final BeatClock field.
#
# Uses the host JDK and the Minim jars from the sketchbook (no Docker, no
# window). Compiles the exact sketch file Music_Visualizer_CK/src/core/BeatClock.pde.
# Data stays local and gitignored: .beatbench/audio + .beatbench/ref (from
# scripts/beatbench), output in .beatbench/tempo/<name>/, mixes in
# .beatbench/transitions/. Songs are only ever named by index number.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA_DIR="${BEATBENCH_DATA:-$REPO_ROOT/.beatbench}"
BENCH_DIR="$REPO_ROOT/scripts/tempobench"
MINIM_DIR="${MINIM_LIBRARY:-$HOME/sketchbook/libraries/minim/library}"
CLASSES="$DATA_DIR/tempo/.classes"

compile() {
  local jars
  jars=$(ls "$MINIM_DIR"/*.jar | tr '\n' ':')
  mkdir -p "$CLASSES"
  # The sketch file is plain Java by design: compile it as-is.
  cp "$REPO_ROOT/Music_Visualizer_CK/src/core/BeatClock.pde" "$CLASSES/BeatClock.java"
  javac -nowarn -d "$CLASSES" -cp "$jars" "$BENCH_DIR/TempoBench.java" "$CLASSES/BeatClock.java"
  CLASSPATH_ALL="$jars:$CLASSES"
}

case "${1:-help}" in
  mixes)
    python3 "$BENCH_DIR/transitions.py" "$DATA_DIR"
    ;;
  songs)
    name="${2:-songs}"; compile
    rm -rf "$DATA_DIR/tempo/$name"
    java ${JAVA_OPTIONS:-} -cp "$CLASSPATH_ALL" TempoBench "$DATA_DIR/tempo/$name" "$DATA_DIR"/audio/*.wav
    python3 "$BENCH_DIR/score.py" "$DATA_DIR" "$name" songs
    ;;
  mixes-run)
    name="${2:-mixes}"; compile
    rm -rf "$DATA_DIR/tempo/$name"
    java ${JAVA_OPTIONS:-} -cp "$CLASSPATH_ALL" TempoBench "$DATA_DIR/tempo/$name" "$DATA_DIR"/transitions/*.wav
    python3 "$BENCH_DIR/score.py" "$DATA_DIR" "$name" mixes
    ;;
  pulse)
    compile
    java -cp "$CLASSPATH_ALL" TempoBench "$DATA_DIR/tempo/pulse" --pulse per-tick
    java -cp "$CLASSPATH_ALL" TempoBench "$DATA_DIR/tempo/pulse" --pulse aligned
    ;;
  score)
    python3 "$BENCH_DIR/score.py" "$DATA_DIR" "${2:?name}" "${3:-songs}"
    ;;
  *)
    sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    ;;
esac
