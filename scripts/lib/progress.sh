# scripts/lib/progress.sh - progress, time estimates and a "still alive" signal
# for long Docker steps. Sourced by scripts/docker.sh; not run on its own.
#
#   run_with_progress <step name> <command...>
#
# Before the step: when it started and how long the last successful run took.
# During: every output line passes through; smoke scene lines get "n of N";
# if nothing is printed for a while a heartbeat line says it is still working,
# and after a long silence that it may be stuck (with the last line seen).
# After: how long it took. Successful durations are saved in
# .docker-out/timings/ so the next estimate comes from this machine.

QUIET_SECONDS_BEFORE_HEARTBEAT=30
QUIET_SECONDS_BEFORE_STUCK_WARNING=180
HEARTBEAT_CHECK_SECONDS=10
SMOKE_SCENE_LINE='^\[SMOKE\] scene [0-9]+ .* done'

format_duration() {
  local total_seconds="$1"
  printf '%dm%02ds' $((total_seconds / 60)) $((total_seconds % 60))
}

# Prints "still working" lines while the step is quiet. Runs in the background.
watch_for_silence() {
  local step="$1" started_at="$2" expected_seconds="$3" last_line_file="$4"
  local warned_stuck=0
  while sleep "$HEARTBEAT_CHECK_SECONDS"; do
    local now quiet elapsed
    now=$(date +%s)
    quiet=$((now - $(stat -c %Y "$last_line_file")))
    elapsed=$((now - started_at))
    if (( quiet >= QUIET_SECONDS_BEFORE_STUCK_WARNING && warned_stuck == 0 )); then
      warned_stuck=1
      echo "[docker.sh] $step: no output for $(format_duration "$quiet") - it may be stuck." >&2
      echo "[docker.sh]   last line: $(cat "$last_line_file")" >&2
      echo "[docker.sh]   it stops itself at its time limit; Ctrl+C to stop now." >&2
    elif (( quiet >= QUIET_SECONDS_BEFORE_HEARTBEAT && quiet % QUIET_SECONDS_BEFORE_HEARTBEAT < HEARTBEAT_CHECK_SECONDS )); then
      local estimate=""
      [[ -n "$expected_seconds" ]] && estimate=" of about $(format_duration "$expected_seconds")"
      echo "[docker.sh] $step: still working, $(format_duration "$elapsed")$estimate so far" >&2
    fi
  done
}

run_with_progress() {
  local step="$1"; shift
  local timings_dir="$OUT_DIR/timings"
  local timing_file="$timings_dir/$step" scenes_file="$timings_dir/$step.scenes"
  mkdir -p "$timings_dir"

  local expected_seconds="" expected_scenes=""
  [[ -f "$timing_file" ]] && expected_seconds="$(cat "$timing_file")"
  [[ -f "$scenes_file" ]] && expected_scenes="$(cat "$scenes_file")"

  local started_at; started_at=$(date +%s)
  if [[ -n "$expected_seconds" ]]; then
    echo "[docker.sh] $step started $(date +%H:%M:%S); last time it took $(format_duration "$expected_seconds"), expect it done about $(date -d "@$((started_at + expected_seconds))" +%H:%M:%S)" >&2
  else
    echo "[docker.sh] $step started $(date +%H:%M:%S) (first timed run on this machine, no estimate yet)" >&2
  fi

  local last_line_file scenes_seen_file
  last_line_file="$(mktemp)"; scenes_seen_file="$(mktemp)"
  echo "(nothing yet)" > "$last_line_file"; echo 0 > "$scenes_seen_file"
  watch_for_silence "$step" "$started_at" "$expected_seconds" "$last_line_file" &
  local watcher_pid=$!

  set +e
  "$@" 2>&1 | while IFS= read -r line; do
    printf '%s\n' "$line" > "$last_line_file"
    if [[ "$line" =~ $SMOKE_SCENE_LINE ]]; then
      local scenes_seen=$(( $(cat "$scenes_seen_file") + 1 ))
      echo "$scenes_seen" > "$scenes_seen_file"
      local of_total=""
      [[ -n "$expected_scenes" ]] && of_total=" of $expected_scenes"
      line="$line  [$scenes_seen$of_total, $(format_duration $(( $(date +%s) - started_at )))]"
    fi
    printf '%s\n' "$line"
  done
  local status=${PIPESTATUS[0]}
  set -e

  kill "$watcher_pid" 2>/dev/null || true
  wait "$watcher_pid" 2>/dev/null || true  # killed on purpose: its 143 is not a failure
  local took=$(( $(date +%s) - started_at ))
  if (( status == 0 )); then
    echo "$took" > "$timing_file"
    (( $(cat "$scenes_seen_file") > 0 )) && cp "$scenes_seen_file" "$scenes_file"
    echo "[docker.sh] $step finished in $(format_duration "$took")" >&2
  else
    echo "[docker.sh] $step FAILED after $(format_duration "$took") (exit $status)" >&2
  fi
  rm -f "$last_line_file" "$scenes_seen_file"
  return "$status"
}
