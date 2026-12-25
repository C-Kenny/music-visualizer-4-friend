"""Build the Circuit Maze board, parts, lamp and LED meshes.

Run from the project root with

  blender --background --factory-startup --python-exit-code 1 --python tools/circuit_maze_assets.py

Blender 5.3.1. Rebuilds everything from nothing, so never hand-edit the outputs:

  Music_Visualizer_CK/data/circuitmaze/board.obj   PCB slab (rounded, bevelled)
  Music_Visualizer_CK/data/circuitmaze/parts.obj   static chips, caps, LEDs, screws
  Music_Visualizer_CK/data/circuitmaze/lamp.obj    goal lamp pedestal + bulb
  Music_Visualizer_CK/data/circuitmaze/led.obj     LED dome template (1 unit = 1)

Every file is Y-up triangles with no UVs, like the other tools/ assets, but
with one extra per-vertex field so the scene's own loader (not Processing's
loadShape, which drops colours) can shade part materials:

  v x y z r g b m     m: 0 matte, 1 emissive, 2 metal
  f i j k             one-based triangle corners

Coordinates in the files are Blender's board frame turned Y-up: the board
lies in X/Y with X in [-1, 1], Y in [-0.65, 0.65]; +Z is out of the board
(toward the viewer). The scene applies the inverse turn in its loader.

Units: the board is 2 x 1.3 "board units"; the scene maps it to the maze grid
(margin 0.9-... cells around the grid on every side). The LED template is
normalised to radius 1 and height 1.28; the lamp to radius 0.66 and height
1.48, base at z = 0.
"""
import math
from pathlib import Path

import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "Music_Visualizer_CK/data/circuitmaze"

BOARD_HALF_X = 1.0
BOARD_HALF_Y = 0.65
BOARD_THICK = 0.035
BOARD_BEVEL = 0.008
BOARD_CORNER = 0.09
CORNER_STEPS = 6

# Display colours (sRGB, 0..1), picked by eye; the shaders light them.
BOARD_COL = (0.05, 0.20, 0.16)
BLACK_PLASTIC = (0.055, 0.06, 0.075)
DARK_METAL = (0.14, 0.15, 0.18)
SILVER = (0.60, 0.64, 0.70)
GOLD = (0.86, 0.62, 0.24)
CAP_BLUE = (0.07, 0.14, 0.30)
CAP_GOLD = (0.55, 0.40, 0.13)
RES_BODY = (0.50, 0.38, 0.22)
RES_BLUE = (0.16, 0.32, 0.58)
CYAN_LED = (0.12, 0.85, 0.95)
GOLD_LED = (1.00, 0.70, 0.28)
RED_LED = (1.00, 0.26, 0.20)
LAMP_BULB = (1.00, 0.72, 0.30)

MATTE, EMISSIVE, METAL = 0, 1, 2


class Sink:
    """Collects closed solids into one OBJ file."""

    def __init__(self):
        self.vertices = []   # (x, y, z, r, g, b, m)
        self.triangles = []  # (i, j, k) 0-based

    def add(self, solid, colour, mat, matrix=None):
        verts, tris = solid
        base = len(self.vertices)
        for p in verts:
            if matrix is not None:
                p = matrix @ Vector(p)
            self.vertices.append((p[0], p[1], p[2]) + tuple(colour) + (float(mat),))
        for tri in tris:
            a, b, c = (base + i for i in tri)
            self.triangles.append((a, b, c))

    def triangle_count(self):
        return len(self.triangles)


def cleanup(verts, faces):
    """Recalculate outward normals, triangulate, and verify the solid.

    Each piece must be a closed manifold volume with no zero-area faces, so a
    bad shape fails the build instead of loading as a broken mesh.
    """
    bm = bmesh.new()
    bv = [bm.verts.new(p) for p in verts]
    bm.verts.ensure_lookup_table()
    for face in faces:
        bm.faces.new([bv[i] for i in face])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.normal_update()
    for edge in bm.edges:
        assert edge.is_manifold and edge.is_contiguous, "piece is not a closed solid"
    for face in bm.faces:
        assert face.calc_area() > 1e-12, "zero-area triangle in piece"
    assert bm.calc_volume(signed=True) > 0, "piece has inward normals"
    bm.verts.index_update()
    out_verts = [tuple(v.co) for v in bm.verts]
    out_tris = []
    for face in bm.faces:
        tri = tuple(v.index for v in face.verts)
        assert len(tri) == 3
        out_tris.append(tri)
    bm.free()
    return out_verts, out_tris


