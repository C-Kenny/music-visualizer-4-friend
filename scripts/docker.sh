#!/usr/bin/env bash
# scripts/docker.sh - one entry point for the Docker toolchain.
#
#   scripts/docker.sh build              build the toolchain image (Processing 4.5.2 + libs)
#   scripts/docker.sh compile            headless compile check of the current tree
#   scripts/docker.sh export             Linux release build like CI: tar.gz + .deb into .docker-out/
#   scripts/docker.sh smoke [--full] [--scenes a,b]   headless smoke test (default QUICK, like CI;
#                                        --scenes: only those scenes, names or numbers)
#   scripts/docker.sh speed <scene>[,<scene>...]       same scene at pretend 60 and 144 fps, compared
#   scripts/docker.sh alloc <scene>[,...]|all          memory allocated per drawn frame, per scene (JFR)
#   scripts/docker.sh soak [--minutes N] [--cycles N] [--dwell S] [--scenes a,b]
#                                        (MV_DEMO_MODE=1: synthetic pad input on every scene)
#                                        long run through every scene: memory / thread / file leaks
#   scripts/docker.sh capture <scene>[,<scene>...] [--song FILE] [--start S]
#                                        pictures + contact sheet of a scene reacting to a song
#   scripts/docker.sh lint [--warn] [files]            frame-lint: frame-tied code in opted-in scenes (no Docker)
#   scripts/docker.sh shell              bash inside the toolchain, tree at /src (read-only)
#
# The working tree is mounted read-only at /src, so source edits need no
# rebuild. Results and logs land in .docker-out/ (gitignored). Exit status is
# the container's: 0 = pass. See documentation/docker.md.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE_NAME="${MV_DOCKER_IMAGE:-music-visualizer-toolchain:4.5.2}"
# Processing's portable download is x86-64 only. On Apple Silicon this runs
# under emulation (slow, but it works).
PLATFORM="linux/amd64"
OUT_DIR="$REPO_ROOT/.docker-out"

# Outer limits so a stuck container can never hang a terminal or CI job. The
# smoke limit sits above the entrypoint's own watchdog so that one fires first
# and captures a thread dump.
BUILD_TIMEOUT_SECONDS=1800
COMPILE_TIMEOUT_SECONDS=600
EXPORT_TIMEOUT_SECONDS=1200
SMOKE_INNER_TIMEOUT_SECONDS="${SMOKE_TIMEOUT_SECONDS:-900}"
SMOKE_OUTER_MARGIN_SECONDS=120
SPEED_TIMEOUT_SECONDS_PER_SCENE=1200   # two runs of up to 600 s each, see speed-test.sh
CAPTURE_TIMEOUT_SECONDS_PER_SCENE=1000 # one run of up to 900 s, see capture-scene.sh
ALLOC_TIMEOUT_SECONDS_PER_SCENE=600    # one run, see alloc-profile.sh
ALLOC_SETUP_TIMEOUT_SECONDS=300        # the one plain build for line numbers
SHELL_TIMEOUT_SECONDS=14400
SOAK_DEFAULT_MINUTES=30
SOAK_OUTER_MARGIN_SECONDS=600   # startup, clean exit and the report, past the planned run
EXIT_USAGE=64

# Git Bash on Windows rewrites /src-style arguments into Windows paths.
export MSYS_NO_PATHCONV=1

