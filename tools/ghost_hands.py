"""Build the first Ghost Band CHARACTER: a pair of ghost forearms and hands that
fade into mist at the elbow, each gripping a glowing drumstick. Run from the
project root with

  blender --background --factory-startup --python-exit-code 1 --python tools/ghost_hands.py

It needs the kit manifest first (tools/ghost_band.py), because the hands are
posed over the kit's strike points. It rebuilds everything from nothing:
  Music_Visualizer_CK/data/ghostband/hands/ghost_hands.json        rig: bones, sockets, limbs, poses
  Music_Visualizer_CK/data/ghostband/hands/ghost_hands_skin.obj    ghost skin (translucent)
  Music_Visualizer_CK/data/ghostband/hands/ghost_hands_sticks.obj  drumsticks (glowing)
  tools/ghost_band_out/ghost_hands.blend                           open it, pose the armature
  documentation/blender/ghost_band/preview_hands_*.png             renders
The file format (shared by every future character) is described in
documentation/blender/ghost_band/character_format.md.
Check the outputs without Blender: python3 tools/ghost_hands_check.py

How it works, in plain words:
  1. An ARMATURE is a skeleton: a few straight BONES joined end to end
     (shoulder -> elbow -> wrist -> stick). Moving a bone moves everything
     hanging off it.
  2. The skin is modelled from simple pieces (tubes, balls) around the
     bones, then melted into one smooth surface (voxel remesh) and thinned
     out to a small triangle count (decimate).
  3. WEIGHTS say how much each skin point follows each bone. Blender works
     them out itself ("automatic weights": heat spreading out from each
     bone), we keep the two strongest per point and make them add up to 1.
  4. SKINNING is the sketch's job: every frame it moves each point by its
     bones, mixed by the weights. Points near the wrist follow forearm and
     hand half and half, so the wrist bends instead of tearing.
  5. Blender's own IK (inverse kinematics: "put the stick tip HERE, work out
     the joint angles for me") solves strike poses, which are saved so the
     sketch can blend toward them without solving anything itself.
"""
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ghost_band_shapes import aim_z_at, revolve  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
KIT_DIR = ROOT / 'Music_Visualizer_CK/data/ghostband/meshes'
OUT_DIR = ROOT / 'Music_Visualizer_CK/data/ghostband/hands'
BLEND_PATH = ROOT / 'tools/ghost_band_out/ghost_hands.blend'
PREVIEW_DIR = ROOT / 'documentation/blender/ghost_band'
RIG_NAME = 'ghost_hands'

# --- sizes (metres, real adult hands and a standard 16 inch stick) ---------
UPPER_ARM_LENGTH = 0.30          # invisible: lost in the mist, only a swing anchor
FOREARM_LENGTH = 0.26
STICK_LENGTH = 0.406
STICK_GRIP_FROM_BUTT = 0.10      # drummers hold a stick about a hand's width from the end
STICK_RADIUS = 0.0075
STICK_NECK_RADIUS = 0.0035       # the thin part just before the tip bead
BEAD_RADIUS = 0.0055             # the tip bead that touches the drum
STICK_SIDES = 10

# --- the ready pose ---------------------------------------------------------
HOVER_ABOVE_HOME = 0.12          # stick bead this high above its home strike point
STICK_INWARD_DEGREES = 25.0      # sticks point forward and in toward the middle (a V)
STICK_DROP_DEGREES = 12.0        # and dip a little toward the drum
GRIP_ANGLE_DEGREES = 55.0        # a fist holds a stick across the palm, not along it
THUMB_ROLL_DEGREES = 25.0        # hands roll thumb side up (between German and French grip)
FOREARM_RISE_DEGREES = 10.0      # elbows hang a little lower than the hands
FOREARM_INWARD_DEGREES = 5.0
SHOULDER_DIRECTION = (0.2, 0.3, 0.93)     # from elbow: a little out and back, mostly up (x is outward)
ROOT_TRAVEL = 0.55               # how far a limb root (shoulder, or the elbow if the sketch floats that) may move from rest

# --- skin build -------------------------------------------------------------
VOXEL_SIZE = 0.0022              # melt the pieces on a grid this fine (fingers stay apart)
SMOOTH_STEPS = 4
SKIN_TRIANGLES_PER_ARM = 2100    # after thinning out; budget 6000 for the whole character
TRIANGLE_BUDGET = 6000
LIMB_TRIANGLE_BUDGET = 2500      # one forearm + hand + stick
MIST_SHARE = 0.55                # opacity climbs from 0 at the elbow to 1 this far along the forearm
AO_SAMPLES = 64
AO_DISTANCE = 0.04               # creases closer than this darken (between fingers, under the thumb)
AO_FLOOR = 0.35                  # darkest a crease gets, as a share of the ghost colour
MAX_BONES_PER_VERTEX = 2         # cheap for the sketch's vertex shader

# Colours (sRGB 0..1). The sketch decides how bright they glow.
GHOST_SKIN = (0.62, 0.93, 1.0)
STICK_GLOW = (1.0, 0.78, 0.40)
STICK_TIP_GLOW = (1.0, 0.95, 0.85)

