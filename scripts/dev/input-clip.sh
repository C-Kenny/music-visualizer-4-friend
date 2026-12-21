#!/usr/bin/env bash
# input-clip.sh - the README "You play it too" clip: four scenes in a 2x2
# grid with one big controller laid over the middle, all reacting to the same
# inputs at the same moment.
#
#   scripts/dev/input-clip.sh capture Scene1,Scene2,Scene3,Scene4      # headless, in Docker (~1 min a scene)
#   scripts/dev/input-clip.sh grid DIR1 DIR2 DIR3 DIR4 out.webp         # frame folders -> one WebP
#
# capture runs the sketch in the toolchain image with a scripted pad
# (MV_DEMO_SCRIPT, see DemoInputDriver.pde) and the synthetic test beat, so no
# window opens and no song is needed. Frames land in .docker-out/capture/<Scene>/.
# grid puts the four scenes in the cells and lays a see-through controller
# over the centre, the active input lit up (scripts/dev/make_input_overlays.py,
# rendered with headless Chrome on a transparent page). One file, so the
# scenes and the controller can never drift apart the way separate
# animations would; Markdown cannot layer images, so the layering is baked in.
#
# Deps: docker (toolchain image built), ffmpeg with libwebp, google-chrome.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/dev/)

# One timeline drives both the pad and the controller panel. Scene seconds.
SCRIPT="3:lup,5.5:lleft,8:a,10.5:x"
FIRST_SECOND=2; LAST_SECOND=13; FPS=25
CELL_W=472; CELL_GAP=8      # two cells of 472 px plus gaps -> 960 px wide
BG_COLOUR=0x0d1117
PANEL_DIR=".docker-out/input-panels"

case "${1:-}" in
  capture)
    scenes="${2:?usage: input-clip.sh capture Scene1,Scene2,Scene3}"
    seconds=$(python3 -c "print(','.join(f'{$FIRST_SECOND+i/$FPS:.2f}' for i in range(($LAST_SECOND-$FIRST_SECOND)*$FPS+1)))")
    docker run --rm --init -v "$PWD:/src:ro" -v "$PWD/.docker-out:/out" \
      -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
      -e CAPTURE_SECONDS="$seconds" -e MV_DEMO_SCRIPT="$SCRIPT" \
      --entrypoint /src/docker/docker-entrypoint.sh music-visualizer-toolchain:4.5.2 capture "$scenes"
    ;;
  grid)
    [[ $# -eq 6 ]] || { echo "usage: input-clip.sh grid DIR1 DIR2 DIR3 DIR4 out.webp" >&2; exit 64; }
    dir1="$2"; dir2="$3"; dir3="$4"; dir4="$5"; out="$6"
    clip_seconds=$((LAST_SECOND - FIRST_SECOND))
    python3 scripts/dev/make_input_overlays.py "$PANEL_DIR" >/dev/null
    for action in idle lup lleft a x; do
      google-chrome --headless=new --disable-gpu --no-first-run --hide-scrollbars \
        --default-background-color=00000000 \
        --user-data-dir="$PANEL_DIR/.chrome" --window-size=960,540 \
        --screenshot="$PANEL_DIR/$action.png" "file://$PWD/$PANEL_DIR/$action.svg" >/dev/null 2>&1
    done
    cell="scale=$CELL_W:-2:flags=lanczos,pad=iw+$CELL_GAP:ih+$CELL_GAP:$((CELL_GAP / 2)):$((CELL_GAP / 2)):color=$BG_COLOUR"
    # Panel times = SCRIPT minus FIRST_SECOND (1, 3.5, 6, 8.5): change both together.
    # Inputs 0-3: scenes. 4-8: controller panels (idle, lup, lleft, a, x), with alpha.
    ffmpeg -loglevel error -y \
      -framerate "$FPS" -pattern_type glob -i "$dir1/[0-9]*s.png" \
      -framerate "$FPS" -pattern_type glob -i "$dir2/[0-9]*s.png" \
      -framerate "$FPS" -pattern_type glob -i "$dir3/[0-9]*s.png" \
      -framerate "$FPS" -pattern_type glob -i "$dir4/[0-9]*s.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/idle.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/lup.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/lleft.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/a.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/x.png" \
      -filter_complex "
        [0]$cell[s1];[1]$cell[s2];[2]$cell[s3];[3]$cell[s4];
        [s1][s2][s3][s4]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0:shortest=1[scenes];
        [scenes][4]overlay=(W-w)/2:(H-h)/2:shortest=1[o0];
        [o0][5]overlay=(W-w)/2:(H-h)/2:enable='between(t,1,3.5)'[o1];
        [o1][6]overlay=(W-w)/2:(H-h)/2:enable='between(t,3.5,6)'[o2];
        [o2][7]overlay=(W-w)/2:(H-h)/2:enable='between(t,6,8.5)'[o3];
        [o3][8]overlay=(W-w)/2:(H-h)/2:enable='gte(t,8.5)'" \
      -c:v libwebp_anim -quality 65 -compression_level 4 -loop 0 "$out"
    echo "Wrote $out"
    ;;
  *) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 64 ;;
esac
