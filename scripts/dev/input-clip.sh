#!/usr/bin/env bash
# input-clip.sh - README clips that show a scene reacting to the controller.
#
#   scripts/dev/input-clip.sh capture Scene1,Scene2      # headless, in Docker (~1 min a scene)
#   scripts/dev/input-clip.sh clip Scene out.webp [crop] # frames + controller badge -> WebP
#
# capture runs the sketch in the toolchain image with a scripted pad
# (MV_DEMO_SCRIPT, see DemoInputDriver.pde) and the synthetic test beat, so no
# window opens and no song is needed. clip lays a small controller badge over
# the frames, lit up for the input of the moment (scripts/dev/make_input_overlays.py,
# rendered with headless Chrome). Pass crop, e.g. crop=814:458:73:62, for scenes
# that draw their own text in the corners.
#
# Deps: docker (toolchain image built), ffmpeg with libwebp, google-chrome.
set -euo pipefail
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/dev/)

# One timeline drives both the pad and the badges. Scene seconds.
SCRIPT="3:lup,5.5:lleft,8:a,10.5:x"
FIRST_SECOND=2; LAST_SECOND=13; FPS=25
BADGE_SCALE=0.62          # badge width as a share of its 1.4x render, on a 960 px frame
OUT_WIDTH=480
FRAMES_DIR=".docker-out/capture"
BADGE_DIR=".docker-out/input-badges"

case "${1:-}" in
  capture)
    scenes="${2:?usage: input-clip.sh capture Scene1,Scene2}"
    seconds=$(python3 -c "print(','.join(f'{$FIRST_SECOND+i/$FPS:.2f}' for i in range(($LAST_SECOND-$FIRST_SECOND)*$FPS+1)))")
    docker run --rm --init -v "$PWD:/src:ro" -v "$PWD/.docker-out:/out" \
      -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
      -e CAPTURE_SECONDS="$seconds" -e MV_DEMO_SCRIPT="$SCRIPT" \
      --entrypoint /src/docker/docker-entrypoint.sh music-visualizer-toolchain:4.5.2 capture "$scenes"
    ;;
  clip)
    scene="${2:?usage: input-clip.sh clip Scene out.webp [crop]}"; out="${3:?output .webp}"; crop="${4:-null}"
    python3 scripts/dev/make_input_overlays.py "$BADGE_DIR" >/dev/null
    for action in idle lup lleft a x; do
      [[ -f "$BADGE_DIR/$action.png" ]] && continue
      google-chrome --headless=new --disable-gpu --no-first-run --hide-scrollbars \
        --user-data-dir="$BADGE_DIR/.chrome" --default-background-color=00000000 \
        --force-device-scale-factor=1.4 --window-size=340,112 \
        --screenshot="$BADGE_DIR/$action.png" "file://$PWD/$BADGE_DIR/$action.svg" >/dev/null 2>&1
    done
    # Badge times = SCRIPT minus FIRST_SECOND (1, 3.5, 6, 8.5): change both together.
    ffmpeg -loglevel error -y -framerate "$FPS" -pattern_type glob -i "$FRAMES_DIR/$scene/[0-9]*s.png" \
      -i "$BADGE_DIR/idle.png" -i "$BADGE_DIR/lup.png" -i "$BADGE_DIR/lleft.png" -i "$BADGE_DIR/a.png" -i "$BADGE_DIR/x.png" \
      -filter_complex "
        [0]$crop[v];
        [1]scale=iw*$BADGE_SCALE:-1[b1];[2]scale=iw*$BADGE_SCALE:-1[b2];[3]scale=iw*$BADGE_SCALE:-1[b3];
        [4]scale=iw*$BADGE_SCALE:-1[b4];[5]scale=iw*$BADGE_SCALE:-1[b5];
        [v][b1]overlay=14:H-h-14:enable='lt(t,1)'[v1];
        [v1][b2]overlay=14:H-h-14:enable='between(t,1,3.5)'[v2];
        [v2][b3]overlay=14:H-h-14:enable='between(t,3.5,6)'[v3];
        [v3][b4]overlay=14:H-h-14:enable='between(t,6,8.5)'[v4];
        [v4][b5]overlay=14:H-h-14:enable='gte(t,8.5)',scale=$OUT_WIDTH:-1:flags=lanczos" \
      -c:v libwebp_anim -quality 70 -compression_level 4 -loop 0 "$out"
    echo "Wrote $out"
    ;;
  *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 64 ;;
esac
