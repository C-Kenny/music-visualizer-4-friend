#!/usr/bin/env bash
# scripts/beatbench/run.sh - measure how well beat detection finds the beat.
#
#   scripts/beatbench/run.sh build     build the analysis image (once)
#   scripts/beatbench/run.sh prepare   cut excerpts + reference beats from .beatbench/songs.tsv
#   scripts/beatbench/run.sh minim     run the current detector (Minim BeatDetect)
#   scripts/beatbench/run.sh score <detector>   report F / F-any per song and genre
#
# Local only: all data and settings live in .beatbench/ (gitignored). Nothing
# about the test songs or where they are belongs in git:
#   .beatbench/local.env   BEATBENCH_LIBRARY=<folder holding the test songs>
#   .beatbench/songs.tsv   "label<TAB>/absolute/path" lines, paths inside that folder
# The folder is mounted read-only at /library. Nothing is installed on the host.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA_DIR="$REPO_ROOT/.beatbench"
BENCH_IMAGE="music-visualizer-beatbench:1"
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
    ;;
  prepare)
    [[ -n "$LIBRARY_DIR" ]] || { echo "set BEATBENCH_LIBRARY in .beatbench/local.env first" >&2; exit 1; }
    bench python /bench/prepare.py
    ;;
  minim)
    mkdir -p "$DATA_DIR/det/minim"
    # Runs as root (the image keeps Minim under /root), then hands the output back.
    docker run --rm -e HOST_IDS="$(id -u):$(id -g)" \
      -v "$DATA_DIR:/data" -v "$REPO_ROOT/scripts/beatbench:/bench:ro" \
      --entrypoint bash "$TOOLCHAIN_IMAGE" -c '
        set -e
        JDK=/opt/processing/lib/app/resources/jdk/bin
        LIBS=$(ls /root/sketchbook/libraries/minim/library/*.jar 2>/dev/null | tr "\n" ":")
        [ -n "$LIBS" ] || LIBS=$(ls /opt/sketchbook/libraries/minim/library/*.jar | tr "\n" ":")
        mkdir -p /tmp/classes
        $JDK/javac -d /tmp/classes -cp "$LIBS" /bench/MinimBench.java
        $JDK/java -cp "$LIBS:/tmp/classes" MinimBench /data/audio /data/det/minim
        chown -R "$HOST_IDS" /data/det'
    ;;
  score)
    bench python /bench/score.py "${2:?detector name, e.g. minim}"
    ;;
  *)
    sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    ;;
esac