usage() {
  sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

require_image() {
  if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
    echo "[docker.sh] image $IMAGE_NAME not found - run: scripts/docker.sh build" >&2
    exit 1
  fi
}

# shellcheck source=lib/progress.sh
source "$REPO_ROOT/scripts/lib/progress.sh"
# shellcheck source=lib/check-stamps.sh
source "$REPO_ROOT/scripts/lib/check-stamps.sh"

# The mounted folder is stampable when it equals HEAD before AND after the
# run (an edit made mid-run must not earn a pass). Call with "before" first.
stampable_head=""
note_stampable() {
  if [[ "$1" == before ]]; then
    stampable_head=""
    stamp_worktree_is_head && stampable_head="$(git -C "$REPO_ROOT" rev-parse HEAD)"
    return 0
  fi
  [[ -n "$stampable_head" ]] && stamp_worktree_is_head \
    && [[ "$(git -C "$REPO_ROOT" rev-parse HEAD)" == "$stampable_head" ]]
}

CONTAINER_NAME=""
remove_container() {
  [[ -n "$CONTAINER_NAME" ]] && docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
}

# Every run appends one line to .docker-out/timings/checks.tsv: when, which
# check, how long, how it ended, which commit, and how busy the machine was
# (other toolchain containers running, load average). Read it with
# python3 scripts/check_timings.py, to see where release checks spend time.
TIMINGS_FILE="$OUT_DIR/timings/checks.tsv"
RUN_STARTED_EPOCH="$(date +%s)"
RUN_STARTED_AT="$(date '+%Y-%m-%d %H:%M:%S')"
OTHER_CONTAINERS_AT_START="$(docker ps -q --filter "name=mv-toolchain-" 2>/dev/null | wc -l | tr -d ' ')"
LOAD_AT_START="$(cut -d' ' -f1 /proc/loadavg 2>/dev/null || echo ?)"
record_timing() {
  local status="$1"
  [[ "${command_name:-help}" =~ ^(help|-h|--help|shell)$ ]] && return 0
  mkdir -p "$(dirname "$TIMINGS_FILE")" 2>/dev/null || return 0
  [[ -s "$TIMINGS_FILE" ]] || printf 'started\tcommand\targs\tseconds\texit\tcommit\tother_containers\tload\tcpus\n' > "$TIMINGS_FILE"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$RUN_STARTED_AT" "$command_name" "${TIMED_ARGS:-}" "$(( $(date +%s) - RUN_STARTED_EPOCH ))" "$status" \
    "$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo ?)" \
    "$OTHER_CONTAINERS_AT_START" "$LOAD_AT_START" "$(nproc 2>/dev/null || echo ?)" >> "$TIMINGS_FILE" 2>/dev/null || true
}
finish_run() {
  local status=$?
  remove_container
  record_timing "$status"
}
trap finish_run EXIT

# Run the entrypoint from the mounted tree (not the image copy) so edits to it
# also need no rebuild.
run_in_container() {
  local time_limit="$1"; shift
  local terminal_flags=()
  [[ -t 0 && -t 1 ]] && terminal_flags=(-it)
  mkdir -p "$OUT_DIR"
  CONTAINER_NAME="mv-toolchain-$$"
  timeout "$time_limit" docker run --rm --init --name "$CONTAINER_NAME" "${OWNER_LABELS[@]}" \
    --platform "$PLATFORM" \
    "${terminal_flags[@]}" \
    -v "$REPO_ROOT:/src:ro" \
    -v "$OUT_DIR:/out" \
    -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
    "$@"
}

