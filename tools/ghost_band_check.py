"""Check the Ghost Band meshes without Blender: python3 tools/ghost_band_check.py

Reads Music_Visualizer_CK/data/ghostband/meshes/ the way the sketch does
and proves the promises in documentation/blender/ghost_band/mesh_format.md:
file layout, unit normals, outward winding, closed pieces, Y-up placement,
pivots, manifest placement, and the triangle budget. Exit code 0 = PASS.
"""
import json
import math
import sys
from collections import Counter
from pathlib import Path

MESH_DIR = Path(__file__).resolve().parents[1] / 'Music_Visualizer_CK/data/ghostband/meshes'
TRIANGLE_BUDGET = 30000
# Positions closer than this count as the same point when checking that
# pieces are closed (the files split vertices on creases and colour edges).
WELD = 1e-5
# A strike point may sit at most this far from its part's surface (metres),
# and its normal must agree with the nearest triangle's this well (cosine).
STRIKE_ON_SURFACE = 1e-3
STRIKE_NORMAL_AGREES = 0.99
STRIKE_PARTS = ('snare_skin', 'hihat_top', 'crash')
failures = []


def check(ok, message):
    if not ok:
        failures.append(message)


def sub(a, b):
    return [a[i] - b[i] for i in range(3)]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def dot(a, b):
    return sum(a[i] * b[i] for i in range(3))


def read_obj(path):
    points, colours, normals, triangles = [], [], [], []
    for row in path.read_text().splitlines():
        fields = row.split()
        if not fields or fields[0] == '#':
            continue
        if fields[0] == 'v':
            check(len(fields) == 7, f'{path.name}: v line needs x y z r g b: {row}')
            points.append([float(f) for f in fields[1:4]])
            colours.append([float(f) for f in fields[4:7]])
        elif fields[0] == 'vn':
            normals.append([float(f) for f in fields[1:4]])
        elif fields[0] == 'f':
            check(len(fields) == 4, f'{path.name}: not a triangle: {row}')
            corner = []
            for field in fields[1:]:
                position, _, normal = field.split('/')
                check(position == normal, f'{path.name}: v and vn index differ: {row}')
                corner.append(int(position) - 1)
            triangles.append(corner)
        else:
            check(False, f'{path.name}: unexpected line: {row}')
    return points, colours, normals, triangles


def check_mesh(name, points, colours, normals, triangles, merged=False):
    check(len(normals) == len(points), f'{name}: {len(points)} v but {len(normals)} vn')
    check(all(0 <= c <= 1 for rgb in colours for c in rgb), f'{name}: colour outside 0..1')
    check(all(abs(math.sqrt(dot(n, n)) - 1) < 0.01 for n in normals), f'{name}: normal not unit length')
    check(all(0 <= i < len(points) for t in triangles for i in t), f'{name}: index out of range')
    # Counter-clockwise winding must agree with the stored normals.
    disagree = 0
    for a, b, c in triangles:
        face = cross(sub(points[b], points[a]), sub(points[c], points[a]))
        if dot(face, face) > 1e-14 and dot(face, [normals[a][i] + normals[b][i] + normals[c][i] for i in range(3)]) <= 0:
            disagree += 1
    check(disagree == 0, f'{name}: {disagree} triangles wound against their normals')
    if merged:
        return  # static.obj stacks closed parts that touch; each was checked alone
    # Closed: weld split vertices, then every edge is used once each way.
    weld = {}
    ids = [weld.setdefault(tuple(round(c / WELD) for c in p), len(weld)) for p in points]
    directed = Counter((ids[t[k]], ids[t[(k + 1) % 3]]) for t in triangles for k in range(3))
    open_edges = sum(1 for (a, b), n in directed.items() if n != 1 or directed.get((b, a)) != 1)
    check(open_edges == 0, f'{name}: {open_edges} open or doubled edges (not closed)')
    volume = sum(dot(points[a], cross(points[b], points[c])) for a, b, c in triangles) / 6
    check(volume > 0, f'{name}: volume {volume:.6f} <= 0, normals point inward')


def rotate(point, axis, degrees):
    """Turn point around axis by degrees, right-hand rule (Rodrigues)."""
    length = math.sqrt(dot(axis, axis))
    k = [a / length for a in axis]
    angle = math.radians(degrees)
    c, s = math.cos(angle), math.sin(angle)
    kxp = cross(k, point)
    kdp = dot(k, point)
    return [point[i] * c + kxp[i] * s + k[i] * kdp * (1 - c) for i in range(3)]