PREVIEW_SAMPLES = 48
PREVIEW_SIZE = (1280, 720)

# Which hand plays what. side: +1 = drummer's left (+X, toward the hi-hat),
# -1 = drummer's right (-X, toward the crash). Targets in order of preference.
LIMBS = [
    dict(name='left', suffix='l', side=+1, home='hihat_top', targets=['hihat_top', 'snare_skin']),
    dict(name='right', suffix='r', side=-1, home='snare_skin', targets=['snare_skin', 'crash', 'hihat_top']),
]


def blender_to_file(v):
    """Same turn as tools/ghost_band.py: file (x, y, z) = Blender (x, z, -y)."""
    return (v[0], v[2], -v[1])


def file_to_blender(v):
    return Vector((v[0], -v[2], v[1]))


def file_vector(v, digits=4):
    return [round(c, digits) + 0.0 for c in blender_to_file(v)]  # + 0.0 turns -0.0 into 0.0


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def linear_to_srgb(c):
    c = min(max(c, 0.0), 1.0)
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def smoothstep(edge0, edge1, x):
    t = min(max((x - edge0) / (edge1 - edge0), 0.0), 1.0)
    return t * t * (3 - 2 * t)


# --- where everything sits --------------------------------------------------


def read_strike_points():
    manifest = json.loads((KIT_DIR / 'ghostband.json').read_text())
    points = {}
    for name, part in manifest['parts'].items():
        if 'strike' in part:
            points[name] = (file_to_blender(part['strike']['point']),
                            file_to_blender(part['strike']['normal']).normalized())
    assert {'snare_skin', 'hihat_top', 'crash'} <= points.keys(), \
        'kit manifest has no strike points: run tools/ghost_band.py first'
    return manifest, points


def lay_out_limb(limb, strikes):
    """Work out the ready pose of one arm, starting from where its stick tip
    must hover and walking back up the arm: tip -> grip -> wrist -> elbow ->
    shoulder. Also returns the hand's own frame (forward, thumb side, back of
    hand) so the hand can be modelled once and placed on both sides."""
    side = limb['side']
    inward = -side
    strike, normal = strikes[limb['home']]
    tip = strike + normal * (BEAD_RADIUS + HOVER_ABOVE_HOME)
    yaw, drop = math.radians(STICK_INWARD_DEGREES), math.radians(STICK_DROP_DEGREES)
    stick = Vector((inward * math.sin(yaw) * math.cos(drop), -math.cos(yaw) * math.cos(drop), -math.sin(drop)))
    bead_centre_from_grip = STICK_LENGTH - STICK_GRIP_FROM_BUTT - BEAD_RADIUS
    grip = tip - stick * bead_centre_from_grip
    # Back of the hand: world up, kept square to the stick, then rolled so the
    # thumb side rises (the back of the hand leans toward the outside).
    up = (Vector((0, 0, 1)) - stick * stick.z).normalized()
    outward = Vector((side, 0, 0))
    outward = (outward - stick * outward.dot(stick) - up * outward.dot(up)).normalized()
    roll = math.radians(THUMB_ROLL_DEGREES)
    back = (up * math.cos(roll) + outward * math.sin(roll)).normalized()
    # forward and thumb side, chosen so the stick runs GRIP_ANGLE across the palm.
    across = back.cross(stick) * (1 if side < 0 else -1)
    grip_angle = math.radians(GRIP_ANGLE_DEGREES)
    forward = stick * math.cos(grip_angle) - across * math.sin(grip_angle)
    thumb = stick * math.sin(grip_angle) + across * math.cos(grip_angle)
    hand_frame = Matrix((forward, thumb, back)).transposed().to_4x4()
    hand_frame.translation = grip
    wrist = hand_frame @ Vector(WRIST_IN_HAND)
    rise, turn = math.radians(FOREARM_RISE_DEGREES), math.radians(FOREARM_INWARD_DEGREES)
    along = Vector((inward * math.sin(turn) * math.cos(rise), -math.cos(turn) * math.cos(rise), math.sin(rise)))
    elbow = wrist - along * FOREARM_LENGTH
    shoulder_dir = Vector((side * SHOULDER_DIRECTION[0], SHOULDER_DIRECTION[1], SHOULDER_DIRECTION[2])).normalized()
    shoulder = elbow + shoulder_dir * UPPER_ARM_LENGTH
    return dict(limb, shoulder=shoulder, elbow=elbow, wrist=wrist, grip=grip, tip=tip,
                stick=stick, hand_frame=hand_frame)


# --- the hand, modelled once in its own frame --------------------------------
# Hand frame: x = where the hand points (knuckles), y = thumb side, z = back
# of the hand. Origin = the middle of the fist, on the stick's centre line.
WRIST_IN_HAND = (-0.088, 0.0, 0.012)
KNUCKLE_HEIGHT = 0.018
FINGERS = [  # across the knuckles (thumb side +), thickness, how far it curls
    dict(across=0.0285, radius=0.0080, curl_degrees=255),   # index
    dict(across=0.0095, radius=0.0084, curl_degrees=260),   # middle
    dict(across=-0.0095, radius=0.0079, curl_degrees=255),  # ring
    dict(across=-0.0275, radius=0.0071, curl_degrees=240),  # little
]
FINGER_JOINTS = 3


