#!/usr/bin/env bash
# docker-entrypoint.sh - container side of scripts/docker.sh and docker-compose.yml.
#
# Layout inside the container:
#   /src   the developer's working tree, bind-mounted READ-ONLY
#   /work  throwaway copy of the sketch that run.sh builds and runs in
#   /out   bind-mounted output folder (host: .docker-out/) for results + logs
#
# The sketch never runs in /src: run.sh writes .build/, featureflags.json,
# metrics/ and other state next to the sketch, so it runs in /work and only the
# result files are copied to /out. Nothing else on the host is written.
#
# Modes (first argument, or $MV_MODE):
#   compile  headless Processing --build of the flattened sketch; exit 0 = compiles
#   export   Linux release build like CI (tar.gz + .deb) into /out; exit 0 = built
#   smoke    Xvfb + dummy audio sink, full smoke test; exit 0 only if result is PASS
#   speed    Xvfb + dummy audio sink, scripts/test/speed-test.sh <scenes>; exit 0 = all PASS
#   alloc    Xvfb + dummy audio sink, scripts/test/alloc-profile.sh <scenes>|all; exit 0 = all measured
#   soak     Xvfb + dummy audio sink, scripts/test/soak.sh (long run, leak check); exit 0 = PASS
#   capture  Xvfb + dummy audio sink, scripts/test/capture-scene.sh <scenes>; pictures into /out/capture
#   screenshot  like capture, test pulse only, no text, checked: scripts/test/screenshot.sh; /out/screenshots
#   vnc      Xvfb + x11vnc on :5900, runs the visualizer for viewing over VNC
#   host     uses the host X server ($DISPLAY + mounted socket), no Xvfb
#   desktop  scripts/docker.sh run: the host's screen, sound, GPU, controller,
#            media keys and music, running as the host user (see run_desktop)
set -euo pipefail

