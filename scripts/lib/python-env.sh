# Sourced by Bash entry points. Docker mounts the host checkout read-only,
# so prefer the image's environment or an explicitly activated virtualenv.
mv_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)" || exit 1
export VIRTUAL_ENV="${VIRTUAL_ENV:-$mv_root/.venv}"
if [[ ! -f "$VIRTUAL_ENV/pyvenv.cfg" || ! -x "$VIRTUAL_ENV/bin/python3" ]]; then
  echo 'Python virtual environment required. Run ./setup.sh once (or uv venv .venv in the checkout root, or activate a virtualenv). For Docker, rebuild the image.' >&2
  exit 1
fi
export PATH="$VIRTUAL_ENV/bin:$PATH"
unset PYTHONHOME mv_root
