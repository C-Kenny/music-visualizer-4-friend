#!/usr/bin/env bash
# Download the community MilkDrop preset packs for THIS machine.
#
#   bash scripts/milkdrop/fetch-presets.sh [target-folder]
#
# Default target: Music_Visualizer_CK/milkdrop (the dev user-data folder that
# run.sh uses, gitignored). For an installed app pass its user data folder's
# milkdrop directory, or point MV_MILK_DIR at wherever you put them.
#
# Why a download and never a commit: these presets have no licence. Their
# authors hold the copyright and projectM only "assumes" public domain (see
# the pack's LICENSE.md). Like skyboxes, they stay on the machine that fetched
# them and are never committed or shipped in a release.
set -euo pipefail
cd "$(dirname "$0")/../.."
target="${1:-Music_Visualizer_CK/milkdrop}"
mkdir -p "$target"
fetch() {  # repo folder
  if [[ -d "$target/$2/.git" ]]; then
    git -C "$target/$2" pull --ff-only --quiet
  else
    git clone --depth 1 --quiet "https://github.com/projectM-visualizer/$1.git" "$target/$2"
  fi
  echo "[milkdrop] $2: $(find "$target/$2" -name '*.milk' | wc -l) presets"
}
fetch presets-cream-of-the-crop cream-of-the-crop
# Textures many presets sample. The helper finds them in <target>/textures.
if [[ -d "$target/textures/.git" ]]; then
  git -C "$target/textures" pull --ff-only --quiet
else
  git clone --depth 1 --quiet https://github.com/projectM-visualizer/presets-milkdrop-texture-pack.git "$target/textures"
fi
echo "[milkdrop] textures: $(find "$target/textures" -type f \( -iname '*.jpg' -o -iname '*.png' -o -iname '*.tga' -o -iname '*.bmp' \) | wc -l) files"
echo "[milkdrop] done: $target (not tracked by git; never commit or ship these)"
