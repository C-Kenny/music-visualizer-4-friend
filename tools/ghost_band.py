"""Build the Ghost Band stage kit: drums, cymbals, speakers and a mic that play
themselves. Run from the project root with

  blender --background --factory-startup --python-exit-code 1 --python tools/ghost_band.py

It rebuilds everything from nothing, so never hand-edit the outputs:
  Music_Visualizer_CK/data/ghostband/meshes/*.obj + ghostband.json  (for the sketch)
  tools/ghost_band_out/ghost_band.blend                            (to explore in Blender)
  documentation/blender/ghost_band/preview_*.png                   (renders)
The file format is described in documentation/blender/ghost_band/mesh_format.md.
Check the outputs without Blender: python3 tools/ghost_band_check.py

Steps: model each part around its real pivot, bake soft light with Cycles into
per-corner colours, write Y-up OBJ files plus a manifest, re-import the files
to prove the axis conversion, render previews, save the .blend.
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ghost_band_shapes import box, cylinder, revolve, ring, tripod, tube  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MESH_DIR = ROOT / 'Music_Visualizer_CK/data/ghostband/meshes'
BLEND_PATH = ROOT / 'tools/ghost_band_out/ghost_band.blend'
PREVIEW_DIR = ROOT / 'documentation/blender/ghost_band'

# Edges bent more than this keep a hard crease; gentler bends shade smooth.
CREASE_ANGLE = math.radians(35)
# Light bake quality: more samples = less speckle in the baked shadows.
BAKE_SAMPLES = 256
PREVIEW_SAMPLES = 24
PREVIEW_SIZE = (1280, 720)
TRIANGLE_BUDGET = 30000
# Baked light below this (after exposure) means the corner sees no light at
# all: it is buried inside another piece, not just in shadow.
BURIED_LIGHT = 0.02
# Longest edge kept before baking (metres); see finish_mesh.
LONGEST_BAKE_EDGE = 0.2

# Turning tables. revolve() spins around Z; these point that Z elsewhere.
Z_TO_BACK = Matrix.Rotation(-math.pi / 2, 4, 'X')   # +Z becomes +Y (toward the drummer)
Z_TO_FRONT = Matrix.Rotation(math.pi / 2, 4, 'X')   # +Z becomes -Y (toward the audience)


def blender_to_file(v):
    """Blender is Z-up with the audience at -Y. The files are Y-up with the
    audience at +Z (Blender's own OBJ export default: forward -Z, up Y).
    This is a turn of -90 degrees around X, not a mirror, so triangle
    winding and rotation angles stay the same."""
    return (v[0], v[2], -v[1])


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def linear_to_srgb(c):
    c = min(max(c, 0.0), 1.0)
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


# Base colours as you would pick them in a paint program (sRGB 0..1).
# Bodies stay dark so the sketch's neon tint has room; rims and metal are
# brighter so the light catches the edges.
DARK_METAL = (0.16, 0.16, 0.19)
CHROME = (0.62, 0.63, 0.68)
HARDWARE = (0.42, 0.42, 0.46)
BRASS = (0.58, 0.43, 0.17)
KICK_WRAP = (0.20, 0.07, 0.30)
SNARE_WRAP = (0.07, 0.14, 0.24)
DRUM_SKIN = (0.80, 0.78, 0.72)
SKIN_BAND = (0.30, 0.10, 0.40)
CABINET_TOLEX = (0.06, 0.06, 0.07)
CONE_PAPER = (0.11, 0.11, 0.12)
CONE_SURROUND = (0.05, 0.05, 0.05)
DUST_CAP = (0.28, 0.28, 0.31)
MIC_GRILLE = (0.62, 0.62, 0.64)
MIC_BODY = (0.10, 0.10, 0.11)
FLOOR_BOARDS = (0.09, 0.08, 0.11)

# Neon tints. The sketch decides how bright they glow; these are hues only.
NEON_MAGENTA = (1.0, 0.2, 0.85)
NEON_CYAN = (0.2, 0.95, 1.0)
NEON_GHOST = (0.5, 1.0, 0.7)
GLOW_GHOST_CYAN = (0.45, 1.0, 0.9)
GLOW_GOLD = (1.0, 0.8, 0.35)

# Stage layout (Blender metres, Z up, audience at -Y, drummer sits at +Y).
KICK_CENTRE = Vector((-1.2, 0.8, 0.30))
KICK_RADIUS, KICK_DEPTH = 0.28, 0.40
KICK_SKIN_RADIUS = 0.275
PEDAL_AXLE = Vector((-1.2, 1.10, 0.09))
BEATER_LENGTH, BEATER_HEAD_RADIUS, BEATER_HEAD_HALF = 0.22, 0.032, 0.025
BEATER_REST_DEGREES = -25.0      # leaning back toward the drummer
SNARE_SKIN_CENTRE = Vector((-0.75, 1.1, 0.62))
SNARE_RADIUS, SNARE_SKIN_RADIUS, SNARE_DEPTH = 0.178, 0.17, 0.145
HIHAT_BASE = Vector((-0.35, 1.2, 0.0))
HIHAT_RADIUS = 0.18
HIHAT_BOTTOM_HEIGHT = 0.88       # where the cup holds the bottom cymbal
HIHAT_OPEN_GAP = 0.03            # how far the top cymbal lifts when open
CRASH_BASE = Vector((-1.8, 1.05, 0.0))
CRASH_HEIGHT, CRASH_RADIUS, CRASH_TILT_DEGREES = 1.35, 0.23, 14.0
STACK_BASE = Vector((2.4, 1.2, 0.0))
STACK_TURN_DEGREES = -12.0       # speakers angled in toward centre stage
CABINET_SIZE = Vector((0.6, 0.5, 0.9))
CONE_RADIUS = 0.18
CONE_HEIGHTS = (0.24, 0.64)      # cone centres up the cabinet front
MIC_BASE = Vector((0.6, -0.45, 0.0))
MIC_CLIP_HEIGHT = 1.46
MIC_TILT_DEGREES = -65.0         # tips the mic back toward the singer (+Y)
FLOOR_MIN, FLOOR_MAX, FLOOR_TILE = (-3.5, -1.5), (3.5, 2.5), 0.125
# Where a stick lands on a cymbal, as a share of its radius out from the
# middle, on the side facing the drummer (+Y here). Drummers hit cymbals
# out on the bow near the edge, where they ring.
CYMBAL_STRIKE_SHARE = 0.85
# Strike rays start this far above the part and shoot straight down onto it.
STRIKE_RAY_START = 0.2

# --- shapes ---------------------------------------------------------------

DRUM_SIDES, CYMBAL_SIDES = 32, 40


def cymbal_profile(radius, flip=False):
    """Side cut of a cymbal: bell, bow, thin edge, about 4 mm thick.
    (0, 0) is the hole under the bell where the cymbal rests on its stand.
    flip=True turns it bell-down (the bottom hi-hat) resting on its bell."""
    top = [(0, .006), (.16, .005), (.25, -.004), (.32, -.016), (.6, -.026), (1, -.036)]
    under = [(1, -.040), (.6, -.031), (.32, -.021), (.25, -.009), (.16, 0), (0, 0)]
    points = [(r * radius, h) for r, h in top + under]
    if flip:
        points = [(r, -h + .006) for r, h in points]
    return points


def build_kick_shell(bm):
    # The shell is solid; its front end hides behind the separate front skin.
    # Extra rings along the shell hold the baked shading (light is stored
    # per vertex, so a long bare face can only fade from one end to the other).
    along = [(KICK_RADIUS, -0.195 + 0.395 * k / 6) for k in range(7)]
    profile = [(0, -0.195)] + along + [(0, 0.2)]
    revolve(bm, profile, DRUM_SIDES, 0, Z_TO_BACK)
    for end in (-0.208, 0.208):
        ring(bm, 0.287, 0.008, 0.014, end, DRUM_SIDES, 1, Z_TO_BACK)
    for lug in range(8):
        turn = Matrix.Rotation(2 * math.pi * (lug + .5) / 8, 4, 'Z')
        box(bm, (0.285, 0, 0), (0.02, 0.025, 0.07), 2, Z_TO_BACK @ turn)
    for side in (-1, 1):  # spurs stop it rolling
        tube(bm, (side * 0.26, -0.10, -0.08), (side * 0.40, -0.26, -0.295), 0.008, 6, 2)


def build_drum_skin(bm, radius, matrix):
    """Thin closed disc with 8 rings of vertices, so the sketch can bulge
    the middle more than the edge. Front face at local height 0."""
    rings = [(radius * k / 8, 0) for k in range(9)]
    profile = rings + [(radius, -0.004), (0, -0.004)]
    faces = revolve(bm, profile, DRUM_SIDES, 0, matrix)
    return faces


def build_kick_skin(bm):
    # Front face toward the audience (-Y); the back face hides in the shell.
    faces = build_drum_skin(bm, KICK_SKIN_RADIUS, Z_TO_FRONT)
    for face in faces:  # a dark painted band, like a band logo ring
        centre = face.calc_center_median()
        if 0.62 < Vector((centre.x, 0, centre.z)).length / KICK_SKIN_RADIUS < 0.76:
            face.material_index = 1


def build_kick_pedal(bm):
    box(bm, (0, 0.10, -0.085), (0.10, 0.36, 0.01), 0)
    tilt = Matrix.Rotation(math.radians(-12), 4, 'X')
    box(bm, (0, 0.17, -0.02), (0.08, 0.28, 0.012), 1, turn=tilt)
    for side in (-1, 1):
        tube(bm, (side * 0.05, 0, -0.085), (side * 0.05, 0, 0.012), 0.008, 6, 0)
    tube(bm, (-0.06, 0, 0), (0.06, 0, 0), 0.008, 8, 1)


def build_kick_beater(bm):
    tube(bm, (0, 0, -0.01), (0, 0, BEATER_LENGTH), 0.005, 6, 0)
    head = Matrix.Translation((0, 0, BEATER_LENGTH)) @ Z_TO_BACK
    cylinder(bm, BEATER_HEAD_RADIUS, -BEATER_HEAD_HALF, BEATER_HEAD_HALF, 16, 1, head)


def build_snare_shell(bm):
    along = [(SNARE_RADIUS, -SNARE_DEPTH + (SNARE_DEPTH - 0.005) * k / 4) for k in range(5)]
    profile = [(0, -SNARE_DEPTH)] + along + [(0, -0.005)]
    revolve(bm, profile, DRUM_SIDES - 4, 0)
    ring(bm, 0.183, 0.006, 0.01, 0.003, DRUM_SIDES - 4, 1)
    ring(bm, 0.183, 0.006, 0.01, -SNARE_DEPTH - 0.003, DRUM_SIDES - 4, 1)
    for lug in range(8):
        turn = Matrix.Rotation(2 * math.pi * (lug + .5) / 8, 4, 'Z')
        box(bm, (0.183, 0, -0.075), (0.018, 0.02, 0.05), 2, turn)


def build_snare_skin(bm):
    build_drum_skin(bm, SNARE_SKIN_RADIUS, Matrix())


def build_snare_stand(bm):
    basket = SNARE_SKIN_CENTRE.z - SNARE_DEPTH - 0.01
    tripod(bm, basket - 0.03, 0.25, 0.15, 0, turn=0.4)
    for arm in range(3):
        angle = 0.4 + math.pi / 3 + 2 * math.pi * arm / 3
        tip = (0.15 * math.cos(angle), 0.15 * math.sin(angle), basket)
        tube(bm, (0, 0, basket - 0.04), tip, 0.006, 6, 1)


def build_hihat_stand(bm):
    tripod(bm, HIHAT_BOTTOM_HEIGHT - 0.005, 0.28, 0.18, 0, turn=0.9)
    # Pull rod: the top cymbal slides along it.
    tube(bm, (0, 0, HIHAT_BOTTOM_HEIGHT - .01),
         (0, 0, HIHAT_BOTTOM_HEIGHT + HIHAT_OPEN_GAP + .2), 0.004, 6, 1)
    tilt = Matrix.Rotation(math.radians(-10), 4, 'X')
    box(bm, (0, 0.20, 0.03), (0.08, 0.26, 0.012), 1, turn=tilt)
    tube(bm, (0, 0.08, 0.02), (0, 0, 0.18), 0.006, 6, 0)


def build_hihat_bottom(bm):
    revolve(bm, cymbal_profile(HIHAT_RADIUS, flip=True), CYMBAL_SIDES, 0)


def build_hihat_top(bm):
    revolve(bm, cymbal_profile(HIHAT_RADIUS), CYMBAL_SIDES, 0)
    cylinder(bm, 0.014, 0.006, 0.04, 10, 1)  # the clutch rides with the cymbal


def build_crash(bm):
    revolve(bm, cymbal_profile(CRASH_RADIUS), CYMBAL_SIDES, 0)


def build_crash_stand(bm):
    tripod(bm, CRASH_HEIGHT - 0.10, 0.32, 0.25, 0, turn=0.2)
    # Ends stop just short of the post and the felt so both ends see light.
    tube(bm, (0, 0, CRASH_HEIGHT - 0.095), (0, 0, CRASH_HEIGHT - 0.014), 0.007, 6, 1)
    box(bm, (0, 0, CRASH_HEIGHT - 0.06), (0.03, 0.03, 0.04), 1)
    cylinder(bm, 0.02, -0.012, -0.002, 10, 1,
             Matrix.Translation((0, 0, CRASH_HEIGHT)))  # felt under the cymbal


def build_speaker_cabinet(bm):
    half = CABINET_SIZE / 2
    faces = box(bm, (0, 0, half.z), CABINET_SIZE, 0)
    # A set has no fixed order between runs; sort so every run bevels alike.
    bm.edges.index_update()
    edges = sorted({edge for face in faces for edge in face.edges}, key=lambda edge: edge.index)
    bmesh.ops.bevel(bm, geom=edges, offset=0.018, segments=1, affect='EDGES', clamp_overlap=True)
    for height in CONE_HEIGHTS:
        front = Matrix.Translation((0, -half.y, height)) @ Z_TO_FRONT
        ring(bm, CONE_RADIUS + 0.012, 0.012, 0.006, 0, 28, 2, front)
    corner = 0.045
    for x in (-1, 1):
        for y in (-1, 1):
            for z in (0, 1):
                spot = (x * (half.x - corner / 3), y * (half.y - corner / 3),
                        z * CABINET_SIZE.z + (corner / 2 if z == 0 else -corner / 2))
                box(bm, spot, (corner, corner, corner), 1)
    for x in (-1, 1):  # carry handles
        box(bm, (x * (half.x + 0.008), 0, CABINET_SIZE.z * 0.62), (0.016, 0.16, 0.04), 1)


def build_speaker_cone(bm):
    profile = [(0, 0), (CONE_RADIUS, 0), (CONE_RADIUS, 0.012), (0.17, 0.02),
               (0.155, 0.014), (0.10, 0.008), (0.06, 0.004), (0.055, 0.006),
               (0.04, 0.02), (0.02, 0.026), (0, 0.028)]
    for face in revolve(bm, profile, 28, 0, Z_TO_FRONT):
        distance = Vector((face.calc_center_median().x, 0, face.calc_center_median().z)).length
        if distance > 0.157:
            face.material_index = 1
        elif distance < 0.056:
            face.material_index = 2


def build_mic_stand(bm):
    base = [(0, 0), (0.13, 0), (0.13, 0.015), (0.11, 0.025), (0, 0.025)]
    revolve(bm, base, 24, 0)
    tube(bm, (0, 0, 0.02), (0, 0, MIC_CLIP_HEIGHT - 0.03), 0.011, 8, 0)
    cylinder(bm, 0.017, 0.88, 0.93, 10, 1)
    box(bm, (0, 0, MIC_CLIP_HEIGHT - 0.015), (0.03, 0.03, 0.03), 1)


def build_mic_head(bm):
    body = [(0, -0.06), (0.011, -0.06), (0.014, 0.0), (0.019, 0.09),
            (0.023, 0.105), (0, 0.105)]
    revolve(bm, body, 14, 0)
    cylinder(bm, 0.025, 0.105, 0.112, 14, 2)
    grille = [(0, 0.11)] + [(0.028 * math.sin(math.pi * k / 8),
                             0.138 - 0.028 * math.cos(math.pi * k / 8)) for k in range(1, 8)] + [(0, 0.166)]
    revolve(bm, grille, 16, 1)
    box(bm, (0, 0, 0), (0.03, 0.035, 0.03), 2)  # the clip that holds it


def build_floor(bm):
    """Stage floor: tiled top (vertex colours need vertices to hold contact
    shadows), plain sides, closed underneath. Top surface at height 0."""
    columns = round((FLOOR_MAX[0] - FLOOR_MIN[0]) / FLOOR_TILE)
    rows = round((FLOOR_MAX[1] - FLOOR_MIN[1]) / FLOOR_TILE)
    depth = 0.25
    grid = [[bm.verts.new((FLOOR_MIN[0] + FLOOR_TILE * i, FLOOR_MIN[1] + FLOOR_TILE * j, 0))
             for i in range(columns + 1)] for j in range(rows + 1)]
    for j in range(rows):
        for i in range(columns):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    # Walk the top edge once around; drop a matching ring underneath.
    # Side walls are quads, the underside is a fan to one middle point, so
    # no triangle is ever made from three points on one straight line.
    loop = (grid[0][:-1] + [row[-1] for row in grid][:-1] +
            grid[-1][::-1][:-1] + [row[0] for row in grid][::-1][:-1])
    under = [bm.verts.new((v.co.x, v.co.y, -depth)) for v in loop]
    middle = bm.verts.new(((FLOOR_MIN[0] + FLOOR_MAX[0]) / 2, (FLOOR_MIN[1] + FLOOR_MAX[1]) / 2, -depth))
    for k in range(len(loop)):
        nxt = (k + 1) % len(loop)
        bm.faces.new((loop[k], under[k], under[nxt], loop[nxt]))
        bm.faces.new((under[nxt], under[k], middle))


def build_neon(bm):
    """Glow strips, built straight in stage coordinates."""
    kick_front = (Matrix.Translation(KICK_CENTRE + Vector((0, -0.2, 0))) @ Z_TO_FRONT)
    ring(bm, 0.298, 0.004, 0.004, 0.008, DRUM_SIDES, 0, kick_front)
    for cabinet in cabinet_matrices():
        half = CABINET_SIZE / 2
        y = -half.y - 0.004
        for x in (-1, 1):
            box(bm, (x * (half.x - 0.03), y, half.z), (0.012, 0.008, CABINET_SIZE.z - 0.08), 1, cabinet)
        for z in (0.035, CABINET_SIZE.z - 0.035):
            box(bm, (0, y, z), (CABINET_SIZE.x - 0.08, 0.008, 0.012), 1, cabinet)
    ring(bm, 0.133, 0.004, 0.004, 0.028, 24, 2, Matrix.Translation(MIC_BASE))


def cabinet_matrices():
    turn = Matrix.Rotation(math.radians(STACK_TURN_DEGREES), 4, 'Z')
    return [Matrix.Translation(STACK_BASE + Vector((0, 0, CABINET_SIZE.z * level))) @ turn
            for level in range(2)]


# --- part table -----------------------------------------------------------
# pivot is where the part turns or moves from, in stage coordinates.
# rest is (axis, degrees) applied at the pivot. Motion axes are in the
# part's own frame, i.e. after the rest turn.


def beater_strike_degrees():
    """Angle from upright at which the beater face reaches the batter skin."""
    gap = PEDAL_AXLE.y - (KICK_CENTRE.y + KICK_DEPTH / 2) - BEATER_HEAD_HALF
    return math.degrees(math.asin(gap / BEATER_LENGTH))


def mic_rest():
    return ((1, 0, 0), MIC_TILT_DEGREES)


PARTS = [
    dict(name='kick_shell', build=build_kick_shell, pivot=KICK_CENTRE,
         colours=[KICK_WRAP, CHROME, HARDWARE], static=True),
    dict(name='kick_skin', build=build_kick_skin, pivot=KICK_CENTRE + Vector((0, -0.2, 0)),
         colours=[DRUM_SKIN, SKIN_BAND], radius=KICK_SKIN_RADIUS,
         motion=dict(type='bulge', axis=(0, -1, 0), max_bulge=0.03), glow=NEON_MAGENTA),
    dict(name='kick_pedal', build=build_kick_pedal, pivot=PEDAL_AXLE,
         colours=[DARK_METAL, HARDWARE], static=True),
    dict(name='kick_beater', build=build_kick_beater, pivot=PEDAL_AXLE,
         rest=((1, 0, 0), BEATER_REST_DEGREES), colours=[HARDWARE, DRUM_SKIN],
         motion=dict(type='swing', axis=(1, 0, 0),
                     strike_degrees=beater_strike_degrees() - BEATER_REST_DEGREES)),
    dict(name='snare_shell', build=build_snare_shell, pivot=SNARE_SKIN_CENTRE,
         colours=[SNARE_WRAP, CHROME, HARDWARE], static=True),
    dict(name='snare_skin', build=build_snare_skin, pivot=SNARE_SKIN_CENTRE,
         colours=[DRUM_SKIN], radius=SNARE_SKIN_RADIUS,
         motion=dict(type='bulge', axis=(0, 0, 1), max_bulge=0.012), glow=NEON_CYAN,
         strike=Vector((0, 0, 0))),
    dict(name='snare_stand', build=build_snare_stand,
         pivot=Vector((SNARE_SKIN_CENTRE.x, SNARE_SKIN_CENTRE.y, 0)),
         colours=[DARK_METAL, HARDWARE], static=True),
    dict(name='hihat_stand', build=build_hihat_stand, pivot=HIHAT_BASE,
         colours=[DARK_METAL, HARDWARE], static=True),
    dict(name='hihat_bottom', build=build_hihat_bottom,
         pivot=HIHAT_BASE + Vector((0, 0, HIHAT_BOTTOM_HEIGHT)),
         colours=[BRASS], radius=HIHAT_RADIUS, static=True),
    # Closed, the top cymbal's edge rests on the bottom one's edge.
    dict(name='hihat_top', build=build_hihat_top,
         pivot=HIHAT_BASE + Vector((0, 0, HIHAT_BOTTOM_HEIGHT + 0.046 + 0.040 + HIHAT_OPEN_GAP)),
         colours=[BRASS, HARDWARE], radius=HIHAT_RADIUS, glow=GLOW_GOLD,
         motion=dict(type='slide', axis=(0, 0, 1), closed_offset=-HIHAT_OPEN_GAP),
         strike=Vector((0, CYMBAL_STRIKE_SHARE * HIHAT_RADIUS, 0))),
    dict(name='crash_stand', build=build_crash_stand, pivot=CRASH_BASE,
         colours=[DARK_METAL, HARDWARE], static=True),
    dict(name='crash', build=build_crash, pivot=CRASH_BASE + Vector((0, 0, CRASH_HEIGHT)),
         rest=((1, 0, 0), CRASH_TILT_DEGREES), colours=[BRASS], radius=CRASH_RADIUS,
         glow=GLOW_GOLD, motion=dict(type='wobble', axis=(1, 0, 0), max_degrees=10),
         strike=Vector((0, CYMBAL_STRIKE_SHARE * CRASH_RADIUS, 0))),
    dict(name='speaker_cabinet', build=build_speaker_cabinet,
         colours=[CABINET_TOLEX, HARDWARE, CONE_SURROUND], static=True,
         instances=[(m.to_translation(), ((0, 0, 1), STACK_TURN_DEGREES)) for m in cabinet_matrices()]),
    dict(name='speaker_cone', build=build_speaker_cone,
         colours=[CONE_PAPER, CONE_SURROUND, DUST_CAP], radius=CONE_RADIUS, glow=NEON_CYAN,
         motion=dict(type='pump', axis=(0, -1, 0), travel=0.015),
         instances=[((m @ Vector((0, -CABINET_SIZE.y / 2, h))), ((0, 0, 1), STACK_TURN_DEGREES))
                    for m in cabinet_matrices() for h in CONE_HEIGHTS]),
    dict(name='mic_stand', build=build_mic_stand, pivot=MIC_BASE,
         colours=[DARK_METAL, HARDWARE], static=True),
    dict(name='mic_head', build=build_mic_head, pivot=MIC_BASE + Vector((0, 0, MIC_CLIP_HEIGHT)),
         rest=mic_rest(), colours=[MIC_BODY, MIC_GRILLE, HARDWARE], glow=GLOW_GHOST_CYAN,
         motion=dict(type='glow'), head_centre=Vector((0, 0, 0.138))),
    dict(name='stage_floor', build=build_floor, pivot=Vector((0, 0, 0)),
         colours=[FLOOR_BOARDS], optional=True),
]

# --- Blender scene --------------------------------------------------------


def make_material(name, srgb):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*[srgb_to_linear(c) for c in srgb], 1)
    material.use_nodes = True
    shader = material.node_tree.nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = (*[srgb_to_linear(c) for c in srgb], 1)
    shader.inputs['Roughness'].default_value = 0.8
    return material


def finish_mesh(bm, name, split_long_edges=True):
    # Light is stored per vertex, so a long bare edge can only fade from one
    # end to the other. Halve long edges until each holds enough vertices.
    while split_long_edges:
        long_edges = [e for e in bm.edges if e.calc_length() > LONGEST_BAKE_EDGE]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY', ngon_method='BEAUTY')
    # Each closed piece gets its faces turned to point outward.
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.normal_update()
    assert all(edge.is_manifold for edge in bm.edges), f'{name}: open or non-manifold edge'
    assert all(face.calc_area() > 1e-10 for face in bm.faces), f'{name}: zero-area triangle'
    assert bm.calc_volume(signed=True) > 0, f'{name}: normals point inward'
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=CREASE_ANGLE)
    return mesh


def place(obj, pivot, rest):
    obj.location = pivot
    if rest:
        axis, degrees = rest
        obj.rotation_mode = 'AXIS_ANGLE'
        obj.rotation_axis_angle = (math.radians(degrees), *axis)


def build_objects():
    for part in PARTS:
        bm = bmesh.new()
        part['build'](bm)
        mesh = finish_mesh(bm, part['name'], split_long_edges=not part.get('optional'))
        for slot, colour in enumerate(part['colours']):
            mesh.materials.append(make_material(f"{part['name']}_{slot}", colour))
        spots = part.get('instances') or [(part['pivot'], part.get('rest'))]
        part['objects'] = []
        for number, (pivot, rest) in enumerate(spots):
            name = part['name'] if len(spots) == 1 else f"{part['name']}_{number}"
            # Instances get their own mesh copy: each sits in different shade.
            obj = bpy.data.objects.new(name, mesh if number == 0 else mesh.copy())
            bpy.context.scene.collection.objects.link(obj)
            place(obj, pivot, rest)
            part['objects'].append(obj)
    bm = bmesh.new()
    build_neon(bm)
    mesh = finish_mesh(bm, 'neon')
    for slot, colour in enumerate((NEON_MAGENTA, NEON_CYAN, NEON_GHOST)):
        mesh.materials.append(make_material(f'neon_{slot}', colour))
    neon = bpy.data.objects.new('neon', mesh)
    bpy.context.scene.collection.objects.link(neon)
    return neon


def setup_bake_lighting(scene):
    """Soft grey sky (gives ambient occlusion: creases see less sky) plus one
    big soft key light from the audience's front left and a faint cool rim."""
    world = bpy.data.worlds.new('bake_sky')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
    scene.world = world
    for name, spot, colour, power, size in (
            ('key', (-2.5, -3.5, 4.5), (1, 0.97, 0.92), 2500, 3.0),
            ('rim', (2.5, 4.0, 3.5), (0.65, 0.75, 1.0), 900, 2.0)):
        light = bpy.data.lights.new(name, 'AREA')
        light.energy, light.size, light.color = power, size, colour
        obj = bpy.data.objects.new(name, light)
        scene.collection.objects.link(obj)
        obj.location = spot
        obj.rotation_euler = (Vector((0, 0.8, 0.5)) - Vector(spot)).to_track_quat('-Z', 'Y').to_euler()


def bake_light(scene, objects):
    """Cycles traces light to every corner of every triangle and stores the
    result in a colour attribute. We bake lighting only (no material colour)
    and multiply the base colour in afterwards, so colours stay exact."""
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = BAKE_SAMPLES
    scene.cycles.seed = 0
    scene.render.bake.target = 'VERTEX_COLORS'
    for obj in objects:
        attribute = obj.data.color_attributes.new('light', 'FLOAT_COLOR', 'CORNER')
        obj.data.color_attributes.active_color = attribute
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='VERTEX_COLORS')


