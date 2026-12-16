"""Check the Ghost Band character files without Blender:

  python3 tools/ghost_hands_check.py [rig.json ...]   (default: the ghost hands)

Reads Music_Visualizer_CK/data/ghostband/hands/ the way the sketch does and
proves the promises in documentation/blender/ghost_band/character_format.md:
file layout, weights (sum to 1, at most 2 bones), bone chains, sockets,
the mist fade, the triangle budget, rest pose within reach of the kit's
strike points, and that the saved poses, run through the same skinning maths
the vertex shader uses, put each stick's tip bead on its drum. Exit 0 = PASS.
Any future character (skeleton, robot, ...) must pass this same check.
"""
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ghost_band_check as kit  # noqa: E402  (shared maths and mesh checks)
from ghost_band_check import check, cross, dot, sub  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RIG = ROOT / 'Music_Visualizer_CK/data/ghostband/hands/ghost_hands.json'
KIT_MANIFEST = ROOT / 'Music_Visualizer_CK/data/ghostband/meshes/ghostband.json'
TRIANGLE_BUDGET = 6000           # the whole character
LIMB_TRIANGLE_BUDGET = 2500      # one forearm + hand + stick
MAX_BONES = 2
JOINED = 1e-3                    # a child bone must start this close to its parent's end (m)
ON_TARGET = 0.003                # a strike pose must put the bead centre this close to its goal (m)
TOUCHING = 0.002                 # and the skinned stick this close to the drum surface (m)
READY_HOVER = (0.05, 0.20)       # rest stick bead this high above its home strike point (m)
MIST_OPACITY = 0.1               # skin at or behind the elbow must be (almost) invisible


def length(v):
    return math.sqrt(dot(v, v))


def add(a, b):
    return [a[i] + b[i] for i in range(3)]


def scale(v, s):
    return [c * s for c in v]


def read_character_obj(path):
    """v x y z r g b / vn / vb b0 b1 w0 w1 / va a / f a//a b//b c//c."""
    rows = {'v': [], 'vn': [], 'vb': [], 'va': [], 'f': []}
    for row in path.read_text().splitlines():
        fields = row.split()
        if not fields or fields[0].startswith('#'):
            continue
        kind = fields[0]
        check(kind in rows, f'{path.name}: unexpected line: {row}')
        if kind == 'v':
            check(len(fields) == 7, f'{path.name}: v needs x y z r g b: {row}')
            rows['v'].append([float(f) for f in fields[1:7]])
        elif kind == 'vn':
            rows['vn'].append([float(f) for f in fields[1:4]])
        elif kind == 'vb':
            check(len(fields) == 5, f'{path.name}: vb needs bone0 bone1 weight0 weight1: {row}')
            rows['vb'].append((int(fields[1]), int(fields[2]), float(fields[3]), float(fields[4])))
        elif kind == 'va':
            rows['va'].append(float(fields[1]))
        elif kind == 'f':
            check(len(fields) == 4, f'{path.name}: not a triangle: {row}')
            corners = []
            for field in fields[1:]:
                position, _, normal = field.split('/')
                check(position == normal, f'{path.name}: v and vn index differ: {row}')
                corners.append(int(position) - 1)
            rows['f'].append(corners)
    count = len(rows['v'])
    for kind in ('vn', 'vb', 'va'):
        check(len(rows[kind]) == count, f'{path.name}: {count} v but {len(rows[kind])} {kind}')
    return rows


def rotate(q, v):
    """Turn v by the unit quaternion q = [w, x, y, z]."""
    w, axis = q[0], q[1:]
    t = scale(cross(axis, v), 2)
    return add(add(v, scale(t, w)), cross(axis, t))


def skin_point(point, weights, pose, bones):
    """Linear blend skinning, exactly as the vertex shader does it:
    each bone carries the rest point to rotation(point - rest head) + posed
    head; the results are mixed by the weights."""
    result = [0.0, 0.0, 0.0]
    b0, b1, w0, w1 = weights
    for bone, weight in ((b0, w0), (b1, w1)):
        if weight == 0:
            continue
        rest_head = bones[bone]['head']
        state = pose.get(bones[bone]['name'], dict(head=rest_head, rotation=[1, 0, 0, 0]))
        moved = add(rotate(state['rotation'], sub(point, rest_head)), state['head'])
        result = add(result, scale(moved, weight))
    return result


