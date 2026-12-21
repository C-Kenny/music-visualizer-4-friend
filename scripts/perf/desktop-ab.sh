#!/usr/bin/env bash
# desktop-ab.sh - one timed desktop run of this checkout, recording
# FrameMetrics, draw-thread scheduling and (optionally) JFR, while it plays
# the way a person would: several scenes, keyboard presses, controller input,
# song file or live audio. Opens a REAL WINDOW (with sound) on the user's
# screen: only with the user's OK and the desktop claimed (AGENTS.md).
#
# Usage:
#   scripts/perf/desktop-ab.sh LABEL SECONDS window|fullscreen auto|30..240 [--jfr]
#
# Options (environment):
#   AUDIO=file      (default) the song in Music_Visualizer_CK/.devsong, played by the visualizer
#   AUDIO=live      ./run.sh live; cvlc plays .devsong as an MPRIS app (like
#                   Spotify), so live mode follows it through NowPlaying + PipeWire
#   STEP=8          press '>' (next scene, real keyboard event) every 8 s: tours scenes
#   KEYS=1          in each scene also press '`' twice (code overlay on/off): a
#                   keyboard UI path that never changes the scene. Tab (scene
#                   switcher) is NOT used per scene: while it is open, '>' moves
#                   its cursor and the tour gets stuck; it is opened and closed
#                   once at the end instead.
#   SECONDS=tour    (the 2nd argument) run long enough to visit every scene in
#                   the rotation once at STEP seconds each (count from
#                   documentation/scene_list.md)
#   DEMO=1          MV_DEMO_MODE=1: synthetic controller sticks/buttons on the
#                   beat in every scene (DemoInputDriver.pde)
#   TOGGLE_AT=20    press Alt+Enter at 20 s (F11 is often taken by KDE)
#   LOAD=x11perf    run x11perf beside it from 8 s (GPU/X server contention)
#   LOAD=pollers    from outside the JVM, every 2 s run the same busctl/pactl
#                   queries live mode's NowPlaying and PlayerAudioCapture make
#                   (is the cost in the system, not in the visualizer?)
#
# Examples (#42):
#   STEP=6 DEMO=1 KEYS=1 scripts/perf/desktop-ab.sh tour-file tour fullscreen auto
#   AUDIO=live STEP=6 DEMO=1 KEYS=1 scripts/perf/desktop-ab.sh tour-live tour fullscreen auto
#   python3 scripts/perf/session_compare.py --last 2
#   python3 scripts/frame_report.py   # per scene
#
# auto = no display.properties: frameRate(999), vsync alone paces draw().
# A number writes display.properties fps=N (see DisplaySettings.pde).
# The first scene comes from Music_Visualizer_CK/.devscene.
# Restores .display and display.properties afterwards. Output:
#   profiles/<LABEL>-<time>/{sched.csv,run.log,events.log} (+ profiles/run-*.jfr)
#   and the usual Music_Visualizer_CK/metrics/.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."
label=$1 secs=$2 mode=$3 target=$4 jfr=${5:-}
if [[ $secs == tour ]]; then
  scenes=$(grep -oE 'picks [0-9]+ of' documentation/scene_list.md | grep -oE '[0-9]+' | head -1)
  secs=$(( ${scenes:-41} * ${STEP:-6} + 8 ))
  echo "[desktop-ab] tour: ${scenes:-41} scenes x ${STEP:-6}s = ${secs}s"
fi
data=Music_Visualizer_CK
out=profiles/$label-$(date +%H%M%S)
mkdir -p "$out"
events=$out/events.log
note() { echo "$(date +%s.%N) $*" >> "$events"; }

backup() { [[ -f $data/$1 ]] && cp -p "$data/$1" "$out/$1.bak" || true; }
pids=()
cleanup() {
  for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done
  for f in .display display.properties; do
    if [[ -f $out/$f.bak ]]; then mv "$out/$f.bak" "$data/$f"; else rm -f "$data/$f"; fi
  done
}
backup .display; backup display.properties
trap cleanup EXIT