def capsule(bm, start, end, radius, sides=12):
    """Closed tube with round ends from start to end (a finger bone)."""
    start, end = Vector(start), Vector(end)
    along = end - start
    caps = 4
    profile = [(0, -radius)]
    profile += [(radius * math.sin(math.pi / 2 * k / caps), -radius * math.cos(math.pi / 2 * k / caps))
                for k in range(1, caps + 1)]
    profile += [(radius * math.cos(math.pi / 2 * k / caps), along.length + radius * math.sin(math.pi / 2 * k / caps))
                for k in range(0, caps)]
    profile += [(0, along.length + radius)]
    revolve(bm, profile, sides, 0, Matrix.Translation(start) @ aim_z_at(along))


def blob(bm, matrix):
    """Closed ball squashed and placed by matrix (palm, wrist pads)."""
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1, matrix=matrix)


def ellipsoid_matrix(frame, centre, half_sizes):
    scale = Matrix.Diagonal((*half_sizes, 1))
    return frame @ Matrix.Translation(centre) @ scale


def build_hand(bm, frame):
    stick_in_hand = Vector((math.cos(math.radians(GRIP_ANGLE_DEGREES)),
                            math.sin(math.radians(GRIP_ANGLE_DEGREES)), 0))
    to_world = lambda p: frame @ Vector(p)  # noqa: E731
    blob(bm, ellipsoid_matrix(frame, (-0.042, 0.0, 0.016), (0.05, 0.042, 0.017)))       # palm
    blob(bm, ellipsoid_matrix(frame, WRIST_IN_HAND, (0.022, 0.03, 0.018)))              # wrist
    capsule(bm, to_world((0, -0.028, KNUCKLE_HEIGHT)), to_world((0, 0.028, KNUCKLE_HEIGHT)), 0.012)
    capsule(bm, to_world((-0.075, -0.024, 0.008)), to_world((-0.075, 0.02, 0.010)), 0.015)  # heel of the hand
    for finger in FINGERS:
        # Each finger wraps round the stick: start at its knuckle and turn
        # about the stick's centre line (positive turn = over the top, then
        # forward, down and back under the stick).
        knuckle = Vector((0, finger['across'], KNUCKLE_HEIGHT))
        on_stick = stick_in_hand * knuckle.dot(stick_in_hand)
        spoke = knuckle - on_stick
        joints = [knuckle]
        for k in range(1, FINGER_JOINTS + 1):
            turn = Matrix.Rotation(math.radians(finger['curl_degrees']) * k / FINGER_JOINTS, 3, stick_in_hand)
            joints.append(on_stick + turn @ spoke)
        for a, b in zip(joints, joints[1:]):
            capsule(bm, to_world(a), to_world(b), finger['radius'])
    # Thumb: from the heel of the hand up along the stick, pad pressing on it.
    thumb = [(-0.07, 0.032, 0.004), (-0.035, 0.046, 0.006), (-0.006, 0.046, 0.012),
             tuple(stick_in_hand * 0.04 + Vector((0, 0, 0.0125)))]
    for (a, b), radius in zip(zip(thumb, thumb[1:]), (0.013, 0.0105, 0.0095)):
        capsule(bm, to_world(a), to_world(b), radius)


def build_forearm(bm, elbow, wrist):
    along = wrist - elbow
    length = along.length
    # Wider than it is thick, wide side flat (like a real forearm).
    width = along.cross(Vector((0, 0, 1))).normalized()
    thick = width.cross(along.normalized())
    frame = Matrix((width, thick * 0.78, along.normalized())).transposed().to_4x4()
    frame.translation = elbow
    profile = [(0, -0.035), (0.025, -0.03), (0.038, -0.012), (0.041, 0.0), (0.040, 0.06),
               (0.036, 0.13), (0.031, 0.2), (0.027, length), (0, length + 0.012)]
    revolve(bm, profile, 18, 0, frame)


def build_stick(bm, grip, direction):
    """A drumstick along local Z from its butt to the tip bead."""
    butt, end = -STICK_GRIP_FROM_BUTT, STICK_LENGTH - STICK_GRIP_FROM_BUTT
    bead = end - BEAD_RADIUS
    profile = [(0, butt), (STICK_RADIUS * 0.8, butt), (STICK_RADIUS, butt + 0.006),
               (STICK_RADIUS, 0.15), (STICK_RADIUS * 0.85, 0.22), (STICK_NECK_RADIUS, bead - 0.012),
               (STICK_NECK_RADIUS, bead - BEAD_RADIUS * 0.8)]
    profile += [(BEAD_RADIUS * math.sin(math.pi * k / 6), bead - BEAD_RADIUS * math.cos(math.pi * k / 6))
                for k in range(2, 6)] + [(0, end)]
    faces = revolve(bm, profile, STICK_SIDES, 0, Matrix.Translation(grip) @ aim_z_at(direction))
    for face in faces:  # the bead glows a little whiter
        local = aim_z_at(direction).inverted() @ (face.calc_center_median() - grip)
        if local.z > bead - BEAD_RADIUS:
            face.material_index = 1


