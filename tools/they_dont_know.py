"""Build the They Don't Know party diorama: a lonely guy at a corner of a
house party, with the dancers, room, speakers, snack table, plant, string
lights and disco ball as low-poly meshes.

Run from the project root with

  blender --background --factory-startup --python-exit-code 1 --python tools/they_dont_know.py

It rebuilds from nothing (never hand-edit the outputs):
  Music_Visualizer_CK/data/theydontknow/meshes/*.obj + theydontknow.json
  tools/they_dont_know_out/*.png + they_dont_know.blend   (local previews only)
Check the outputs without Blender: python3 tools/they_dont_know_check.py

Blender 5.3.1. All geometry is authored in file coordinates (X right, Y up,
Z toward the camera / audience), converted once to Blender's Z-up on export
the same way tools/ghost_band.py does: (x, y, z) -> (x, z, -y), a rotation
around X, so winding and rotation directions stay the same. Every mesh is
triangles only, Y up, metres, no UVs, vertex colours baked (base colour x
soft light) for the scene's own shader.
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ghost_band_shapes import box, cylinder, revolve, ring, tube  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / 'Music_Visualizer_CK/data/theydontknow'
MESH_DIR = DATA_DIR / 'meshes'
OUT_DIR = ROOT / 'tools/they_dont_know_out'
BLEND_PATH = OUT_DIR / 'they_dont_know.blend'
PREVIEW_DIR = OUT_DIR

# ---- camera and figure layout (must match TheyDontKnowScene.pde) ----------
# Camera in file coordinates: eye (x, y up, z toward viewer), aim point.
CAMERA_EYE = (0.55, 2.10, 6.90)
CAMERA_AIM = (0.25, 1.35, -0.80)
CAMERA_FOV = math.pi / 4.4
PREVIEW_SIZE = (1280, 720)

LONELY = dict(pos=(-1.85, 0.75), yaw=0.28, scale=1.0, phase=0.7)
CROWD = [
    dict(variant='a', pos=(0.35, -2.75), yaw=-0.22, scale=1.00, phase=0.00),
    dict(variant='b', pos=(1.25, -2.95), yaw=0.14, scale=0.97, phase=0.37),
    dict(variant='c', pos=(2.15, -2.45), yaw=-0.30, scale=1.03, phase=0.71),
    dict(variant='a', pos=(3.00, -1.95), yaw=0.36, scale=0.98, phase=0.18),
    dict(variant='c', pos=(-0.35, -1.75), yaw=0.20, scale=0.96, phase=0.55),
    dict(variant='b', pos=(0.75, -1.50), yaw=-0.12, scale=1.02, phase=0.83),
    dict(variant='a', pos=(1.75, -1.22), yaw=0.24, scale=1.00, phase=0.29),
    dict(variant='b', pos=(2.62, -0.80), yaw=-0.20, scale=0.95, phase=0.64),
    dict(variant='c', pos=(0.05, -0.68), yaw=0.30, scale=0.99, phase=0.92),
]
# Local pivots in file coordinates (figure space: origin at the feet).
LONELY_SHOULDER = (0.235, 1.46, 0.0)
DANCER_SHOULDER = {'a': (0.19, 1.37, 0.0), 'b': (0.18, 1.35, 0.0), 'c': (0.19, 1.37, 0.0)}
DISCO_BALL = (0.95, 3.55, -1.35)
SPEAKER_POS = (4.10, 0.0, -3.85)
SPEAKER_YAW = math.atan2(0.5 - SPEAKER_POS[0], 1.0 - SPEAKER_POS[2])
PLANT_POS = (-3.25, 0.0, 0.35)
TABLE_POS = (-3.35, 0.0, -3.25)
TABLE_YAW = 0.16

# ---- palette (sRGB 0..1, as picked in a paint program) ---------------------
PALETTE = {
    'SKIN': (0.88, 0.68, 0.55),
    'SKIN_B': (0.64, 0.43, 0.30),
    'SKIN_C': (0.78, 0.56, 0.40),
    'SHIRT': (0.36, 0.46, 0.68),
    'COLLAR': (0.78, 0.76, 0.70),
    'PANTS': (0.16, 0.16, 0.24),
    'SHOE': (0.10, 0.10, 0.13),
    'HAIR': (0.13, 0.09, 0.07),
    'HAT_RED': (0.86, 0.16, 0.22),
    'HAT_STRIPE': (0.96, 0.92, 0.82),
    'HAT_POM': (0.98, 0.82, 0.25),
    'EYE_WHITE': (0.96, 0.95, 0.93),
    'EYE_DARK': (0.09, 0.07, 0.09),
    'CUP_RED': (0.86, 0.13, 0.16),
    'CUP_INSIDE': (0.98, 0.93, 0.86),
    'TOP_A': (0.96, 0.36, 0.27),
    'PANTS_A': (0.14, 0.24, 0.46),
    'HAIR_A': (0.20, 0.12, 0.07),
    'SHOE_WHITE': (0.90, 0.88, 0.84),
    'DRESS_B': (0.10, 0.66, 0.62),
    'LEGGINGS_B': (0.22, 0.12, 0.30),
    'HAIR_B': (0.50, 0.20, 0.08),
    'BELT_B': (0.98, 0.72, 0.20),
    'SHOE_B': (0.86, 0.30, 0.34),
    'JACKET_C': (0.95, 0.72, 0.16),
    'PANTS_C': (0.30, 0.17, 0.52),
    'HAIR_C': (0.16, 0.10, 0.08),
    'SHIRT_C': (0.93, 0.90, 0.82),
    'SHOE_C': (0.86, 0.86, 0.88),
    'FLOOR': (0.20, 0.16, 0.20),
    'WALL': (0.15, 0.12, 0.26),
    'TRIM': (0.34, 0.27, 0.45),
    'WOOD': (0.36, 0.22, 0.13),
    'WIRE': (0.06, 0.05, 0.08),
    'BULB': (1.0, 0.86, 0.62),
    'SPEAKER': (0.08, 0.08, 0.11),
    'SPEAKER_TRIM': (0.48, 0.46, 0.54),
    'CONE': (0.17, 0.17, 0.21),
    'SPEAKER_LED': (0.98, 0.28, 0.70),
    'POT': (0.66, 0.34, 0.20),
    'SOIL': (0.16, 0.11, 0.08),
    'LEAF': (0.16, 0.55, 0.28),
    'LEAF_LIGHT': (0.28, 0.72, 0.34),
    'TRUNK': (0.24, 0.20, 0.10),
    'CLOTH': (0.70, 0.20, 0.46),
    'CLOTH_TRIM': (0.95, 0.82, 0.34),
    'BOWL': (0.62, 0.82, 0.90),
    'PUNCH': (0.98, 0.32, 0.50),
    'PLATE': (0.92, 0.91, 0.88),
    'SNACK': (0.82, 0.58, 0.28),
    'SNACK_LIGHT': (0.94, 0.80, 0.45),
    'METAL': (0.62, 0.63, 0.68),
    'DISCO': (0.78, 0.82, 0.90),
}

CREASE_ANGLE = math.radians(35)
BAKE_SAMPLES = 64
BURIED_LIGHT = 0.02
TRIANGLE_BUDGET = 50000


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def linear_to_srgb(c):
    c = min(max(c, 0.0), 1.0)
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def blender_to_file(v):
    """Blender Z-up, audience at -Y -> file Y-up, audience at +Z. A turn
    around X, not a mirror, so winding is unchanged."""
    return (v[0], v[2], -v[1])


def fp(x, y, z):
    """File point (x right, y up, z toward camera) to Blender coords."""
    return Vector((x, -z, y))


def file_placement(x, z, yaw, origin_local=None):
    """Blender world matrix for an object placed at file (x, z), turned by
    yaw around the vertical, with its local origin at origin_local (file)."""
    m = Matrix.Translation(Vector((x, -z, 0))) @ Matrix.Rotation(yaw, 4, 'Z')
    if origin_local is not None:
        m = m @ Matrix.Translation(fp(*origin_local))
    return m


# ---- geometry helpers (build in file coordinates) --------------------------


def fsphere(bm, centre, radii, slot, sides=14, rings=8, turn=None):
    m = Matrix.Translation(fp(*centre))
    if turn is not None:
        m = m @ turn
    m = m @ Matrix.Diagonal(Vector((radii[0], radii[2], radii[1], 1.0)))
    res = bmesh.ops.create_uvsphere(bm, u_segments=sides, v_segments=rings, radius=1.0, matrix=m)
    faces = list({f for v in res['verts'] for f in v.link_faces})
    for f in faces:
        f.material_index = slot
    return res['verts']


def fbox(bm, centre, size, slot, yaw=0.0, bevel=0.0):
    m = (Matrix.Translation(fp(*centre)) @ Matrix.Rotation(math.radians(yaw), 4, 'Z')
         @ Matrix.Diagonal(Vector((size[0], size[2], size[1], 1.0))))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    faces = list({f for v in res['verts'] for f in v.link_faces})
    for f in faces:
        f.material_index = slot
    if bevel > 0:
        bm.edges.index_update()
        edges = sorted({e for f in faces for e in f.edges}, key=lambda e: e.index)
        out = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
        for f in out.get('faces', []):
            f.material_index = slot
    return faces


def flimb(bm, a, b, r0, r1, slot, sides=10):
    """Closed tapered limb from file point a to file point b."""
    start, end = fp(*a), fp(*b)
    along = end - start
    m = Matrix.Translation(start) @ Vector((0, 0, 1)).rotation_difference(along.normalized()).to_matrix().to_4x4()
    return revolve(bm, [(0, 0), (r0, 0), (r1, along.length), (0, along.length)], sides, slot, m)


def fupright(bm, profile, sides, slot, pos, turn=None):
    m = Matrix.Translation(fp(*pos))
    if turn is not None:
        m = m @ turn
    return revolve(bm, profile, sides, slot, m)


def ffront(bm, profile, sides, slot, pos):
    """Revolve profile around the front (+Z) axis at file pos."""
    m = Matrix.Translation(fp(*pos)) @ Matrix.Rotation(math.radians(90), 4, 'X')
    return revolve(bm, profile, sides, slot, m)


def fring(bm, radius, half_width, half_height, pos, height, sides, slot, front=False, turn=None):
    m = Matrix.Translation(fp(*pos))
    if front:
        m = m @ Matrix.Rotation(math.radians(90), 4, 'X')
    if turn is not None:
        m = m @ turn
    return ring(bm, radius, half_width, half_height, height, sides, slot, m)


def ftube(bm, a, b, radius, sides, slot):
    return tube(bm, fp(*a), fp(*b), radius, sides, slot)


# ---- figures ---------------------------------------------------------------


def build_lonely_body(bm, s):
    # Shoes and straight trouser legs.
    for side in (-1, 1):
        fsphere(bm, (side * 0.10, 0.05, -0.045), (0.085, 0.062, 0.15), s['SHOE'], 12, 6)
        flimb(bm, (side * 0.085, 0.10, 0.0), (side * 0.085, 0.93, 0.0), 0.062, 0.085, s['PANTS'], 10)
    fsphere(bm, (0, 0.95, 0.0), (0.17, 0.12, 0.115), s['PANTS'], 14, 7)
    # Jumper torso with a soft shoulder line and hem band.
    fsphere(bm, (0, 1.23, 0.0), (0.20, 0.31, 0.135), s['SHIRT'], 16, 9)
    fsphere(bm, (0, 1.44, 0.0), (0.235, 0.12, 0.13), s['SHIRT'], 16, 8)
    fring(bm, 0.185, 0.022, 0.028, (0, 0.97, 0.0), 0.0, 20, s['COLLAR'])
    # Neck, collar and head.
    fupright(bm, [(0, 1.49), (0.052, 1.49), (0.052, 1.62), (0, 1.62)], 12, s['SKIN'], (0, 0, 0))
    fring(bm, 0.072, 0.024, 0.024, (0, 1.52, 0.0), 0.0, 16, s['COLLAR'])
    fsphere(bm, (0, 1.68, -0.005), (0.155, 0.185, 0.17), s['SKIN'], 18, 10)
    for side in (-1, 1):
        fsphere(bm, (side * 0.155, 1.68, 0.01), (0.03, 0.045, 0.035), s['SKIN'], 10, 6)
    # Hair: cap on top and back plus a few tufts, face left open.
    fsphere(bm, (0, 1.775, 0.035), (0.158, 0.115, 0.16), s['HAIR'], 16, 8)
    fsphere(bm, (0.02, 1.865, -0.02), (0.10, 0.052, 0.09), s['HAIR'], 12, 6)
    fsphere(bm, (-0.07, 1.845, 0.02), (0.07, 0.055, 0.09), s['HAIR'], 12, 6)
    fsphere(bm, (0.09, 1.83, 0.06), (0.065, 0.05, 0.08), s['HAIR'], 10, 6)
    # Eyes and pupils: both pupils shifted toward the party (+X).
    for side in (-1, 1):
        eye_x = side * 0.062
        fsphere(bm, (eye_x, 1.705, -0.155), (0.038, 0.048, 0.028), s['EYE_WHITE'], 12, 7)
        fsphere(bm, (eye_x + 0.014, 1.70, -0.174), (0.017, 0.022, 0.015), s['EYE_DARK'], 10, 6)
    # Worried brows (inner ends raised) and a small frown.
    flimb(bm, (-0.112, 1.76, -0.158), (-0.022, 1.795, -0.170), 0.012, 0.012, s['HAIR'], 8)
    flimb(bm, (0.112, 1.76, -0.158), (0.022, 1.795, -0.170), 0.012, 0.012, s['HAIR'], 8)
    flimb(bm, (-0.042, 1.618, -0.150), (-0.012, 1.600, -0.166), 0.010, 0.010, s['EYE_DARK'], 8)
    flimb(bm, (0.042, 1.618, -0.150), (0.012, 1.600, -0.166), 0.010, 0.010, s['EYE_DARK'], 8)
    # Party hat, slightly tilted, with two stripes and a pompom.
    hat_turn = Matrix.Rotation(math.radians(8), 4, 'Y') @ Matrix.Rotation(math.radians(-6), 4, 'X')
    hat_pos = (0.01, 1.83, 0.02)
    fupright(bm, [(0, 0), (0.115, 0), (0.062, 0.14), (0.028, 0.22), (0, 0.27)], 16, s['HAT_RED'], hat_pos, hat_turn)
    fring(bm, 0.086, 0.011, 0.021, hat_pos, 0.085, 16, s['HAT_STRIPE'], turn=hat_turn)
    fring(bm, 0.048, 0.010, 0.019, hat_pos, 0.175, 16, s['HAT_STRIPE'], turn=hat_turn)
    tip = fp(*hat_pos) + hat_turn.to_3x3() @ Vector((0, 0, 0.305))
    pom = bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=7, radius=0.042, matrix=Matrix.Translation(tip))
    for f in {f for v in pom['verts'] for f in v.link_faces}:
        f.material_index = s['HAT_POM']
    # Idle arm hanging on the -X side (the +X arm is lonely_arm.obj).
    flimb(bm, (-0.215, 1.44, 0.0), (-0.262, 1.20, -0.015), 0.062, 0.052, s['SHIRT'], 10)
    flimb(bm, (-0.262, 1.20, -0.015), (-0.255, 1.02, -0.03), 0.050, 0.044, s['SHIRT'], 10)
    fring(bm, 0.045, 0.008, 0.018, (-0.255, 1.035, -0.028), 0.0, 12, s['COLLAR'])
    fsphere(bm, (-0.255, 0.975, -0.04), (0.05, 0.058, 0.048), s['SKIN'], 10, 6)


def build_lonely_arm(bm, s):
    # Local origin at the +X shoulder; the sketch rotates this about file X.
    shoulder = (0.0, 0.0, 0.0)
    elbow = (0.075, -0.245, -0.055)
    hand = (-0.01, -0.155, -0.235)
    flimb(bm, shoulder, elbow, 0.066, 0.055, s['SHIRT'], 10)
    flimb(bm, elbow, hand, 0.054, 0.045, s['SHIRT'], 10)
    fsphere(bm, hand, (0.055, 0.065, 0.06), s['SKIN'], 12, 7)
    # Red cup held upright, with a pale drink surface inside.
    cup_pos = (0.0, -0.08, -0.235)
    fupright(bm, [(0, 0), (0.034, 0), (0.047, 0.115), (0.043, 0.115), (0.040, 0.095), (0, 0.095)],
             14, s['CUP_RED'], cup_pos)
    fupright(bm, [(0, 0.098), (0.041, 0.098), (0.041, 0.104), (0, 0.104)], 14, s['CUP_INSIDE'], cup_pos)


def build_dancer_body(bm, s, variant):
    skin = s['SKIN_B'] if variant == 'b' else (s['SKIN_C'] if variant == 'c' else s['SKIN'])
    shoe = s['SHOE_B'] if variant == 'b' else (s['SHOE_C'] if variant == 'c' else s['SHOE_WHITE'])
    top = s['DRESS_B'] if variant == 'b' else (s['JACKET_C'] if variant == 'c' else s['TOP_A'])
    hair = s['HAIR_B'] if variant == 'b' else (s['HAIR_C'] if variant == 'c' else s['HAIR_A'])
    for side in (-1, 1):
        fsphere(bm, (side * 0.09, 0.05, -0.035), (0.08, 0.057, 0.135), shoe, 12, 6)
    if variant == 'b':
        for side in (-1, 1):
            flimb(bm, (side * 0.075, 0.10, 0.0), (side * 0.075, 0.70, 0.0), 0.042, 0.052, s['LEGGINGS_B'], 10)
        fupright(bm, [(0, 0.56), (0.26, 0.56), (0.185, 0.88), (0.155, 0.98), (0, 0.98)], 20, top, (0, 0, 0))
        hips_y = 0.92
    else:
        pants = s['PANTS_C'] if variant == 'c' else s['PANTS_A']
        for side in (-1, 1):
            flimb(bm, (side * 0.08, 0.10, 0.0), (side * 0.075, 0.90, 0.0), 0.060, 0.085, pants, 10)
        fsphere(bm, (0, 0.91, 0.0), (0.16, 0.115, 0.108), pants, 14, 7)
        hips_y = 0.98
    fsphere(bm, (0, 1.16, 0.0), (0.175, 0.26, 0.115), top, 16, 9)
    fsphere(bm, (0, 1.35, 0.0), (0.205, 0.10, 0.115), top, 16, 8)
    fring(bm, 0.165, 0.016, 0.022, (0, hips_y, 0.0), 0.0, 20, s['BELT_B'] if variant == 'b' else top)
    if variant == 'c':
        # Open jacket showing a pale shirt down the front.
        fsphere(bm, (0, 1.17, -0.095), (0.045, 0.21, 0.035), s['SHIRT_C'], 10, 6)
    # Neck and head.
    fupright(bm, [(0, 1.40), (0.045, 1.40), (0.045, 1.51), (0, 1.51)], 12, skin, (0, 0, 0))
    fsphere(bm, (0, 1.57, -0.004), (0.14, 0.165, 0.152), skin, 16, 9)
    for side in (-1, 1):
        fsphere(bm, (side * 0.135, 1.57, 0.01), (0.026, 0.04, 0.032), skin, 10, 6)
    # Hair per variant: short, long with a back tail, or a curly halo.
    if variant == 'a':
        fsphere(bm, (0, 1.66, 0.025), (0.145, 0.10, 0.145), hair, 14, 8)
        fsphere(bm, (0.05, 1.735, -0.02), (0.09, 0.045, 0.085), hair, 10, 6)
        fsphere(bm, (-0.06, 1.72, 0.03), (0.07, 0.05, 0.08), hair, 10, 6)
    elif variant == 'b':
        fsphere(bm, (0, 1.665, 0.03), (0.15, 0.105, 0.15), hair, 14, 8)
        fsphere(bm, (0, 1.47, 0.15), (0.11, 0.22, 0.09), hair, 12, 7)
        for side in (-1, 1):
            fsphere(bm, (side * 0.135, 1.48, 0.04), (0.045, 0.17, 0.06), hair, 10, 6)
    else:
        fsphere(bm, (0, 1.67, 0.03), (0.185, 0.14, 0.175), hair, 14, 8)
        for dx, dy, dz, r in ((-0.12, 0.04, 0.03, 0.085), (0.12, 0.04, 0.03, 0.085),
                              (0.0, 0.07, 0.12, 0.085), (0.0, 0.08, -0.09, 0.08)):
            fsphere(bm, (dx, 1.68 + dy, dz), (r, r, r), hair, 10, 6)
    # Simple face: two dark eyes and a tiny smile.
    for side in (-1, 1):
        fsphere(bm, (side * 0.048, 1.585, -0.142), (0.016, 0.022, 0.012), s['EYE_DARK'], 8, 5)
    flimb(bm, (-0.03, 1.53, -0.140), (0.0, 1.522, -0.148), 0.007, 0.007, s['EYE_DARK'], 6)
    flimb(bm, (0.03, 1.53, -0.140), (0.0, 1.522, -0.148), 0.007, 0.007, s['EYE_DARK'], 6)


def build_dancer_arm(bm, s, variant):
    # Local origin at the shoulder; modeled for the +X side, raised in a V.
    elbow = (0.15, 0.16, 0.02)
    hand = (0.27, 0.34, 0.0)
    if variant == 'a':
        mid = (0.075, 0.08, 0.01)
        flimb(bm, (0, 0, 0), mid, 0.056, 0.052, s['TOP_A'], 10)
        flimb(bm, mid, elbow, 0.048, 0.042, s['SKIN'], 10)
        flimb(bm, elbow, hand, 0.040, 0.034, s['SKIN'], 10)
    elif variant == 'b':
        flimb(bm, (0, 0, 0), elbow, 0.046, 0.040, s['SKIN_B'], 10)
        flimb(bm, elbow, hand, 0.038, 0.032, s['SKIN_B'], 10)
        wrist = (0.15 + (0.27 - 0.15) * 0.8, 0.16 + (0.34 - 0.16) * 0.8, 0.02 * 0.2)
        fsphere(bm, wrist, (0.040, 0.040, 0.040), s['BELT_B'], 10, 6)
    else:
        flimb(bm, (0, 0, 0), elbow, 0.058, 0.050, s['JACKET_C'], 10)
        flimb(bm, elbow, hand, 0.048, 0.040, s['JACKET_C'], 10)
    skin = s['SKIN_B'] if variant == 'b' else (s['SKIN_C'] if variant == 'c' else s['SKIN'])
    fsphere(bm, (hand[0] + 0.02, hand[1] + 0.02, hand[2]), (0.050, 0.055, 0.050), skin, 12, 7)


# ---- room and props --------------------------------------------------------


def build_floor(bm, s):
    fbox(bm, (0.0, -0.075, 0.9), (11.0, 0.15, 12.8), s['FLOOR'])


def string_points(a, b, sag, count):
    pts = []
    for i in range(count):
        t = i / (count - 1)
        pts.append((a[0] + (b[0] - a[0]) * t, a[1] - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t))
    return pts


STRINGS = [
    ((-5.3, 3.85, -2.6), (5.3, 3.85, -2.6), 0.55),
    ((-5.3, 3.95, 0.6), (5.3, 3.95, 0.6), 0.60),
]
BULBS_PER_STRING = 11


def string_bulbs():
    out = []
    for a, b, sag in STRINGS:
        pts = string_points(a, b, sag, BULBS_PER_STRING * 2 + 1)
        for i in range(BULBS_PER_STRING):
            out.append(pts[1 + 2 * i])
    return out


def build_room(bm, s):
    # Back wall (z -4.90..-4.75) with a window opening x 0.9..3.5, y 1.5..3.35.
    fbox(bm, (-2.3, 2.2, -4.825), (6.4, 4.4, 0.15), s['WALL'])
    fbox(bm, (4.5, 2.2, -4.825), (2.0, 4.4, 0.15), s['WALL'])
    fbox(bm, (2.2, 0.75, -4.825), (2.6, 1.5, 0.15), s['WALL'])
    fbox(bm, (2.2, 3.875, -4.825), (2.6, 1.05, 0.15), s['WALL'])
    # Side walls and ceiling.
    fbox(bm, (-5.425, 2.2, 1.15), (0.15, 4.4, 11.7), s['WALL'])
    fbox(bm, (5.425, 2.2, 1.15), (0.15, 4.4, 11.7), s['WALL'])
    fbox(bm, (0.0, 4.475, 1.15), (11.0, 0.15, 11.7), s['WALL'])
    # Baseboard along the back wall.
    fbox(bm, (0.0, 0.09, -4.70), (10.8, 0.18, 0.08), s['TRIM'])
    # Window frame and mullions (in front of the sky pane at z = -4.80).
    fbox(bm, (2.2, 1.45, -4.69), (2.82, 0.10, 0.14), s['WOOD'])      # sill
    fbox(bm, (2.2, 3.395, -4.69), (2.82, 0.09, 0.14), s['WOOD'])     # top
    fbox(bm, (0.92, 2.425, -4.70), (0.09, 1.85, 0.12), s['WOOD'])    # left jamb
    fbox(bm, (3.48, 2.425, -4.70), (0.09, 1.85, 0.12), s['WOOD'])    # right jamb
    fbox(bm, (2.20, 2.425, -4.72), (0.06, 1.85, 0.07), s['WOOD'])    # vertical mullion
    fbox(bm, (2.20, 2.41, -4.72), (2.50, 0.06, 0.07), s['WOOD'])     # horizontal mullion
    # Disco ball chain from the ceiling.
    ftube(bm, (DISCO_BALL[0], DISCO_BALL[1] + 0.35, DISCO_BALL[2]),
          (DISCO_BALL[0], 4.42, DISCO_BALL[2]), 0.018, 6, s['WIRE'])
    # String-light wires along the two ceiling catenaries.
    for a, b, sag in STRINGS:
        pts = string_points(a, b, sag, 13)
        for p, q in zip(pts, pts[1:]):
            ftube(bm, p, q, 0.012, 5, s['WIRE'])


def build_lights(bm, s):
    for p in string_bulbs():
        fsphere(bm, p, (0.055, 0.058, 0.055), s['BULB'], 8, 5)


def build_speaker(bm, s):
    # Local origin at floor centre, front facing +Z (file).
    fbox(bm, (0.0, 0.50, 0.0), (0.68, 0.92, 0.52), s['SPEAKER'], bevel=0.025)
    fbox(bm, (0.0, 1.46, 0.0), (0.62, 0.86, 0.48), s['SPEAKER'], bevel=0.025)
    # Woofers on the bottom cabinet and one on the top, facing +Z.
    for cy, r in ((0.30, 0.17), (0.70, 0.17), (1.32, 0.15)):
        front = 0.26 if cy < 1.0 else 0.24
        ffront(bm, [(0, 0), (r, 0), (r, 0.035), (0.86 * r, 0.055), (0.55 * r, 0.09), (0, 0.115)],
               20, s['CONE'], (0, cy, front))
        fring(bm, r + 0.022, 0.016, 0.012, (0, cy, front), 0.025, 20, s['SPEAKER_TRIM'], front=True)
    # Horn on the top cabinet.
    fbox(bm, (0.0, 1.66, 0.25), (0.36, 0.16, 0.08), s['SPEAKER_TRIM'], bevel=0.012)
    fbox(bm, (0.0, 1.66, 0.285), (0.28, 0.10, 0.02), s['CONE'])


def build_speaker_led(bm, s):
    # Neon rings around the woofers, a separate file so they glow on their own.
    for cy, r, front in ((0.30, 0.17, 0.26), (0.70, 0.17, 0.26), (1.32, 0.15, 0.24)):
        fring(bm, r + 0.052, 0.014, 0.010, (0, cy, front), 0.012, 20, s['SPEAKER_LED'], front=True)


def build_plant(bm, s):
    # Local origin at floor centre.
    fupright(bm, [(0, 0), (0.17, 0), (0.23, 0.36), (0.20, 0.38), (0.0, 0.33)], 18, s['POT'], (0, 0, 0))
    fupright(bm, [(0, 0.32), (0.205, 0.32), (0.205, 0.345), (0, 0.345)], 18, s['SOIL'], (0, 0, 0))
    # Sturdy stems ending in broad leaves fanned around the pot.
    specs = [
        (0.0, 0.0, 0.95, 0.50, 0.16, 'LEAF'),
        (-0.10, 0.06, 0.82, -0.62, 0.14, 'LEAF_LIGHT'),
        (0.12, -0.04, 0.78, 0.55, 0.15, 'LEAF'),
        (-0.05, -0.12, 0.70, -0.45, 0.13, 'LEAF'),
        (0.08, 0.09, 0.64, 0.72, 0.12, 'LEAF_LIGHT'),
        (-0.14, -0.02, 0.55, -0.85, 0.12, 'LEAF_LIGHT'),
        (0.15, 0.02, 0.52, 0.95, 0.11, 'LEAF'),
    ]
    for dx, dz, top_y, tilt, size, leaf in specs:
        stem_top = (dx, top_y, dz)
        ftube(bm, (dx * 0.3, 0.33, dz * 0.3), stem_top, 0.022, 7, s['TRUNK'])
        tx = dx * 2.2
        tz = dz * 2.2
        turn = Matrix.Rotation(tilt, 4, 'Y') @ Matrix.Rotation(tilt * 0.35, 4, 'X')
        pos = (stem_top[0] + tx * 0.18, top_y + 0.03, stem_top[2] + tz * 0.18)
        fsphere(bm, pos, (size * 0.72, size * 0.24, size * 1.05), s[leaf], 12, 7, turn=turn)


def build_table(bm, s):
    # Local origin at floor centre; table runs along local X.
    fbox(bm, (0.0, 0.77, 0.0), (1.50, 0.06, 0.74), s['CLOTH'])
    fbox(bm, (0.0, 0.57, 0.0), (1.54, 0.36, 0.78), s['CLOTH'])
    fbox(bm, (0.0, 0.72, 0.0), (1.56, 0.06, 0.80), s['CLOTH_TRIM'])
    for sx in (-0.66, 0.66):
        for sz in (-0.28, 0.28):
            fbox(bm, (sx, 0.20, sz), (0.07, 0.40, 0.07), s['WOOD'])
    # Punch bowl on the left.
    fupright(bm, [(0, 0), (0.07, 0.0), (0.16, 0.07), (0.20, 0.17), (0.21, 0.25), (0.195, 0.25),
                  (0.185, 0.19), (0.12, 0.08), (0, 0.055)], 20, s['BOWL'], (-0.42, 0.80, 0.02))
    fupright(bm, [(0, 0.195), (0.187, 0.195), (0.187, 0.205), (0, 0.205)], 20, s['PUNCH'], (-0.42, 0.80, 0.02))
    ftube(bm, (-0.34, 0.96, -0.06), (-0.20, 1.06, 0.08), 0.015, 8, s['METAL'])
    fsphere(bm, (-0.34, 0.96, -0.06), (0.045, 0.045, 0.045), s['BOWL'], 10, 6)
    # Stack of red cups.
    for i in range(3):
        cup = (0.10 + i * 0.015, 0.80 + i * 0.035, -0.18)
        fupright(bm, [(0, 0), (0.032, 0), (0.048, 0.115), (0.043, 0.115), (0, 0.10)], 12, s['CUP_RED'], cup)
    # Plate of sausage rolls.
    fupright(bm, [(0, 0), (0.21, 0.0), (0.22, 0.018), (0.20, 0.025), (0, 0.015)], 20, s['PLATE'], (0.40, 0.80, 0.06))
    for i in range(8):
        a = i * math.tau / 8 + 0.3
        r = 0.115 if i < 6 else 0.045
        roll_pos = (0.40 + math.cos(a) * r, 0.845 + (0.025 if i >= 6 else 0.0), 0.06 + math.sin(a) * r)
        verts = fsphere(bm, roll_pos, (0.085, 0.045, 0.050), s['SNACK'] if i % 2 == 0 else s['SNACK_LIGHT'], 10, 6)
        bmesh.ops.rotate(bm, cent=fp(*roll_pos), matrix=Matrix.Rotation(0.5 * (i % 3 - 1) + 0.3, 3, 'Z'), verts=verts)


def build_disco_ball(bm, s):
    # Local origin at the ball centre; faceted, flat-shaded mirror tiles.
    res = bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=0.36, matrix=Matrix.Identity(4))
    for f in {f for v in res['verts'] for f in v.link_faces}:
        f.material_index = s['DISCO']


# ---- part table ------------------------------------------------------------

class Part:
    def __init__(self, name, build, colours, kind=0, x=0.0, z=0.0, yaw=0.0, origin_local=None,
                 local=False, bake=True, flat=False, max_edge=0.30):
        self.name = name
        self.build = build
        self.colours = colours
        self.slots = {c: i for i, c in enumerate(colours)}
        self.kind = kind
        self.placement = dict(x=x, z=z, yaw=yaw)
        self.origin_local = origin_local
        self.local = local
        self.bake = bake
        self.flat = flat
        self.max_edge = max_edge


def first_instance(variant):
    return next(c for c in CROWD if c['variant'] == variant)


PARTS = [
    Part('lonely_body', build_lonely_body,
         ['SKIN', 'SHIRT', 'PANTS', 'HAIR', 'SHOE', 'HAT_RED', 'HAT_STRIPE', 'HAT_POM',
          'EYE_WHITE', 'EYE_DARK', 'COLLAR'],
         x=LONELY['pos'][0], z=LONELY['pos'][1], yaw=LONELY['yaw'], local=True, max_edge=0.28),
    Part('lonely_arm', build_lonely_arm, ['SKIN', 'SHIRT', 'CUP_RED', 'CUP_INSIDE'],
         x=LONELY['pos'][0], z=LONELY['pos'][1], yaw=LONELY['yaw'], origin_local=LONELY_SHOULDER,
         local=True, max_edge=0.28),
]
for v, cols in (('a', ['SKIN', 'TOP_A', 'PANTS_A', 'HAIR_A', 'SHOE_WHITE', 'EYE_DARK', 'BELT_B']),
                ('b', ['SKIN_B', 'DRESS_B', 'LEGGINGS_B', 'HAIR_B', 'SHOE_B', 'EYE_DARK', 'BELT_B']),
                ('c', ['SKIN_C', 'JACKET_C', 'PANTS_C', 'HAIR_C', 'SHOE_C', 'EYE_DARK', 'SHIRT_C'])):
    fig = first_instance(v)
    arm_cols = {'a': ['SKIN', 'TOP_A'], 'b': ['SKIN_B', 'BELT_B'], 'c': ['SKIN_C', 'JACKET_C']}[v]
    PARTS.append(Part(f'dancer_{v}_body', lambda bm, s, v=v: build_dancer_body(bm, s, v), cols,
                      x=fig['pos'][0], z=fig['pos'][1], yaw=fig['yaw'], local=True, max_edge=0.28))
    PARTS.append(Part(f'dancer_{v}_arm', lambda bm, s, v=v: build_dancer_arm(bm, s, v), arm_cols,
                      x=fig['pos'][0], z=fig['pos'][1], yaw=fig['yaw'], origin_local=DANCER_SHOULDER[v],
                      local=True, max_edge=0.28))

PARTS += [
    Part('floor', build_floor, ['FLOOR'], kind=2, max_edge=1.30),
    Part('room', build_room, ['WALL', 'TRIM', 'WOOD', 'WIRE'], kind=0, max_edge=0.75),
    Part('lights', build_lights, ['BULB'], kind=1, bake=False, max_edge=0.15),
    Part('speaker', build_speaker, ['SPEAKER', 'SPEAKER_TRIM', 'CONE'], kind=0,
         x=SPEAKER_POS[0], z=SPEAKER_POS[2], yaw=SPEAKER_YAW, max_edge=0.30),
    Part('speaker_led', build_speaker_led, ['SPEAKER_LED'], kind=1, bake=False,
         x=SPEAKER_POS[0], z=SPEAKER_POS[2], yaw=SPEAKER_YAW, max_edge=0.15),
    Part('plant', build_plant, ['POT', 'SOIL', 'LEAF', 'LEAF_LIGHT', 'TRUNK'], kind=0,
         x=PLANT_POS[0], z=PLANT_POS[2], max_edge=0.28),
    Part('table', build_table, ['CLOTH', 'CLOTH_TRIM', 'WOOD', 'BOWL', 'PUNCH', 'CUP_RED',
                                'CUP_INSIDE', 'PLATE', 'SNACK', 'SNACK_LIGHT', 'METAL'], kind=0,
         x=TABLE_POS[0], z=TABLE_POS[2], yaw=TABLE_YAW, max_edge=0.28),
    Part('disco_ball', build_disco_ball, ['DISCO'], kind=4, x=DISCO_BALL[0], z=DISCO_BALL[2], local=True,
         bake=False, flat=True, max_edge=0.20),
]


# ---- Blender build, bake, export ------------------------------------------

PART_BY_NAME = {}


def make_material(name, srgb):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*[srgb_to_linear(c) for c in srgb], 1)
    material.use_nodes = True
    shader = material.node_tree.nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = (*[srgb_to_linear(c) for c in srgb], 1)
    shader.inputs['Roughness'].default_value = 0.8
    return material


def finish_mesh(bm, name, max_edge):
    while True:
        long_edges = [e for e in bm.edges if e.calc_length() > max_edge]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method='BEAUTY', ngon_method='BEAUTY')
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.normal_update()
    assert all(edge.is_manifold for edge in bm.edges), f'{name}: open or non-manifold edge'
    assert all(face.calc_area() > 1e-10 for face in bm.faces), f'{name}: zero-area triangle'
    assert bm.calc_volume(signed=True) > 0, f'{name}: normals point inward'
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if PART_BY_NAME[name].flat:
        mesh.shade_flat()
    else:
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=CREASE_ANGLE)
    return mesh


def build_objects():
    scene = bpy.context.scene
    for part in PARTS:
        PART_BY_NAME[part.name] = part
        bm = bmesh.new()
        part.build(bm, part.slots)
        mesh = finish_mesh(bm, part.name, part.max_edge)
        for colour in part.colours:
            mesh.materials.append(make_material(f'{part.name}_{colour}', PALETTE[colour]))
        obj = bpy.data.objects.new(part.name, mesh)
        scene.collection.objects.link(obj)
        obj.matrix_world = file_placement(part.placement['x'], part.placement['z'],
                                          part.placement['yaw'], part.origin_local)
        part.obj = obj


def setup_bake_lighting(scene):
    world = bpy.data.worlds.new('bake_sky')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.85
    scene.world = world
    # One soft warm key from front-left and a cool rim from the back right.
    for name, pos_file, colour, power, size in (
            ('bake_key', (-3.0, 3.6, 4.0), (1.0, 0.90, 0.78), 2600, 4.0),
            ('bake_rim', (2.6, 4.2, -3.6), (0.62, 0.74, 1.0), 1200, 3.0)):
        light = bpy.data.lights.new(name, 'AREA')
        light.energy, light.size, light.color = power, size, colour
        obj = bpy.data.objects.new(name, light)
        scene.collection.objects.link(obj)
        obj.location = fp(*pos_file)
        target = Vector((0.6, 0.0, 1.2))
        obj.rotation_euler = (target - obj.location).to_track_quat('-Z', 'Y').to_euler()


def bake_light(scene, objects):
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
            break
        shade.update(reached)
        buried -= reached.keys()
    filled = 0
    for loop in mesh.loops:
        rgb = light[loop.index].color
        if luminance(rgb) * exposure < BURIED_LIGHT:
            light[loop.index].color = (*shade[loop.vertex_index], 1)
            filled += 1
    return filled


def bake_final_colours(objects):
    values = sorted(luminance(d.color) for obj in objects for d in obj.data.color_attributes['light'].data)
    exposure = 1.0 / max(values[int(len(values) * 0.97)], 1e-6)
    for obj in objects:
        mesh = obj.data
        fill_buried_corners(mesh, exposure)
        light = mesh.color_attributes['light'].data
        baked = mesh.color_attributes.new('baked', 'FLOAT_COLOR', 'CORNER')
        bases = [m.diffuse_color[:3] for m in mesh.materials]
        for poly in mesh.polygons:
            base = bases[poly.material_index]
            for corner in poly.loop_indices:
                lit = [min(1.0, light[corner].color[i] * exposure) for i in range(3)]
                baked.data[corner].color = (*[base[i] * lit[i] for i in range(3)], 1)
        mesh.color_attributes.active_color = baked
    return exposure


def flat_colours(objects):
    for obj in objects:
        mesh = obj.data
        baked = mesh.color_attributes.new('baked', 'FLOAT_COLOR', 'CORNER')
        bases = [m.diffuse_color[:3] for m in mesh.materials]
        for poly in mesh.polygons:
            base = bases[poly.material_index]
            for corner in poly.loop_indices:
                baked.data[corner].color = (*base, 1)
        mesh.color_attributes.active_color = baked


def corners_of(obj, world=True):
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
    order = sorted(range(len(verts)), key=lambda k: verts[k])
    renumber = {old + 1: new + 1 for new, old in enumerate(order)}
    verts = [verts[k] for k in order]
    faces = [[renumber[i] for i in face] for face in faces]
    faces = sorted(face[face.index(min(face)):] + face[:face.index(min(face))] for face in faces)
    with path.open('w', encoding='ascii', newline='\n') as obj:
        obj.write(f'# {note}\n# Generated by tools/they_dont_know.py - do not edit.\n'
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


def export_all(exposure):
    MESH_DIR.mkdir(parents=True, exist_ok=True)
    manifest = dict(
        version=1, units='m', up='+Y', audience='+Z', floor_y=0.0,
        generator='tools/they_dont_know.py',
        bake=dict(samples=BAKE_SAMPLES, exposure=round(exposure, 4)),
        files={}, pivots={},
        figures=dict(lonely=dict(pos=list(LONELY['pos']), yaw=LONELY['yaw'], scale=LONELY['scale'],
                                 phase=LONELY['phase']), crowd=CROWD))
    total = {}
    for part in PARTS:
        note = (f'{part.name}: local to its pivot' if part.local
                else f'{part.name}: world coordinates')
        triangles, verts, lows, highs = write_obj(
            MESH_DIR / f'{part.name}.obj', corners_of(part.obj, world=not part.local), note)
        manifest['files'][part.name] = dict(
            file=f'{part.name}.obj', triangles=triangles, vertices=verts, kind=part.kind,
            local=part.local, emissive=part.kind == 1,
            bounds_min=[round(v, 4) for v in lows], bounds_max=[round(v, 4) for v in highs])
        total[part.name] = triangles
        print(f'  {part.name:14s} {triangles:6d} triangles, {verts:6d} vertices')
    manifest['pivots'] = dict(
        lonely_shoulder=list(LONELY_SHOULDER), dancer_shoulder=DANCER_SHOULDER,
        disco_ball=list(DISCO_BALL))
    # What the sketch draws every frame: static world files once, lonely once,
    # every crowd instance as body + two arms, disco ball once.
    static_tris = sum(total[n] for n in ('floor', 'room', 'lights', 'speaker', 'speaker_led',
                                         'plant', 'table', 'disco_ball'))
    drawn = static_tris + total['lonely_body'] + total['lonely_arm']
    for fig in CROWD:
        v = fig['variant']
        drawn += total[f'dancer_{v}_body'] + 2 * total[f'dancer_{v}_arm']
    manifest['drawn_triangles'] = drawn
    (DATA_DIR / 'theydontknow.json').write_text(json.dumps(manifest, indent=1) + '\n')
    print(f'  drawn per frame: {drawn} triangles (budget {TRIANGLE_BUDGET})')
    assert drawn <= TRIANGLE_BUDGET, f'over triangle budget: {drawn}'
    return manifest


def check_reimport(manifest):
    for part in PARTS:
        source = part.obj.data
        before = {o.name for o in bpy.data.objects}
        bpy.ops.wm.obj_import(filepath=str(MESH_DIR / f'{part.name}.obj'))
        imported = [o for o in bpy.data.objects if o.name not in before][0]
        if part.local:
            want_pts = [v.co.copy() for v in source.vertices]
        else:
            want_pts = [part.obj.matrix_world @ v.co for v in source.vertices]
        placed = [imported.matrix_world @ v.co for v in imported.data.vertices]
        for axis in range(3):
            want = (min(v[axis] for v in want_pts), max(v[axis] for v in want_pts))
            got = (min(v[axis] for v in placed), max(v[axis] for v in placed))
            assert abs(want[0] - got[0]) < 2e-3 and abs(want[1] - got[1]) < 2e-3, \
                f"{part.name}: axis {axis} {want} != {got} after re-import"
        assert len(imported.data.polygons) == len(source.polygons)
        bpy.data.objects.remove(imported)
    print('  re-import check: all files match their source meshes')


# ---- previews -------------------------------------------------------------


def preview_materials():
    for part in PARTS:
        obj = part.obj
        material = bpy.data.materials.new(f'{obj.name}_baked_view')
        material.use_nodes = True
        nodes, links = material.node_tree.nodes, material.node_tree.links
        nodes.clear()
        colour = nodes.new('ShaderNodeVertexColor')
        colour.layer_name = 'baked'
        emit = nodes.new('ShaderNodeEmission')
        emit.inputs['Strength'].default_value = 1.6 if part.kind == 1 else 1.0
        out = nodes.new('ShaderNodeOutputMaterial')
        links.new(colour.outputs['Color'], emit.inputs['Color'])
        links.new(emit.outputs['Emission'], out.inputs['Surface'])
        obj.data.materials.clear()
        obj.data.materials.append(material)
        for poly in obj.data.polygons:
            poly.material_index = 0


def add_preview_crowd():
    """Place linked copies of each dancer for every crowd entry."""
    scene = bpy.context.scene
    base = {p.name: p for p in PARTS}
    for v in 'abc':
        base[f'dancer_{v}_body'].obj.hide_render = True
        base[f'dancer_{v}_arm'].obj.hide_render = True
    for idx, fig in enumerate(CROWD):
        v = fig['variant']
        body_mesh, arm_mesh = base[f'dancer_{v}_body'].obj.data, base[f'dancer_{v}_arm'].obj.data
        root = file_placement(fig['pos'][0], fig['pos'][1], fig['yaw'])
        body = bpy.data.objects.new(f'preview_{v}_body_{idx}', body_mesh)
        scene.collection.objects.link(body)
        body.matrix_world = root
        shoulder = fp(*DANCER_SHOULDER[v])
        for side in (1, -1):
            arm_root = root @ Matrix.Translation(Vector((shoulder.x * side, shoulder.y, shoulder.z)))
            if side < 0:
                arm_root = arm_root @ Matrix.Diagonal(Vector((-1, 1, 1, 1)))
            arm = bpy.data.objects.new(f'preview_{v}_arm_{idx}_{side}', arm_mesh)
            scene.collection.objects.link(arm)
            arm.matrix_world = arm_root


def render_previews(scene):
    world = bpy.data.worlds.new('preview_night')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.012, 0.012, 0.03, 1)
    scene.world = world
    for light in [o for o in scene.objects if o.type == 'LIGHT']:
        light.hide_render = True
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = PREVIEW_SIZE
    scene.view_settings.view_transform = 'Standard'
    cam = bpy.data.objects.new('preview_camera', bpy.data.cameras.new('preview_camera'))
    scene.collection.objects.link(cam)
    aspect = PREVIEW_SIZE[0] / PREVIEW_SIZE[1]
    cam.data.sensor_width = 36.0
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.lens = (36.0 / aspect) / (2 * math.tan(CAMERA_FOV / 2))
    cam.location = fp(*CAMERA_EYE)
    cam.rotation_euler = (fp(*CAMERA_AIM) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(PREVIEW_DIR / 'preview_main.png')
    bpy.ops.render.render(write_still=True)
    print(f'  rendered {scene.render.filepath}')


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    print('building meshes ...')
    build_objects()
    baked_part_objs = [p.obj for p in PARTS if p.bake]
    flat_objs = [p.obj for p in PARTS if not p.bake]
    setup_bake_lighting(scene)
    print(f'baking light into vertex colours ({BAKE_SAMPLES} samples) ...')
    bake_light(scene, baked_part_objs)
    exposure = bake_final_colours(baked_part_objs)
    flat_colours(flat_objs)
    print('writing meshes ...')
    manifest = export_all(exposure)
    preview_materials()
    add_preview_crowd()
    render_previews(scene)
    check_reimport(manifest)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH), compress=True)
    print(f'  saved {BLEND_PATH}')


main()