def luminance(rgb):
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]


def fill_buried_corners(mesh, exposure):
    """Vertices hidden inside other geometry (a stand leg's top inside its
    post, a lug's base inside the shell) bake pitch black. Colour is blended
    across each triangle, so that black would smear up the visible part.
    Give buried vertices the light of their visible neighbours instead,
    spreading outward one edge at a time (texture artists call this bleed)."""
    light = mesh.color_attributes['light'].data
    totals = [[0.0, 0.0, 0.0, 0] for _ in mesh.vertices]
    for loop in mesh.loops:
        total = totals[loop.vertex_index]
        for i in range(3):
            total[i] += light[loop.index].color[i]
        total[3] += 1
    shade = {v: [t[i] / t[3] for i in range(3)] for v, t in enumerate(totals) if t[3]}
    buried = {v for v, rgb in shade.items() if luminance(rgb) * exposure < BURIED_LIGHT}
    neighbours = {v: [] for v in range(len(mesh.vertices))}
    for edge in mesh.edges:
        a, b = edge.vertices
        neighbours[a].append(b)
        neighbours[b].append(a)
    while buried:
        reached = {}
        for v in buried:
            lit = [shade[n] for n in neighbours[v] if n not in buried]
            if lit:
                reached[v] = [sum(rgb[i] for rgb in lit) / len(lit) for i in range(3)]
        if not reached:
            break  # a closed piece with no lit vertex at all; leave it dark
        shade.update(reached)
        buried -= reached.keys()
    filled = set()
    for loop in mesh.loops:
        rgb = light[loop.index].color
        if luminance(rgb) * exposure < BURIED_LIGHT:
            light[loop.index].color = (*shade[loop.vertex_index], 1)
            filled.add(loop.vertex_index)
    return len(filled)


