#!/usr/bin/env bash
# Build (if needed) and run the Rust proof of concept.
#   ./run.sh                 random song from ~/Music
#   ./run.sh song.mp3        that song (or a folder of songs)
#   ./run.sh live            react to what this computer plays (Spotify, YouTube...)
#   ./run.sh -- --help       every option
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release
bin=./target/release/music-visualizer-rs
if [[ "${1:-}" == "live" ]]; then
  shift
  # Same trick as the Java run.sh: capture the speakers' monitor, never
  # change the system's default input.
  sink="$(timeout 2 pactl get-default-sink 2>/dev/null || true)"
  if [[ -n "$sink" ]]; then
    export PULSE_SOURCE="${sink}.monitor"
    echo "[run.sh] Live: listening to ${PULSE_SOURCE}"
  else
    echo "[run.sh] Live: no pactl answer, using the default input device"
  fi
  exec "$bin" --live "$@"
fi
[[ "${1:-}" == "--" ]] && shift
exec "$bin" "$@"
