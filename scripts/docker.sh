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
#   scripts/docker.sh screenshot <scene>[,<scene>...] [--at S[,S]] [--size WxH] [--sheet] [--out DIR]
#   scripts/docker.sh screenshot --request FILE [--size WxH] [--sheet] [--out DIR]
#                                        pictures safe to share: test pulse only, no text,
#                                        no metadata, OCR-checked (FILE: "Scene [S,S]" per line)
#   scripts/docker.sh lint [--warn] [files]            frame-lint: frame-tied code in opted-in scenes (no Docker)
#   scripts/docker.sh shell              bash inside the toolchain, tree at /src (read-only)
#   scripts/docker.sh run [--music DIR]... [run.sh args]
#                                        the visualizer on THIS screen (Linux): host sound, GPU,
#                                        controller, media keys; music folders mounted read-only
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
EXIT_SCREENSHOT_UNSAFE=3               # a picture failed the privacy guard (screenshot.sh)
ALLOC_TIMEOUT_SECONDS_PER_SCENE=600    # one run, see alloc-profile.sh
ALLOC_SETUP_TIMEOUT_SECONDS=300        # the one plain build for line numbers
SHELL_TIMEOUT_SECONDS=14400
SOAK_DEFAULT_MINUTES=30
SOAK_OUTER_MARGIN_SECONDS=600   # startup, clean exit and the report, past the planned run
EXIT_USAGE=64

# Git Bash on Windows rewrites /src-style arguments into Windows paths.
export MSYS_NO_PATHCONV=1

