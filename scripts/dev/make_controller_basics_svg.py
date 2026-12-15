#!/usr/bin/env python3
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
W,H=1000,520
OX,OY,K=268,40,0.8
# Point on the source controller drawing -> point on the canvas.
def P(x,y): return (OX+K*x, OY+K*y)
# Button positions measured on the source drawing.
lb=P(138,114); rb=P(442,114); back=P(249,212); start=P(332,212)
ls=P(142,211); face=P(479,212)
ACC="#7ee787"; TXT="#e6edf3"; BG="#0d1117"
F='font-family="Segoe UI, Helvetica, Arial, sans-serif"'
def label(x,y,key,action,anchor):
    return (f'<text x="{x:.0f}" y="{y:.0f}" text-anchor="{anchor}" {F} font-size="21" font-weight="700" fill="{ACC}">{key}</text>'
            f'<text x="{x:.0f}" y="{y+26:.0f}" text-anchor="{anchor}" {F} font-size="20" fill="{TXT}">{action}</text>')
def line(pts):
    p=" ".join(f"{x:.0f},{y:.0f}" for x,y in pts)
    return (f'<polyline points="{p}" fill="none" stroke="{BG}" stroke-width="6" stroke-linejoin="round"/>'
            f'<polyline points="{p}" fill="none" stroke="{ACC}" stroke-width="2" stroke-linejoin="round"/>'
            f'<circle cx="{pts[0][0]:.0f}" cy="{pts[0][1]:.0f}" r="6" fill="{ACC}" stroke="{BG}" stroke-width="2"/>')
o=[]
o+= [line([lb,(lb[0]-30,74),(225,74)]), label(215,68,"LB","previous scene","end")]
o+= [line([rb,(rb[0]+30,74),(775,74)]), label(785,68,"RB","next scene","start")]
o+= [line([back,(back[0]-28,back[1]-70),(back[0]-28,40)]), label(back[0]-38,34,"BACK","stop song","end")]
o+= [line([start,(start[0]+28,start[1]-70),(start[0]+28,40)]), label(start[0]+38,34,"START","play song","start")]
o+= [line([ls,(225,ls[1])]), label(215,ls[1]-4,"Click both sticks","fullscreen","end")]
o+= [line([face,(775,face[1])]), label(785,face[1]-4,"Sticks + buttons","shape the scene","start")]
o.append(f'<text x="{W/2:.0f}" y="492" text-anchor="middle" {F} font-size="19" fill="#8b949e">Every scene plays differently. Press <tspan font-weight="700" fill="{ACC}">i</tspan> to see this scene\'s controls.</text>')
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Controller basics: LB and RB change scene, Back and Start stop and play the song, click both sticks for fullscreen, sticks and buttons shape the scene. Press i for the current scene's controls.">
<rect width="{W}" height="{H}" rx="18" fill="{BG}"/>
<g transform="translate({OX},{OY}) scale({K})" fill="#c9d1d9">{inner}</g>
{"".join(o)}
</svg>
'''
OUTPUT.write_text(svg)
print(f"Wrote {OUTPUT.relative_to(REPO_ROOT)}")
