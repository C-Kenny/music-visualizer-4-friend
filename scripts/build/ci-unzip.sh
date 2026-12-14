#!/usr/bin/env bash
# ci-unzip.sh ZIP DEST - extract a .zip with whatever tool the machine has.
# GitHub's windows-latest image dropped `unzip` from Git Bash (the 2.6.0
# Windows release build failed with "unzip: command not found"), so fall back
# to 7-Zip, then PowerShell. Existing files are overwritten (like unzip -o).
set -euo pipefail
zip_file="$1"
destination="$2"
mkdir -p "$destination"
if command -v unzip >/dev/null; then
  unzip -qo "$zip_file" -d "$destination"
elif command -v 7z >/dev/null; then
  7z x -y -bso0 -bsp0 "$zip_file" -o"$destination"
elif command -v powershell >/dev/null; then
  windows_zip=$(cygpath -w "$zip_file")
  windows_destination=$(cygpath -w "$destination")
  powershell -NoProfile -Command "Expand-Archive -Force -Path '$windows_zip' -DestinationPath '$windows_destination'"
else
  echo "ci-unzip.sh: no unzip, 7z or powershell on this machine" >&2
  exit 1
fi
