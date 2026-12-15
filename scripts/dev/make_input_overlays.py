#!/usr/bin/env python3
"""make_input_overlays.py - controller panels for the README "You play it too" grid.

One 960x540 SVG per scripted action (see MV_DEMO_SCRIPT in DemoInputDriver.pde):
a big controller with the active input glowing, and no text. The grid recipe in
scripts/dev/input-clip.sh shows them next to the scenes, timed by the same script.

    python3 scripts/dev/make_input_overlays.py OUT_DIR
"""
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "documentation/controller/xbox-control-for-one-front.svg"
source_text = SOURCE.read_text(encoding="iso-8859-1")
outline = re.sub(r"\s+", " ", source_text[source_text.index("<g>"):source_text.rindex("</svg>")])

PANEL_W, PANEL_H = 960, 540
PAD_SCALE = 1.08                       # 580-unit drawing -> 626 px wide
PAD_X = (PANEL_W - 580 * PAD_SCALE) / 2
PAD_Y = PANEL_H / 2 - 287 * PAD_SCALE  # 287 = vertical middle of the silhouette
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


def face_buttons(pressed):
    parts = []
    for letter, (x, y, colour) in FACE.items():
        if letter == pressed:
            parts.append(f'<circle cx="{x}" cy="{y}" r="42" fill="{colour}" fill-opacity="0.4"/>'
                         f'<circle cx="{x}" cy="{y}" r="{BUTTON_FACE_RADIUS + 9}" fill="{colour}"/>'
                         f'<text x="{x}" y="{y + LETTER_SIZE * 0.36:.1f}" text-anchor="middle" {FONT} '
                         f'font-size="{LETTER_SIZE}" font-weight="800" fill="{BG}">{letter.upper()}</text>')
        else:
            parts.append(f'<circle cx="{x}" cy="{y}" r="{BUTTON_FACE_RADIUS}" fill="#1b1f24"/>'
                         f'<text x="{x}" y="{y + LETTER_SIZE * 0.36:.1f}" text-anchor="middle" {FONT} '
                         f'font-size="{LETTER_SIZE}" font-weight="800" fill="{colour}">{letter.upper()}</text>')
    return "".join(parts)


def stick(action):
    if action not in ARROWS:
        return ""
    dx, dy = ARROWS[action]
    cx, cy = LEFT_STICK
    tip = (cx + dx * ARROW_LENGTH, cy + dy * ARROW_LENGTH)
    # Arrow head: two short strokes back from the tip.
    back_x, back_y = -dx * 22, -dy * 22
    side_x, side_y = -dy * 18, dx * 18
    return (f'<circle cx="{cx}" cy="{cy}" r="{STICK_RING + 10}" fill="{GLOW}" fill-opacity="0.35"/>'
            f'<circle cx="{cx}" cy="{cy}" r="{STICK_RING - 6}" fill="{GLOW}"/>'
            f'<g stroke="{GLOW}" stroke-width="13" stroke-linecap="round" fill="none">'
            f'<line x1="{cx}" y1="{cy}" x2="{tip[0]}" y2="{tip[1]}"/>'
            f'<polyline points="{tip[0] + back_x + side_x},{tip[1] + back_y + side_y} {tip[0]},{tip[1]} '
            f'{tip[0] + back_x - side_x},{tip[1] + back_y - side_y}"/></g>')


def panel(action):
    pressed = action if action in FACE else None
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{PANEL_W}" height="{PANEL_H}" viewBox="0 0 {PANEL_W} {PANEL_H}">
<rect width="{PANEL_W}" height="{PANEL_H}" fill="{BG}"/>
<g transform="translate({PAD_X:.1f},{PAD_Y:.1f}) scale({PAD_SCALE})"><g fill="#c9d1d9">{outline}</g>{face_buttons(pressed)}{stick(action)}</g>
</svg>
'''


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    for action in ACTIONS:
        (out / f"{action}.svg").write_text(panel(action))
    print(f"Wrote {len(ACTIONS)} panels to {out}")


if __name__ == "__main__":
    main()