def bake_final_colours(objects):
    """final = base colour x light, with the light scaled so the brightest
    few percent of corners land at 1.0 (exposure). Stored linear as 'baked'."""
    values = sorted(luminance(d.color) for obj in objects for d in obj.data.color_attributes['light'].data)
    exposure = 1.0 / max(values[int(len(values) * 0.97)], 1e-6)
    for obj in objects:
        mesh = obj.data
        fill_buried_corners(mesh, exposure)
        light = mesh.color_attributes['light'].data
        baked = mesh.color_attributes.new('baked', 'FLOAT_COLOR', 'CORNER')
        bases = [m.diffuse_color[:3] for m in mesh.materials]  # already linear
        for poly in mesh.polygons:
            base = bases[poly.material_index]
            for corner in poly.loop_indices:
                lit = [min(1.0, light[corner].color[i] * exposure) for i in range(3)]
                baked.data[corner].color = (*[base[i] * lit[i] for i in range(3)], 1)
        mesh.color_attributes.active_color = baked
    return exposure


def flat_neon_colours(neon):
    baked = neon.data.color_attributes.new('baked', 'FLOAT_COLOR', 'CORNER')
    for poly in neon.data.polygons:
        colour = neon.data.materials[poly.material_index].diffuse_color
        for corner in poly.loop_indices:
            baked.data[corner].color = colour
    neon.data.color_attributes.active_color = baked