def place(points, spot):
    """The contract's draw order: rotate by rest_rotation, then move to pivot."""
    rest = spot.get('rest_rotation')
    placed = []
    for p in points:
        if rest:
            p = rotate(p, rest['axis'], rest['degrees'])
        placed.append([p[i] + spot['pivot'][i] for i in range(3)])
    return placed


def closest_on_triangle(p, a, b, c):
    """Nearest point to p on triangle abc (Ericson, Real-Time Collision Detection 5.1.5)."""
    ab, ac, ap = sub(b, a), sub(c, a), sub(p, a)
    d1, d2 = dot(ab, ap), dot(ac, ap)
    if d1 <= 0 and d2 <= 0:
        return a
    bp = sub(p, b)
    d3, d4 = dot(ab, bp), dot(ac, bp)
    if d3 >= 0 and d4 <= d3:
        return b
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0:
        t = d1 / (d1 - d3)
        return [a[i] + t * ab[i] for i in range(3)]
    cp = sub(p, c)
    d5, d6 = dot(ab, cp), dot(ac, cp)
    if d6 >= 0 and d5 <= d6:
        return c
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0:
        t = d2 / (d2 - d6)
        return [a[i] + t * ac[i] for i in range(3)]
    va = d3 * d6 - d5 * d4
    if va <= 0 and d4 - d3 >= 0 and d5 - d6 >= 0:
        t = (d4 - d3) / ((d4 - d3) + (d5 - d6))
        return [b[i] + t * (c[i] - b[i]) for i in range(3)]
    denom = 1 / (va + vb + vc)
    v, w = vb * denom, vc * denom
    return [a[i] + ab[i] * v + ac[i] * w for i in range(3)]


def nearest_surface(point, points, triangles):
    """(distance, unit face normal) of the triangle nearest to point."""
    best = None
    for a, b, c in triangles:
        q = closest_on_triangle(point, points[a], points[b], points[c])
        gap = math.sqrt(dot(sub(point, q), sub(point, q)))
        if best is None or gap < best[0]:
            face = cross(sub(points[b], points[a]), sub(points[c], points[a]))
            length = math.sqrt(dot(face, face)) or 1
            best = (gap, [f / length for f in face])
    return best


def check_strike_points(manifest, meshes):
    """Each hittable part's strike point must sit on its own surface, with
    the normal pointing out of that surface, in both the part frame and the
    stage (point = place(point_local))."""
    for name in STRIKE_PARTS:
        part = manifest['parts'][name]
        strike = part.get('strike')
        check(strike is not None, f'{name}: no strike point')
        if not strike:
            continue
        points, _, _, triangles = meshes[name]
        gap, face_normal = nearest_surface(strike['point_local'], points, triangles)
        check(gap < STRIKE_ON_SURFACE, f'{name}: strike point {gap * 1000:.1f} mm off the surface')
        check(dot(face_normal, strike['normal_local']) > STRIKE_NORMAL_AGREES,
              f'{name}: strike normal disagrees with the surface')
        check(strike['normal'][1] > 0.5, f'{name}: strike normal does not face up enough to be hit from above')
        placed = place([strike['point_local']], part)[0]
        check(all(abs(placed[i] - strike['point'][i]) < 1e-3 for i in range(3)),
              f'{name}: strike point != pivot + rest_rotation(point_local)')
        rest = part.get('rest_rotation')
        turned = rotate(strike['normal_local'], rest['axis'], rest['degrees']) if rest else strike['normal_local']
        check(all(abs(turned[i] - strike['normal'][i]) < 1e-3 for i in range(3)),
              f'{name}: strike normal != rest_rotation(normal_local)')
        print(f'  strike {name:12s} at {strike["point"]} on surface ({gap * 1000:.2f} mm)')


def bounds(points):
    return [min(p[i] for p in points) for i in range(3)], [max(p[i] for p in points) for i in range(3)]


