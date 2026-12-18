# Sourced by run.sh and show.sh: load per-machine performance settings from
# performance.env in the repo root (gitignored; copy performance.env.example).
#
# Only plain MV_NAME=value lines are read, and nothing is evaluated, so the
# file cannot run commands. A value already set in the environment wins, so a
# one-off `MV_MILK_SIZE=1920x1080 ./run.sh` still overrides the file.
# Stopgap until the settings engine/UI exists: keep the names identical then.
load_performance_env() {
  local file="${1:-performance.env}" line name value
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