# --- export ---------------------------------------------------------------


def strike_point(part):
    """Where a drumstick lands on this part, found by shooting a ray straight
    down (in the part's own frame) onto the real mesh at the spot named in
    the part table. Returns the hit point and the surface normal there, both
    in the part's own frame (before rest_rotation), Blender axes."""
    mesh = part['objects'][0].data
    tree = BVHTree.FromPolygons([v.co.copy() for v in mesh.vertices],
                                [tuple(p.vertices) for p in mesh.polygons])
    start = part['strike'] + Vector((0, 0, STRIKE_RAY_START))
    hit, normal, _, _ = tree.ray_cast(start, Vector((0, 0, -1)))
    assert hit is not None, f"{part['name']}: strike ray missed the mesh"
    if normal.z < 0:
        normal = -normal
    return hit, normal.normalized()


def corners_of(obj, world):
    """Yield (position, normal, linear colour) for every triangle corner, in
    file axes. world=True puts the part where it stands on stage."""
    mesh = obj.data
    matrix = obj.matrix_world if world else Matrix()
    turn = matrix.to_3x3().normalized()
    colours = mesh.color_attributes['baked'].data
    for poly in mesh.polygons:
        triangle = []
        for corner in poly.loop_indices:
            position = matrix @ mesh.vertices[mesh.loops[corner].vertex_index].co
            normal = (turn @ mesh.corner_normals[corner].vector).normalized()
            triangle.append((blender_to_file(position), blender_to_file(normal),
                             tuple(colours[corner].color[:3])))
        yield triangle


