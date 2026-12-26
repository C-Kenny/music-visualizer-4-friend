"""Build the meshes of the Circuit Board and Circuit Maze scenes.

Run from the project root with

  blender --background --factory-startup --python-exit-code 1 --python tools/circuit_assets.py

Blender 5.3.1. Rebuilds everything from nothing, so never hand-edit the outputs
in Music_Visualizer_CK/data/:

  circuitboard/board.obj        bare board, X in [-1, 1], Y in [-0.65, 0.65], top at z = 0
  circuitboard/components.obj   one object per kind of part, in routing cells
  circuitboard/lamp.obj         goal lamp, radius 0.68, height 1.46
  circuitmaze/lattice.obj       knife switch pieces, 1 unit = one lattice step

Y-up triangles with no UVs, like the other tools/ assets, plus one extra
field so the scene's own loader (Processing's loadShape drops colours) can
shade part materials:

  v x y z r g b m     m: 0 matte, 1 emissive, 2 metal, 3 switch knob
  f i j k             one-based triangle corners
"""
import math
from pathlib import Path

import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "Music_Visualizer_CK/data"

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
CYAN_LED = (0.12, 0.85, 0.95)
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


# --- component library ------------------------------------------------------
# Each part is built once, around its own origin, in routing cells (1 unit =
# the spacing of two neighbouring traces). The scene places as many copies as
# the circuit needs, so part positions and wiring live in one place: the
# scene. y points down the screen, z out of the board. Pin positions here
# must match the pin offsets in CircuitBoard.pde.

SLIDER = 3   # material: matte, moved along x by the switch state


def add_leg(sink, x, y, inner, outer, along_x, width):
    """Gull-wing pin: a shoulder at the body and a flat foot on the pad."""
    middle = (inner + outer) * 0.5
    sign = 1 if outer > inner else -1
    shoulder = abs(middle - inner)
    foot = abs(outer - middle) + 0.5
    for centre, length, z in ((inner + sign * shoulder * 0.5, shoulder, 0.62),
                              (middle + sign * foot * 0.5, foot, 0.13)):
        size = (length, width, 0.16) if along_x else (width, length, 0.16)
        at = (centre, y, z) if along_x else (x, centre, z)
        sink.add(box(size, at), SILVER, METAL)
    size = (0.16, width, 0.62) if along_x else (width, 0.16, 0.62)
    at = (middle, y, 0.38) if along_x else (x, middle, 0.38)
    sink.add(box(size, at), SILVER, METAL)


def chip_body(sink, half_x, half_y, height, dimple=True):
    b = 0.28
    rings = [rounded_rect(half_x - b, half_y - b, 0.2, 0.25, 2),
             rounded_rect(half_x, half_y, 0.3, 0.25 + height * 0.5, 2),
             rounded_rect(half_x - b, half_y - b, 0.2, 0.25 + height, 2)]
    count = len(rings[0])
    verts = [q for r in rings for q in r]
    faces = [tuple(reversed(range(count))), tuple(range(2 * count, 3 * count))]
    for layer in range(2):
        for i in range(count):
            n = (i + 1) % count
            faces.append((layer * count + i, layer * count + n,
                          (layer + 1) * count + n, (layer + 1) * count + i))
    sink.add(cleanup(verts, faces), BLACK_PLASTIC, MATTE)
    if dimple:
        sink.add(cylinder(0.42, 0.25 + height, 0.29 + height, 14), DARK_METAL, MATTE,
                 Matrix.Translation((1.2 - half_x, half_y - 1.2, 0)))


def part_mcu():
    s = Sink()
    chip_body(s, 7, 7, 1.5)
    # Metal heat spreader so the brain of the board reads at a glance.
    s.add(box((8.4, 8.4, 0.14), (0, 0, 1.80)), DARK_METAL, METAL)
    s.add(box((6.6, 6.6, 0.10), (0, 0, 1.90)), (0.20, 0.22, 0.27), METAL)
    for i in range(-5, 6):
        for side in (-1, 1):
            add_leg(s, i, 0, side * 6.9, side * 8.8, False, 0.42)
            add_leg(s, 0, i, side * 6.9, side * 8.8, True, 0.42)
    return s