MODE="${1:-${MV_MODE:-vnc}}"
[[ $# -gt 0 ]] && shift
case "$MODE" in run|"") MODE=vnc ;; esac

SOURCE_DIR="${MV_SOURCE_DIR:-/src}"
WORK_DIR="${MV_WORK_DIR:-/work}"
OUT_DIR="${MV_OUT_DIR:-/out}"
SKETCH_NAME="Music_Visualizer_CK"
JDK_BIN="/opt/processing/lib/app/resources/jdk/bin"

# Seconds to wait for the virtual screen / sound server to come up.
STARTUP_WAIT_SECONDS=10
POLL_INTERVAL_SECONDS=0.5
# Whole smoke run limit. QUICK (CI style) takes a few minutes; the full run longer.
SMOKE_TIMEOUT_SECONDS="${SMOKE_TIMEOUT_SECONDS:-900}"
# Exit codes beyond 0/1, so callers can tell failure kinds apart.
EXIT_NO_RESULT=2
EXIT_TIMED_OUT=3
EXIT_BAD_SOURCE=4
EXIT_USAGE=64

log() { echo "[docker] $*"; }

# Files written into /out should belong to the host user, not root.
hand_output_to_host_user() {
  if [[ -d "$OUT_DIR" && -n "${HOST_UID:-}" && -n "${HOST_GID:-}" ]]; then
    chown -R "$HOST_UID:$HOST_GID" "$OUT_DIR" 2>/dev/null || true
  fi
}

# ── stage a throwaway copy of the sketch ─────────────────────────────────────
# Only what run.sh and the sketch need. Per-developer state (dev overrides,
# admin token, feature flags, metrics, old results) is left out so every
# container run starts from the same clean state as CI.
stage_work_tree() {
  if [[ ! -f "$SOURCE_DIR/$SKETCH_NAME/$SKETCH_NAME.pde" ]]; then
    echo "[docker] ERROR: no sketch at $SOURCE_DIR/$SKETCH_NAME - mount the repo root at $SOURCE_DIR" >&2
    exit "$EXIT_BAD_SOURCE"
  fi
  mkdir -p "$WORK_DIR"
  rsync -a --delete \
    --exclude='.dev*' --exclude='.display' --exclude='.resolution' \
    --exclude='.smoketest' --exclude='.smoketest_result' --exclude='.scene_prefs' \
    --exclude='featureflags.json' --exclude='bans.json' --exclude='pins.json' \
    --exclude='session_state.txt*' --exclude='metrics/' --exclude='skyboxes/' \
    --exclude='*.log' --exclude='crash_log.txt' \
    --exclude='/music_library.txt' --exclude='/music_folder.txt' --exclude='/song_browser_folder.txt' \
    --exclude='/setlist.txt' --exclude='/startup_first_scene.txt' --exclude='/scores.txt' \
    --exclude='/text_overlay.txt' \
    "$SOURCE_DIR/$SKETCH_NAME/" "$WORK_DIR/$SKETCH_NAME/"
  cp "$SOURCE_DIR/run.sh" "$WORK_DIR/run.sh"
  rsync -a --delete "$SOURCE_DIR/scripts/" "$WORK_DIR/scripts/"
  [[ -d "$SOURCE_DIR/web/remote" ]] && mkdir -p "$WORK_DIR/web" && rsync -a --delete "$SOURCE_DIR/web/remote/" "$WORK_DIR/web/remote/"
  # media/ (songs, skyboxes) is never copied. A symlink into the read-only
  # mount lets skybox scenes read it; without it they use generated skyboxes.
  rm -rf "$WORK_DIR/media"
  [[ -d "$SOURCE_DIR/media" ]] && ln -s "$SOURCE_DIR/media" "$WORK_DIR/media"
  chmod +x "$WORK_DIR/run.sh"
}

# ── compile: no display, no audio ────────────────────────────────────────────
run_compile() {
  stage_work_tree
  cd "$WORK_DIR"
  local build_dir="$WORK_DIR/.build/$SKETCH_NAME"
  local class_output="$WORK_DIR/.build/compiled"
  rm -rf "$WORK_DIR/.build"
  mkdir -p "$build_dir"
  # Same flattening as run.sh: Processing wants every .pde in one folder.
  bash scripts/build/flatten-sketch.sh "$SKETCH_NAME" "$build_dir"
  ln -s "$WORK_DIR/$SKETCH_NAME/data" "$build_dir/data"
  ln -s "$WORK_DIR/$SKETCH_NAME/libraries" "$build_dir/libraries"
  [[ -d "$SKETCH_NAME/code" ]] && ln -s "$WORK_DIR/$SKETCH_NAME/code" "$build_dir/code"

  log "compiling $(ls "$build_dir"/*.pde | wc -l) .pde files with $(processing cli --help 2>&1 | grep -m1 "Command line edition")"
  local compile_status=0
  mkdir -p "$OUT_DIR"
  processing cli --sketch="$build_dir" --output="$class_output" --force --build 2>&1 \
    | tee "$OUT_DIR/compile.log" || compile_status=$?
  # The CLI has been seen to exit 0 after printing a compile error, so also
  # require the generated main class to exist.
  if [[ $compile_status -eq 0 && ! -f "$class_output/$SKETCH_NAME.class" ]]; then
    compile_status=1
  fi
  hand_output_to_host_user
  if [[ $compile_status -eq 0 ]]; then
    log "COMPILE OK"
  else
    log "COMPILE FAILED (exit $compile_status) - see .docker-out/compile.log"
  fi
  return "$compile_status"
}

# ── export: the same Linux release build CI makes (tar.gz + .deb) ─────────────
# Staging rules come from scripts/build/stage-release.sh, shared with release.yml,
# so this is what the Release Build workflow would ship. Version: $MV_VERSION
# (scripts/docker.sh passes the tag or a date+sha fallback, like CI).
run_export() {
  local build_dir="$WORK_DIR/.build/$SKETCH_NAME"
  local export_dir="$WORK_DIR/.export/$SKETCH_NAME"
  local version="${MV_VERSION:-0.0.0-local}"
  mkdir -p "$WORK_DIR" "$OUT_DIR"
  rm -rf "$WORK_DIR/.export" "$WORK_DIR/dist"
  rm -f "$OUT_DIR/export.log" "$OUT_DIR"/MusicVisualizer-linux-amd64.tar.gz "$OUT_DIR"/music-visualizer_*.deb
  bash "$SOURCE_DIR/scripts/build/stage-release.sh" "$SOURCE_DIR" "$build_dir"

  log "exporting linux-amd64 (version $version)"
  local export_status=0
  processing cli --sketch="$build_dir" --output="$export_dir" \
    --variant=linux-amd64 --force --export 2>&1 | tee "$OUT_DIR/export.log" || export_status=$?
  # Like compile, the CLI has exited 0 after a failure: require the launcher.
  if [[ $export_status -eq 0 && ! -x "$export_dir/$SKETCH_NAME" ]]; then
    export_status=1
  fi
  if [[ $export_status -ne 0 ]]; then
    hand_output_to_host_user
    log "EXPORT FAILED (exit $export_status) - see .docker-out/export.log"
    return "$export_status"
  fi

  tar -C "$WORK_DIR/.export" -czf "$OUT_DIR/MusicVisualizer-linux-amd64.tar.gz" "$SKETCH_NAME"
  # build-deb.sh reads media/icon.png relative to where it runs.
  ( cd "$WORK_DIR" && ln -sfn "$SOURCE_DIR/media" media 2>/dev/null; \
    bash "$SOURCE_DIR/scripts/build/build-deb.sh" "$export_dir" "$version" ) 2>&1 | tee -a "$OUT_DIR/export.log"
  local deb_status=${PIPESTATUS[0]}
  cp "$WORK_DIR"/dist/*.deb "$OUT_DIR/" 2>/dev/null || deb_status=1
  hand_output_to_host_user
  if [[ $deb_status -ne 0 ]]; then
    log "DEB BUILD FAILED - see .docker-out/export.log"
    return 1
  fi
  log "EXPORT OK: .docker-out/MusicVisualizer-linux-amd64.tar.gz, .docker-out/$(basename "$WORK_DIR"/dist/*.deb)"
}

# ── audio: private dummy sound server, unless the host's is mounted ──────────
# Lives only inside the container, so no host audio settings are touched.
start_dummy_audio() {
  if [[ -n "${PULSE_SERVER:-}" ]]; then
    log "using sound server $PULSE_SERVER"
    return
  fi
  pulseaudio --start --exit-idle-time=-1 >/dev/null 2>&1 || true
  local attempt
  for attempt in $(seq 1 $((STARTUP_WAIT_SECONDS * 2))); do
    pactl info >/dev/null 2>&1 && break
    sleep "$POLL_INTERVAL_SECONDS"
  done
  pactl load-module module-null-sink sink_name=dummy >/dev/null 2>&1 || true
  if pactl info >/dev/null 2>&1; then
    log "dummy audio sink ready"
  else
    log "WARNING: pulseaudio did not start; Minim may fail to open audio"
  fi
}

# ── display: virtual screen ──────────────────────────────────────────────────
start_virtual_screen() {
  export DISPLAY="${DISPLAY:-:99}"
  local display_number="${DISPLAY#:}"
  display_number="${display_number%%.*}"
  Xvfb "$DISPLAY" -screen 0 "${MV_RES:-1920x1080x24}" -nolisten tcp >/dev/null 2>&1 &
  # Wait for the X socket instead of xdpyinfo (x11-utils is not installed).
  local attempt
  for attempt in $(seq 1 $((STARTUP_WAIT_SECONDS * 2))); do
    [[ -S "/tmp/.X11-unix/X$display_number" ]] && break
    sleep "$POLL_INTERVAL_SECONDS"
  done
  [[ -S "/tmp/.X11-unix/X$display_number" ]] || { echo "[docker] ERROR: Xvfb did not start" >&2; exit 1; }
  log "virtual screen $DISPLAY ready (${MV_RES:-1920x1080x24})"
}

# Print every Java thread of the running sketch, for diagnosing hangs.
dump_sketch_threads() {
  local dump_file="$1"
  local sketch_pid
  sketch_pid="$("$JDK_BIN/jcmd" -l 2>/dev/null | grep -v -e JCmd -e 'processing.app' | awk '/Music_Visualizer_CK/ {print $1; exit}')"
  if [[ -z "$sketch_pid" ]]; then
    log "no sketch JVM found for a thread dump"
    return
  fi
  "$JDK_BIN/jcmd" "$sketch_pid" Thread.print > "$dump_file" 2>&1 || true
  log "thread dump of pid $sketch_pid written to .docker-out/$(basename "$dump_file")"
}

# ── smoke: exit code comes from the result file, not only from run.sh ────────
run_smoke() {
  stage_work_tree
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  mkdir -p "$OUT_DIR"
  rm -f "$OUT_DIR/smoketest_result" "$OUT_DIR/smoketest.log" "$OUT_DIR/smoketest_thread_dump.txt"
  touch "$SKETCH_NAME/.smoketest" "$SKETCH_NAME/.devmode"
  export SMOKETEST_QUICK="${SMOKETEST_QUICK:-1}"
  log "smoke test starting (SMOKETEST_QUICK=$SMOKETEST_QUICK, limit ${SMOKE_TIMEOUT_SECONDS}s)"

  local start_seconds=$SECONDS
  ./run.sh > "$OUT_DIR/smoketest.log" 2>&1 &
  local run_pid=$!
  tail -n +1 -f "$OUT_DIR/smoketest.log" --pid="$run_pid" 2>/dev/null \
    | grep --line-buffered -E '^\[SMOKE\]|^\[FAIL\]|^\[AUDIOTEST\]|scenes=|checks=|failures=|Exception|Error' &
  local tail_pid=$!

  local timed_out=0
  while kill -0 "$run_pid" 2>/dev/null; do
    if (( SECONDS - start_seconds > SMOKE_TIMEOUT_SECONDS )); then
      timed_out=1
      log "TIMEOUT after ${SMOKE_TIMEOUT_SECONDS}s - capturing thread dump, then stopping"
      dump_sketch_threads "$OUT_DIR/smoketest_thread_dump.txt"
      pkill -TERM -P "$run_pid" 2>/dev/null || true
      kill -TERM "$run_pid" 2>/dev/null || true
      pkill -KILL -f "sketch-path=" 2>/dev/null || true
      break
    fi
    sleep 1
  done
  # `|| run_status=$?` keeps set -e from exiting before the status is read.
  local run_status=0
  wait "$run_pid" || run_status=$?
  wait "$tail_pid" 2>/dev/null || true
  local elapsed=$((SECONDS - start_seconds))

  local result_file="$WORK_DIR/$SKETCH_NAME/.smoketest_result"
  [[ -f "$result_file" ]] && cp "$result_file" "$OUT_DIR/smoketest_result"
  hand_output_to_host_user

  echo "-----------------------------------------"
  log "run.sh exit status: $run_status, elapsed ${elapsed}s"
  if [[ $timed_out -eq 1 ]]; then
    log "SMOKE TEST TIMED OUT - see .docker-out/smoketest.log"
    return "$EXIT_TIMED_OUT"
  fi
  if [[ ! -f "$result_file" ]]; then
    log "SMOKE TEST ERROR: result file was never written - see .docker-out/smoketest.log"
    return "$EXIT_NO_RESULT"
  fi
  local status scene_count check_count failure_count
  status="$(head -1 "$result_file")"
  scene_count="$(grep '^scenes=' "$result_file" | cut -d= -f2 || true)"
  check_count="$(grep '^checks=' "$result_file" | cut -d= -f2 || true)"
  failure_count="$(grep '^failures=' "$result_file" | cut -d= -f2 || true)"
  log "result: $status  scenes=$scene_count checks=$check_count failures=$failure_count"
  if [[ "$status" == "PASS" && $run_status -eq 0 ]]; then
    log "SMOKE TEST PASSED"
    return 0
  fi
  if [[ "$status" == "PASS" ]]; then
    log "SMOKE TEST FAILED: result says PASS but run.sh exited $run_status"
  else
    log "SMOKE TEST FAILED:"
    cat "$result_file"
  fi
  return 1
}

# ── speed: same scene at pretend 60 and 144 fps, pictures compared ─────────
run_speed() {
  stage_work_tree
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  local speed_status=0
  SPEED_OUT="$OUT_DIR/speed" bash scripts/test/speed-test.sh "$@" || speed_status=$?
  hand_output_to_host_user
  return "$speed_status"
}

# ── alloc: memory allocated per drawn frame, per scene (Flight Recorder) ──────
# ALLOC_OUT_NAME picks the results folder under .docker-out/ (default alloc),
# so a before and an after run can sit side by side.
run_alloc() {
  stage_work_tree
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  local alloc_status=0
  [[ -n "${ALLOC_FPS:-}" ]] || unset ALLOC_FPS
  [[ -n "${ALLOC_WINDOW:-}" ]] || unset ALLOC_WINDOW
  [[ -n "${ALLOC_RESOLUTION:-}" ]] || unset ALLOC_RESOLUTION
  [[ -n "${ALLOC_THROTTLE:-}" ]] || unset ALLOC_THROTTLE
  [[ -n "${ALLOC_TOP:-}" ]] || unset ALLOC_TOP
  ALLOC_OUT="$OUT_DIR/${ALLOC_OUT_NAME:-alloc}" JDK_BIN="$JDK_BIN" bash scripts/test/alloc-profile.sh "$@" || alloc_status=$?
  hand_output_to_host_user
  return "$alloc_status"
}

# ── soak: long run through every scene, memory / threads / files sampled ───
run_soak() {
  stage_work_tree
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  local soak_status=0
  SOAK_OUT="$OUT_DIR/soak" bash scripts/test/soak.sh || soak_status=$?
  hand_output_to_host_user
  return "$soak_status"
}

# ── capture: pictures of a scene reacting to a song (or the test pulse) ─────
run_capture() {
  stage_work_tree
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  local capture_status=0
  CAPTURE_OUT="$OUT_DIR/capture" bash scripts/test/capture-scene.sh "$@" || capture_status=$?
  hand_output_to_host_user
  return "$capture_status"
}

# ── screenshot: shareable pictures, private by construction ─────────────────
# Same as capture, but nothing personal can reach the sketch: no song (the
# synthetic test pulse only), and of media/ only the skyboxes and the emblem
# picture, not the whole folder. scripts/test/screenshot.sh then checks and
# cleans every picture (see there).
run_screenshot() {
  stage_work_tree
  rm -f "$WORK_DIR/media"
  mkdir -p "$WORK_DIR/media"
  [[ -d "$SOURCE_DIR/media/skyboxes" ]] && ln -s "$SOURCE_DIR/media/skyboxes" "$WORK_DIR/media/skyboxes"
  [[ -f "$SOURCE_DIR/media/h3_emblem.jpg" ]] && ln -s "$SOURCE_DIR/media/h3_emblem.jpg" "$WORK_DIR/media/h3_emblem.jpg"
  # The shared staging keeps some per-developer state for other modes (handy
  # when debugging locally). A screenshot needs none of it: the live-code
  # editors, the tuner's genome, the pinned audio app, build leftovers and
  # the whole MilkDrop preset triage folder are user files, not assets.
  local sketch_dir="$WORK_DIR/$SKETCH_NAME"
  rm -f "$sketch_dir/.audio_app" "$sketch_dir/.strobe" "$sketch_dir/live_code.java" \
        "$sketch_dir/live_shader.glsl" "$sketch_dir/live_shader.glsl.bak" \
        "$sketch_dir/tt_genome.cfg"
  rm -rf "$sketch_dir/milkdrop" "$sketch_dir/loom" "$sketch_dir/preset-lab" "$sketch_dir/.build"
  unset MV_CAPTURE_SONG MV_CAPTURE_SONG_START
  start_dummy_audio
  start_virtual_screen
  cd "$WORK_DIR"
  local screenshot_status=0
  SCREENSHOT_OUT="$OUT_DIR/screenshots" bash scripts/test/screenshot.sh "$@" || screenshot_status=$?
  hand_output_to_host_user
  return "$screenshot_status"
}

# ── interactive runs (vnc / host) ────────────────────────────────────────────
run_visualizer() {
  stage_work_tree
  start_dummy_audio
  if [[ "$MODE" == "host" ]]; then
    [[ -n "${DISPLAY:-}" ]] || { echo "[docker] ERROR: host mode needs DISPLAY" >&2; exit 1; }
  else
    start_virtual_screen
    x11vnc -display "$DISPLAY" -forever -shared -nopw -quiet -rfbport 5900 >/dev/null 2>&1 &
    log "VNC listening on :5900 (no password). Connect with: vncviewer localhost:5900"
  fi
  cd "$WORK_DIR"
  touch "$SKETCH_NAME/.devmode"
  exec ./run.sh "$@"
}

# Desktop mode (scripts/docker.sh run). Root only sets up, then the sketch runs
# as the host user, because the host's sound server and D-Bus (media keys) only
# talk to the user who owns them, and files it writes stay the user's own.
# Your dev overrides come along (.devvolume above all: without it the first
# song plays at full volume); test-only state is still left out.
DESKTOP_DEV_FILES=(.devvolume .devsong .devscene .devmode .resolution .display)
run_desktop() {
  [[ -n "${DISPLAY:-}" ]] || { echo "[docker] ERROR: desktop mode needs DISPLAY" >&2; exit "$EXIT_USAGE"; }
  [[ -n "${HOST_UID:-}" && -n "${HOST_GID:-}" ]] || { echo "[docker] ERROR: desktop mode needs HOST_UID and HOST_GID" >&2; exit "$EXIT_USAGE"; }
  stage_work_tree
  local name
  for name in "${DESKTOP_DEV_FILES[@]}"; do
    [[ -f "$SOURCE_DIR/$SKETCH_NAME/$name" ]] && cp "$SOURCE_DIR/$SKETCH_NAME/$name" "$WORK_DIR/$SKETCH_NAME/$name"
  done
  # /root is private, so the user gets its own copy of the libraries, and a
  # home folder for Processing's preferences, both inside the throwaway /work.
  mkdir -p "$WORK_DIR/sketchbook" "$WORK_DIR/home"
  cp -a /root/sketchbook/libraries "$WORK_DIR/sketchbook/"
  chown -R "$HOST_UID:$HOST_GID" "$WORK_DIR"
  export HOME="$WORK_DIR/home"
  export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Dprocessing.sketchbook.folder=$WORK_DIR/sketchbook"
  local group_flags=(--clear-groups)
  [[ -n "${MV_EXTRA_GROUPS:-}" ]] && group_flags=(--groups "$MV_EXTRA_GROUPS")
  log "desktop mode: running as host user $HOST_UID, screen $DISPLAY"
  [[ -n "${PULSE_SERVER:-}" ]] || log "no host sound server found: the visualizer will be silent"
  cd "$WORK_DIR"
  exec setpriv --reuid="$HOST_UID" --regid="$HOST_GID" "${group_flags[@]}" ./run.sh "$@"
}

case "$MODE" in
  compile) run_compile ;;
  export)  run_export ;;
  smoke)   run_smoke ;;
  speed)   run_speed "$@" ;;
  alloc)   run_alloc "$@" ;;
  soak)    run_soak ;;
  capture) run_capture "$@" ;;
  screenshot) run_screenshot "$@" ;;
  vnc|host) run_visualizer "$@" ;;
  desktop) run_desktop "$@" ;;
  shell)   exec bash "$@" ;;
  *) echo "usage: mv-entrypoint compile|export|smoke|speed|alloc|soak|capture|screenshot|vnc|host|desktop|shell" >&2; exit "$EXIT_USAGE" ;;
esac
