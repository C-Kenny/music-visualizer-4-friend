# Sourced by run.sh and show.sh: load per-machine performance settings from
# config/performance.env (gitignored, copy config/performance.env.example).
#
# Only plain MV_NAME=value lines are read, and nothing is evaluated, so the
# file cannot run commands. A value already set in the environment wins, so a
# one-off `MV_MILK_SIZE=1920x1080 ./run.sh` still overrides the file.
# Stopgap until the settings engine/UI exists: keep the names identical then.
load_performance_env() {
  local file="${1:-}" root line name value
  if [[ -z "$file" ]]; then
    root="$(dirname "${BASH_SOURCE[0]}")/../.."
    file="$root/config/performance.env"
    # Keep existing installations working until their settings are moved.
    [[ -f "$file" ]] || file="$root/performance.env"
  fi
  [[ -f "$file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%%#*}"                                  # drop comments
    line="${line#"${line%%[![:space:]]*}"}"             # trim leading space
    line="${line%"${line##*[![:space:]]}"}"             # trim trailing space
    [[ "$line" =~ ^(MV_[A-Z0-9_]+)=(.*)$ ]] || continue
    name="${BASH_REMATCH[1]}"; value="${BASH_REMATCH[2]}"
    value="${value%\"}"; value="${value#\"}"
    [[ -n "${!name+set}" ]] && continue                 # environment wins
    export "$name=$value"
    echo "[performance.env] $name=$value"
  done < "$file"
}