def part_regulator():
    s = Sink()
    chip_body(s, 5, 3, 1.3)
    for x in (-3, -1, 1, 3):
        for side in (-1, 1):
            add_leg(s, x, 0, side * 2.9, side * 4.8, False, 0.6)
    return s


def part_memory():
    s = Sink()
    chip_body(s, 3, 5.6, 1.2)
    for y in (-4, -2, 0, 2, 4):
        for side in (-1, 1):
            add_leg(s, 0, y, side * 2.9, side * 4.8, True, 0.6)
    return s


def part_battery():
    s = Sink()
    s.add(cylinder(7.0, 0.1, 0.9, 40, 0.2), BLACK_PLASTIC, MATTE)
    s.add(cylinder(6.3, 0.9, 2.3, 40, 0.25), SILVER, METAL)
    s.add(cylinder(5.4, 2.3, 2.42, 40), (0.72, 0.75, 0.80), METAL)
    # Plus sign, and the spring clip that carries current to the + pin.
    s.add(box((2.6, 0.55, 0.10), (0, -0.4, 2.46)), DARK_METAL, MATTE)
    s.add(box((0.55, 2.6, 0.12), (0, -0.4, 2.46)), DARK_METAL, MATTE)
    s.add(box((1.8, 4.2, 0.22), (1, 5.4, 2.58)), GOLD, METAL)
    s.add(box((1.8, 0.22, 2.6), (1, 7.5, 1.36)), GOLD, METAL)
    s.add(box((1.2, 1.0, 0.2), (1, 8.0, 0.14)), GOLD, METAL)
    s.add(box((1.2, 2.0, 0.2), (-3, 7.4, 0.14)), SILVER, METAL)
    return s


def part_capacitor():
    s = Sink()
    s.add(box((4.2, 4.2, 0.4), (0, 0, 0.25)), BLACK_PLASTIC, MATTE)
    s.add(cylinder(1.9, 0.4, 3.4, 24, 0.18), (0.50, 0.54, 0.60), METAL)
    s.add(cylinder(1.55, 3.4, 3.46, 24), (0.70, 0.73, 0.78), METAL)
    s.add(box((0.8, 2.3, 0.05), (1.05, 0, 3.49)), (0.10, 0.16, 0.42), MATTE)
    for side in (-1, 1):
        s.add(box((1.2, 0.8, 0.16), (side * 2.6, 0, 0.13)), SILVER, METAL)
    return s


def part_resistor():
    s = Sink()
    s.add(box((2.4, 1.5, 0.6), (0, 0, 0.40)), BLACK_PLASTIC, MATTE)
    for side in (-1, 1):
        s.add(box((0.8, 1.56, 0.66), (side * 1.55, 0, 0.40)), SILVER, METAL)
    return s


def part_led():
    s = Sink()
    s.add(box((2.0, 1.9, 0.6), (0, 0, 0.36)), (0.66, 0.68, 0.70), MATTE)
    for side in (-1, 1):
        s.add(box((0.5, 1.5, 0.5), (side * 1.2, 0, 0.30)), SILVER, METAL)
    s.add(revolve([(0, 0.6), (0.78, 0.6), (0.72, 0.95), (0.45, 1.2), (0, 1.3)], 14),
          CYAN_LED, EMISSIVE)
    return s


def part_transistor():
    s = Sink()
    chip_body(s, 1.3, 1.0, 0.8, False)
    for side in (-1, 1):
        s.add(box((0.9, 0.5, 0.16), (side * 1.6, 0, 0.13)), SILVER, METAL)
    s.add(box((0.5, 0.8, 0.16), (0, 1.3, 0.13)), SILVER, METAL)
    return s


