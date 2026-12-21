#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""make_input_overlays.py - controller panels for the README "You play it too" clip.

One 960x540 SVG per scripted action (see MV_DEMO_SCRIPT in DemoInputDriver.pde):
a big controller with the active input glowing, and no text. The recipe in
scripts/dev/input-clip.sh lays them over four scenes, timed by the same script.

    python3 scripts/dev/make_input_overlays.py OUT_DIR             # see-through, for laying over scenes
    python3 scripts/dev/make_input_overlays.py OUT_DIR --opaque    # dark background, a grid cell of its own
"""
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "documentation/controller/xbox-control-for-one-front.svg"
source_text = SOURCE.read_text(encoding="iso-8859-1")
outline = re.sub(r"\s+", " ", source_text[source_text.index("<g>"):source_text.rindex("</svg>")])

PANEL_W, PANEL_H = 960, 540
PAD_SCALE_OPAQUE = 1.08               # 580-unit drawing -> 626 px wide, fills its cell
PAD_SCALE_OVERLAY = 0.55              # -> 320 px of 960, a third: scenes stay the main subject
DRAWING_WIDTH, DRAWING_MIDDLE_Y = 580, 287   # silhouette width, vertical middle
SHADOW_OPACITY = 0.35                 # light dark halo: keeps the edge readable, scenes still show
SHADOW_BLUR = 12
BODY_OPACITY_OVERLAY = 0.5            # scenes show clearly through the pad body
# The small overlay pad shrinks the glow too; grow only the soft halo round a
# pressed input (buttons keep their size) so it still catches the eye.
FACE_HALO_RADIUS = 42                 # drawing units, at full size
HALO_GROW_OVERLAY = 1.7
HALO_OPACITY = 0.4
HALO_OPACITY_OVERLAY = 0.55
GLOW = "#7ee787"
BG = "#0d1117"
FONT = 'font-family="Segoe UI, Helvetica, Arial, sans-serif"'

LEFT_STICK = (142, 211); STICK_RING = 43
ARROW_LENGTH = 105
ARROWS = {"lup": (0, -1), "lleft": (-1, 0), "ldown": (0, 1), "lright": (1, 0)}
# Face buttons in the drawing's units, clockwise from the top, with pad colours.
FACE = {"y": (438, 174, "#f5c542"), "b": (479, 212, "#f0524d"),
        "a": (438, 252, "#5cc96b"), "x": (400, 212, "#4a90e2")}
BUTTON_FACE_RADIUS = 16
LETTER_SIZE = 25
ACTIONS = ["idle", "lup", "lleft", "ldown", "lright", "a", "b", "x", "y"]


def face_buttons(pressed, halo_grow=1.0, halo_opacity=HALO_OPACITY):
    parts = []
    for letter, (x, y, colour) in FACE.items():
        if letter == pressed:
            parts.append(f'<circle cx="{x}" cy="{y}" r="{FACE_HALO_RADIUS * halo_grow:.0f}" fill="{colour}" fill-opacity="{halo_opacity}"/>'
                         f'<circle cx="{x}" cy="{y}" r="{BUTTON_FACE_RADIUS + 9}" fill="{colour}"/>'
                         f'<text x="{x}" y="{y + LETTER_SIZE * 0.36:.1f}" text-anchor="middle" {FONT} '
                         f'font-size="{LETTER_SIZE}" font-weight="800" fill="{BG}">{letter.upper()}</text>')
        else:
            parts.append(f'<circle cx="{x}" cy="{y}" r="{BUTTON_FACE_RADIUS}" fill="#1b1f24"/>'
                         f'<text x="{x}" y="{y + LETTER_SIZE * 0.36:.1f}" text-anchor="middle" {FONT} '
                         f'font-size="{LETTER_SIZE}" font-weight="800" fill="{colour}">{letter.upper()}</text>')
    return "".join(parts)


def stick(action, halo_grow=1.0, halo_opacity=0.35):
    if action not in ARROWS:
        return ""
    dx, dy = ARROWS[action]
    cx, cy = LEFT_STICK
    tip = (cx + dx * ARROW_LENGTH, cy + dy * ARROW_LENGTH)
    # Arrow head: two short strokes back from the tip.
    back_x, back_y = -dx * 22, -dy * 22
    side_x, side_y = -dy * 18, dx * 18
    return (f'<circle cx="{cx}" cy="{cy}" r="{(STICK_RING + 10) * halo_grow:.0f}" fill="{GLOW}" fill-opacity="{halo_opacity}"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{STICK_RING - 6}" fill="{GLOW}"/>'
            f'<g stroke="{GLOW}" stroke-width="13" stroke-linecap="round" fill="none">'
            f'<line x1="{cx}" y1="{cy}" x2="{tip[0]}" y2="{tip[1]}"/>'
            f'<polyline points="{tip[0] + back_x + side_x},{tip[1] + back_y + side_y} {tip[0]},{tip[1]} '
            f'{tip[0] + back_x - side_x},{tip[1] + back_y - side_y}"/></g>')


def panel(action, opaque):
    pressed = action if action in FACE else None
    scale = PAD_SCALE_OPAQUE if opaque else PAD_SCALE_OVERLAY
    halo = (1.0, HALO_OPACITY) if opaque else (HALO_GROW_OVERLAY, HALO_OPACITY_OVERLAY)
    pad_x = (PANEL_W - DRAWING_WIDTH * scale) / 2
    pad_y = PANEL_H / 2 - DRAWING_MIDDLE_Y * scale
    if opaque:
        backdrop = f'<rect width="{PANEL_W}" height="{PANEL_H}" fill="{BG}"/>'
        shadow = ""
    else:
        # See-through page; a blurred dark copy of the silhouette sits behind it.
        backdrop = (f'<defs><filter id="halo" x="-30%" y="-30%" width="160%" height="160%">'
                    f'<feGaussianBlur stdDeviation="{SHADOW_BLUR}"/></filter></defs>')
        shadow = (f'<g fill="{BG}" fill-opacity="{SHADOW_OPACITY}" stroke="{BG}" stroke-width="40" '
                  f'stroke-opacity="{SHADOW_OPACITY}" filter="url(#halo)">{outline}</g>')
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{PANEL_W}" height="{PANEL_H}" viewBox="0 0 {PANEL_W} {PANEL_H}">
<style>html, body {{ background: transparent; }}</style>
{backdrop}
<g transform="translate({pad_x:.1f},{pad_y:.1f}) scale({scale})">{shadow}<g fill="#c9d1d9" fill-opacity="{1 if opaque else BODY_OPACITY_OVERLAY}">{outline}</g>{face_buttons(pressed, *halo)}{stick(action, *halo)}</g>
</svg>
'''


def main():
    arguments = [a for a in sys.argv[1:] if not a.startswith("--")]
    opaque = "--opaque" in sys.argv[1:]
    out = Path(arguments[0] if arguments else ".")
    out.mkdir(parents=True, exist_ok=True)
    for action in ACTIONS:
        (out / f"{action}.svg").write_text(panel(action, opaque))
    print(f"Wrote {len(ACTIONS)} {'opaque' if opaque else 'see-through'} panels to {out}")


if __name__ == "__main__":
    main()
