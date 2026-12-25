#!/usr/bin/env bash
# show.sh - launch the visualizer for a live show, and keep it up.
#
#   ./show.sh              build if the code changed, then run with the startup audio dialog
#   ./show.sh device       same, then run on live audio input (no dialog)
#   ./show.sh live         live input listening to what this computer plays (Spotify etc.)
#   ./show.sh --no-build   reuse the last build, never build (fast relaunch at the venue)
#   ./show.sh --rebuild    always build, even when nothing changed
#
# With a display it shows a small "starting" window (kdialog, zenity or a
# toast; MV_PROGRESS=off hides it) until the visualizer is on screen, so a
# launch from the app menu never looks like nothing happened.
#
# "Changed" means anything the build reads (the sketch, data, libraries, the
# build scripts, BYO skyboxes, which Processing) differs from the last good
# build, committed or not: see scripts/lib/build-fingerprint.sh. When it
# cannot tell (not a git checkout, git error), it builds.
#
# Differences from ./run.sh, all of which matter on stage:
#   - Runs an exported standalone build. ./run.sh goes through Processing's
#     runner, which attaches a Java debugger; that debugger has crashed the
#     whole JVM on us before (the hs_err_pid*.log files).
#   - Supervises the process. If it crashes, hangs or runs out of memory it
#     is relaunched within about a second and resumes the same scene, audio
#     source and song position (see ShowSupervision.pde).
#   - Stops the desktop from blanking the screen or sleeping while it runs.
#
# Stop the show with q in the sketch window, or Ctrl+C in this terminal.
# Killing the java process any other way counts as a crash and it comes back.
#
# Touches nothing outside this repo: no system settings, services or audio
# routing are changed.
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/python-env.sh" || exit 1

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

# Per-machine performance settings (config/performance.env, see the .example).
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/performance-env.sh"
load_performance_env

SKETCH_NAME="Music_Visualizer_CK"
ORIGIN_DIR="$REPO_DIR/$SKETCH_NAME"
SHOW_ROOT="$REPO_DIR/.show"
STAGE_DIR="$SHOW_ROOT/stage/$SKETCH_NAME"
APP_DIR="$SHOW_ROOT/app/$SKETCH_NAME"
LOG_DIR="$SHOW_ROOT/logs"
LAUNCHER="$APP_DIR/$SKETCH_NAME"

# A crash this soon after launch counts as "rapid". The sketch stops
# restoring the last scene after two of these in a row, and we slow the
# relaunch loop down after three so a hard failure cannot spin the CPU.
RAPID_CRASH_SECONDS=30
RAPID_CRASHES_BEFORE_SLOWDOWN=3
RESTART_DELAY_SECONDS=1
SLOW_RESTART_DELAY_SECONDS=5

DO_BUILD=1
FORCE_BUILD=0
AUDIO_MODE=""
LISTEN_TO=""
SKETCH_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --no-build) DO_BUILD=0 ;;
    --rebuild)  FORCE_BUILD=1 ;;
    device)     AUDIO_MODE="DEVICE" ;;
    live)       AUDIO_MODE="DEVICE"; LISTEN_TO="speakers" ;;
    -h|--help)  sed -n '2,31p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)          SKETCH_ARGS+=("$arg") ;;
  esac
done

say() { echo "[show.sh] $*"; }

source "$(dirname "${BASH_SOURCE[0]}")/scripts/dev/processing.sh"   # run_processing: picks Processing (documentation/architecture/06_local_toolchain.md)
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/build-fingerprint.sh"   # build_fingerprint: skip unchanged rebuilds
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/launch-progress.sh"     # progress_*: the "starting" window
# shellcheck disable=SC2034  # read by launch-progress.sh
PROGRESS_ICON="$REPO_DIR/media/icon.png"
# The sketch creates this file once it shows anything (LaunchSignal.pde).
LAUNCH_READY_FILE="$SHOW_ROOT/launch-ready"
progress_watcher_pid=""
# fd 9 holds the one-show lock (below). Dialog processes must not inherit it,
# or a dialog left open would keep the next launch locked out: hence 9>&-.
stop_progress_window() {
  [[ -n "$progress_watcher_pid" ]] && kill "$progress_watcher_pid" 2>/dev/null
  progress_watcher_pid=""
  progress_close
}
trap stop_progress_window EXIT

# Written into the app folder after a good build: the inputs it was built from.
FINGERPRINT_FILE="$APP_DIR/build-fingerprint"