def revolve(profile, sides, closed=False):
    """Spin a (radius, height) side profile around the vertical Z axis."""
    verts = []
    rings = []
    for radius, height in profile:
        if radius < 1e-6:
            rings.append([len(verts)])
            verts.append((0.0, 0.0, height))
            continue
        ring = []
        for step in range(sides):
            angle = 2 * math.pi * step / sides
            ring.append(len(verts))
            verts.append((radius * math.cos(angle), radius * math.sin(angle), height))
        rings.append(ring)
    faces = []
    pairs = list(zip(rings, rings[1:]))
    if closed:
        pairs.append((rings[-1], rings[0]))
    for lower, upper in pairs:
        for step in range(sides):
            nxt = (step + 1) % sides
            if len(lower) == 1 and len(upper) == 1:
                continue
            if len(lower) == 1:
                faces.append((lower[0], upper[step], upper[nxt]))
            elif len(upper) == 1:
                faces.append((lower[step], lower[nxt], upper[0]))
            else:
                faces.append((lower[step], lower[nxt], upper[nxt], upper[step]))
    if not closed:
        if len(rings[0]) > 1:
            faces.append(tuple(reversed(rings[0])))
        if len(rings[-1]) > 1:
            faces.append(tuple(rings[-1]))
    return cleanup(verts, faces)


def cylinder(radius, bottom, top, sides, bevel=0.0):
    if bevel <= 0:
        return revolve([(0, bottom), (radius, bottom), (radius, top), (0, top)], sides)
    b = bevel
    return revolve([
        (0, bottom), (radius - b, bottom), (radius, bottom + b),
        (radius, top - b), (radius - b, top), (0, top),
    ], sides)


def ring(middle_radius, half_width, half_height, height, sides):
    inner, outer = middle_radius - half_width, middle_radius + half_width
    return revolve([
        (inner, height - half_height), (outer, height - half_height),
        (outer, height + half_height), (inner, height + half_height),
    ], sides, closed=True)


def box(size, centre=(0.0, 0.0, 0.0)):
    sx, sy, sz = (s * 0.5 for s in size)
    cx, cy, cz = centre
    verts = [
        (cx + x * sx, cy + y * sy, cz + z * sz)
        for z in (-1, 1) for y in (-1, 1) for x in (-1, 1)
    ]
    faces = [
        (0, 1, 3, 2), (4, 6, 7, 5),   # bottom, top
        (0, 4, 5, 1), (2, 3, 7, 6),   # -y, +y
        (0, 2, 6, 4), (1, 5, 7, 3),   # -x, +x
    ]
    return cleanup(verts, faces)


def rounded_rect(half_x, half_y, corner, z, steps=CORNER_STEPS):
    """Outline ring, counter-clockwise looking from +Z."""
    points = []
    corners = [
        (half_x - corner, half_y - corner, 0.0),
        (corner - half_x, half_y - corner, 0.5 * math.pi),
        (corner - half_x, corner - half_y, math.pi),
        (half_x - corner, corner - half_y, 1.5 * math.pi),
    ]
    for cx, cy, start in corners:
        for i in range(steps + 1):
            angle = start + 0.5 * math.pi * i / steps
            points.append((cx + corner * math.cos(angle), cy + corner * math.sin(angle), z))
    return points


def build_board():
    t, b, c = BOARD_THICK, BOARD_BEVEL, BOARD_CORNER
    rings = [
        rounded_rect(BOARD_HALF_X - b, BOARD_HALF_Y - b, c - b, 0.0),
        rounded_rect(BOARD_HALF_X, BOARD_HALF_Y, c, -b),
        rounded_rect(BOARD_HALF_X, BOARD_HALF_Y, c, -(t - b)),
        rounded_rect(BOARD_HALF_X - b, BOARD_HALF_Y - b, c - b, -t),
    ]
    count = len(rings[0])
    verts = [p for ring_points in rings for p in ring_points]
    faces = [tuple(reversed(range(count))), tuple(range(3 * count, 4 * count))]
    for layer in range(3):
        base_a, base_b = layer * count, (layer + 1) * count
        for i in range(count):
            j = (i + 1) % count
            faces.append((base_a + i, base_a + j, base_b + j, base_b + i))
    return cleanup(verts, faces)


# --- static decoration on the top and bottom border strips ------------------

TOP_Y = 0.588
BOTTOM_Y = -0.588
PART_BASE_Z = 0.0


