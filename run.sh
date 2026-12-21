#!/usr/bin/env bash
# run.sh - Stages a flattened build for Processing and runs it.
set -euo pipefail

# --help / -h anywhere: print the shared usage text (also shipped in the
# app's data/, printed by the installed music-visualizer --help) and stop.
for arg in "$@"; do
  if [[ "$arg" == "--help" || "$arg" == "-h" ]]; then
    cat "$(dirname "${BASH_SOURCE[0]}")/Music_Visualizer_CK/data/usage.txt"
    exit 0
  fi
done

# Who owns this run, so anyone can see it with scripts/dev/procs.py (AGENTS.md,
# "Processes"). Agents set MV_AGENT to their board name; unset = the user.
export MV_AGENT="${MV_AGENT:-user}"

# Per-machine performance settings (config/performance.env, see the .example).
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/performance-env.sh"
load_performance_env
source "$(dirname "${BASH_SOURCE[0]}")/scripts/lib/python-env.sh" || exit 1
HAVE_PROCS=0
command -v python3 >/dev/null 2>&1 && [[ -f scripts/dev/procs.py ]] && HAVE_PROCS=1
# Only one desktop visualizer at a time (audio device, controller). Never
# replace someone else's without saying so: this stops with the owner's name.
if (( HAVE_PROCS )); then
  python3 scripts/dev/procs.py claim-desktop || exit 1
fi

# The registry handles replacement before we register this launch.
(( HAVE_PROCS )) && python3 scripts/dev/procs.py register --pid $$ --kind desktop || true

source "$(dirname "${BASH_SOURCE[0]}")/scripts/dev/processing.sh"   # run_processing: picks Processing (documentation/architecture/06_local_toolchain.md)

# ── Stage Build ───────────────────────────────────────────────────────────────
# Processing requires the folder name to match the main .pde filename.
# We create a temporary build root to house the correctly-named sketch folder.
BUILD_ROOT=".build"
SKETCH_NAME="Music_Visualizer_CK"
BUILD_DIR="$BUILD_ROOT/$SKETCH_NAME"

rm -rf "$BUILD_ROOT"
mkdir -p "$BUILD_DIR"

# Copy all .pde files into the flat build directory (Processing needs them in one folder)
bash scripts/build/flatten-sketch.sh Music_Visualizer_CK "$BUILD_DIR" || exit 1

# Symlink resources and libraries from the original repo
# We use absolute paths or relative paths from the BUILD_DIR to the original repo
ORIGIN_DIR="$(pwd)/Music_Visualizer_CK"
ln -s "$ORIGIN_DIR/data" "$BUILD_DIR/data"
ln -s "$ORIGIN_DIR/libraries" "$BUILD_DIR/libraries"
[ -d "$ORIGIN_DIR/code" ] && ln -s "$ORIGIN_DIR/code" "$BUILD_DIR/code"

# Also symlink media so skyboxes can load from ../../media/skyboxes
ln -s "$(pwd)/media" "$BUILD_DIR/../media"

# ── Runner Logic ──────────────────────────────────────────────────────────────
# Create devmode flag
touch "$BUILD_DIR/.devmode"

# Link .devsong if it exists
if [[ -f "Music_Visualizer_CK/.devsong" ]]; then
  ln -s "$ORIGIN_DIR/.devsong" "$BUILD_DIR/.devsong"
fi

# Link .devscene if it exists
if [[ -f "Music_Visualizer_CK/.devscene" ]]; then
  ln -s "$ORIGIN_DIR/.devscene" "$BUILD_DIR/.devscene"
fi

# Link .devvolume if it exists (local-dev listening volume override)
if [[ -f "Music_Visualizer_CK/.devvolume" ]]; then
  ln -s "$ORIGIN_DIR/.devvolume" "$BUILD_DIR/.devvolume"
fi

# Link .smoketest if it exists
if [[ -f "Music_Visualizer_CK/.smoketest" ]]; then
  ln -s "$ORIGIN_DIR/.smoketest" "$BUILD_DIR/.smoketest"
fi

# Link .devdemo if it exists (synthetic controller for capture.sh).
# Env-var path (MV_DEMO_MODE=1) doesn't survive snap confinement, so the
# capture script touches a flag file instead.
if [[ -f "Music_Visualizer_CK/.devdemo" ]]; then
  ln -s "$ORIGIN_DIR/.devdemo" "$BUILD_DIR/.devdemo"
fi

