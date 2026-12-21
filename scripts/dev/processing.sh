# processing.sh - find the Processing 4 command line for this checkout.
#
# Sourced (not run) by run.sh, show.sh, preflight.sh and the local test
# scripts, so they all pick Processing the same way:
#
#   source "<repo>/scripts/dev/processing.sh"
#   run_processing --sketch=... --force --run
#
# Order, first match wins:
#   1. $MV_PROCESSING              a Processing launcher you name yourself
#   2. the project's own copy      <main checkout>/.tools/processing-4.5.2/,
#                                  made by scripts/dev/install-processing.sh
#   3. the Processing snap         the old default; still works as before
#   4. `processing` on PATH        the Docker image and CI runners
#
# Why a project copy: it is the same Processing 4.5.2 that CI and Docker use,
# it never updates itself, and nothing outside the project changes. Its
# preferences and libraries live inside .tools/, not in ~/.config/processing
# or ~/sketchbook. Full story: documentation/architecture/06_local_toolchain.md
#
# Bash only. Uses no `set -e` so it is safe to source from any script.

MV_PROCESSING_VERSION="4.5.2"

# The main checkout, also when sourced from a worktree under .worktrees/:
# every worktree shares one 500 MB install instead of downloading its own.
mv_main_checkout() {
  local common
  common="$(git -C "${1:-.}" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  dirname "$common"
}

# The checkout these helpers were sourced from (its libraries/ zips are the
# ones installed into the project sketchbook).
MV_THIS_CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MV_TOOLS_DIR="${MV_TOOLS_DIR:-$(mv_main_checkout "$MV_THIS_CHECKOUT" || echo "$MV_THIS_CHECKOUT")/.tools}"
MV_LOCAL_PROCESSING="$MV_TOOLS_DIR/processing-$MV_PROCESSING_VERSION"
MV_LOCAL_PROCESSING_BIN="$MV_LOCAL_PROCESSING/Processing/bin/Processing"
MV_LOCAL_SKETCHBOOK="$MV_LOCAL_PROCESSING/sketchbook"
MV_LIBRARIES_STAMP="$MV_LOCAL_SKETCHBOOK/.libraries-stamp"

have_local_processing() { [[ -x "$MV_LOCAL_PROCESSING_BIN" ]]; }

have_snap_processing() {
  { command -v snap >/dev/null 2>&1 && snap list processing >/dev/null 2>&1; } || [[ -x /snap/bin/processing ]]
}

# Which Processing run_processing will use, in words, for logs.
processing_source() {
  if [[ -n "${MV_PROCESSING:-}" ]]; then echo "MV_PROCESSING ($MV_PROCESSING)"
  elif have_local_processing;        then echo "project copy $MV_PROCESSING_VERSION (.tools/)"
  elif have_snap_processing;         then echo "snap"
  elif command -v processing >/dev/null 2>&1; then echo "processing on PATH"
  else echo "none"
  fi
}

# Fingerprint of the bundled library zips: when it changes (a release adds
# or updates a library), the project sketchbook is rebuilt from them.
mv_libraries_fingerprint() {
  cat "$MV_THIS_CHECKOUT"/Music_Visualizer_CK/libraries/*.zip 2>/dev/null | sha256sum | cut -d' ' -f1
}

mv_refresh_local_libraries() {
  local wanted
  wanted="$(mv_libraries_fingerprint)"
  [[ -f "$MV_LIBRARIES_STAMP" && "$(cat "$MV_LIBRARIES_STAMP")" == "$wanted" ]] && return 0
  echo "[processing] installing the bundled libraries into the project sketchbook"
  rm -rf "$MV_LOCAL_SKETCHBOOK/libraries"
  SKETCHBOOK_LIBS="$MV_LOCAL_SKETCHBOOK/libraries" \
    bash "$MV_THIS_CHECKOUT/scripts/build/ci-install-libs.sh" >/dev/null || return 1
  echo "$wanted" > "$MV_LIBRARIES_STAMP"
}

run_processing() {
  if [[ -n "${MV_PROCESSING:-}" ]]; then
    "$MV_PROCESSING" cli "$@"
  elif have_local_processing; then
    mv_refresh_local_libraries || { echo "[processing] could not install the libraries" >&2; return 1; }
    # The sketchbook (and with it every library) comes from .tools/, so
    # ~/sketchbook is never read. Preferences: see install-processing.sh.
    JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Dprocessing.sketchbook.folder=$MV_LOCAL_SKETCHBOOK" \
      "$MV_LOCAL_PROCESSING_BIN" cli "$@"
  elif command -v snap >/dev/null 2>&1 && snap list processing >/dev/null 2>&1; then
    snap run processing cli "$@"
  elif [[ -x /snap/bin/processing ]]; then
    /snap/bin/processing cli "$@"
  elif command -v processing >/dev/null 2>&1; then
    processing cli "$@"
  else
    echo "Processing not found. Install the project's own copy (no system changes):" >&2
    echo "  bash scripts/dev/install-processing.sh" >&2
    return 127
  fi
}

# JVM flag for how Java starts child processes (pactl, busctl, ffmpeg, JOGL's
# temp-dir probe). Prints nothing when the JDK that will run has a working
# jspawnhelper, so the JDK default (posix_spawn) is used; prints the FORK
# fallback only when jspawnhelper is not executable (the Processing 4.5.8 snap
# shipped it without its execute bit) or cannot be found.
#
# Why not FORK everywhere (issue #42): fork() copies the page tables of the
# whole multi-GB JVM, GPU mappings included, and the copy-on-write faults
# after it stall the drawing thread. Live mode starts a few small processes
# every 2 s (NowPlaying, PlayerAudioCapture), so with FORK every scene juddered
# in bursts: 76-142 slow frames a minute against 1.4 with posix_spawn/vfork.
#
#   JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} $(process_launch_options)"        # run.sh
#   JAVA_TOOL_OPTIONS="... $(process_launch_options "$APP_DIR/java")"           # exported app
process_launch_options() {
  local jdk="${1:-}" helper=""
  if [[ -n "$jdk" ]]; then
    helper="$jdk/lib/jspawnhelper"
  elif [[ -n "${MV_PROCESSING:-}" ]]; then
    helper="$(dirname "$(readlink -f "$MV_PROCESSING")")/../lib/app/resources/jdk/lib/jspawnhelper"
  elif have_local_processing; then
    helper="$MV_LOCAL_PROCESSING/Processing/lib/app/resources/jdk/lib/jspawnhelper"
  elif have_snap_processing; then
    helper="/snap/processing/current/opt/processing/lib/app/resources/jdk/lib/jspawnhelper"
  elif command -v processing >/dev/null 2>&1; then
    helper="$(dirname "$(readlink -f "$(command -v processing)")")/../lib/app/resources/jdk/lib/jspawnhelper"
  fi
  [[ -n "$helper" && -f "$helper" && -x "$helper" ]] && return 0
  echo "-Djdk.lang.Process.launchMechanism=FORK"
}