def add_chip(sink, x, y, pins, body_len, body_w, body_col=BLACK_PLASTIC):
    body_h = 0.026
    sink.add(box((body_len, body_w, body_h), (x, y, PART_BASE_Z + body_h * 0.5 + 0.006)),
             body_col, MATTE)
    # Pin-1 dimple: a shallow disc on the top, slightly toward -x.
    sink.add(cylinder(0.010, PART_BASE_Z + body_h + 0.005, PART_BASE_Z + body_h + 0.008, 8),
             (0.02, 0.02, 0.025), MATTE,
             Matrix.Translation((x - body_len * 0.30, y, 0.0)))
    pin_len = 0.028
    pin_w = 0.010
    spacing = body_len * 0.84
    for i in range(pins):
        px = x - spacing * 0.5 + spacing * i / max(1, pins - 1)
        for side in (-1, 1):
            py = y + side * (body_w * 0.5 + pin_len * 0.42)
            sink.add(box((pin_w, pin_len, 0.010), (px, py, PART_BASE_Z + 0.005)), SILVER, METAL)


def add_capacitor(sink, x, y, radius, height, body_col):
    sink.add(cylinder(radius, PART_BASE_Z, PART_BASE_Z + height, 16, 0.004), body_col, MATTE,
             Matrix.Translation((x, y, 0.0)))
    sink.add(cylinder(radius * 0.82, PART_BASE_Z + height, PART_BASE_Z + height + 0.005, 16),
             SILVER, METAL, Matrix.Translation((x, y, 0.0)))
    # Polarity band on the side, facing the board edge.
    band_y = y + radius * 0.92
    sink.add(box((radius * 1.1, 0.006, height * 0.55), (x, band_y, PART_BASE_Z + height * 0.48)),
             SILVER, MATTE)


def add_resistor(sink, x, y, size_x, col):
    sink.add(box((size_x, 0.016, 0.010), (x, y, PART_BASE_Z + 0.008)), col, MATTE)
    for side in (-1, 1):
        sink.add(box((size_x * 0.18, 0.020, 0.008),
                     (x + side * size_x * 0.58, y, PART_BASE_Z + 0.006)), SILVER, METAL)


def add_led(sink, x, y, colour, scale=0.016):
    verts, tris = led_solid()
    m = Matrix.Translation((x, y, PART_BASE_Z + 0.004)) @ Matrix.Scale(scale, 4)
    sink.add((verts, tris), colour, EMISSIVE, m)


def add_crystal(sink, x, y):
    sink.add(box((0.070, 0.044, 0.012), (x, y, PART_BASE_Z + 0.006)), SILVER, METAL)
    sink.add(cylinder(0.024, PART_BASE_Z + 0.010, PART_BASE_Z + 0.040, 12, 0.004),
             (0.72, 0.75, 0.80), METAL, Matrix.Translation((x, y, 0.0)))
    sink.add(box((0.072, 0.046, 0.008), (x, y, PART_BASE_Z + 0.004)), DARK_METAL, MATTE)


def add_header(sink, x, y, pins, spacing=0.016):
    length = pins * spacing + 0.016
    sink.add(box((length, 0.036, 0.018), (x, y, PART_BASE_Z + 0.011)), BLACK_PLASTIC, MATTE)
    for i in range(pins):
        px = x - (pins - 1) * spacing * 0.5 + i * spacing
        sink.add(box((0.008, 0.008, 0.034), (px, y, PART_BASE_Z + 0.030)), GOLD, METAL)


def add_screw(sink, x, y):
    sink.add(cylinder(0.038, PART_BASE_Z, PART_BASE_Z + 0.012, 12), DARK_METAL, METAL,
             Matrix.Translation((x, y, 0.0)))
    sink.add(cylinder(0.030, PART_BASE_Z + 0.010, PART_BASE_Z + 0.022, 12, 0.003), GOLD, METAL,
             Matrix.Translation((x, y, 0.0)))
    sink.add(box((0.040, 0.008, 0.006), (x, y, PART_BASE_Z + 0.022)),
             (0.05, 0.05, 0.06), MATTE)