# Persist runtime state across runs (.build is wiped each launch). UserPaths.pde
# routes featureflags.json / pins.json / bans.json / .devadmintoken / crash_log
# / prefs through userDataPath() - point it at the source dir in dev mode so
# state lives with the project and `git status` still surfaces drift.
export MV_USER_DATA_DIR="$ORIGIN_DIR"
touch "$ORIGIN_DIR/featureflags.json"
# FeatureFlagServer generates its own token on first use.

# `./run.sh device` => start in DEVICE input mode, skip file picker
# `./run.sh live`   => DEVICE mode listening to whatever this computer plays
#                      (Spotify, YouTube, ...): the default output's monitor.
#                      PULSE_SOURCE is per process, so the system's default
#                      input (your mic) is not changed.
if [[ "${1:-}" == "device" ]]; then
  export MV_AUDIO_MODE=DEVICE
  shift
  echo "[run.sh] Starting in DEVICE audio mode (env MV_AUDIO_MODE=DEVICE)"
elif [[ "${1:-}" == "live" ]]; then
  export MV_AUDIO_MODE=DEVICE MV_LISTEN_TO=speakers
  shift
  speaker_monitor="$(timeout 2 pactl get-default-sink 2>/dev/null)"
  if [[ -n "$speaker_monitor" ]]; then
    export PULSE_SOURCE="${speaker_monitor}.monitor"
    echo "[run.sh] Live: listening to what this computer plays ($PULSE_SOURCE)"
  else
    echo "[run.sh] Live: no pactl answer - the sketch will route to the speaker monitor itself"
  fi
fi

# How Java starts child processes: the JDK default (posix_spawn), or plain
# fork() only when the Processing in use has a broken jspawnhelper (the 4.5.8
# snap shipped it without its execute bit: every subprocess failed, OpenGL
# first). FORK on a working JDK made live mode judder (issue #42): see
# process_launch_options in scripts/dev/processing.sh.
launch_option="$(process_launch_options)"
[[ -n "$launch_option" ]] && echo "[run.sh] jspawnhelper not usable: child processes use fork() (slower, see issue #42)"
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} $launch_option"

# MV_JFR=1 ./run.sh  records a Java Flight Recorder profile of this run (CPU hot
# methods, garbage collection pauses, memory) into profiles/. Open the .jfr in JDK
# Mission Control. Off by default. See documentation/performance_profiling.md.
# JDK_JAVA_OPTIONS, NOT JAVA_TOOL_OPTIONS: the tool variable also reaches the
# Processing CLI's own trimmed Java, which has no recorder and refuses to start
# ("Module jdk.jfr not found"). JDK_JAVA_OPTIONS is read only by the `java`
# command, which is what starts the sketch, and the sketch's JDK has the recorder.
if [[ -n "${MV_JFR:-}" ]]; then
  mkdir -p "$(pwd)/profiles"
  JFR_FILE="$(pwd)/profiles/run-$(date +%Y%m%d-%H%M%S).jfr"
  export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:StartFlightRecording=filename=$JFR_FILE,settings=profile,dumponexit=true"
  echo "[run.sh] Java Flight Recorder on: $JFR_FILE (written when the sketch quits)"
fi

# Tell the app which branch / tag / worktree it was started from, so the window
# title says which copy is which (BuildInfo.pde). Only
# run.sh sets this; installed builds and show.sh never show it.
if git rev-parse --git-dir >/dev/null 2>&1; then
  git_branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
  git_version="$(git describe --tags --always --dirty 2>/dev/null || echo '?')"
  git_top="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
  git_info="$git_branch | $git_version"
  [[ "$git_top" == */.worktrees/* || "$git_top" == */worktrees/* ]] && git_info="$git_info | worktree: $(basename "$git_top")"
  export MV_GIT_INFO="$git_info"
  echo "[run.sh] $MV_GIT_INFO"
fi

# A JVM crash writes hs_err_pid<n>.log into the current folder (the repo root)
# by default; keep it beside crash_log.txt in the sketch folder instead.
export JDK_JAVA_OPTIONS="${JDK_JAVA_OPTIONS:-} -XX:ErrorFile=$ORIGIN_DIR/hs_err_pid%p.log"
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

# Run using processing cli. --run must come last: everything after it goes to the
# sketch as its own arguments (e.g. --resolution=WxH), not to Java. The CLI has no
# option for JVM flags; to pass one (e.g. a heap cap), export JDK_JAVA_OPTIONS.
echo "[run.sh] Processing: $(processing_source)"
run_processing --sketch="$BUILD_DIR" --force --run "$@"