def write_obj(path, triangle_lists, note):
    """Shared corners become one vertex; corners on a crease or a colour
    border stay separate. One vn per v, same index, so f a//a b//b c//c."""
    index, verts, faces = {}, [], []
    for triangle in triangle_lists:
        face = []
        for position, normal, colour in triangle:
            key = (tuple(round(v, 5) for v in position), tuple(round(v, 3) for v in normal),
                   tuple(round(linear_to_srgb(c), 3) for c in colour))
            if key not in index:
                index[key] = len(verts) + 1
                verts.append(key)
            face.append(index[key])
        faces.append(face)
    # Blender's bevel does not promise the same face order every run. Sort
    # vertices and triangles so the same model always writes the same bytes
    # (clean diffs). Rotating a triangle's corners keeps its winding.
    order = sorted(range(len(verts)), key=lambda k: verts[k])
    renumber = {old + 1: new + 1 for new, old in enumerate(order)}
    verts = [verts[k] for k in order]
    faces = [[renumber[i] for i in face] for face in faces]
    faces = sorted(face[face.index(min(face)):] + face[:face.index(min(face))] for face in faces)
    with path.open('w', encoding='ascii', newline='\n') as obj:
        obj.write(f'# {note}\n# Generated by tools/ghost_band.py - do not edit.\n'
                  '# Y up, metres, audience at +Z. v = x y z r g b (sRGB 0..1), one vn per v.\n')
        for position, _, colour in verts:
            obj.write('v %.5f %.5f %.5f %.3f %.3f %.3f\n' % (*position, *colour))
        for _, normal, _ in verts:
            obj.write('vn %.3f %.3f %.3f\n' % normal)
        for a, b, c in faces:
            obj.write(f'f {a}//{a} {b}//{b} {c}//{c}\n')
    lows = [min(v[0][i] for v in verts) for i in range(3)]
    highs = [max(v[0][i] for v in verts) for i in range(3)]
    return len(faces), len(verts), lows, highs


