# shellcheck shell=bash
# Sourced by scripts/docker.sh. Lets several agents run Docker checks at the
# same time without overloading the machine or spoiling timing checks.
#
# Why: the user runs several Codex and Claude workers at once (2026-12-23),
# each with its own worktree, and each one's pre-push hook starts toolchain
# containers. Headless containers need no host ports (each has its own virtual
# screen inside) and no GPU (they render on the CPU), so the shared resource
# is the CPU, and `speed`, `alloc` and `soak` measure frame times, which come
# out wrong when another container is rendering at the same time.
#
# How: a machine-wide gate file. Ordinary checks (compile, smoke, capture,
# export, ...) hold a shared lock on the gate plus one of MV_DOCKER_SLOTS slot
# files, so at most that many run together. Timing checks take the gate
# exclusively, so they run alone. Locks are flock(1) on open file descriptors:
# they vanish when the process exits, even after a crash or kill -9, so a stale
# lock can never block the next run.
#
# Settings (environment):
#   MV_DOCKER_SLOTS     how many ordinary checks may run at once
#                       (default: one per DEFAULT_CORES_PER_SLOT CPU cores, at least 1)
#   MV_DOCKER_SLOT_DIR  where the lock files live (default: per-user cache folder)
#   MV_DOCKER_NO_SLOTS=1  skip all of this (single-user debugging)

DEFAULT_CORES_PER_SLOT=4
SLOT_POLL_SECONDS=2

docker_slot_dir() {
  echo "${MV_DOCKER_SLOT_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/music-visualizer/docker-slots}"
}

docker_slot_count() {
  if [[ -n "${MV_DOCKER_SLOTS:-}" ]]; then
    echo "$MV_DOCKER_SLOTS"
    return
  fi
  local cores
  cores="$(nproc 2>/dev/null || echo 1)"
  local slots=$(( cores / DEFAULT_CORES_PER_SLOT ))
  (( slots < 1 )) && slots=1
  echo "$slots"
}

# Container names say whose run it is: mv-toolchain-<agent>-<pid>. The
# mv-toolchain- prefix is kept, because the timing log counts busy containers by it.
docker_container_name() {
  local agent="${MV_AGENT:-user}"
  agent="$(printf '%s' "$agent" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_.-' '-' | cut -c1-40)"
  echo "mv-toolchain-${agent}-$$"
}

# acquire_docker_slot <check name> <exclusive: 0|1>
# Blocks until there is room, then returns with the locks held (fd 8 = gate,
# fd 9 = slot) for the rest of this script.
acquire_docker_slot() {
  local check="$1" exclusive="$2"
  [[ "${MV_DOCKER_NO_SLOTS:-0}" == 1 ]] && return 0
  command -v flock >/dev/null 2>&1 || return 0     # no flock: behave as before
  local dir; dir="$(docker_slot_dir)"
  mkdir -p "$dir" || return 0
  exec 8>>"$dir/gate"
  if [[ "$exclusive" == 1 ]]; then
    if ! flock -xn 8; then
      echo "[docker-slots] $check measures timing: waiting until no other toolchain check is running..." >&2
      flock -x 8
    fi
    return 0
  fi
  if ! flock -sn 8; then
    echo "[docker-slots] $check: waiting for a timing check (speed/alloc/soak) to finish..." >&2
    flock -s 8
  fi
  local count slot announced=0
  count="$(docker_slot_count)"
  while :; do
    for (( slot = 1; slot <= count; slot++ )); do
      exec 9>>"$dir/slot-$slot"
      if flock -xn 9; then
        return 0
      fi
      exec 9>&-
    done
    if (( announced == 0 )); then
      echo "[docker-slots] $check: all $count slots busy, waiting (MV_DOCKER_SLOTS to change)..." >&2
      announced=1
    fi
    sleep "$SLOT_POLL_SECONDS"
  done
}
