"""Low-poly shape helpers for tools/ghost_band.py (runs inside Blender).

Every helper adds closed pieces to a bmesh and tags the new faces with a
material slot number, so one part can carry several colours (shell, hoop,
lug). All sizes are in metres, in Blender's own axes (Z up). The export step
in ghost_band.py converts to the Y-up files the sketch reads.
"""
import math

import bmesh
from mathutils import Matrix, Vector

# A point closer than this to the spin axis becomes a single pole vertex.
ON_AXIS = 1e-6


def _tag(faces, slot):
    for face in faces:
        face.material_index = slot


def revolve(bm, profile, sides, slot, matrix=Matrix(), closed=False):
    """Spin a side-view outline (pairs of distance-from-axis, height) around Z.

    Like a pottery wheel: the outline is the cut through the object, and the
    wheel turns it into a round solid. Points on the axis become poles. With
    closed=True the outline is a loop that never touches the axis (a ring).
    """
    rings = []
    for radius, height in profile:
        if radius < ON_AXIS:
            rings.append([bm.verts.new(matrix @ Vector((0, 0, height)))])
            continue
        ring = []
        for step in range(sides):
            angle = 2 * math.pi * step / sides
            point = Vector((radius * math.cos(angle), radius * math.sin(angle), height))
            ring.append(bm.verts.new(matrix @ point))
        rings.append(ring)
    pairs = list(zip(rings, rings[1:]))
    if closed:
        pairs.append((rings[-1], rings[0]))
    faces = []
    for lower, upper in pairs:
        if len(lower) == 1 and len(upper) == 1:
            continue
        for step in range(sides):
            nxt = (step + 1) % sides
            if len(lower) == 1:
                faces.append(bm.faces.new((lower[0], upper[step], upper[nxt])))
            elif len(upper) == 1:
                faces.append(bm.faces.new((lower[step], lower[nxt], upper[0])))
            else:
                faces.append(bm.faces.new((lower[step], lower[nxt], upper[nxt], upper[step])))
    _tag(faces, slot)
    return faces


def cylinder(bm, radius, bottom, top, sides, slot, matrix=Matrix()):
    """Closed round post from height bottom to height top along local Z."""
    profile = [(0, bottom), (radius, bottom), (radius, top), (0, top)]
    return revolve(bm, profile, sides, slot, matrix)


def ring(bm, middle_radius, half_width, half_height, height, sides, slot, matrix=Matrix()):
    """Closed ring with a square cut (a drum hoop or a neon tube)."""
    inner, outer = middle_radius - half_width, middle_radius + half_width
    profile = [(inner, height - half_height), (outer, height - half_height),
               (outer, height + half_height), (inner, height + half_height)]
    return revolve(bm, profile, sides, slot, matrix, closed=True)


def aim_z_at(direction):
    """Rotation that turns local +Z to point along direction."""
    return Vector((0, 0, 1)).rotation_difference(direction.normalized()).to_matrix().to_4x4()


def tube(bm, start, end, radius, sides, slot):
    """Closed thin post from point start to point end (stand legs, rods)."""
    start, end = Vector(start), Vector(end)
    along = end - start
    matrix = Matrix.Translation(start) @ aim_z_at(along)
    return cylinder(bm, radius, 0, along.length, sides, slot, matrix)


def box(bm, centre, size, slot, matrix=Matrix(), turn=Matrix()):
    """Closed box. turn tilts it around its own centre; matrix then moves
    the whole thing (for example around a drum, about the drum's middle)."""
    scale = Matrix.Diagonal(Vector(size).to_4d())
    scale[3][3] = 1
    result = bmesh.ops.create_cube(bm, size=1, matrix=matrix @ Matrix.Translation(centre) @ turn @ scale)
    faces = list({face for vert in result['verts'] for face in vert.link_faces})
    _tag(faces, slot)
    return faces


def tripod(bm, top_height, foot_radius, leg_top, slot, turn=0.0):
    """Stand base: centre post from the floor and three splayed legs.

    The legs start on the post at height leg_top and reach the floor
    foot_radius away. turn spins the legs so they miss other stands.
    """
    post_radius, leg_radius, sides = .011, .008, 8
    tube(bm, (0, 0, .03), (0, 0, top_height), post_radius, sides, slot)
    for leg in range(3):
        angle = turn + 2 * math.pi * leg / 3
        foot = (foot_radius * math.cos(angle), foot_radius * math.sin(angle), leg_radius)
        tube(bm, (0, 0, leg_top), foot, leg_radius, 6, slot)
        # Rubber foot so the leg ends read on the floor.
        box(bm, foot, (.03, .03, .016), slot)