def main():
    manifest = json.loads((MESH_DIR / 'ghostband.json').read_text())
    check(manifest['units'] == 'm' and manifest['up'] == '+Y' and manifest['audience'] == '+Z',
          'manifest axes/units changed')
    meshes = {}
    for name, part in manifest['parts'].items():
        path = MESH_DIR / part['file']
        check(path.exists(), f'{name}: missing {path.name}')
        points, colours, normals, triangles = meshes[name] = read_obj(path)
        check_mesh(name, points, colours, normals, triangles, merged=name == 'static')
        check(len(triangles) == part['triangles'], f'{name}: manifest says {part["triangles"]} triangles')
        low, high = bounds(points)
        check(all(abs(low[i] - part['bounds_min'][i]) < 1e-3 and abs(high[i] - part['bounds_max'][i]) < 1e-3
                  for i in range(3)), f'{name}: bounds differ from manifest')
        spots = part.get('instances') or [part]
        # Local files hold the pivot at the origin: it must sit on or near the mesh.
        if name not in ('static', 'neon', 'stage_floor'):
            margin = 0.05
            check(all(low[i] - margin <= 0 <= high[i] + margin for i in range(3)),
                  f'{name}: pivot (origin) is far from the mesh {low} {high}')
        for spot in spots:
            check('pivot' in spot, f'{name}: no pivot')
        print(f'  {name:16s} {len(triangles):6d} triangles  x{len(spots)}  '
              f'size {high[0] - low[0]:.2f} x {high[1] - low[1]:.2f} x {high[2] - low[2]:.2f} m')

    # Y is up: the floor top is y=0 and nothing standing on it goes below.
    floor_top = bounds(meshes['stage_floor'][0])[1][1]
    check(abs(floor_top) < 1e-4, f'stage floor top at y={floor_top}, expected 0')
    static_low, static_high = bounds(meshes['static'][0])
    check(static_low[1] > -0.01, f'static parts sink below the floor: y={static_low[1]}')
    check(1.5 < static_high[1] < 2.0, f'speaker stack top at y={static_high[1]}, expected about 1.8')
    check(manifest['parts']['crash']['pivot'][1] > manifest['parts']['hihat_top']['pivot'][1] >
          manifest['parts']['snare_skin']['pivot'][1] > manifest['parts']['kick_skin']['pivot'][1] > 0,
          'heights out of order: crash > hihat > snare > kick centre')

    # Skins face where the contract says: kick toward the audience, snare up.
    for name, facing in (('kick_skin', [0, 0, 1]), ('snare_skin', [0, 1, 0])):
        normals = meshes[name][2]
        facing_share = sum(1 for n in normals if dot(n, facing) > 0.99) / len(normals)
        check(facing_share > 0.4, f'{name}: only {facing_share:.0%} of normals face {facing}')
    cone = meshes['speaker_cone']
    front = max(p[2] for p in cone[0])
    check(front > 0.02 and min(p[2] for p in cone[0]) > -1e-4, 'speaker_cone dish does not face +Z from its pivot')

    # Placement: every in_static part moved by its manifest pivot and rest
    # rotation must rebuild static.obj exactly (same bounds, same count).
    rebuilt, count = [], 0
    for name, part in manifest['parts'].items():
        if part['in_static']:
            for spot in part.get('instances') or [part]:
                rebuilt += place(meshes[name][0], spot)
                count += part['triangles']
    rebuilt_low, rebuilt_high = bounds(rebuilt)
    check(count == manifest['parts']['static']['triangles'], 'static.obj triangle count != sum of in_static parts')
    check(all(abs(rebuilt_low[i] - static_low[i]) < 1e-3 and abs(rebuilt_high[i] - static_high[i]) < 1e-3
              for i in range(3)), f'manifest placement does not rebuild static.obj: {rebuilt_low} {rebuilt_high}')

    # The beater, turned by rest + strike, must reach the kick's batter skin.
    beater = manifest['parts']['kick_beater']
    struck = dict(pivot=beater['pivot'], rest_rotation=dict(
        axis=beater['rest_rotation']['axis'],
        degrees=beater['rest_rotation']['degrees'] + beater['motion']['strike_degrees']))
    batter_z = manifest['parts']['kick_shell']['pivot'][2] - 0.2  # shell back end
    beater_reach = max(p[2] for p in place(meshes['kick_beater'][0], struck))
    check(abs(beater_reach - batter_z) < 0.01, f'beater strikes at z={beater_reach:.3f}, batter skin at {batter_z:.3f}')

    check_strike_points(manifest, meshes)

    drawn = (sum(p['triangles'] * len(p.get('instances') or [p]) for n, p in manifest['parts'].items()
                 if not p['in_static'] and not p.get('optional') and n != 'static')
             + manifest['parts']['static']['triangles'])
    check(drawn == manifest['drawn_triangles'], f'drawn_triangles {manifest["drawn_triangles"]} != {drawn}')
    check(drawn <= TRIANGLE_BUDGET, f'{drawn} triangles drawn, budget {TRIANGLE_BUDGET}')
    print(f'  drawn per frame: {drawn} triangles (budget {TRIANGLE_BUDGET})')
    for message in failures:
        print('FAIL', message)
    print('PASS' if not failures else f'{len(failures)} FAILURES')
    return 1 if failures else 0


if __name__ == '__main__':  # tools/ghost_hands_check.py imports the helpers above
    sys.exit(main())
