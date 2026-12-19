#!/usr/bin/env bash
# install-processing.sh - give this project its own Processing, like a venv.
#
#   bash scripts/dev/install-processing.sh            install (or repair)
#   bash scripts/dev/install-processing.sh --remove   delete it again
#   bash scripts/dev/install-processing.sh --status   what run.sh will use
#
# Downloads the portable Processing 4.5.2 for Linux (the exact build CI and
# Docker use), checks its SHA-256, and unpacks it into the main checkout's
# gitignored .tools/processing-4.5.2/:
#
#   .tools/processing-4.5.2/
#     Processing/          the app, with its own Java (never updates itself)
#     settings/            its preferences (instead of ~/.config/processing)
#     sketchbook/libraries the bundled libraries (instead of ~/sketchbook)
#
# Nothing outside .tools/ is written: no root, no snap, no ~/.config, no
# ~/sketchbook. Deleting the folder undoes it. run.sh and show.sh use it
# automatically once it exists (scripts/dev/processing.sh).
# Why and how: documentation/architecture/06_local_toolchain.md
set -euo pipefail

source "$(dirname "$0")/processing.sh"

# Same URL as .github/workflows/*.yml and docker/Dockerfile.
DOWNLOAD_URL="https://github.com/processing/processing4/releases/download/processing-1313-4.5.2/processing-4.5.2-linux-x64-portable.zip"
# SHA-256 of that zip, checked before anything is unpacked. Change both
# together when moving to a new Processing version.
DOWNLOAD_SHA256="5d5ce0f5a59cffc86f12b49997184434f554ff546932323f148aad92626bc3ff"

say() { echo "[install-processing] $*"; }

case "${1:-}" in
  --remove)
    if [[ -d "$MV_LOCAL_PROCESSING" ]]; then
      rm -rf "$MV_LOCAL_PROCESSING"
      say "removed $MV_LOCAL_PROCESSING; run.sh falls back to: $(processing_source)"
    else
      say "nothing to remove ($MV_LOCAL_PROCESSING does not exist)"
    fi
    exit 0 ;;
  --status)
    say "run.sh / show.sh use: $(processing_source)"
    exit 0 ;;
  "") ;;
  *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

if [[ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]]; then
  say "only Linux x86_64 is set up so far (this is $(uname -s)-$(uname -m))"
  exit 1
fi

if have_local_processing; then
  say "already installed: $MV_LOCAL_PROCESSING"
else
  staging="$MV_LOCAL_PROCESSING.partial"
  rm -rf "$staging"
  mkdir -p "$staging"
  say "downloading Processing $MV_PROCESSING_VERSION (about 500 MB)..."
  curl -fL --progress-bar -o "$staging/processing.zip" "$DOWNLOAD_URL"
  got="$(sha256sum "$staging/processing.zip" | cut -d' ' -f1)"
  if [[ "$got" != "$DOWNLOAD_SHA256" ]]; then
    rm -rf "$staging"
    say "ERROR: checksum mismatch, nothing installed"
    say "  expected $DOWNLOAD_SHA256"
    say "  got      $got"
    exit 1
  fi
  say "checksum OK, unpacking"
  unzip -q "$staging/processing.zip" -d "$staging"
  rm "$staging/processing.zip"
  # Processing's own portable mode: lib/settings.txt next to its resources
  # moves the preferences folder. Without it the app (not the command line,
  # which saves nothing) would share ~/.config/processing with the snap.
  mkdir -p "$staging/settings" "$staging/sketchbook"
  mkdir -p "$staging/Processing/lib/app/resources/lib"
  printf 'settings.path=%s\n' "$MV_LOCAL_PROCESSING/settings" \
    > "$staging/Processing/lib/app/resources/lib/settings.txt"
  rm -rf "$MV_LOCAL_PROCESSING"
  mv "$staging" "$MV_LOCAL_PROCESSING"
  say "installed: $MV_LOCAL_PROCESSING"
fi

mv_refresh_local_libraries
say "libraries: $(ls "$MV_LOCAL_SKETCHBOOK/libraries" | tr '\n' ' ')"
say "run.sh / show.sh now use: $(processing_source)"