def check_rig(rig_path):
    rig = json.loads(rig_path.read_text())
    strikes = {name: part['strike'] for name, part in json.loads(KIT_MANIFEST.read_text())['parts'].items()
               if 'strike' in part}
    name = rig['name']
    check(rig.get('format') == 'ghostband-character', f'{name}: format is not ghostband-character')
    check(rig['units'] == 'm' and rig['up'] == '+Y' and rig['audience'] == '+Z', f'{name}: axes/units differ from the kit')
    bones = rig['bones']
    names = [b['name'] for b in bones]
    check(len(set(names)) == len(names), f'{name}: bone names repeat')

    # Bones: parents listed first, children start where the parent ends.
    for index, bone in enumerate(bones):
        parent = bone['parent']
        check(-1 <= parent < index, f'{name}: bone {bone["name"]} parent {parent} not listed before it')
        check(abs(length(sub(bone['tail'], bone['head'])) - bone['length']) < 1e-3, f'{bone["name"]}: length wrong')
        if parent >= 0:
            check(length(sub(bone['head'], bones[parent]['tail'])) < JOINED,
                  f'{bone["name"]}: does not start at the end of {bones[parent]["name"]}')

    # Meshes: layout, closed and outward, weights, opacity, budget.
    meshes, total = {}, 0
    limb_of_bone = {b: limb['name'] for limb in rig['limbs'] for b in limb['bones'] + [limb.get('anchor', -1)]}
    limb_triangles = {limb['name']: 0 for limb in rig['limbs']}
    for entry in rig['meshes']:
        rows = meshes[entry['file']] = read_character_obj(rig_path.parent / entry['file'])
        points = [v[:3] for v in rows['v']]
        kit.check_mesh(entry['file'], points, [v[3:] for v in rows['v']], rows['vn'], rows['f'])
        check(len(rows['f']) == entry['triangles'], f'{entry["file"]}: JSON says {entry["triangles"]} triangles')
        check(entry['blend'] in ('translucent', 'emissive', 'opaque'), f'{entry["file"]}: unknown blend {entry["blend"]}')
        total += len(rows['f'])
        for b0, b1, w0, w1 in rows['vb']:
            check(0 <= b0 < len(bones) and 0 <= b1 < len(bones), f'{entry["file"]}: bone index out of range')
            check(abs(w0 + w1 - 1) < 1e-6 and 0 <= w1 <= w0 <= 1, f'{entry["file"]}: weights {w0} {w1} must sum to 1, biggest first')
            check(b0 != b1 or w1 == 0, f'{entry["file"]}: same bone twice with two weights')
            check(bones[b0].get('deforms', True) and (w1 == 0 or bones[b1].get('deforms', True)),
                  f'{entry["file"]}: vertex weighted to a non-deforming bone')
        check(all(0 <= a <= 1 for a in rows['va']), f'{entry["file"]}: opacity outside 0..1')
        for triangle in rows['f']:
            limbs = {limb_of_bone.get(rows['vb'][i][0]) for i in triangle}
            check(len(limbs) == 1, f'{entry["file"]}: a triangle spans two limbs')
            owner = limbs.pop()
            limb_triangles[owner] = limb_triangles.get(owner, 0) + 1
    check(total == rig['triangles'], f'{name}: JSON says {rig["triangles"]} triangles, files have {total}')
    check(total <= TRIANGLE_BUDGET, f'{name}: {total} triangles, budget {TRIANGLE_BUDGET}')
    for limb, count in limb_triangles.items():
        check(count <= LIMB_TRIANGLE_BUDGET, f'{limb}: {count} triangles, budget {LIMB_TRIANGLE_BUDGET}')
    print(f'  {name}: {total} triangles ({", ".join(f"{k} {v}" for k, v in limb_triangles.items())}), '
          f'{len(bones)} bones, max {MAX_BONES} per vertex')

    # Mist: translucent skin near each limb's root (the elbow) is invisible.
    for entry in rig['meshes']:
        if entry['blend'] != 'translucent':
            continue
        rows = meshes[entry['file']]
        for limb in rig['limbs']:
            root = bones[limb['bones'][0]]
            axis = sub(root['tail'], root['head'])
            behind = [rows['va'][i] for i, v in enumerate(rows['v'])
                      if rows['vb'][i][0] in limb['bones'] and dot(sub(v[:3], root['head']), axis) <= 0]
            check(behind and max(behind) < MIST_OPACITY, f'{limb["name"]}: skin at the elbow is not faded into mist')

    # Sockets and limbs.
    sockets = rig['sockets']
    for socket_name, socket in sockets.items():
        bone = bones[socket['bone']]
        check(all(abs(socket['position'][i] - bone['head'][i] - socket['offset'][i]) < 1e-3 for i in range(3)),
              f'{socket_name}: offset != position - bone head')
    for limb in rig['limbs']:
        label = limb['name']
        check(limb['tip_socket'] in sockets, f'{label}: tip socket {limb["tip_socket"]} missing')
        check(len(limb['bones']) >= 2, f'{label}: needs at least a root and a joint bone')
        for a, b in zip(limb['bones'], limb['bones'][1:]):
            check(bones[b]['parent'] == a, f'{label}: {bones[b]["name"]} is not the child of {bones[a]["name"]}')
        check(limb['home'] in limb['targets'], f'{label}: home not among targets')
        tip = sockets[limb['tip_socket']]
        bead = tip.get('contact_radius', 0)
        # The tip bead must be the far end of the stick mesh, seen from the grip.
        for entry in rig['meshes']:
            rows = meshes[entry['file']]
            grip = bones[tip['bone']]['head']
            owned = [v[:3] for v, w in zip(rows['v'], rows['vb']) if w[0] == tip['bone']]
            if owned:
                far = max(length(sub(p, grip)) for p in owned)
                want = length(tip['offset']) + bead
                check(abs(far - want) < 1e-3, f'{label}: stick mesh ends {far:.4f} m from the grip, '
                                              f'tip socket + bead says {want:.4f} m')
        # Ready pose: bead hovering above home.
        home = strikes[limb['home']]
        contact = add(home['point'], scale(home['normal'], bead))
        above = sub(tip['position'], contact)
        hover = length(above)
        check(READY_HOVER[0] <= hover <= READY_HOVER[1] and dot(above, home['normal']) > 0,
              f'{label}: rest tip {hover:.3f} m from home {limb["home"]}, want {READY_HOVER} above it')
        # Every target within reach: from the anchor (shoulder) if there is one,
        # else from the root, plus how far the root may float.
        start = limb.get('anchor', limb['bones'][0])
        reach = sum(bones[b]['length'] for b in limb['bones']) + (bones[start]['length'] if 'anchor' in limb else 0)
        for target in limb['targets']:
            check(target in strikes, f'{label}: target {target} has no strike point in the kit')
            goal = add(strikes[target]['point'], scale(strikes[target]['normal'], bead))
            gap = length(sub(goal, bones[start]['head']))
            check(gap <= reach + limb.get('root_travel', 0), f'{label}: {target} {gap:.2f} m away, '
                                                            f'reach {reach:.2f} + float {limb.get("root_travel", 0)}')
            # A sketch may instead float the elbow (bones[0]) and ignore the anchor.
            elbow = bones[limb['bones'][0]]
            elbow_reach = sum(bones[b]['length'] for b in limb['bones'])
            elbow_gap = length(sub(goal, elbow['head']))
            check(elbow_gap <= elbow_reach + limb.get('root_travel', 0),
                  f'{label}: {target} {elbow_gap:.2f} m from the elbow, reach {elbow_reach:.2f} + float')
            print(f'  {label:6s} -> {target:11s} {gap:.2f} m from {bones[start]["name"]} '
                  f'(reach {reach:.2f} m + float {limb.get("root_travel", 0)} m)')

    # Poses: run the skinning maths on the rest mesh and look where the stick lands.
    for pose_name, pose in rig.get('poses', {}).items():
        state = pose['bones']
        for bone_name, value in state.items():
            q = value['rotation']
            check(abs(length(q[1:]) ** 2 + q[0] ** 2 - 1) < 1e-3, f'{pose_name}: {bone_name} rotation not unit')
            bone = bones[names.index(bone_name)]
            if bone['parent'] >= 0 and bones[bone['parent']]['name'] in state:
                parent = bones[bone['parent']]
                carried = skin_point(bone['head'], (bone['parent'], bone['parent'], 1, 0), state, bones)
                check(length(sub(carried, value['head'])) < JOINED, f'{pose_name}: {bone_name} came off its parent')
        limb_name, _, target = pose_name.partition('/')
        limb = next(l for l in rig['limbs'] if l['name'] == limb_name)
        tip = sockets[limb['tip_socket']]
        moved_tip = skin_point(tip['position'], (tip['bone'], tip['bone'], 1, 0), state, bones)
        check(length(sub(moved_tip, pose['tip'])) < 1e-3, f'{pose_name}: skinned tip != saved tip')
        if target in strikes:
            goal = add(strikes[target]['point'], scale(strikes[target]['normal'], tip['contact_radius']))
            check(length(sub(moved_tip, goal)) < ON_TARGET, f'{pose_name}: bead centre misses by '
                                                           f'{length(sub(moved_tip, goal)) * 1000:.1f} mm')
            # The skinned stick mesh itself touches the drum: its nearest point to the strike point.
            touch = min(length(sub(skin_point(v[:3], w, state, bones), strikes[target]['point']))
                        for rows in meshes.values() for v, w in zip(rows['v'], rows['vb']) if w[0] == tip['bone'])
            check(touch < TOUCHING, f'{pose_name}: skinned stick is {touch * 1000:.1f} mm from the drum')
            print(f'  pose {pose_name:17s} bead on target, stick mesh {touch * 1000:.1f} mm from the surface')
        else:
            print(f'  pose {pose_name:17s} ok')


def main():
    paths = [Path(p) for p in sys.argv[1:]] or [DEFAULT_RIG]
    for path in paths:
        check_rig(path)
    for message in kit.failures:
        print('FAIL', message)
    print('PASS' if not kit.failures else f'{len(kit.failures)} FAILURES')
    return 1 if kit.failures else 0


if __name__ == '__main__':
    sys.exit(main())