# --- Blender objects --------------------------------------------------------


def new_object(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def bmesh_to_object(bm, name):
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return new_object(name, mesh)


def melt_and_thin(obj, triangles):
    """Voxel remesh melts the overlapping pieces into one closed skin (like
    pouring wax into the shape), smooth rounds it, decimate thins it to
    about `triangles`. Applied by baking the result into a fresh mesh."""
    remesh = obj.modifiers.new('melt', 'REMESH')
    remesh.mode, remesh.voxel_size, remesh.adaptivity = 'VOXEL', VOXEL_SIZE, 0.0
    smooth = obj.modifiers.new('round', 'SMOOTH')
    smooth.factor, smooth.iterations = 0.5, SMOOTH_STEPS
    graph = bpy.context.evaluated_depsgraph_get()
    melted = obj.evaluated_get(graph).to_mesh()
    melted_triangles = sum(len(p.vertices) - 2 for p in melted.polygons)
    obj.evaluated_get(graph).to_mesh_clear()
    thin = obj.modifiers.new('thin', 'DECIMATE')
    thin.ratio = triangles / melted_triangles
    thin.use_collapse_triangulate = True
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph))
    obj.modifiers.clear()
    old = obj.data
    obj.data = mesh
    bpy.data.meshes.remove(old)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    assert all(edge.is_manifold for edge in bm.edges), f'{obj.name}: skin not closed after melting'
    assert bm.calc_volume(signed=True) > 0, f'{obj.name}: skin inside out'
    bm.to_mesh(mesh)
    bm.free()
    mesh.shade_smooth()


def build_armature(layouts):
    """The skeleton. Per arm: upper (shoulder to elbow, carries no skin, only
    lets the elbow swing), forearm (elbow to wrist), hand (wrist to the middle
    of the fist) and stick (fist to the tip bead). Each bone starts where its
    parent ends, so they stay joined like a real arm."""
    data = bpy.data.armatures.new(f'{RIG_NAME}_skeleton')
    rig = new_object(RIG_NAME, data)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for layout in layouts:
        parent = None
        s = layout['suffix']
        for name, head, tail in ((f'upper_{s}', layout['shoulder'], layout['elbow']),
                                 (f'forearm_{s}', layout['elbow'], layout['wrist']),
                                 (f'hand_{s}', layout['wrist'], layout['grip']),
                                 (f'stick_{s}', layout['grip'], layout['tip'])):
            bone = data.edit_bones.new(name)
            bone.head, bone.tail = head, tail
            # Roll: the bone's sideways axis points up the back of the hand,
            # so turning a bone in Blender's pose mode feels the same on both arms.
            bone.align_roll(layout['hand_frame'].col[2].to_3d())
            if parent:
                bone.parent, bone.use_connect = parent, True
            parent = bone
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def bone_order(layouts):
    return [f'{kind}_{layout["suffix"]}' for layout in layouts for kind in ('upper', 'forearm', 'hand', 'stick')]


def skin_weights(rig, arm, layout):
    """Automatic weights: Blender spreads 'heat' from each bone through the
    skin; a point gets more of the bones it is warmest from. Only forearm
    and hand may move skin (the stick is a separate rigid object, the upper
    bone is lost in the mist). Then keep the 2 strongest and make them sum to 1."""
    s = layout['suffix']
    movers = {f'forearm_{s}', f'hand_{s}'}
    for bone in rig.data.bones:
        bone.use_deform = bone.name in movers
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    for bone in rig.data.bones:
        bone.use_deform = True
    names = {g.index: g.name for g in arm.vertex_groups}
    weights = []
    for vertex in arm.data.vertices:
        pairs = sorted(((g.weight, names[g.group]) for g in vertex.groups if g.weight > 0 and names[g.group] in movers),
                       reverse=True)[:MAX_BONES_PER_VERTEX]
        if not pairs:  # heat never reached it: give it to the nearest bone
            pairs = [(1.0, nearest_bone(vertex.co, rig, movers))]
        total = sum(w for w, _ in pairs)
        weights.append([(name, w / total) for w, name in pairs])
    # Write the cleaned weights back, so the .blend bends exactly like the sketch.
    for group in list(arm.vertex_groups):
        arm.vertex_groups.remove(group)
    groups = {name: arm.vertex_groups.new(name=name) for name in sorted(movers)}
    for index, pairs in enumerate(weights):
        for name, w in pairs:
            groups[name].add([index], w, 'REPLACE')
    return weights


def nearest_bone(point, rig, names):
    def gap(bone):
        head, tail = bone.head_local, bone.tail_local
        along = tail - head
        t = min(max((point - head).dot(along) / along.length_squared, 0), 1)
        return (head + along * t - point).length
    return min((rig.data.bones[n] for n in sorted(names)), key=gap).name