command_name="${1:-help}"
[[ $# -gt 0 ]] && shift
TIMED_ARGS="$*"

# Owner labels on every container, so scripts/dev/procs.py can say whose it is
# and why it runs (AGENTS.md, "Processes"). MV_AGENT unset = the user.
OWNER_LABELS=(
  --label "mv.agent=${MV_AGENT:-user}"
  --label "mv.purpose=docker.sh $command_name $*"
  --label "mv.worktree=$REPO_ROOT"
  --label "mv.started=$(date '+%Y-%m-%d %H:%M:%S')"
)

case "$command_name" in
  build)
    run_with_progress build timeout "$BUILD_TIMEOUT_SECONDS" docker build --platform "$PLATFORM" -t "$IMAGE_NAME" -f "$REPO_ROOT/docker/Dockerfile" "$@" "$REPO_ROOT"
    docker image ls "$IMAGE_NAME"
    ;;
  compile)
    require_image
    note_stampable before
    run_with_progress compile run_in_container "$COMPILE_TIMEOUT_SECONDS" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" compile
    note_stampable after && stamp_write compile || true
    ;;
  export)
    require_image
    # Build from a clean copy of HEAD, like CI's checkout: only committed files,
    # so untracked media (bring-your-own skyboxes, songs) can never end up in
    # a package, and the result is exactly what a push would ship.
    if [[ -n "$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no)" ]]; then
      echo "[docker.sh] note: uncommitted changes are NOT in this build (it builds HEAD)" >&2
    fi
    CLEAN_TREE="$(mktemp -d)"
    trap 'finish_run; rm -rf "$CLEAN_TREE"' EXIT
    git -C "$REPO_ROOT" archive HEAD | tar -x -C "$CLEAN_TREE"
    # Same version rule as release.yml: on a tag use it, else date + short sha.
    release_version="$(git -C "$REPO_ROOT" describe --tags --exact-match 2>/dev/null | sed 's/^v//' || true)"
    [[ -n "$release_version" ]] || release_version="0.0.0-$(date +%Y%m%d)-$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
    mkdir -p "$OUT_DIR"
    CONTAINER_NAME="mv-toolchain-$$"
    run_with_progress export timeout "$EXPORT_TIMEOUT_SECONDS" docker run --rm --init --name "$CONTAINER_NAME" "${OWNER_LABELS[@]}" \
      --platform "$PLATFORM" \
      -v "$CLEAN_TREE:/src:ro" \
      -v "$OUT_DIR:/out" \
      -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" -e MV_VERSION="$release_version" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" export
    # Built from HEAD's own files, so the stamp holds whatever the folder has.
    stamp_write export || true
    ;;
  smoke)
    require_image
    quick_mode=1
    chosen_scenes=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --full) quick_mode=0 ;;
        --scenes) chosen_scenes="${2:?--scenes needs a list, e.g. --scenes worm,reef}"; shift ;;
        --scenes=*) chosen_scenes="${1#--scenes=}" ;;
        *) usage >&2; exit "$EXIT_USAGE" ;;
      esac
      shift
    done
    smoke_step=smoke; (( quick_mode == 0 )) && smoke_step=smoke-full
    # A subset is timed apart, or its short run would spoil the full run's estimate.
    [[ -n "$chosen_scenes" ]] && smoke_step="$smoke_step-subset"
    note_stampable before
    run_with_progress "$smoke_step" run_in_container "$((SMOKE_INNER_TIMEOUT_SECONDS + SMOKE_OUTER_MARGIN_SECONDS))" \
      -e SMOKETEST_QUICK="$quick_mode" -e SMOKE_TIMEOUT_SECONDS="$SMOKE_INNER_TIMEOUT_SECONDS" \
      -e SMOKETEST_SCENES="$chosen_scenes" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" smoke
    smoke_status=$?
    # Every scene passed (quick or --full; --full covers quick): the hook's
    # smoke run is done for this code.
    if [[ $smoke_status -eq 0 && -z "$chosen_scenes" \
          && "$(head -1 "$OUT_DIR/smoketest_result" 2>/dev/null)" == "PASS" ]]; then
      note_stampable after && stamp_write smoke || true
    fi
    exit "$smoke_status"
    ;;
  speed)
    require_image
    [[ $# -ge 1 ]] || { echo "usage: scripts/docker.sh speed <scene>[,<scene>...]" >&2; exit "$EXIT_USAGE"; }
    scene_count=$(echo "$*" | tr ',' '\n' | grep -c .)
    run_with_progress speed run_in_container "$((scene_count * SPEED_TIMEOUT_SECONDS_PER_SCENE))" \
      -e SPEED_PROFILE="${SPEED_PROFILE:-standard}" \
      -e SPEED_CAPTURE_SECONDS="${SPEED_CAPTURE_SECONDS:-}" -e SPEED_RESOLUTION="${SPEED_RESOLUTION:-}" \
      -e SPEED_THRESHOLD="${SPEED_THRESHOLD:-}" -e MV_FORCE_EVERY_FRAME="${MV_FORCE_EVERY_FRAME:-}" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" speed "$@"
    ;;
  alloc)
    require_image
    [[ $# -ge 1 ]] || { echo "usage: scripts/docker.sh alloc <scene>[,<scene>...] | all" >&2; exit "$EXIT_USAGE"; }
    if [[ "$*" == "all" ]]; then
      scene_count="$(bash "$REPO_ROOT/scripts/test/scene-count.sh" "$REPO_ROOT")"
    else
      scene_count=$(echo "$*" | tr ',' '\n' | grep -c .)
    fi
    run_in_container "$((ALLOC_SETUP_TIMEOUT_SECONDS + scene_count * ALLOC_TIMEOUT_SECONDS_PER_SCENE))" \
      -e ALLOC_FPS="${ALLOC_FPS:-}" -e ALLOC_WINDOW="${ALLOC_WINDOW:-}" -e ALLOC_RESOLUTION="${ALLOC_RESOLUTION:-}" \
      -e ALLOC_THROTTLE="${ALLOC_THROTTLE:-}" -e ALLOC_TOP="${ALLOC_TOP:-}" -e ALLOC_OUT_NAME="${ALLOC_OUT_NAME:-}" \
      -e ALLOC_JAVA_OPTIONS="${ALLOC_JAVA_OPTIONS:-}" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" alloc "$@"
    ;;
  soak)
    require_image
    soak_minutes="$SOAK_DEFAULT_MINUTES"; soak_cycles=""; soak_dwell=""; soak_scenes=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --minutes) soak_minutes="${2:?--minutes needs a number}"; shift ;;
        --cycles)  soak_cycles="${2:?--cycles needs a number}"; shift ;;
        --dwell)   soak_dwell="${2:?--dwell needs seconds}"; shift ;;
        --scenes)  soak_scenes="${2:?--scenes needs a list, e.g. --scenes worm,reef}"; shift ;;
        *) usage >&2; exit "$EXIT_USAGE" ;;
      esac
      shift
    done
    soak_limit_seconds=$(python3 -c "print(int(float('$soak_minutes') * 60) + $SOAK_OUTER_MARGIN_SECONDS)")
    run_in_container "$soak_limit_seconds" \
      -e SOAK_MINUTES="$soak_minutes" -e SOAK_CYCLES="$soak_cycles" -e SOAK_DWELL="$soak_dwell" \
      -e SOAK_SCENES="$soak_scenes" -e SOAK_RESOLUTION="${SOAK_RESOLUTION:-}" \
      -e SOAK_REPORT_ARGS="${SOAK_REPORT_ARGS:-}" -e MV_DEMO_MODE="${MV_DEMO_MODE:-}" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" soak
    ;;
  capture)
    require_image
    capture_scenes="" song_file="" song_start=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --song)  song_file="${2:-}"; shift 2 ;;
        --start) song_start="${2:-}"; shift 2 ;;
        *)       capture_scenes="${capture_scenes:+$capture_scenes,}$1"; shift ;;
      esac
    done
    [[ -n "$capture_scenes" ]] || { echo "usage: scripts/docker.sh capture <scene>[,<scene>...] [--song FILE] [--start SECONDS]" >&2; exit "$EXIT_USAGE"; }
    # The song's folder is mounted read-only on its own, so a song anywhere on
    # the host works without exposing the rest of the disk.
    song_flags=()
    if [[ -n "$song_file" ]]; then
      [[ -r "$song_file" ]] || { echo "[docker] song not readable: $song_file" >&2; exit "$EXIT_USAGE"; }
      song_folder="$(cd "$(dirname "$song_file")" && pwd)"
      song_flags=(-v "$song_folder:/song:ro" -e MV_CAPTURE_SONG="/song/$(basename "$song_file")")
    fi
    scene_count=$(echo "$capture_scenes" | tr ',' '\n' | grep -c .)
    run_with_progress capture run_in_container "$((scene_count * CAPTURE_TIMEOUT_SECONDS_PER_SCENE))" \
      ${song_flags[@]+"${song_flags[@]}"} -e MV_CAPTURE_SONG_START="$song_start" \
      -e CAPTURE_SECONDS="${CAPTURE_SECONDS:-}" -e CAPTURE_RESOLUTION="${CAPTURE_RESOLUTION:-}" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" capture "$capture_scenes"
    ;;
  lint)
    # Plain Python on the host: no image needed.
    python3 "$REPO_ROOT/scripts/test/frame-lint.py" "$@"
    ;;
  shell)
    require_image
    run_in_container "$SHELL_TIMEOUT_SECONDS" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" shell "$@"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    usage >&2
    exit "$EXIT_USAGE"
    ;;
esac