def part_switch():
    s = Sink()
    s.add(box((5.6, 2.3, 0.9), (0, 0, 0.50)), (0.62, 0.65, 0.70), METAL)
    s.add(box((4.2, 1.1, 0.08), (0, 0, 0.98)), (0.02, 0.02, 0.03), MATTE)
    # The knob is drawn at the middle; the shader slides it to one end.
    s.add(box((1.5, 0.95, 1.0), (0, 0, 1.45)), (0.92, 0.93, 0.95), SLIDER)
    for side in (-1, 1):
        s.add(box((2.0, 0.6, 0.16), (side * 3.6, 0, 0.13)), SILVER, METAL)
    s.add(cylinder(0.32, 0.9, 1.05, 10), CYAN_LED, EMISSIVE, Matrix.Translation((2.45, 0.75, 0)))
    return s


def part_display():
    s = Sink()
    s.add(box((56, 22, 1.4), (0, 0, 0.80)), BLACK_PLASTIC, MATTE)
    for y in (-10.6, 10.6):
        s.add(box((56, 0.8, 0.5), (0, y, 1.70)), DARK_METAL, MATTE)
    for x in (-27.6, 27.6):
        s.add(box((0.8, 20.4, 0.5), (x, 0, 1.70)), DARK_METAL, MATTE)
    for i in range(11):
        s.add(box((0.5, 2.4, 0.18), (-22 + 2 * i, 12.0, 0.14)), GOLD, METAL)
    return s


def part_speaker():
    s = Sink()
    s.add(cylinder(7.0, 0.1, 1.2, 36, 0.2), DARK_METAL, METAL)
    s.add(ring(5.9, 0.55, 0.35, 1.5, 36), (0.06, 0.06, 0.07), MATTE)
    s.add(revolve([(0, 1.2), (5.2, 1.2), (5.2, 1.45), (1.9, 0.0 + 1.25), (0, 1.25)], 36),
          (0.11, 0.12, 0.14), MATTE)
    s.add(revolve([(0, 1.25), (1.9, 1.25), (1.6, 1.8), (0.9, 2.1), (0, 2.2)], 24), GOLD, METAL)
    for x in (-1, 1):
        s.add(box((0.7, 2.2, 0.2), (x, 7.8, 0.14)), SILVER, METAL)
    return s


def part_header():
    s = Sink()
    s.add(box((2.2, 12.4, 1.5), (0, 0, 0.85)), BLACK_PLASTIC, MATTE)
    for y in (-5, -3, -1, 1, 3, 5):
        s.add(box((0.55, 0.55, 3.4), (0, y, 2.0)), GOLD, METAL)
        s.add(box((1.8, 0.5, 0.18), (1.6, y, 0.14)), SILVER, METAL)
    return s


def part_crystal():
    s = Sink()
    s.add(box((5.4, 2.6, 0.3), (0, 0, 0.2)), DARK_METAL, METAL)
    ring_low = rounded_rect(2.6, 1.2, 1.1, 0.35, 5)
    ring_high = rounded_rect(2.6, 1.2, 1.1, 1.8, 5)
    count = len(ring_low)
    faces = [tuple(reversed(range(count))), tuple(range(count, 2 * count))]
    faces += [(i, (i + 1) % count, count + (i + 1) % count, count + i) for i in range(count)]
    s.add(cleanup(ring_low + ring_high, faces), (0.70, 0.73, 0.78), METAL)
    for side in (-1, 1):
        s.add(box((0.6, 1.4, 0.16), (side * 2, -1.8, 0.13)), SILVER, METAL)
    return s