def rigid_weights(rig, obj, bone_name):
    group = obj.vertex_groups.new(name=bone_name)
    group.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    obj.parent = rig
    obj.modifiers.new('skeleton', 'ARMATURE').object = rig
    return [[(bone_name, 1.0)] for _ in obj.data.vertices]


def add_material(obj, name, colours):
    for slot, colour in enumerate(colours):
        material = bpy.data.materials.new(f'{name}_{slot}')
        material.diffuse_color = (*[srgb_to_linear(c) for c in colour], 1)
        obj.data.materials.append(material)


def bake_crease_shade(arms, scene):
    """Ambient occlusion: how much open sky each point sees. Between fingers
    and under the thumb it sees less, so the colour darkens there and the
    fingers read as fingers even on a glowing ghost."""
    world = bpy.data.worlds.new('ao_sky')
    world.light_settings.distance = AO_DISTANCE
    scene.world = world
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = AO_SAMPLES
    scene.cycles.seed = 0
    scene.render.bake.target = 'VERTEX_COLORS'
    for arm in arms:
        arm.data.color_attributes.active_color = arm.data.color_attributes.new('ao', 'FLOAT_COLOR', 'CORNER')
    bpy.ops.object.select_all(action='DESELECT')
    for arm in arms:
        arm.select_set(True)
    bpy.context.view_layer.objects.active = arms[0]
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')


def ghost_colours(arm, layout):
    """Per point: ghost colour darkened in creases, and opacity that fades to
    nothing at the elbow (the mist). Stored as point attributes for the
    preview material and the export."""
    mesh = arm.data
    shade = [[0.0, 0] for _ in mesh.vertices]
    ao = mesh.color_attributes['ao'].data
    for loop in mesh.loops:
        shade[loop.vertex_index][0] += ao[loop.index].color[0]
        shade[loop.vertex_index][1] += 1
    colour = mesh.color_attributes.new('ghost', 'FLOAT_COLOR', 'POINT')
    opacity = mesh.attributes.new('opacity', 'FLOAT', 'POINT')
    along = layout['wrist'] - layout['elbow']
    for vertex, (total, count) in zip(mesh.vertices, shade):
        lit = AO_FLOOR + (1 - AO_FLOOR) * (total / max(count, 1))
        colour.data[vertex.index].color = (*[srgb_to_linear(c) * lit for c in GHOST_SKIN], 1)
        share = (vertex.co - layout['elbow']).dot(along) / along.length_squared
        opacity.data[vertex.index].value = smoothstep(0.0, MIST_SHARE, share)
    mesh.color_attributes.active_color = colour


def stick_colours(stick):
    mesh = stick.data
    colour = mesh.color_attributes.new('ghost', 'FLOAT_COLOR', 'POINT')
    opacity = mesh.attributes.new('opacity', 'FLOAT', 'POINT')
    for poly in mesh.polygons:
        tint = STICK_TIP_GLOW if poly.material_index == 1 else STICK_GLOW
        for v in poly.vertices:
            colour.data[v].color = (*[srgb_to_linear(c) for c in tint], 1)
            opacity.data[v].value = 1.0
    mesh.color_attributes.active_color = colour


# --- export -----------------------------------------------------------------


def write_character_obj(path, parts, bones, note):
    """One OBJ for several objects. Every v line has exactly one vn, vb and va
    line in the same order (vertex i uses normal i, bones i, opacity i)."""
    index, verts, faces = {}, [], []
    for obj, weights in parts:
        mesh = obj.data
        colours = mesh.color_attributes['ghost'].data
        opacity = mesh.attributes['opacity'].data
        local = []
        for vertex in mesh.vertices:
            pairs = weights[vertex.index]
            first, first_weight = pairs[0]
            second = pairs[1][0] if len(pairs) > 1 else first
            first_weight = round(first_weight, 3)
            if first_weight >= 1.0 or second == first:
                second, first_weight = first, 1.0
            key = (tuple(round(c, 5) for c in blender_to_file(vertex.co)),
                   tuple(round(c, 3) for c in blender_to_file(vertex.normal.normalized())),
                   tuple(round(linear_to_srgb(c), 3) for c in colours[vertex.index].color[:3]),
                   (bones.index(first), bones.index(second), first_weight),
                   round(opacity[vertex.index].value, 3))
            if key not in index:
                index[key] = len(verts) + 1
                verts.append(key)
            local.append(index[key])
        for poly in mesh.polygons:
            faces.append([local[v] for v in poly.vertices])
    # Sort so the same model always writes the same bytes.
    order = sorted(range(len(verts)), key=lambda k: verts[k])
    renumber = {old + 1: new + 1 for new, old in enumerate(order)}
    verts = [verts[k] for k in order]
    faces = [[renumber[i] for i in face] for face in faces]
    faces = sorted(face[face.index(min(face)):] + face[:face.index(min(face))] for face in faces)
    with path.open('w', encoding='ascii', newline='\n') as out:
        out.write(f'# {note}\n# Generated by tools/ghost_hands.py - do not edit.\n'
                  '# Rest pose, stage coordinates: Y up, metres, audience at +Z.\n'
                  '# v = x y z r g b (sRGB 0..1); one vn, vb (bone0 bone1 weight0 weight1), va (opacity) per v.\n')
        for position, _, colour, _, _ in verts:
            out.write('v %.5f %.5f %.5f %.3f %.3f %.3f\n' % (*position, *colour))
        for _, normal, _, _, _ in verts:
            out.write('vn %.3f %.3f %.3f\n' % normal)
        for _, _, _, (a, b, w), _ in verts:
            out.write('vb %d %d %.3f %.3f\n' % (a, b, w, 1.0 - w))
        for _, _, _, _, alpha in verts:
            out.write('va %.3f\n' % alpha)
        for a, b, c in faces:
            out.write(f'f {a}//{a} {b}//{b} {c}//{c}\n')
    return len(faces), len(verts)


