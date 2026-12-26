#!/usr/bin/env bash
# ok() only echoes and cannot fail, so "A && ok || fail" is a safe if/else here.
# shellcheck disable=SC2015
# docker-slots.sh - checks the load limits in scripts/lib/docker-slots.sh with
# a stand-in "docker" that only sleeps, so it needs no Docker and takes seconds.
#
#   bash scripts/test/docker-slots.sh      exit 0 = all checks passed
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

HOLD_SECONDS=2          # how long each fake check holds its slot
passed=0
fail() { echo "FAIL: $*" >&2; exit 1; }
ok()   { echo "PASS: $*"; passed=$((passed + 1)); }

# A fake check: take a slot the way docker.sh does, note start and end times.
cat > "$work/fake-check.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
# ok() only echoes and cannot fail, so "A && ok || fail" is a safe if/else here.
# shellcheck disable=SC2015
source "$repo_root/scripts/lib/docker-slots.sh"
acquire_docker_slot "\$1" "\$2"
echo "start \$1 \$(date +%s.%N)" >> "$work/events"
sleep $HOLD_SECONDS
echo "end \$1 \$(date +%s.%N)" >> "$work/events"
EOF
chmod +x "$work/fake-check.sh"

run_pair() {   # run_pair <slots> <name1> <excl1> <name2> <excl2>; prints overlap seconds
  : > "$work/events"
  MV_DOCKER_SLOT_DIR="$work/slots" MV_DOCKER_SLOTS="$1" "$work/fake-check.sh" "$2" "$3" 2>/dev/null &
  local first=$!
  sleep 0.3
  MV_DOCKER_SLOT_DIR="$work/slots" MV_DOCKER_SLOTS="$1" "$work/fake-check.sh" "$4" "$5" 2>/dev/null &
  wait "$first" $!
  awk -v a="$2" -v b="$4" '
    $1=="start" && $2==a {sa=$3} $1=="end" && $2==a {ea=$3}
    $1=="start" && $2==b {sb=$3} $1=="end" && $2==b {eb=$3}
    END { lo = (sa>sb)?sa:sb; hi = (ea<eb)?ea:eb; o = hi-lo; if (o<0) o=0; printf "%.1f\n", o }' "$work/events"
}

overlap="$(run_pair 2 smoke-a 0 smoke-b 0)"
awk -v o="$overlap" 'BEGIN{exit !(o > 1)}' && ok "2 slots: two checks run together (overlap ${overlap}s)" || fail "2 slots should overlap, got ${overlap}s"

overlap="$(run_pair 1 smoke-a 0 smoke-b 0)"
[[ "$overlap" == "0.0" ]] && ok "1 slot: the second check waits" || fail "1 slot overlapped ${overlap}s"

overlap="$(run_pair 4 smoke 0 speed 1)"
[[ "$overlap" == "0.0" ]] && ok "speed waits for a running smoke test" || fail "speed overlapped smoke ${overlap}s"

overlap="$(run_pair 4 speed 1 compile 0)"
[[ "$overlap" == "0.0" ]] && ok "compile waits for a running speed check" || fail "compile overlapped speed ${overlap}s"

# A killed run must not leave a stale lock behind. Its children inherit the
# lock (a still-running container still loads the machine, so that is
# right), so kill the whole process group, the way an aborted run ends.
MV_DOCKER_SLOT_DIR="$work/slots" MV_DOCKER_SLOTS=1 setsid "$work/fake-check.sh" victim 0 2>/dev/null &
victim=$!
sleep 0.3
kill -9 -- "-$victim" 2>/dev/null || true
wait "$victim" 2>/dev/null || true
start=$(date +%s)
MV_DOCKER_SLOT_DIR="$work/slots" MV_DOCKER_SLOTS=1 "$work/fake-check.sh" next 0 2>/dev/null
(( $(date +%s) - start <= HOLD_SECONDS + 1 )) && ok "a killed holder frees its slot at once" || fail "slot stayed locked after kill -9"

# Container names carry the agent name, safely.
name="$(MV_AGENT='Mv Issue/84 "x"' bash -c "source '$repo_root/scripts/lib/docker-slots.sh'; docker_container_name")"
[[ "$name" =~ ^mv-toolchain-[a-z0-9_.-]+-[0-9]+$ && "$name" == mv-toolchain-mv-issue-84* ]] \
  && ok "container name from agent: $name" || fail "bad container name: $name"

echo "$passed checks passed"
