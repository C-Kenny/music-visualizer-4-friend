#!/usr/bin/env bash
# Headless regression check for direct scripts and non-activated shells.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
source "$root/scripts/lib/python-env.sh"
cd /tmp
"$root/scripts/python" -c 'import os, sys
assert sys.prefix != sys.base_prefix
assert os.path.samefile(sys.prefix, os.environ["VIRTUAL_ENV"])
assert sys.argv[1:] == ["two words"]' 'two words'
"$root/scripts/test/affected.py" --plan README.md >/dev/null
if VIRTUAL_ENV="$root/scripts" "$root/scripts/python" -c 'pass' 2>/dev/null; then
  echo 'Invalid environment fell back to another interpreter' >&2
  exit 1
fi