display=$(grep -s '^display=' "$data/.display" || echo display=0)
printf '%s\nfullscreen=%s\n' "$display" "$([[ $mode == fullscreen ]] && echo 1 || echo 0)" > "$data/.display"
if [[ $target == auto ]]; then rm -f "$data/display.properties"
else printf 'profile=auto\nfps=%s\n' "$target" > "$data/display.properties"; fi

[[ $jfr == --jfr ]] && export MV_JFR=1   # run.sh writes profiles/run-<time>.jfr
[[ ${DEMO:-} == 1 ]] && export MV_DEMO_MODE=1
export MV_AGENT=${MV_AGENT:-perf-ab}
audio=${AUDIO:-file}
song=$(cat "$data/.devsong" 2>/dev/null || true)
run_args=()
if [[ $audio == live ]]; then
  [[ -f $song ]] || { echo "[desktop-ab] AUDIO=live needs a song in $data/.devsong"; exit 1; }
  cvlc --quiet --no-video --loop --control dbus "$song" >/dev/null 2>&1 &
  pids+=($!); note "cvlc playing $song"
  sleep 2
  run_args=(live)
fi
echo "[desktop-ab] $label: $mode, target $target, ${secs}s, audio $audio, step ${STEP:-off}, keys ${KEYS:-0}, demo ${DEMO:-0}, load ${LOAD:-none} -> $out"
setsid ./run.sh "${run_args[@]}" > "$out/run.log" 2>&1 &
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
note "jvm $java"

win=""
window() {
  [[ -n $win ]] && return 0
  win=$(xdotool search --pid "$java" 2>/dev/null | tail -1 || true)
  [[ -z $win ]] && win=$(xdotool search --name 'Music Visualizer' 2>/dev/null | tail -1 || true)
  [[ -n $win ]]
}
press() {   # press KEY: a real key event to the visualizer window
  window || { note "no window for $1"; return 0; }
  xdotool windowactivate --sync "$win" key --window "$win" "$1" 2>/dev/null || xdotool key "$1" 2>/dev/null || true
  note "key $1"
}

if [[ ${LOAD:-} == x11perf ]]; then
  ( sleep 8; timeout $(( secs - 8 )) x11perf -repeat 1000 -time 1 -rect10 -copywinwin500 -putimage500 >/dev/null 2>&1 ) &
  pids+=($!); note "load x11perf from 8s"
fi

if [[ ${LOAD:-} == pollers ]]; then
  ( while true; do
      busctl --user list --no-legend >/dev/null 2>&1
      LC_ALL=C.UTF-8 pactl -f json list sink-inputs >/dev/null 2>&1
      sleep 2
    done ) &
  pids+=($!); note "load pollers every 2s"
fi

start=$(date +%s)
toggled=0
step=${STEP:-0}
next_step=$(( step > 0 ? step : secs + 1 ))
# Give the startup screen and warm-up time before acting.
sleep 3
while (( $(date +%s) - start < secs )); do
  now=$(( $(date +%s) - start ))
  kill -0 "$java" 2>/dev/null || { echo "[desktop-ab] the visualizer exited early, see $out/run.log"; break; }
  if [[ -n ${TOGGLE_AT:-} ]] && (( !toggled && now >= TOGGLE_AT )); then
    press alt+Return; toggled=1
  fi
  if (( now >= next_step )); then
    press greater
    next_step=$(( next_step + step ))
    if [[ ${KEYS:-} == 1 ]]; then
      sleep 2; press grave; sleep 1; press grave
    fi
  fi
  sleep 1
done
if [[ ${KEYS:-} == 1 ]] && kill -0 "$java" 2>/dev/null; then
  press Tab; sleep 2; press Tab; sleep 1   # scene switcher overlay once, at the end
fi
kill -TERM "$java" 2>/dev/null || true          # shutdown hook flushes metrics
for _ in $(seq 20); do kill -0 "$java" 2>/dev/null || break; sleep 0.5; done
kill -- -$runner 2>/dev/null || true
wait "$sampler" 2>/dev/null || true
echo "[desktop-ab] done: $out ($(grep -c ' key ' "$events" 2>/dev/null || echo 0) key presses)"
grep -h 'Exception\|GUARD\|\[GL\]\|Window change failed' "$out/run.log" | head -5 || true
python3 scripts/perf/session_compare.py --last 1