def averaged_corners(objects):
    """Instances share one file; average their baked shade corner by corner."""
    lists = [list(corners_of(obj, world=False)) for obj in objects]
    for triangles in zip(*lists):
        yield [(triangles[0][k][0], triangles[0][k][1],
                tuple(sum(t[k][2][i] for t in triangles) / len(triangles) for i in range(3)))
               for k in range(3)]


def file_vector(v, digits=4):
    return [round(c, digits) + 0.0 for c in blender_to_file(v)]  # + 0.0 turns -0.0 into 0.0


def export_all(neon, exposure):
    MESH_DIR.mkdir(parents=True, exist_ok=True)
    manifest = dict(
        version=1, units='m', up='+Y', audience='+Z', right='+X', floor_y=0.0,
        generator='tools/ghost_band.py', format='documentation/blender/ghost_band/mesh_format.md',
        bake=dict(samples=BAKE_SAMPLES, exposure=round(exposure, 4)), parts={})
    total = 0
    static_triangles = []
    for part in PARTS:
        name, objects = part['name'], part['objects']
        triangles, verts, lows, highs = write_obj(
            MESH_DIR / f'{name}.obj', averaged_corners(objects),
            f'{name}: local to its pivot, not rotated')
        entry = dict(file=f'{name}.obj', triangles=triangles, vertices=verts,
                     bounds_min=[round(v, 4) for v in lows], bounds_max=[round(v, 4) for v in highs],
                     in_static=bool(part.get('static')), emissive=False,
                     glow_color=list(part['glow']) if part.get('glow') else None)
        spots = []
        for obj in objects:
            spot = dict(pivot=file_vector(obj.location))
            if obj.rotation_mode == 'AXIS_ANGLE':
                angle, *axis = obj.rotation_axis_angle
                spot['rest_rotation'] = dict(axis=file_vector(axis), degrees=round(math.degrees(angle), 3))
            spots.append(spot)
        if part.get('instances'):
            entry['instances'] = spots
        else:
            entry.update(spots[0])
        if 'radius' in part:
            entry['radius'] = part['radius']
        motion = dict(part.get('motion') or dict(type='static'))
        if 'axis' in motion:
            motion['axis'] = file_vector(motion['axis'])
        for key in ('strike_degrees',):
            if key in motion:
                motion[key] = round(motion[key], 3)
        entry['motion'] = motion
        if 'head_centre' in part:
            obj = objects[0]
            entry['head_centre'] = file_vector(obj.matrix_world @ part['head_centre'])
            entry['head_centre_local'] = file_vector(part['head_centre'])
        if 'strike' in part:
            # Added in the character update; older readers simply ignore it.
            point, normal = strike_point(part)
            obj = objects[0]
            entry['strike'] = dict(point=file_vector(obj.matrix_world @ point),
                                   normal=file_vector(obj.matrix_world.to_3x3().normalized() @ normal),
                                   point_local=file_vector(point), normal_local=file_vector(normal))
        if part.get('optional'):
            entry['optional'] = True
        else:
            total += triangles
        manifest['parts'][name] = entry
        if part.get('static'):
            for obj in objects:
                static_triangles.extend(corners_of(obj, world=True))
        print(f'  {name:16s} {triangles:6d} triangles x{len(objects)}')
    count, verts, lows, highs = write_obj(MESH_DIR / 'static.obj', static_triangles,
                                          'static: every in_static part merged, stage coordinates')
    manifest['parts']['static'] = dict(file='static.obj', triangles=count, vertices=verts,
                                       in_static=False, emissive=False, pivot=[0, 0, 0],
                                       motion=dict(type='static'), glow_color=None,
                                       bounds_min=[round(v, 4) for v in lows],
                                       bounds_max=[round(v, 4) for v in highs])
    count, verts, lows, highs = write_obj(MESH_DIR / 'neon.obj', corners_of(neon, world=True),
                                          'neon: glow strips, stage coordinates, colour = hue')
    manifest['parts']['neon'] = dict(file='neon.obj', triangles=count, vertices=verts,
                                     in_static=False, emissive=True, pivot=[0, 0, 0],
                                     motion=dict(type='glow'), glow_color=None,
                                     bounds_min=[round(v, 4) for v in lows],
                                     bounds_max=[round(v, 4) for v in highs])
    drawn = sum(p['triangles'] for n, p in manifest['parts'].items()
                if not p.get('optional') and not p['in_static'] and n != 'static') + \
        manifest['parts']['static']['triangles'] + \
        manifest['parts']['speaker_cone']['triangles'] * 3  # 4 cones, file counted once
    manifest['drawn_triangles'] = drawn
    (MESH_DIR / 'ghostband.json').write_text(json.dumps(manifest, indent=1) + '\n')
    print(f'  drawn per frame (static + moving + neon, cones x4): {drawn} triangles')
    assert drawn <= TRIANGLE_BUDGET, f'over budget: {drawn}'
    return manifest


