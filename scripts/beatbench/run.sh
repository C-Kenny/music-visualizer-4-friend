#!/usr/bin/env bash
# scripts/beatbench/run.sh - measure how well beat detection finds the beat.
#
#   scripts/beatbench/run.sh build     build the analysis images (once)
#   scripts/beatbench/run.sh prepare   cut excerpts (+ quick librosa beats) from .beatbench/songs.tsv
#   scripts/beatbench/run.sh reference answer key from Beat This! (run after prepare)
#   scripts/beatbench/run.sh stems [ids]  split excerpts into instrument stems (Demucs) in .beatbench/stems/
#   scripts/beatbench/run.sh minim     run the old detector (Minim BeatDetect)
#   scripts/beatbench/run.sh clock [name] [-Dbeat.x=..]   run BeatClock.pde (default name: clock)
#   scripts/beatbench/run.sh score <detector>   report F / F-any per song and genre
#
# Local only: all data and settings live in .beatbench/ (gitignored). Nothing
# about the test songs or where they are belongs in git:
#   .beatbench/local.env   BEATBENCH_LIBRARY=<folder holding the test songs>
#   .beatbench/songs.tsv   "label<TAB>/absolute/path" lines, paths inside that folder
# The folder is mounted read-only at /library. Nothing is installed on the host.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# BEATBENCH_DATA: use another checkout's data (e.g. from a git worktree).
DATA_DIR="${BEATBENCH_DATA:-$REPO_ROOT/.beatbench}"
BENCH_IMAGE="music-visualizer-beatbench:1"
REFERENCE_IMAGE="music-visualizer-beatbench-reference:1"
STEMS_IMAGE="music-visualizer-beatbench-stems:1"
TOOLCHAIN_IMAGE="${MV_DOCKER_IMAGE:-music-visualizer-toolchain:4.5.2}"
# The song folder comes only from the local, gitignored settings file.
[[ -f "$DATA_DIR/local.env" ]] && source "$DATA_DIR/local.env"
LIBRARY_DIR="${BEATBENCH_LIBRARY:-}"
USER_FLAGS=(--user "$(id -u):$(id -g)")

bench() {
  local library_mount=()
  [[ -n "$LIBRARY_DIR" ]] && library_mount=(-v "$LIBRARY_DIR:/library:ro" -e LIBRARY_HOST_PREFIX="$LIBRARY_DIR")
  docker run --rm "${USER_FLAGS[@]}" -e HOME=/tmp -e NUMBA_CACHE_DIR=/tmp \
    -v "$DATA_DIR:/data" "${library_mount[@]}" -v "$REPO_ROOT/scripts/beatbench:/bench:ro" \
    "$BENCH_IMAGE" "$@"
}

case "${1:-help}" in
  build)
    docker build -t "$BENCH_IMAGE" "$REPO_ROOT/scripts/beatbench"
    docker build -t "$REFERENCE_IMAGE" -f "$REPO_ROOT/scripts/beatbench/Dockerfile.reference" "$REPO_ROOT/scripts/beatbench"
    docker build -t "$STEMS_IMAGE" -f "$REPO_ROOT/scripts/beatbench/Dockerfile.stems" "$REPO_ROOT/scripts/beatbench"
    ;;
  stems)
    # CPU only and slow (about a minute per excerpt); already split ones are skipped.
    shift
    # Root inside (the model weights live under /root), then hand files back.
    docker run --rm -v "$DATA_DIR:/data" -v "$REPO_ROOT/scripts/beatbench:/bench:ro" "$STEMS_IMAGE" \
      sh -c "python /bench/stems.py $* ; chown -R $(id -u):$(id -g) /data/stems"
    ;;
  reference)
    # Root inside (the model weights live under /root), then hand files back.
    docker run --rm -v "$DATA_DIR:/data" -v "$REPO_ROOT/scripts/beatbench:/bench:ro" "$REFERENCE_IMAGE" \
      sh -c "python /bench/reference.py && chown -R $(id -u):$(id -g) /data"
    ;;
  prepare)
    [[ -n "$LIBRARY_DIR" ]] || { echo "set BEATBENCH_LIBRARY in .beatbench/local.env first" >&2; exit 1; }
    bench python /bench/prepare.py
    ;;
  minim|clock)
    detector="$1"; name="${2:-$1}"; shift $(( $# >= 2 ? 2 : 1 )); java_options="$*"
    mkdir -p "$DATA_DIR/det/$name"
    # Runs as root (the image keeps Minim under /root), then hands the output back.
    docker run --rm -e HOST_IDS="$(id -u):$(id -g)" \
      -e DETECTOR="$detector" -e NAME="$name" -e JAVA_OPTIONS="$java_options" \
      -v "$DATA_DIR:/data" -v "$REPO_ROOT/scripts/beatbench:/bench:ro" \
      -v "$REPO_ROOT/Music_Visualizer_CK/src/core/BeatClock.pde:/sketch/BeatClock.pde:ro" \
      --entrypoint bash "$TOOLCHAIN_IMAGE" -c '
        set -e
        JDK=/opt/processing/lib/app/resources/jdk/bin
        LIBS=$(ls /root/sketchbook/libraries/minim/library/*.jar 2>/dev/null | tr "\n" ":")
        [ -n "$LIBS" ] || LIBS=$(ls /opt/sketchbook/libraries/minim/library/*.jar | tr "\n" ":")
        mkdir -p /tmp/classes
        # The sketch file is plain Java by design: compile it as-is.
        cp /sketch/BeatClock.pde /tmp/BeatClock.java
        $JDK/javac -d /tmp/classes -cp "$LIBS" /bench/MinimBench.java /tmp/BeatClock.java
        $JDK/java $JAVA_OPTIONS -cp "$LIBS:/tmp/classes" MinimBench /data/audio "/data/det/$NAME" "$DETECTOR"
        chown -R "$HOST_IDS" /data/det'
    ;;
  score)
    bench python /bench/score.py "${2:?detector name, e.g. minim}"
    ;;
  *)
    sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    ;;
esac
