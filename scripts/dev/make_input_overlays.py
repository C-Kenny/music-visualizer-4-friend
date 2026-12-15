#!/usr/bin/env python3
"""make_input_overlays.py - controller badges for the README input clips.

One small SVG per scripted action (see MV_DEMO_SCRIPT in DemoInputDriver.pde):
the controller outline with the active input lit up, and a short label. The
clip recipe in documentation/development.md overlays them on the captured
frames, timed by the same script.

    python3 scripts/dev/make_input_overlays.py OUT_DIR
"""
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "documentation/controller/xbox-control-for-one-front.svg"
source_text = SOURCE.read_text(encoding="iso-8859-1")
outline = re.sub(r"\s+", " ", source_text[source_text.index("<g>"):source_text.rindex("</svg>")])

ACCENT = "#7ee787"
BADGE_W, BADGE_H = 340, 112
PAD_SCALE = 0.25                      # 580-unit controller drawing -> 145 px
PAD_X, PAD_Y = 10, -14                # where the pad sits inside the badge
LEFT_STICK = (142, 211); STICK_RADIUS = 34
FACE = {"a": (438, 252), "b": (479, 212), "x": (400, 212), "y": (438, 174)}
BUTTON_RADIUS = 19
ARROWS = {"lup": (0, -1), "lleft": (-1, 0), "ldown": (0, 1), "lright": (1, 0)}
LABELS = {"idle": "just the music", "lup": "left stick up", "lleft": "left stick left",
          "ldown": "left stick down", "lright": "left stick right",
          "a": "press A", "b": "press B", "x": "press X", "y": "press Y"}
FONT = 'font-family="Segoe UI, Helvetica, Arial, sans-serif"'


def highlight(action):
    if action in ARROWS:
        dx, dy = ARROWS[action]
        cx, cy = LEFT_STICK
        tip = (cx + dx * 120, cy + dy * 120)
        return (f'<circle cx="{cx}" cy="{cy}" r="{STICK_RADIUS + 8}" fill="{ACCENT}" fill-opacity="0.55"/>'
                f'<line x1="{cx}" y1="{cy}" x2="{tip[0]}" y2="{tip[1]}" stroke="{ACCENT}" stroke-width="24" stroke-linecap="round"/>'
                f'<circle cx="{tip[0]}" cy="{tip[1]}" r="24" fill="{ACCENT}"/>')
    if action in FACE:
        cx, cy = FACE[action]
        return f'<circle cx="{cx}" cy="{cy}" r="{BUTTON_RADIUS + 9}" fill="{ACCENT}"/>'
    return ""


def badge(action):
    label = LABELS[action]
    muted = action == "idle"
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{BADGE_W}" height="{BADGE_H}" viewBox="0 0 {BADGE_W} {BADGE_H}">
<rect width="{BADGE_W}" height="{BADGE_H}" rx="16" fill="#0d1117" fill-opacity="0.78"/>
<g transform="translate({PAD_X},{PAD_Y}) scale({PAD_SCALE})"><g fill="#c9d1d9" fill-opacity="{0.5 if muted else 1}">{outline}</g>{highlight(action)}</g>
<text x="166" y="{BADGE_H / 2 + 8:.0f}" {FONT} font-size="21" font-weight="700" fill="{'#8b949e' if muted else ACCENT}">{label}</text>
</svg>
'''


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out.mkdir(parents=True, exist_ok=True)
    for action in LABELS:
        (out / f"{action}.svg").write_text(badge(action))
    print(f"Wrote {len(LABELS)} badges to {out}")


if __name__ == "__main__":
    main()
