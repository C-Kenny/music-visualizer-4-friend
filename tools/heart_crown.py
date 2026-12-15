"""Build the heart brilliant. Run from the project root with
blender --background --factory-startup --python-exit-code 1 --python tools/heart_crown.py

Only Blender's mesh library is needed. The output is a unit half-width,
Y-up closed solid ready for the sketch's flat-shaded triangle renderer.
"""
from pathlib import Path

import bmesh

# Girdle stations from cleft to point. Closer spacing along the shoulders
# catches short highlights, longer cuts toward the tip stretch the reflections.
RIGHT = [
    (0, .572), (.101, .701), (.225, .797), (.365, .855),
    (.514, .868), (.663, .838), (.799, .767), (.906, .653),
    (.976, .510), (1, .352), (.982, .187), (.913, .010),
    (.785, -.168), (.608, -.349), (.390, -.536), (.157, -.724),
    (0, -.868),
]
OUTLINE = RIGHT + [(-x, y) for x, y in RIGHT[-2:0:-1]]
N = len(OUTLINE)
mesh = bmesh.new()


def course(radius, height, stagger=0, relief=0, cleft=0):
    """Alternating long and short facets form a continuous zigzag seam."""
    ring = []
    for i, (x, y) in enumerate(OUTLINE):
        odd = i % 2
        r = radius + stagger * odd
        ring.append(mesh.verts.new((x * r, y * r + (cleft if i == 0 else 0),
                                    height + relief * odd)))
    return ring


def connect(inner, outer):
    # Alternating diagonals keep the facet layout mirror-symmetric.
    for i in range(N):
        j = (i + 1) % N
        a, b, c, d = inner[i], inner[j], outer[j], outer[i]
        if i % 2:
            a, b, c, d = b, c, d, a
        mesh.faces.new((a, b, c))
        mesh.faces.new((a, c, d))


table = course(.34, .365, .060, 0, .045)
star = course(.625, .300, .085, -.052, .050)
crown = course(.875, .177, -.058, .011, .018)
upper = course(1, .032)
lower = course(1, -.032)
pavilion = course(.71, -.244, -.119, -.046, .041)
culet = course(.15, -.497, .037, .004, .013)
courses = [table, star, crown, upper, lower, pavilion, culet]
for a, b in zip(courses, courses[1:]):
    connect(a, b)
mesh.faces.new(table[::-1])
mesh.faces.new(culet)
mesh.normal_update()
assert all(edge.is_manifold and edge.is_contiguous for edge in mesh.edges)
assert mesh.calc_volume(signed=True) > 0

# Small physical chamfers make high-contrast edge glints at grazing angles.
ridges = [edge for edge in mesh.edges if edge.calc_face_angle() > .22]
bmesh.ops.bevel(mesh, geom=ridges, offset=.0024, segments=1,
                affect='EDGES', clamp_overlap=True)
bmesh.ops.triangulate(mesh, faces=list(mesh.faces))
mesh.normal_update()
mesh.verts.index_update()
assert all(edge.is_manifold and edge.is_contiguous for edge in mesh.edges)
assert all(face.calc_area() > 1e-12 for face in mesh.faces)
scale = 1 / max(v.co.x for v in mesh.verts)
output = Path(__file__).resolve().parents[1] / 'Music_Visualizer_CK/data/models/heart_crown.obj'
output.parent.mkdir(exist_ok=True)
with output.open('w', encoding='ascii', newline='\n') as obj:
    for vert in mesh.verts:
        obj.write('v %.9f %.9f %.9f\n' % tuple(scale * vert.co))
    # BMesh does not guarantee face iteration order. Only rotate the
    # indices within a triangle, preserving the outward winding.
    faces = []
    for face in mesh.faces:
        tri = tuple(v.index + 1 for v in face.verts)
        start = tri.index(min(tri))
        faces.append(tri[start:] + tri[:start])
    for triangle in sorted(faces):
        obj.write('f %d %d %d\n' % triangle)
print(f'{output}: {len(mesh.verts)} vertices, {len(mesh.faces)} triangles')
mesh.free()