usage() {
  sed -n '2,28p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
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
# shellcheck source=lib/docker-slots.sh
source "$REPO_ROOT/scripts/lib/docker-slots.sh"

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
  CONTAINER_NAME="$(docker_container_name)"
  take_docker_slot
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

# ── desktop mode (run) ───────────────────────────────────────────────────────
# Hands the container exactly the host pieces the visualizer uses, each only if
# it exists, and nothing else: the X screen, the sound server socket, the D-Bus
# session socket (media keys), the GPU, input devices (controller) and music
# folders, read-only at the same path so saved song paths keep working. Group
# IDs come from the devices themselves, because they differ between distros.
DESKTOP_ARGS=()
DESKTOP_GROUPS=()
add_device_group() {
  local device gid
  for device in "$@"; do
    [[ -e "$device" ]] || continue
    gid="$(stat -c '%g' "$device")"
    [[ "$gid" == 0 || " ${DESKTOP_GROUPS[*]} " == *" $gid "* ]] || DESKTOP_GROUPS+=("$gid")
  done
}
add_music_folder() {
  local folder="$1"
  [[ -d "$folder" ]] || { echo "[docker.sh] no such music folder: $folder" >&2; exit "$EXIT_USAGE"; }
  folder="$(cd "$folder" && pwd)"
  DESKTOP_ARGS+=(-v "$folder:$folder:ro")
  echo "[docker.sh] music folder mounted read-only"
}
build_desktop_args() {
  local user_id runtime_dir dev_song song_folder
  user_id="$(id -u)"
  runtime_dir="/run/user/$user_id"
  [[ -n "${DISPLAY:-}" ]] || { echo "[docker.sh] run needs a desktop session (DISPLAY is not set)" >&2; exit "$EXIT_USAGE"; }
  # --network host: same hostname, so the X cookie matches; phones on the LAN
  # reach the web controller the same way as with ./run.sh.
  # UTF-8 so song titles with accents (and the log's symbols) come through.
  DESKTOP_ARGS+=(--network host -e DISPLAY="$DISPLAY" -e XDG_RUNTIME_DIR="$runtime_dir" -e LANG=C.UTF-8
                 -v /tmp/.X11-unix:/tmp/.X11-unix:ro)
  if [[ -n "${XAUTHORITY:-}" && -f "$XAUTHORITY" ]]; then
    DESKTOP_ARGS+=(-v "$XAUTHORITY:/tmp/mv-xauthority:ro" -e XAUTHORITY=/tmp/mv-xauthority)
  fi
  if [[ -S "$runtime_dir/pulse/native" ]]; then
    DESKTOP_ARGS+=(-v "$runtime_dir/pulse:$runtime_dir/pulse" -e PULSE_SERVER="unix:$runtime_dir/pulse/native")
  else
    echo "[docker.sh] no sound server socket at $runtime_dir/pulse: no sound" >&2
  fi
  if [[ -S "$runtime_dir/bus" ]]; then
    DESKTOP_ARGS+=(-v "$runtime_dir/bus:$runtime_dir/bus" -e DBUS_SESSION_BUS_ADDRESS="unix:path=$runtime_dir/bus")
  fi
  if [[ -d /dev/dri ]]; then
    DESKTOP_ARGS+=(--device /dev/dri)
    add_device_group /dev/dri/*
  fi
  # The whole /dev/input folder plus a rule for its device numbers (13), so a
  # controller plugged in after start still shows up.
  if [[ -d /dev/input ]]; then
    DESKTOP_ARGS+=(-v /dev/input:/dev/input --device-cgroup-rule 'c 13:* rmw')
    add_device_group /dev/input/event*
  fi
  dev_song="$REPO_ROOT/Music_Visualizer_CK/.devsong"
  if [[ -f "$dev_song" ]]; then
    song_folder="$(dirname "$(tr -d '\n' < "$dev_song")")"
    [[ -d "$song_folder" ]] && add_music_folder "$song_folder"
  fi
  [[ -d "$HOME/Music" ]] && add_music_folder "$HOME/Music"
  local IFS=,
  DESKTOP_ARGS+=(-e MV_EXTRA_GROUPS="${DESKTOP_GROUPS[*]}")
}

# Timing checks run alone; interactive and real-screen runs take no slot.
take_docker_slot() {
  case "$command_name" in
    shell|run) ;;
    speed|alloc|soak) acquire_docker_slot "$command_name" 1 ;;
    *) acquire_docker_slot "$command_name" 0 ;;
  esac
}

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
    CONTAINER_NAME="$(docker_container_name)"
    take_docker_slot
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
    soak_limit_seconds=$("$REPO_ROOT/scripts/python" -c "print(int(float('$soak_minutes') * 60) + $SOAK_OUTER_MARGIN_SECONDS)")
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
  screenshot)
    require_image
    # One container run per distinct list of seconds; scenes sharing a list
    # run together. Order of first mention is kept.
    shot_default_seconds="" shot_size="" shot_sheet=0 shot_out="" shot_request=""
    shot_cli_scenes=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --at)      shot_default_seconds="${2:?--at needs seconds, e.g. --at 4.25,8}"; shift 2 ;;
        --size)    shot_size="${2:?--size needs WxH}"; shift 2 ;;
        --sheet)   shot_sheet=1; shift ;;
        --out)     shot_out="${2:?--out needs a folder}"; shift 2 ;;
        --request) shot_request="${2:?--request needs a file}"; shift 2 ;;
        --song|--music|--start)
          echo "[docker.sh] screenshot never uses a song: it always runs on the synthetic test pulse, so nothing personal can appear" >&2
          exit "$EXIT_USAGE" ;;
        -*)        echo "[docker.sh] unknown screenshot option: $1" >&2; exit "$EXIT_USAGE" ;;
        *)         shot_cli_scenes="${shot_cli_scenes:+$shot_cli_scenes,}$1"; shift ;;
      esac
    done
    declare -A scenes_by_seconds=()
    seconds_order=()
    add_shot() {   # add_shot <scene> <seconds list or "">
      local key="${2:-default}"
      [[ -n "${scenes_by_seconds[$key]+set}" ]] || seconds_order+=("$key")
      scenes_by_seconds[$key]="${scenes_by_seconds[$key]:+${scenes_by_seconds[$key]},}$1"
    }
    if [[ -n "$shot_cli_scenes" ]]; then
      IFS=',' read -r -a cli_scene_list <<< "$shot_cli_scenes"
      for scene in "${cli_scene_list[@]}"; do [[ -n "$scene" ]] && add_shot "$scene" ""; done
    fi
    if [[ -n "$shot_request" ]]; then
      [[ -r "$shot_request" ]] || { echo "[docker.sh] request file not readable: $shot_request" >&2; exit "$EXIT_USAGE"; }
      while read -r request_scene request_seconds _; do
        [[ -z "$request_scene" || "$request_scene" == \#* ]] && continue
        add_shot "$request_scene" "$request_seconds"
      done < "$shot_request"
    fi
    (( ${#seconds_order[@]} > 0 )) || { usage >&2; exit "$EXIT_USAGE"; }
    # Words OCR must never read in a picture: who and where this runs. They
    # stay in this container's environment and are never printed.
    forbidden_words="$(id -un 2>/dev/null || true),$(hostname 2>/dev/null || true)"
    real_name="$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f5 | cut -d, -f1 || true)"
    [[ -n "$real_name" ]] && forbidden_words="$forbidden_words,${real_name// /,}"
    shot_status=0
    for seconds_key in "${seconds_order[@]}"; do
      group_scenes="${scenes_by_seconds[$seconds_key]}"
      group_seconds="$shot_default_seconds"
      [[ "$seconds_key" != default ]] && group_seconds="$seconds_key"
      group_count=$(echo "$group_scenes" | tr ',' '\n' | grep -c .)
      group_status=0
      run_with_progress screenshot run_in_container "$((group_count * CAPTURE_TIMEOUT_SECONDS_PER_SCENE))" \
        -e SCREENSHOT_SECONDS="$group_seconds" -e SCREENSHOT_RESOLUTION="$shot_size" \
        -e SCREENSHOT_SHEET="$shot_sheet" -e SCREENSHOT_FORBIDDEN="$forbidden_words" \
        --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" screenshot "$group_scenes" || group_status=$?
      (( group_status == 0 )) || { (( shot_status == EXIT_SCREENSHOT_UNSAFE )) || shot_status=$group_status; }
    done
    shot_dir="$OUT_DIR/screenshots"
    if [[ -n "$shot_out" ]]; then
      mkdir -p "$shot_out"
      for scene_list_key in "${seconds_order[@]}"; do
        IFS=',' read -r -a group_list <<< "${scenes_by_seconds[$scene_list_key]}"
        for scene in "${group_list[@]}"; do
          cp "$shot_dir/$scene"-*.png "$shot_out/" 2>/dev/null || true
        done
      done
      shot_dir="$(cd "$shot_out" && pwd)"
    fi
    echo "[docker.sh] screenshots (exit $shot_status):"
    for scene_list_key in "${seconds_order[@]}"; do
      IFS=',' read -r -a group_list <<< "${scenes_by_seconds[$scene_list_key]}"
      for scene in "${group_list[@]}"; do
        for picture in "$shot_dir/$scene"-*.png; do [[ -f "$picture" ]] && echo "  $picture"; done
      done
    done
    exit "$shot_status"
    ;;
  lint)
    # Plain Python on the host: no image needed.
    "$REPO_ROOT/scripts/python" "$REPO_ROOT/scripts/test/frame-lint.py" "$@"
    ;;
  shell)
    require_image
    run_in_container "$SHELL_TIMEOUT_SECONDS" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" shell "$@"
    ;;
  run)
    require_image
    [[ "$(uname -s)" == Linux ]] || { echo "[docker.sh] run shows the window on a Linux desktop; elsewhere use docker compose --profile vnc" >&2; exit "$EXIT_USAGE"; }
    build_desktop_args
    run_arguments=()
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --music) [[ $# -ge 2 ]] || { usage >&2; exit "$EXIT_USAGE"; }; add_music_folder "$2"; shift 2 ;;
        --music=*) add_music_folder "${1#--music=}"; shift ;;
        *) run_arguments+=("$1"); shift ;;
      esac
    done
    run_in_container "$SHELL_TIMEOUT_SECONDS" "${DESKTOP_ARGS[@]}" \
      --entrypoint /src/docker/docker-entrypoint.sh "$IMAGE_NAME" desktop "${run_arguments[@]}"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    usage >&2
    exit "$EXIT_USAGE"
    ;;
esac