# Same staging as run.sh / release.yml: flatten the .pde tree and bundle the
# resources the exported app looks for under data/.
build_app() {
  say "building standalone app (about half a minute)..."
  rm -rf "$SHOW_ROOT/stage" "$SHOW_ROOT/app.new"
  mkdir -p "$STAGE_DIR"
  bash scripts/build/flatten-sketch.sh "$ORIGIN_DIR" "$STAGE_DIR" || return 1
  cp -rL "$ORIGIN_DIR/data" "$STAGE_DIR/data"
  ln -s "$ORIGIN_DIR/libraries" "$STAGE_DIR/libraries"
  [[ -d "$ORIGIN_DIR/code" ]] && ln -s "$ORIGIN_DIR/code" "$STAGE_DIR/code"
  [[ -d web/remote ]] && mkdir -p "$STAGE_DIR/data/web" && cp -r web/remote "$STAGE_DIR/data/web/remote"
  mkdir -p "$STAGE_DIR/data/media/skyboxes"
  [[ -f media/h3_emblem.jpg ]] && cp media/h3_emblem.jpg "$STAGE_DIR/data/media/h3_emblem.jpg"
  for skybox in media/skyboxes/*/; do
    [[ -f "$skybox/px.png" ]] && cp -r "$skybox" "$STAGE_DIR/data/media/skyboxes/"
  done

  local build_log="$LOG_DIR/build.log"
  if ! run_processing --sketch="$STAGE_DIR" --output="$SHOW_ROOT/app.new/$SKETCH_NAME" \
         --variant=linux-amd64 --force --export >"$build_log" 2>&1 \
     || [[ ! -x "$SHOW_ROOT/app.new/$SKETCH_NAME/$SKETCH_NAME" ]]; then
    say "BUILD FAILED - see $build_log"
    tail -n 20 "$build_log"
    return 1
  fi
  # Record the inputs as they were when the build started, so an edit made
  # during the build still triggers the next one.
  [[ -n "$build_inputs" ]] && echo "$build_inputs" >"$SHOW_ROOT/app.new/$SKETCH_NAME/build-fingerprint"
  # Swap in only after a good build, so a failed build never destroys the
  # last working one.
  rm -rf "$SHOW_ROOT/app"
  mv "$SHOW_ROOT/app.new" "$SHOW_ROOT/app"
  # The sketch loads a couple of images via ../media relative to itself.
  [[ -d media ]] && ln -sfn "$REPO_DIR/media" "$SHOW_ROOT/app/media"
  say "build ok"
}

mkdir -p "$LOG_DIR"

# One show at a time: two instances would fight over the audio device,
# the controller and the web ports.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$SHOW_ROOT/lock"
  if ! flock -n 9; then
    say "another show.sh is already running - not starting a second one."
    progress_error "Music Visualizer is already running or starting." 9>&-
    exit 1
  fi
fi

# Record this show as running and needed (scripts/dev/procs.py lists it as
# "YES - live show, never stop"; agents' procs.py stop refuses it).
export MV_AGENT="${MV_AGENT:-user}"
if command -v python3 >/dev/null 2>&1 && [[ -f "$REPO_DIR/scripts/dev/procs.py" ]]; then
  python3 "$REPO_DIR/scripts/dev/procs.py" register --pid $$ --kind show --purpose "live show" || true
fi

progress_open "Preparing..." 9>&-

# Skip the build only when sure nothing changed: a fingerprint was computed,
# matches the last good build, and that build's launcher is still there.
build_inputs=""
if [[ "$DO_BUILD" == 1 ]]; then
  build_inputs="$(build_fingerprint "$REPO_DIR" "processing: $(processing_source)")" || build_inputs=""
  if [[ "$FORCE_BUILD" == 0 && -n "$build_inputs" && -x "$LAUNCHER" && -f "$FINGERPRINT_FILE" \
        && "$(cat "$FINGERPRINT_FILE")" == "$build_inputs" ]]; then
    say "build up to date, skipping (--rebuild forces one)"
    DO_BUILD=0
  fi
fi

if [[ "$DO_BUILD" == 1 ]]; then
  progress_step "Building (about half a minute)..." 1
  if ! build_app; then
    if [[ -x "$LAUNCHER" ]]; then
      say "falling back to the previous build."
    else
      stop_progress_window
      progress_error "The build failed, so the visualizer cannot start. Details: $LOG_DIR/build.log" 9>&-
      exit 1
    fi
  fi
elif [[ ! -x "$LAUNCHER" ]]; then
  say "no previous build found at $LAUNCHER - run without --no-build first."
  stop_progress_window
  progress_error "No build found to start. Run ./show.sh without --no-build first." 9>&-
  exit 1
fi

# MV_SHOW_CMD lets the restart loop be tested without opening a window.
RUN_CMD=("${MV_SHOW_CMD:-$LAUNCHER}" ${SKETCH_ARGS[@]+"${SKETCH_ARGS[@]}"})
# Scoped to our process only, released automatically when it exits.
if command -v systemd-inhibit >/dev/null 2>&1; then
  RUN_CMD=(systemd-inhibit --what=idle:sleep --who=music-visualizer
           --why="live show running" "${RUN_CMD[@]}")
fi

# Same state location as run.sh, so the setlist, display choice, strobe
# setting and feature flags you rehearsed with are the ones the show uses.
export MV_USER_DATA_DIR="$ORIGIN_DIR"
export MV_SUPERVISED=1
rm -f "$LAUNCH_READY_FILE"
export MV_LAUNCH_READY_FILE="$LAUNCH_READY_FILE"
[[ -n "$AUDIO_MODE" ]] && export MV_AUDIO_MODE="$AUDIO_MODE"
# `live`: listen to what this computer plays (the default output's monitor).
# PULSE_SOURCE is per process: the system's default input is not changed.
if [[ "$LISTEN_TO" == "speakers" ]]; then
  export MV_LISTEN_TO=speakers
  speaker_monitor="$(timeout 2 pactl get-default-sink 2>/dev/null)"
  [[ -n "$speaker_monitor" ]] && export PULSE_SOURCE="${speaker_monitor}.monitor"
fi
# Out of memory: exit at once (so we relaunch) instead of limping along.
# JVM crash reports go to the log folder instead of littering the repo.
# Child processes: the JDK default unless the exported app's bundled Java has a
# broken jspawnhelper, then fork() (see run.sh and issue #42: FORK on a working
# JDK makes live mode judder every 2 s).
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -XX:+ExitOnOutOfMemoryError -XX:ErrorFile=$LOG_DIR/hs_err_%p.log $(process_launch_options "$APP_DIR/java")"

# A JVM crash dump goes to the show logs, not the folder show.sh was started from.
export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:ErrorFile=$LOG_DIR/hs_err_pid%p.log"
# Garbage collector: MV_GC=zgc (or shenandoah) swaps Java's default G1 for a
# low-pause collector. In headless tests G1 paused 10-22 ms (a 144 Hz frame is
# 6.9 ms, so a visible hitch) and ZGC about 0.2 ms, at the cost of a little
# more memory and background CPU. Default unchanged until it has been
# rehearsed on the venue laptop: check python3 scripts/frame_report.py after.
case "${MV_GC:-}" in
  zgc)        export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:+UseZGC" ;;
  shenandoah) export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:+UseShenandoahGC" ;;
  ""|g1)      ;;
  *)          echo "[gc] unknown MV_GC=${MV_GC} (use zgc, shenandoah or g1) - keeping the default" >&2 ;;
esac

# MV_JFR=1 ./show.sh  records a Java Flight Recorder profile of each launch into
# .show/logs/ (light "default" settings, about 1% overhead, so it is safe during a
# show). %t puts the start time in the name, so a relaunch never overwrites one.
if [[ -n "${MV_JFR:-}" ]]; then
  export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:StartFlightRecording=filename=$LOG_DIR/show-%t.jfr,settings=default,dumponexit=true"
  say "Java Flight Recorder on: $LOG_DIR/show-<time>.jfr"
fi

SHOW_LOG="$LOG_DIR/show-$(date +%Y%m%d-%H%M%S).log"
say "log: $SHOW_LOG"

stop_requested=0
trap 'stop_requested=1' INT TERM

# Keep the window up through the Java start until the sketch is on screen
# (or the timeout, or the first exit, below).
progress_step "Starting..." 2
if [[ -n "$progress_tool" ]]; then
  progress_close_when_ready "$LAUNCH_READY_FILE" 9>&- &
  progress_watcher_pid=$!
fi

rapid_crashes=0
restarts=0
resume=0
while true; do
  started_at=$(date +%s)
  echo "=== $(date '+%F %T') launch (restart #$restarts, resume=$resume, rapid=$rapid_crashes) ===" >>"$SHOW_LOG"
  MV_RESUME=$resume MV_RAPID_RESTARTS=$rapid_crashes "${RUN_CMD[@]}" 2>&1 | tee -a "$SHOW_LOG"
  exit_code=${PIPESTATUS[0]}
  ran_seconds=$(( $(date +%s) - started_at ))
  echo "=== $(date '+%F %T') exited code=$exit_code after ${ran_seconds}s ===" >>"$SHOW_LOG"
  stop_progress_window   # exited or crashed before it was ever on screen

  if [[ "$stop_requested" == 1 ]]; then
    say "stopped by operator."
    break
  fi
  if [[ "$exit_code" == 0 ]]; then
    say "visualizer quit normally."
    break
  fi

  if (( ran_seconds < RAPID_CRASH_SECONDS )); then
    rapid_crashes=$(( rapid_crashes + 1 ))
  else
    rapid_crashes=0
  fi
  delay=$RESTART_DELAY_SECONDS
  (( rapid_crashes >= RAPID_CRASHES_BEFORE_SLOWDOWN )) && delay=$SLOW_RESTART_DELAY_SECONDS
  restarts=$(( restarts + 1 ))
  resume=1
  say "visualizer died (exit $exit_code after ${ran_seconds}s) - relaunching in ${delay}s (restart #$restarts)"
  sleep "$delay"
  [[ "$stop_requested" == 1 ]] && { say "stopped by operator."; break; }
done