def skinning_matrix(rig, name):
    """What the sketch computes per bone: posed frame times the inverse of
    the rest frame. It carries a rest-pose point to where it is now."""
    return rig.matrix_world @ rig.pose.bones[name].matrix @ rig.data.bones[name].matrix_local.inverted() @ \
        rig.matrix_world.inverted()


def file_quaternion(matrix):
    q = matrix.to_quaternion()
    if q.w < 0:  # q and -q are the same turn; keep w >= 0 so files diff cleanly
        q = -q
    return [round(q.w, 4) + 0.0] + file_vector(q[1:])


# --- poses solved by Blender's IK ---------------------------------------------


def add_target(name, location):
    target = new_object(name, None)
    target.empty_display_type, target.empty_display_size = 'SPHERE', 0.02
    target.location = location
    return target


def reach_with_ik(rig, layout, goal):
    """Put the stick's tip bead on goal. IK turns shoulder, elbow and wrist;
    if the goal is out of reach, the ghost's shoulder floats toward it
    (at most ROOT_TRAVEL), like a drummer leaning over to a far cymbal."""
    s = layout['suffix']
    stick = rig.pose.bones[f'stick_{s}']
    upper = rig.pose.bones[f'upper_{s}']
    rig.pose.bones[f'upper_{s}'].ik_stiffness_x = rig.pose.bones[f'upper_{s}'].ik_stiffness_z = 0.5
    target = add_target(f'ik_target_{s}', goal)
    ik = stick.constraints.new('IK')
    ik.target, ik.chain_count, ik.use_tail, ik.use_stretch = target, 4, True, False
    ik.iterations = 500
    to_bone = rig.data.bones[f'upper_{s}'].matrix_local.to_3x3().inverted()
    for _ in range(8):
        bpy.context.view_layer.update()
        miss = goal - rig.matrix_world @ stick.tail
        if miss.length < 0.002:
            break
        upper.location = upper.location + to_bone @ miss
    travel = (to_bone.inverted() @ upper.location).length
    assert travel <= ROOT_TRAVEL, f"{layout['name']}: needs {travel:.2f} m of shoulder float"
    return ik, target, miss.length


def release_ik(rig, layout, ik, target):
    s = layout['suffix']
    rig.pose.bones[f'stick_{s}'].constraints.remove(ik)
    bpy.data.objects.remove(target)
    for name in ('upper', 'forearm', 'hand', 'stick'):
        bone = rig.pose.bones[f'{name}_{s}']
        bone.location, bone.rotation_quaternion = (0, 0, 0), (1, 0, 0, 0)
    bpy.context.view_layer.update()


def record_pose(rig, layout):
    s = layout['suffix']
    bones = {}
    for name in ('upper', 'forearm', 'hand', 'stick'):
        bone_name = f'{name}_{s}'
        bones[bone_name] = dict(head=file_vector(rig.matrix_world @ rig.pose.bones[bone_name].head),
                                rotation=file_quaternion(skinning_matrix(rig, bone_name)))
    return dict(bones=bones, tip=file_vector(rig.matrix_world @ rig.pose.bones[f'stick_{s}'].tail))


def solve_poses(rig, layouts, strikes):
    poses = {}
    for layout in layouts:
        goals = [(part, strikes[part][0] + strikes[part][1] * BEAD_RADIUS) for part in layout['targets']]
        # Lift: the backswing, stick bead high above its home.
        lift_height = 0.22
        goals.append(('lift', layout['tip'] + Vector((0, 0.06, lift_height))))
        for part, goal in goals:
            ik, target, miss = reach_with_ik(rig, layout, goal)
            assert miss < 0.003, f"{layout['name']}/{part}: tip misses by {miss * 1000:.1f} mm"
            poses[f"{layout['name']}/{part}"] = record_pose(rig, layout)
            release_ik(rig, layout, ik, target)
            print(f"  pose {layout['name']}/{part}: tip within {miss * 1000:.1f} mm")
    return poses