def check_reimport(manifest):
    """Import our files with Blender's own OBJ importer (default axes:
    forward -Z, up Y). If the conversion is right, every part lands exactly
    on top of the mesh it came from."""
    for part in PARTS:
        source = part['objects'][0].data
        before = {o.name for o in bpy.data.objects}
        bpy.ops.wm.obj_import(filepath=str(MESH_DIR / f"{part['name']}.obj"))
        imported = [o for o in bpy.data.objects if o.name not in before][0]
        for axis in range(3):
            want = (min(v.co[axis] for v in source.vertices), max(v.co[axis] for v in source.vertices))
            # The importer may store the axis turn on the object, so use world positions.
            placed = [imported.matrix_world @ v.co for v in imported.data.vertices]
            got = (min(v[axis] for v in placed), max(v[axis] for v in placed))
            assert abs(want[0] - got[0]) < 1e-3 and abs(want[1] - got[1]) < 1e-3, \
                f"{part['name']}: axis {axis} {want} != {got} after re-import"
        assert imported.data.color_attributes, f"{part['name']}: importer found no vertex colours"
        assert len(imported.data.polygons) == len(source.polygons)
        bpy.data.objects.remove(imported)
    print('  re-import check: all parts match their source meshes, colours present')


# --- previews -------------------------------------------------------------