def build_parts():
    sink = Sink()
    for sx, sy in ((-0.89, 0.588), (0.89, 0.588), (-0.89, -0.588), (0.89, -0.588)):
        add_screw(sink, sx, sy)

    # Top border, left to right.
    add_chip(sink, -0.68, TOP_Y, 7, 0.17, 0.064)
    add_capacitor(sink, -0.48, TOP_Y, 0.028, 0.058, CAP_BLUE)
    add_capacitor(sink, -0.39, TOP_Y, 0.024, 0.050, CAP_GOLD)
    add_capacitor(sink, -0.30, TOP_Y, 0.028, 0.058, CAP_BLUE)
    add_crystal(sink, -0.16, TOP_Y)
    for i, col in enumerate((CYAN_LED, GOLD_LED, CYAN_LED, RED_LED, CYAN_LED)):
        add_led(sink, -0.04 + i * 0.042, TOP_Y, col)
    add_header(sink, 0.22, TOP_Y, 6)
    add_chip(sink, 0.48, TOP_Y, 6, 0.14, 0.062)
    add_resistor(sink, 0.68, TOP_Y, 0.040, RES_BODY)
    add_resistor(sink, 0.74, TOP_Y, 0.040, RES_BLUE)
    add_resistor(sink, 0.80, TOP_Y, 0.040, RES_BODY)

    # Bottom border, left to right.
    add_capacitor(sink, -0.72, BOTTOM_Y, 0.028, 0.058, CAP_GOLD)
    add_capacitor(sink, -0.63, BOTTOM_Y, 0.028, 0.058, CAP_BLUE)
    add_resistor(sink, -0.48, BOTTOM_Y, 0.042, RES_BLUE)
    add_resistor(sink, -0.42, BOTTOM_Y, 0.042, RES_BODY)
    add_resistor(sink, -0.36, BOTTOM_Y, 0.042, RES_BLUE)
    add_resistor(sink, -0.30, BOTTOM_Y, 0.042, RES_BODY)
    add_chip(sink, -0.08, BOTTOM_Y, 8, 0.19, 0.068)
    add_header(sink, 0.19, BOTTOM_Y, 8)
    for i, col in enumerate((GOLD_LED, CYAN_LED, GOLD_LED, CYAN_LED)):
        add_led(sink, 0.38 + i * 0.044, BOTTOM_Y, col)
    add_crystal(sink, 0.62, BOTTOM_Y)
    add_chip(sink, 0.78, BOTTOM_Y, 5, 0.11, 0.060)
    return sink


def led_solid():
    profile = [
        (0, 0.0), (1.0, 0.0), (1.0, 0.20), (0.80, 0.34),
        (0.78, 0.52), (0.66, 0.78), (0.42, 1.02), (0.20, 1.20), (0, 1.28),
    ]
    return revolve(profile, 8)


def build_lamp():
    sink = Sink()
    base = revolve([
        (0, 0.0), (0.64, 0.0), (0.68, 0.05), (0.62, 0.13),
        (0.52, 0.20), (0.46, 0.24), (0, 0.24),
    ], 20)
    sink.add(base, (0.10, 0.11, 0.15), METAL)
    collar = revolve([
        (0, 0.22), (0.48, 0.22), (0.48, 0.30), (0.42, 0.38), (0, 0.38),
    ], 20)
    sink.add(collar, GOLD, METAL)
    bulb = revolve([
        (0, 0.36), (0.36, 0.36), (0.44, 0.48), (0.46, 0.66),
        (0.43, 0.86), (0.33, 1.06), (0.19, 1.24), (0.08, 1.38), (0, 1.46),
    ], 20)
    sink.add(bulb, LAMP_BULB, EMISSIVE)
    hoop = ring(0.452, 0.026, 0.045, 0.88, 20)
    sink.add(hoop, GOLD, METAL)
    return sink


def write_obj(sink, name):
    path = OUT_DIR / name
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="ascii", newline="\n") as obj:
        obj.write("# Circuit Maze asset, built by tools/circuit_maze_assets.py (Blender 5.3.1)\n")
        obj.write("# Y-up triangles, no UVs. Vertex: v x y z r g b material\n")
        for x, y, z, r, g, b, m in sink.vertices:
            # Blender board frame (Z up) -> Y-up file: (x, z, -y).
            obj.write("v %.5f %.5f %.5f %.4f %.4f %.4f %d\n" % (x, z, -y, r, g, b, int(m)))
        # Sort triangles so a rebuild writes an identical file.
        tris = sorted(sink.triangles)
        for a, b, c in tris:
            obj.write("f %d %d %d\n" % (a + 1, b + 1, c + 1))
    print("%s: %d vertices, %d triangles" % (path, len(sink.vertices), sink.triangle_count()))


def main():
    board = Sink()
    board.add(build_board(), BOARD_COL, MATTE)
    write_obj(board, "board.obj")

    write_obj(build_parts(), "parts.obj")
    write_obj(build_lamp(), "lamp.obj")

    led = Sink()
    led.add(led_solid(), CYAN_LED, EMISSIVE)
    write_obj(led, "led.obj")


if __name__ == "__main__":
    main()