def export(rig, layouts, parts, poses, kit_manifest):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bones = bone_order(layouts)
    skin_triangles, skin_vertices = write_character_obj(
        OUT_DIR / f'{RIG_NAME}_skin.obj', [(p['arm'], p['arm_weights']) for p in parts], bones,
        'ghost_hands skin: both forearms and hands, translucent')
    stick_triangles, stick_vertices = write_character_obj(
        OUT_DIR / f'{RIG_NAME}_sticks.obj', [(p['stick'], p['stick_weights']) for p in parts], bones,
        'ghost_hands sticks: both drumsticks, glowing')
    total = skin_triangles + stick_triangles
    assert total <= TRIANGLE_BUDGET, f'over budget: {total} triangles'
    bone_entries = []
    for name in bones:
        bone = rig.data.bones[name]
        bone_entries.append(dict(name=name, parent=bones.index(bone.parent.name) if bone.parent else -1,
                                 head=file_vector(bone.head_local), tail=file_vector(bone.tail_local),
                                 length=round(bone.length, 4),
                                 deforms=not name.startswith('upper')))
    sockets, limbs = {}, []
    for layout in layouts:
        s = layout['suffix']
        stick = rig.data.bones[f'stick_{s}']
        sockets[f'stick_tip_{s}'] = dict(bone=bones.index(stick.name), position=file_vector(stick.tail_local),
                                         offset=file_vector(stick.tail_local - stick.head_local),
                                         contact_radius=BEAD_RADIUS)
        hand = rig.data.bones[f'hand_{s}']
        sockets[f'grip_{s}'] = dict(bone=bones.index(hand.name), position=file_vector(hand.tail_local),
                                    offset=file_vector(hand.tail_local - hand.head_local))
        limbs.append(dict(name=layout['name'], bones=[bones.index(f'{k}_{s}') for k in ('forearm', 'hand', 'stick')],
                          anchor=bones.index(f'upper_{s}'), tip_socket=f'stick_tip_{s}', home=layout['home'],
                          targets=layout['targets'], bend=[0.0, 1.0, 0.0], root_travel=ROOT_TRAVEL,
                          reach=round(sum(rig.data.bones[f'{k}_{s}'].length for k in ('forearm', 'hand', 'stick')), 4)))
    rig_json = dict(
        format='ghostband-character', version=1, name=RIG_NAME, units='m', up='+Y', audience='+Z', right='+X',
        generator='tools/ghost_hands.py', spec='documentation/blender/ghost_band/character_format.md',
        kit='../meshes/ghostband.json', max_bones_per_vertex=MAX_BONES_PER_VERTEX, triangles=total,
        meshes=[dict(file=f'{RIG_NAME}_skin.obj', blend='translucent', triangles=skin_triangles, vertices=skin_vertices),
                dict(file=f'{RIG_NAME}_sticks.obj', blend='emissive', triangles=stick_triangles,
                     vertices=stick_vertices)],
        bones=bone_entries, sockets=sockets, limbs=limbs, poses=poses)
    (OUT_DIR / f'{RIG_NAME}.json').write_text(json.dumps(rig_json, indent=1) + '\n')
    print(f'  skin {skin_triangles} + sticks {stick_triangles} = {total} triangles (budget {TRIANGLE_BUDGET})')
    return rig_json


# --- previews ---------------------------------------------------------------


def import_kit(manifest):
    """The kit, for context in the renders: the merged static stands plus the
    moving parts at their rest spots, coloured straight from their files."""
    kit = []
    names = ['static', 'neon', 'stage_floor', 'kick_skin', 'kick_beater', 'snare_skin', 'hihat_top', 'crash', 'mic_head']
    for name in names:
        part = manifest['parts'][name]
        before = set(bpy.data.objects)
        bpy.ops.wm.obj_import(filepath=str(KIT_DIR / part['file']))
        obj = [o for o in bpy.data.objects if o not in before][0]
        placed = Matrix.Translation(file_to_blender(part['pivot']))
        if part.get('rest_rotation'):
            rest = part['rest_rotation']
            placed = placed @ Matrix.Rotation(math.radians(rest['degrees']), 4, file_to_blender(rest['axis']))
        obj.matrix_world = placed @ obj.matrix_world
        kit.append((obj, name == 'neon'))
    for obj, glowing in kit:
        material = bpy.data.materials.new(f'{obj.name}_view')
        material.use_nodes = True
        nodes, links = material.node_tree.nodes, material.node_tree.links
        nodes.clear()
        colour = nodes.new('ShaderNodeVertexColor')
        colour.layer_name = obj.data.color_attributes[0].name
        emit = nodes.new('ShaderNodeEmission')
        emit.inputs['Strength'].default_value = 4.0 if glowing else 1.0
        out = nodes.new('ShaderNodeOutputMaterial')
        links.new(colour.outputs['Color'], emit.inputs['Color'])
        links.new(emit.outputs['Emission'], out.inputs['Surface'])
        obj.data.materials.clear()
        obj.data.materials.append(material)