def preview_materials(objects, neon):
    """Show the baked colours as they will look in the sketch: unlit, the
    colour attribute straight to the screen. Neon strips glow."""
    for obj in objects + [neon]:
        material = bpy.data.materials.new(f'{obj.name}_baked_view')
        material.use_nodes = True
        nodes, links = material.node_tree.nodes, material.node_tree.links
        nodes.clear()
        colour = nodes.new('ShaderNodeVertexColor')
        colour.layer_name = 'baked'
        emit = nodes.new('ShaderNodeEmission')
        emit.inputs['Strength'].default_value = 4.0 if obj is neon else 1.0
        out = nodes.new('ShaderNodeOutputMaterial')
        links.new(colour.outputs['Color'], emit.inputs['Color'])
        links.new(emit.outputs['Emission'], out.inputs['Surface'])
        obj.data.materials.clear()
        obj.data.materials.append(material)
        for poly in obj.data.polygons:
            poly.material_index = 0


def render_previews(scene):
    world = bpy.data.worlds.new('night')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.004, 0.003, 0.01, 1)
    scene.world = world
    for light in [o for o in scene.objects if o.type == 'LIGHT']:
        light.hide_render = True
    scene.cycles.samples = PREVIEW_SAMPLES
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = PREVIEW_SIZE
    scene.view_settings.view_transform = 'Standard'  # show sRGB values unchanged
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    shots = (('preview_front', (0.5, -5.6, 1.9), (0.3, 0.7, 0.75), 30),
             ('preview_kit', (0.9, -2.2, 1.35), (-0.95, 0.95, 0.6), 32),
             ('preview_side', (-4.6, -2.4, 2.6), (0.2, 0.7, 0.7), 28))
    for name, spot, target, lens in shots:
        camera = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        scene.collection.objects.link(camera)
        camera.data.lens = lens
        camera.location = spot
        camera.rotation_euler = (Vector(target) - Vector(spot)).to_track_quat('-Z', 'Y').to_euler()
        scene.camera = camera
        scene.render.filepath = str(PREVIEW_DIR / f'{name}.png')
        bpy.ops.render.render(write_still=True)
        print(f'  rendered {scene.render.filepath}')
    scene.camera = bpy.data.objects['preview_front']


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    neon = build_objects()
    objects = [obj for part in PARTS for obj in part['objects']]
    setup_bake_lighting(scene)
    print('baking light into vertex colours ...')
    bake_light(scene, objects)
    exposure = bake_final_colours(objects)
    flat_neon_colours(neon)
    print('writing meshes ...')
    manifest = export_all(neon, exposure)
    preview_materials(objects, neon)
    render_previews(scene)
    BLEND_PATH.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0  # no ghost_band.blend1 backup copy
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH), compress=True)
    print(f'  saved {BLEND_PATH}')
    check_reimport(manifest)


main()
