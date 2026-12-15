#!/usr/bin/env bash
# input-clip.sh - the README "You play it too" grid: a controller next to
# three scenes, all reacting to the same inputs at the same moment.
#
#   scripts/dev/input-clip.sh capture Scene1,Scene2,Scene3          # headless, in Docker (~1 min a scene)
#   scripts/dev/input-clip.sh grid DIR1 DIR2 DIR3 out.webp           # frame folders -> one WebP
#
# capture runs the sketch in the toolchain image with a scripted pad
# (MV_DEMO_SCRIPT, see DemoInputDriver.pde) and the synthetic test beat, so no
# window opens and no song is needed. Frames land in .docker-out/capture/<Scene>/.
# grid puts a big controller in the top-left cell, the active input lit up
# (scripts/dev/make_input_overlays.py, rendered with headless Chrome), and the
# three scenes in the other cells. One file, so the four cells can never drift
# apart the way four separate animations would.
#
# Deps: docker (toolchain image built), ffmpeg with libwebp, google-chrome.
set -euo pipefail
cd "$(dirname "$0")/../.."   # repo root (this file lives in scripts/dev/)

# One timeline drives both the pad and the controller panel. Scene seconds.
SCRIPT="3:lup,5.5:lleft,8:a,10.5:x"
FIRST_SECOND=2; LAST_SECOND=13; FPS=25
CELL_W=472; CELL_GAP=8      # four cells of 472 px plus gaps -> 960 px wide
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
    [[ $# -eq 5 ]] || { echo "usage: input-clip.sh grid DIR1 DIR2 DIR3 out.webp" >&2; exit 64; }
    dir1="$2"; dir2="$3"; dir3="$4"; out="$5"
    clip_seconds=$((LAST_SECOND - FIRST_SECOND))
    python3 scripts/dev/make_input_overlays.py "$PANEL_DIR" >/dev/null
    for action in idle lup lleft a x; do
      google-chrome --headless=new --disable-gpu --no-first-run --hide-scrollbars \
        --user-data-dir="$PANEL_DIR/.chrome" --window-size=960,540 \
        --screenshot="$PANEL_DIR/$action.png" "file://$PWD/$PANEL_DIR/$action.svg" >/dev/null 2>&1
    done
    cell="scale=$CELL_W:-2:flags=lanczos,pad=iw+$CELL_GAP:ih+$CELL_GAP:$((CELL_GAP / 2)):$((CELL_GAP / 2)):color=$BG_COLOUR"
    # Panel times = SCRIPT minus FIRST_SECOND (1, 3.5, 6, 8.5): change both together.
    ffmpeg -loglevel error -y \
      -framerate "$FPS" -pattern_type glob -i "$dir1/[0-9]*s.png" \
      -framerate "$FPS" -pattern_type glob -i "$dir2/[0-9]*s.png" \
      -framerate "$FPS" -pattern_type glob -i "$dir3/[0-9]*s.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/idle.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/lup.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/lleft.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/a.png" \
      -loop 1 -framerate "$FPS" -t "$clip_seconds" -i "$PANEL_DIR/x.png" \
      -filter_complex "
        [3][4]overlay=enable='between(t,1,3.5)'[p1];
        [p1][5]overlay=enable='between(t,3.5,6)'[p2];
        [p2][6]overlay=enable='between(t,6,8.5)'[p3];
        [p3][7]overlay=enable='gte(t,8.5)',$cell[pad];
        [0]$cell[s1];[1]$cell[s2];[2]$cell[s3];
        [pad][s1][s2][s3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0:shortest=1" \
      -c:v libwebp_anim -quality 65 -compression_level 4 -loop 0 "$out"
    echo "Wrote $out"
    ;;
  *) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 64 ;;
esac