def ghost_material(name, glow, solid):
    """Preview look: the baked colour glows; ghost skin is see-through in the
    middle and denser at its outline (edges face away from the camera), and
    fades with the opacity attribute toward the elbow."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    nodes.clear()
    colour = nodes.new('ShaderNodeAttribute')
    colour.attribute_name = 'ghost'
    opacity = nodes.new('ShaderNodeAttribute')
    opacity.attribute_name = 'opacity'
    emit = nodes.new('ShaderNodeEmission')
    emit.inputs['Strength'].default_value = glow
    clear = nodes.new('ShaderNodeBsdfTransparent')
    mix = nodes.new('ShaderNodeMixShader')
    out = nodes.new('ShaderNodeOutputMaterial')
    links.new(colour.outputs['Color'], emit.inputs['Color'])
    if solid:
        links.new(opacity.outputs['Fac'], mix.inputs['Fac'])
    else:
        edge = nodes.new('ShaderNodeLayerWeight')
        edge.inputs['Blend'].default_value = 0.4
        dense = nodes.new('ShaderNodeMapRange')
        dense.inputs['To Min'].default_value = 0.3
        times = nodes.new('ShaderNodeMath')
        times.operation = 'MULTIPLY'
        links.new(edge.outputs['Facing'], dense.inputs['Value'])
        links.new(dense.outputs['Result'], times.inputs[0])
        links.new(opacity.outputs['Fac'], times.inputs[1])
        links.new(times.outputs['Value'], mix.inputs['Fac'])
    links.new(clear.outputs['BSDF'], mix.inputs[1])
    links.new(emit.outputs['Emission'], mix.inputs[2])
    links.new(mix.outputs['Shader'], out.inputs['Surface'])
    return material


def render(scene, name, spot, target, lens):
    camera = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    scene.collection.objects.link(camera)
    camera.data.lens = lens
    camera.location = spot
    camera.rotation_euler = (Vector(target) - Vector(spot)).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = camera
    scene.render.filepath = str(PREVIEW_DIR / f'{name}.png')
    bpy.ops.render.render(write_still=True)
    print(f'  rendered {scene.render.filepath}')


def setup_preview(scene, parts):
    world = bpy.data.worlds.new('night')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.004, 0.003, 0.01, 1)
    scene.world = world
    scene.cycles.samples = PREVIEW_SAMPLES
    scene.cycles.use_denoising = False
    scene.cycles.transparent_max_bounces = 16
    scene.render.resolution_x, scene.render.resolution_y = PREVIEW_SIZE
    scene.view_settings.view_transform = 'Standard'
    skin = ghost_material('ghost_skin_view', 1.6, solid=False)
    stick = ghost_material('ghost_stick_view', 3.0, solid=True)
    for part in parts:
        for obj, material in ((part['arm'], skin), (part['stick'], stick)):
            obj.data.materials.clear()
            obj.data.materials.append(material)
            for poly in obj.data.polygons:
                poly.material_index = 0


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    kit_manifest, strikes = read_strike_points()
    layouts = [lay_out_limb(limb, strikes) for limb in LIMBS]
    rig = build_armature(layouts)
    parts = []
    for layout in layouts:
        bm = bmesh.new()
        build_forearm(bm, layout['elbow'], layout['wrist'])
        build_hand(bm, layout['hand_frame'])
        arm = bmesh_to_object(bm, f"skin_{layout['suffix']}")
        melt_and_thin(arm, SKIN_TRIANGLES_PER_ARM)
        add_material(arm, arm.name, [GHOST_SKIN])
        bm = bmesh.new()
        build_stick(bm, layout['grip'], layout['stick'])
        stick = bmesh_to_object(bm, f"stick_{layout['suffix']}")
        add_material(stick, stick.name, [STICK_GLOW, STICK_TIP_GLOW])
        parts.append(dict(layout=layout, arm=arm, stick=stick))
    print('baking crease shade ...')
    bake_crease_shade([p['arm'] for p in parts], scene)
    for part in parts:
        ghost_colours(part['arm'], part['layout'])
        stick_colours(part['stick'])
        part['arm_weights'] = skin_weights(rig, part['arm'], part['layout'])
        part['stick_weights'] = rigid_weights(rig, part['stick'], f"stick_{part['layout']['suffix']}")
    for bone in rig.pose.bones:
        bone.rotation_mode = 'QUATERNION'
    print('solving strike poses with IK ...')
    poses = solve_poses(rig, layouts, strikes)
    print('writing character ...')
    export(rig, layouts, parts, poses, kit_manifest)
    import_kit(kit_manifest)
    setup_preview(scene, parts)
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    # Over the drummer's right shoulder: the hands sit behind the kit, so the
    # audience view hides them; this angle shows grip, mist and kit together.
    shoulder_view = ((-1.55, 2.45, 1.55), (-0.55, 1.4, 0.88), 36)
    render(scene, 'preview_hands_rest', *shoulder_view)
    # Strike: right stick on the snare, left on the hi-hat, by Blender's IK.
    # Left in the .blend: move the ik_target empties and the arms follow.
    for layout in layouts:
        part = 'snare_skin' if layout['name'] == 'right' else 'hihat_top'
        reach_with_ik(rig, layout, strikes[part][0] + strikes[part][1] * BEAD_RADIUS)
    render(scene, 'preview_hands_strike', *shoulder_view)
    BLEND_PATH.parent.mkdir(parents=True, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH), compress=True)
    print(f'  saved {BLEND_PATH}')


main()
