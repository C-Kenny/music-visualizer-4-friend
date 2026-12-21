#!/usr/bin/env -S sh -c 'exec "$(dirname "$0")/../python" "$0" "$@"'
"""make_controller_basics_svg.py - draws media/readme/controller-basics.svg,
the small controller picture in README.md.

Only the few buttons a first-time user needs are labelled. Every scene has
its own stick and button controls, shown in-app with `i`, so they are not
listed here on purpose. Edit the labels below and rerun:

    python3 scripts/dev/make_controller_basics_svg.py
"""
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SOURCE = REPO_ROOT / "documentation/controller/xbox-control-for-one-front.svg"
OUTPUT = REPO_ROOT / "media/readme/controller-basics.svg"

source_text = SOURCE.read_text(encoding="iso-8859-1")
inner = re.sub(r"\s+", " ", source_text[source_text.index("<g>"):source_text.rindex("</svg>")])

# Canvas size, and where the controller outline sits on it (offset + scale).
W,H=1000,600
OX,OY,K=268,110,0.8
# Point on the source controller drawing -> point on the canvas.
def P(x,y): return (OX+K*x, OY+K*y)
# Button positions measured on the source drawing.
lb=P(138,114); rb=P(442,114); back=P(249,212); start=P(332,212)
lt=P(130,72); rt=P(450,72)   # triggers: on the back, peeking over the shoulders
ls=P(142,211); rs=P(365,297); dpad=P(215,305)
face=P(438,212)   # centre of the A B X Y diamond
ACC="#7ee787"; TXT="#e6edf3"; BG="#0d1117"
F='font-family="Segoe UI, Helvetica, Arial, sans-serif"'
def label(x,y,key,action,anchor):
    # action=None: the key name alone (LT/RT need no "left trigger" spelled out).
    key_text = f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}" {F} font-size="21" font-weight="700" fill="{ACC}">{key}</text>'
    if not action:
        return key_text
    return key_text + f'<text x="{x:.0f}" y="{y+26:.0f}" text-anchor="{anchor}" {F} font-size="20" fill="{TXT}">{action}</text>'
def line(pts, hidden=False):
    # Dashed = the button is on the back of the pad (technical-drawing "hidden line").
    dash=' stroke-dasharray="7 5"' if hidden else ''
    p=" ".join(f"{x:.0f},{y:.0f}" for x,y in pts)
    return (f'<polyline points="{p}" fill="none" stroke="{BG}" stroke-width="6" stroke-linejoin="round"/>'
            f'<polyline points="{p}" fill="none" stroke="{ACC}" stroke-width="2" stroke-linejoin="round"{dash}/>'
            f'<circle cx="{pts[0][0]:.0f}" cy="{pts[0][1]:.0f}" r="6" fill="{ACC}" stroke="{BG}" stroke-width="2"/>')
DIM="#8b949e"
def note(x,y,text,anchor):
    return f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}" {F} font-size="17" font-style="italic" fill="{DIM}">{text}</text>'
o=[]
# Face button letters, drawn in the source drawing's units (inside its rings).
FACE_LETTERS = [("Y", 438, 174, "#f5c542"), ("B", 479, 212, "#f0524d"),
                ("A", 438, 252, "#5cc96b"), ("X", 400, 212, "#4a90e2")]
LETTER_SIZE = 25
BUTTON_FACE_RADIUS = 16   # dark button face inside the drawing's 18.8-unit ring
letters = "".join(f'<circle cx="{x}" cy="{y}" r="{BUTTON_FACE_RADIUS}" fill="#1b1f24"/><text x="{x}" y="{y + LETTER_SIZE * 0.36:.1f}" text-anchor="middle" {F} font-size="{LETTER_SIZE}" font-weight="800" fill="{c}">{t}</text>'
                  for t, x, y, c in FACE_LETTERS)
# Triggers sit on the back: dashed lines and just their names, LT and RT.
o+= [line([lt,(lt[0]-30,128),(225,128)], hidden=True), label(215,122,"LT",None,"end")]
o+= [line([rt,(rt[0]+30,128),(775,128)], hidden=True), label(785,122,"RT",None,"start")]
o+= [line([lb,(225,lb[1])]), label(215,lb[1]-4,"LB","previous scene","end")]
o+= [line([rb,(775,rb[1])]), label(785,rb[1]-4,"RB","next scene","start")]
o+= [line([back,(back[0]-28,back[1]-70),(back[0]-28,52),(395,52)]), label(385,46,"BACK","stop song","end")]
o+= [line([start,(start[0]+28,start[1]-70),(start[0]+28,52),(605,52)]), label(615,46,"START","play song","start")]
o+= [line([ls,(225,ls[1])]), label(215,ls[1]-4,"Click both sticks","fullscreen","end")]
o+= [line([dpad,(225,dpad[1])]), label(215,dpad[1]-4,"D-pad","background, skybox","end")]
# A B X Y as one group: a ring round the diamond, the line leaves from its edge.
FACE_RING = 70 * K   # button offset 41 + radius 19 + gap 10, in drawing units
o.append(f'<circle cx="{face[0]:.0f}" cy="{face[1]:.0f}" r="{FACE_RING:.0f}" fill="none" stroke="{BG}" stroke-width="6"/>'
         f'<circle cx="{face[0]:.0f}" cy="{face[1]:.0f}" r="{FACE_RING:.0f}" fill="none" stroke="{ACC}" stroke-width="2"/>')
o+= [line([(face[0]+FACE_RING,face[1]),(775,face[1])]), label(785,face[1]-4,"A B X Y","effects, per scene","start")]
o+= [line([rs,(775,rs[1])]), label(785,rs[1]-4,"Right stick","camera, look around","start")]
o.append(f'<text x="{W/2:.0f}" y="{H-28}" text-anchor="middle" {F} font-size="19" fill="{DIM}">Every scene plays differently. Press <tspan font-weight="700" fill="{ACC}">i</tspan> to see this scene\'s controls.</text>')
# Ghosted triggers, drawn before the controller so its shoulders cover their lower half.
TRIGGERS=('<g fill="#c9d1d9" fill-opacity="0.35" stroke="#c9d1d9" stroke-width="2.5" stroke-dasharray="8 6">'
          '<rect x="92" y="52" width="88" height="70" rx="22"/><rect x="400" y="52" width="88" height="70" rx="22"/></g>')
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Controller basics: LB and RB change scene, Back and Start stop and play the song, click both sticks for fullscreen; D-pad changes the background, right stick moves the camera, A B X Y, LT and RT shape the scene. Press i for the current scene's controls.">
<rect width="{W}" height="{H}" rx="18" fill="{BG}"/>
<g transform="translate({OX},{OY}) scale({K})">{TRIGGERS}<g fill="#c9d1d9">{inner}</g>{letters}</g>
{"".join(o)}
</svg>
'''
OUTPUT.write_text(svg)
print(f"Wrote {OUTPUT.relative_to(REPO_ROOT)}")
