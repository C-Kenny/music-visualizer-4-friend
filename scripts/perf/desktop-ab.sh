#!/usr/bin/env bash
# desktop-ab.sh - one timed desktop run of this checkout with a chosen draw
# target and window mode, recording FrameMetrics, draw-thread scheduling and
# (optionally) JFR. Opens a REAL WINDOW on the user's screen: only with the
# user's OK and the desktop claimed (AGENTS.md, "Processes").
#
# Usage:
#   scripts/perf/desktop-ab.sh LABEL SECONDS window|fullscreen auto|30..240 [--jfr]
# Example (issue #42, vsync-only pacing vs pacing at the display refresh):
#   scripts/perf/desktop-ab.sh auto-win  45 window     auto
#   scripts/perf/desktop-ab.sh fps144-fs 45 fullscreen 144
#   python3 scripts/perf/session_compare.py --last 4
# TOGGLE_AT=20 ... window ...  presses Alt+Enter 20 s in (needs xdotool; X11/Xwayland).
#
# auto = no display.properties: frameRate(999), vsync alone paces draw().
# A number writes display.properties fps=N (see DisplaySettings.pde).
# The scene/song come from Music_Visualizer_CK/.devscene and .devsong.
# Restores .display and display.properties afterwards. Output:
#   profiles/<LABEL>-<time>/{sched.csv,run.log} (+ profiles/run-*.jfr) and the usual metrics/.
set -euo pipefail
cd "$(dirname "$0")/../.."
label=$1 secs=$2 mode=$3 target=$4 jfr=${5:-}
data=Music_Visualizer_CK
out=profiles/$label-$(date +%H%M%S)
mkdir -p "$out"

backup() { [[ -f $data/$1 ]] && cp -p "$data/$1" "$out/$1.bak" || true; }
restore() {
  for f in .display display.properties; do
    if [[ -f $out/$f.bak ]]; then mv "$out/$f.bak" "$data/$f"; else rm -f "$data/$f"; fi
  done
}
backup .display; backup display.properties
trap restore EXIT

display=$(grep -s '^display=' "$data/.display" || echo display=0)
printf '%s\nfullscreen=%s\n' "$display" "$([[ $mode == fullscreen ]] && echo 1 || echo 0)" > "$data/.display"
if [[ $target == auto ]]; then rm -f "$data/display.properties"
else printf 'profile=auto\nfps=%s\n' "$target" > "$data/display.properties"; fi

[[ $jfr == --jfr ]] && export MV_JFR=1   # run.sh writes profiles/run-<time>.jfr
export MV_AGENT=${MV_AGENT:-perf-ab}
echo "[desktop-ab] $label: $mode, target $target, ${secs}s -> $out"
setsid ./run.sh > "$out/run.log" 2>&1 &
runner=$!

# The JVM is a grandchild of run.sh; wait for it to appear.
java=""
for _ in $(seq 120); do
  java=$(pgrep -n -f 'java.*Music_Visualizer_CK' || true)
  [[ -n $java ]] && break
  sleep 0.5
done
[[ -z $java ]] && { echo "[desktop-ab] JVM did not start, see $out/run.log"; kill -- -$runner 2>/dev/null || true; exit 1; }
python3 scripts/perf/sched_sample.py "$java" "$out/sched.csv" &
sampler=$!
if [[ -n ${TOGGLE_AT:-} ]]; then
  # Reproduce a mid-session fullscreen switch (Alt+Enter; F11 does not toggle, see #42 notes), like a user would.
  sleep "$TOGGLE_AT"
  win=$(xdotool search --pid "$java" 2>/dev/null | tail -1 || true)
  [[ -z $win ]] && win=$(xdotool search --name 'Music Visualizer' 2>/dev/null | tail -1 || true)
  if [[ -n $win ]]; then
    xdotool windowactivate --sync "$win" key --window "$win" alt+Return 2>/dev/null || xdotool key alt+Return || true
    echo "[desktop-ab] Alt+Enter sent at ${TOGGLE_AT}s (window $win)"; date +%s.%N > "$out/toggle"
  else echo "[desktop-ab] no window found for F11"; fi
  sleep $(( secs - TOGGLE_AT ))
else sleep "$secs"; fi
kill -TERM "$java" 2>/dev/null || true          # shutdown hook flushes metrics
for _ in $(seq 20); do kill -0 "$java" 2>/dev/null || break; sleep 0.5; done
kill -- -$runner 2>/dev/null || true
wait "$sampler" 2>/dev/null || true
echo "[desktop-ab] done: $out"
python3 scripts/perf/session_compare.py --last 1
python3 scripts/perf/session_compare.py --sched "$out/sched.csv" | tail -4
