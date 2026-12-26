#!/usr/bin/env python3
"""Writes TraceGraphics.java: every public drawing method of Processing's renderer,
overridden to write itself down first. Reads `javap` output on standard input, so the
list is Processing's own, overloads included."""
import re
import sys

RECORDED = set("""beginDraw endDraw background fill noFill stroke noStroke strokeWeight strokeCap strokeJoin
tint noTint rect ellipse circle square line point triangle quad arc bezier curve box sphere sphereDetail beginShape endShape
vertex bezierVertex curveVertex quadraticVertex beginContour endContour normal texture textureMode textureWrap
pushMatrix popMatrix push pop pushStyle popStyle translate rotate rotateX rotateY rotateZ scale shearX shearY
resetMatrix applyMatrix setMatrix text textSize textAlign textFont textLeading textMode image imageMode rectMode
ellipseMode shape shapeMode shader resetShader filter blendMode colorMode hint lights noLights ambientLight
directionalLight pointLight spotLight lightFalloff lightSpecular ambient specular emissive shininess camera
perspective ortho frustum clip noClip clear bezierDetail curveDetail curveTightness updatePixels set flush""".split())

print("import processing.core.*;\nimport processing.opengl.*;\n\nclass TraceGraphics extends Recording {")
seen = set()
for line in sys.stdin:
    found = re.match(r"\s*public (?:void|processing\.\w+\.\w+) (\w+)\((.*)\);", line)
    if not found or found[1] not in RECORDED or " static " in line or not re.match(r"\s*public void", line):
        continue
    name, types = found[1], [t.strip().replace("...", "[]") for t in found[2].split(",") if t.strip()]
    if (name, *types) in seen:
        continue
    seen.add((name, *types))
    names = [f"a{i}" for i in range(len(types))]
    parameters = ", ".join(f"{t} {n}" for t, n in zip(types, names))
    given = "".join(f", {n}" if not t.endswith("[]") else f", (Object) {n}" for t, n in zip(types, names))
    print(f'  @Override public void {name}({parameters}) {{ enter("{name}"{given}); try {{ super.{name}({", ".join(names)}); }} finally {{ depth--; }} }}')
print("}")
