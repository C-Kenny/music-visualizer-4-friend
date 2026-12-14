#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"  # repo root (this file lives in scripts/dev/)
SKETCH_DIR="$SCRIPT_DIR/Music_Visualizer_CK"
PID=""

start() {
  touch "$SKETCH_DIR/.devmode" "$SCRIPT_DIR/.devmode" "$HOME/.devmode"
  # Launch through run.sh: it flattens src/ into .build/ first (Processing
  # only compiles .pde files that sit directly in the sketch folder).
  # setsid gives it its own process group so stop() can kill it
  # safely without affecting this script or inotifywait
  ( cd "$SCRIPT_DIR" && exec setsid ./run.sh ) &
  PID=$!
  echo "Started (PID $PID)"
}

stop() {
  if [ -n "$PID" ]; then
    # Kill the entire process group spawned by setsid (launcher + JVM)
    PGID=$(ps -o pgid= "$PID" 2>/dev/null | tr -d ' ')
    [ -n "$PGID" ] && kill -KILL -- -"$PGID" 2>/dev/null || true
    kill -KILL "$PID" 2>/dev/null || true
  fi
  # Fallback: only this checkout's sketch (other Processing windows survive)
  pkill -KILL -f "sketch-path=$SCRIPT_DIR/\.build/Music_Visualizer_CK" 2>/dev/null || true
  # Give the JVM time to fully release the audio device
  sleep 0.8
  PID=""
}

cleanup() {
  stop
  rm -f "$SKETCH_DIR/.devmode" "$SCRIPT_DIR/.devmode" "$HOME/.devmode"
  echo "Dev mode flag removed"
}

trap cleanup EXIT

echo "Watching $SKETCH_DIR for changes..."
stop   # kill any pre-existing instance before we start our own
start

inotifywait -m -e close_write,moved_to,create -r "$SKETCH_DIR" --include '.*\.pde' -q |
while read -r dir events file; do
  [[ "$file" == *.tmp* ]] && continue
  echo "Change detected: $file - restarting..."
  stop
  start
done