def part_screw():
    s = Sink()
    s.add(cylinder(2.0, 0.0, 0.14, 28), GOLD, METAL)
    s.add(revolve([(0, 0.14), (1.45, 0.14), (1.4, 0.6), (0.9, 0.95), (0, 1.05)], 24), SILVER, METAL)
    s.add(box((2.0, 0.34, 0.12), (0, 0, 1.04)), (0.05, 0.05, 0.06), MATTE)
    s.add(box((0.34, 2.0, 0.13), (0, 0, 1.04)), (0.05, 0.05, 0.06), MATTE)
    return s


COMPONENTS = {
    "mcu": part_mcu, "regulator": part_regulator, "memory": part_memory,
    "battery": part_battery, "capacitor": part_capacitor, "resistor": part_resistor,
    "led": part_led, "transistor": part_transistor, "switch": part_switch,
    "display": part_display, "speaker": part_speaker, "header": part_header,
    "crystal": part_crystal, "screw": part_screw,
}


# --- Circuit Maze: one knife switch per lattice link ------------------------
# The scene stretches these along x to the length of the link they sit on.

COPPER = (0.72, 0.38, 0.20)


def lattice_post():
    """Brass terminal where links meet."""
    s = Sink()
    s.add(revolve([(0, 0), (0.095, 0), (0.095, 0.05), (0.06, 0.07), (0.06, 0.12), (0, 0.14)], 8),
          GOLD, METAL)
    return s


def lattice_wire():
    s = Sink()
    s.add(box((1.0, 0.07, 0.05), (0.5, 0, 0.06)), COPPER, METAL)
    return s


def lattice_blade():
    """Moving blade: hinge at the origin, contact at x = 1."""
    s = Sink()
    s.add(box((1.0, 0.075, 0.045), (0.5, 0, 0.085)), COPPER, METAL)
    s.add(box((0.24, 0.13, 0.10), (0.80, 0, 0.125)), (0.10, 0.10, 0.12), MATTE)
    return s


def lattice_clip():
    """Fixed jaws that grip the blade."""
    s = Sink()
    for side in (-1, 1):
        s.add(box((0.09, 0.035, 0.14), (0, side * 0.075, 0.07)), GOLD, METAL)
    return s


LATTICE = {"post": lattice_post, "wire": lattice_wire, "blade": lattice_blade, "clip": lattice_clip}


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


def write_obj(parts, name):
    """parts: [(object name, Sink)]. Vertex numbers run through the file."""
    path = DATA_DIR / name
    path.parent.mkdir(parents=True, exist_ok=True)
    base = 0
    total = 0
    with path.open("w", encoding="ascii", newline="\n") as obj:
        obj.write("# Circuit scenes asset, built by tools/circuit_assets.py (Blender 5.3.1)\n")
        obj.write("# Y-up triangles, no UVs. Vertex: v x y z r g b material\n")
        for part_name, sink in parts:
            obj.write("o %s\n" % part_name)
            for x, y, z, r, g, b, m in sink.vertices:
                # Blender board frame (Z up) -> Y-up file: (x, z, -y).
                obj.write("v %.4f %.4f %.4f %.3f %.3f %.3f %d\n" % (x, z, -y, r, g, b, int(m)))
            # Sort triangles so a rebuild writes an identical file.
            for a, b, c in sorted(sink.triangles):
                obj.write("f %d %d %d\n" % (base + a + 1, base + b + 1, base + c + 1))
            base += len(sink.vertices)
            total += sink.triangle_count()
            print("%s: %d triangles" % (part_name, sink.triangle_count()))
    print("%s: %d vertices, %d triangles" % (path.name, base, total))


def main():
    board = Sink()
    board.add(build_board(), BOARD_COL, MATTE)
    write_obj([("board", board)], "circuitboard/board.obj")
    write_obj([(n, make()) for n, make in COMPONENTS.items()], "circuitboard/components.obj")
    write_obj([("lamp", build_lamp())], "circuitboard/lamp.obj")
    write_obj([(n, make()) for n, make in LATTICE.items()], "circuitmaze/lattice.obj")


if __name__ == "__main__":
    main()
