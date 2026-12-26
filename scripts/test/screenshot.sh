#!/usr/bin/env bash
# screenshot.sh - pictures of scenes that are safe to share (container side).
#
#   scripts/docker.sh screenshot <SceneClass>[,...] [--at S[,S]] [--size WxH] [--sheet] [--out DIR]
#                                                                    (the normal way)
#
# Private by construction, then checked:
#   - audio: the synthetic test pulse only. A song is refused, no music folder
#     is mounted, and the container's copy of the sketch has no song lists,
#     setlist, text overlay or dev overrides (docker-entrypoint.sh).
#   - text: the shared HUD, the song name and the scenes' own readouts are
#     hidden (MV_CAPTURE_HIDE_HUD, hudAllowed()). The picture is the scene
#     buffer alone, so window overlays (FPS, toasts, controller guide, code
#     panels) are never in it.
#   - files: named <SceneClass>-<seconds>s.png only, with every metadata chunk
#     removed (screenshot-guard.py clean).
#   - guard: screenshot-guard.py check fails a picture on a bad name, any
#     metadata chunk, or OCR reading a path, an audio file name, the silent
#     song's name or the user's / host's name; and this script fails a scene
#     whose run did not use the test pulse.
#
# Settings (environment, set by scripts/docker.sh):
#   SCREENSHOT_SECONDS     pretend seconds to capture at      (default 4.25)
#   SCREENSHOT_RESOLUTION  render size                         (default 1280x720)
#   SCREENSHOT_SHEET=1     also <SceneClass>-sheet.png, all times in one grid
#   SCREENSHOT_OUT         results folder                      (default .docker-out/screenshots)
#   SCREENSHOT_FORBIDDEN   extra words OCR must never read (comma separated)
#
# Exit status: 0 every picture clean, 2 a run did not finish, 3 a picture
# failed the guard (it is deleted), 64 usage.
set -euo pipefail
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/test/)

# Midway between beats of the 120 BPM test pulse, a few seconds in: warm-up is
# over and the scene is moving.
DEFAULT_SECONDS="4.25"
DEFAULT_RESOLUTION="1280x720"
SECONDS_LIST="${SCREENSHOT_SECONDS:-$DEFAULT_SECONDS}"
RESOLUTION="${SCREENSHOT_RESOLUTION:-$DEFAULT_RESOLUTION}"
OUT_DIR="${SCREENSHOT_OUT:-$(pwd)/.docker-out/screenshots}"
RAW_DIR="$(mktemp -d)"
GUARD=(python3 scripts/test/screenshot-guard.py)
EXIT_RUN_FAILED=2
EXIT_GUARD_FAILED=3
EXIT_USAGE=64
SCENE_NAME_PATTERN='^[A-Za-z][A-Za-z0-9]*$'
SECONDS_PATTERN='^[0-9]+(\.[0-9]+)?(,[0-9]+(\.[0-9]+)?)*$'
RESOLUTION_PATTERN='^[0-9]+x[0-9]+$'

say() { echo "[screenshot] $*"; }
trap 'rm -rf "$RAW_DIR"' EXIT

if [[ $# -lt 1 ]]; then sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//' >&2; exit "$EXIT_USAGE"; fi
if [[ ! -f /.dockerenv && "${MV_SPEED_ALLOW_HOST:-}" != "1" ]]; then
  say "opens a sketch window: run it with scripts/docker.sh screenshot"; exit "$EXIT_USAGE"
fi
if [[ -n "${MV_CAPTURE_SONG:-}" ]]; then
  say "refused: a song is set (MV_CAPTURE_SONG). Screenshots use the test pulse only."; exit "$EXIT_USAGE"
fi
# OCR is the last line of defence for text a scene draws itself. Without it
# there is no checked picture to hand out, so refuse before any run starts.
if ! command -v tesseract >/dev/null 2>&1; then
  say "refused: no tesseract in this toolchain image; rebuild with scripts/docker.sh build"; exit "$EXIT_GUARD_FAILED"
fi
[[ "$SECONDS_LIST" =~ $SECONDS_PATTERN ]] || { say "bad seconds list: $SECONDS_LIST"; exit "$EXIT_USAGE"; }
[[ "$RESOLUTION" =~ $RESOLUTION_PATTERN ]] || { say "bad size: $RESOLUTION (use WxH)"; exit "$EXIT_USAGE"; }

IFS=',' read -r -a scene_list <<< "$*"
for scene in "${scene_list[@]}"; do
  [[ "$scene" =~ $SCENE_NAME_PATTERN ]] || { say "bad scene name: use the class name, e.g. Original3DScene"; exit "$EXIT_USAGE"; }
done

mkdir -p "$OUT_DIR"
capture_status=0
CAPTURE_OUT="$RAW_DIR" CAPTURE_SECONDS="$SECONDS_LIST" CAPTURE_RESOLUTION="$RESOLUTION" \
  bash scripts/test/capture-scene.sh "$*" > "$RAW_DIR/capture.out" 2>&1 || capture_status=$?
# Only the verdict lines: the capture output never names a song here, but keep
# the report short and free of container paths.
grep -E "^\[capture\]" "$RAW_DIR/capture.out" | sed -E "s#$RAW_DIR/?##g" || true

overall_status=0
(( capture_status == 0 )) || overall_status=$EXIT_RUN_FAILED
written=()
for scene in "${scene_list[@]}"; do
  scene_raw="$RAW_DIR/$scene"
  [[ -d "$scene_raw" ]] || continue
  # The run must have heard the synthetic pulse: no song loaded, ever.
  if grep -q "\[CAPTURE\] song loaded\|\[CAPTURE\] ERROR: could not load the song" "$scene_raw.log" \
     || ! grep -qF "[capture] $scene (test pulse)" "$RAW_DIR/capture.out"; then
    say "FAIL $scene: the run did not use the test pulse; no pictures kept"
    overall_status=$EXIT_GUARD_FAILED; continue
  fi
  rm -f "$OUT_DIR/$scene"-*.png
  for raw_picture in "$scene_raw"/*s.png; do
    [[ -f "$raw_picture" ]] || continue
    seconds="$(basename "$raw_picture" s.png)"
    seconds="$(awk -v value="$seconds" 'BEGIN { printf "%g", value }')"   # 04.25 -> 4.25
    target="$OUT_DIR/$scene-${seconds}s.png"
    if ! "${GUARD[@]}" clean "$raw_picture" "$target"; then
      say "FAIL $scene: could not clean a picture; no pictures kept"
      rm -f "$target" "${written[@]}"
      exit "$EXIT_GUARD_FAILED"
    fi
    written+=("$target")
  done
  if [[ "${SCREENSHOT_SHEET:-0}" == 1 && -f "$scene_raw/sheet.png" ]]; then
    if ! "${GUARD[@]}" clean "$scene_raw/sheet.png" "$OUT_DIR/$scene-sheet.png"; then
      say "FAIL $scene: could not clean the sheet; no pictures kept"
      rm -f "$OUT_DIR/$scene-sheet.png" "${written[@]}"
      exit "$EXIT_GUARD_FAILED"
    fi
    written+=("$OUT_DIR/$scene-sheet.png")
  fi
done

if (( ${#written[@]} > 0 )); then
  guard_status=0
  SCREENSHOT_REQUIRE_OCR=1 "${GUARD[@]}" check "${written[@]}" > "$RAW_DIR/guard.out" 2>&1 || guard_status=$?
  sed "s#$OUT_DIR/##" "$RAW_DIR/guard.out"
  if (( guard_status != 0 )) && ! grep -q "^\[guard\] FAIL" "$RAW_DIR/guard.out"; then
    # A crash or a missing OCR must not hand out unchecked pictures.
    say "FAIL: the privacy guard did not finish; no pictures kept"
    rm -f "${written[@]}"
    overall_status=$EXIT_GUARD_FAILED
  elif grep -q "^\[guard\] FAIL" "$RAW_DIR/guard.out"; then
    # A failed picture is never left behind for someone to share by mistake.
    grep "^\[guard\] FAIL" "$RAW_DIR/guard.out" | sed -E 's/^\[guard\] FAIL ([^:]*):.*/\1/' | while IFS= read -r bad; do rm -f "$bad"; done
    overall_status=$EXIT_GUARD_FAILED
  fi
fi
(( ${#written[@]} > 0 )) || { say "no pictures were made"; (( overall_status != 0 )) || overall_status=$EXIT_RUN_FAILED; }
exit "$overall_status"
