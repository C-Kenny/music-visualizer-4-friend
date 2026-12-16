# Ghost Band characters: rig file format

A **character** is something that plays the kit: today a pair of ghost hands with
drumsticks, later maybe a skeleton, a robot or a ghost singer. Every character uses this
one format, so the scene code never changes per character: drop in new files, done.

Made by `tools/ghost_hands.py` (Blender 5.3, headless). Never edit the outputs by hand;
change the script and run it again:

```bash
blender --background --factory-startup --python-exit-code 1 --python tools/ghost_band.py   # kit first (strike points)
blender --background --factory-startup --python-exit-code 1 --python tools/ghost_hands.py
python3 tools/ghost_band_check.py    # kit, exit 0 = PASS
python3 tools/ghost_hands_check.py   # character, exit 0 = PASS (any rig JSON as argument)
```

Two runs write byte-identical data files (the preview PNGs match pixel for pixel; only
their embedded metadata differs). A run takes about 7 seconds.

| Output | What |
|--------|------|
| `Music_Visualizer_CK/data/ghostband/hands/ghost_hands.json` | the rig: bones, sockets, limbs, ready-made poses |
| `.../hands/ghost_hands_skin.obj` | both forearms and hands (ghost skin, translucent), 4200 triangles |
| `.../hands/ghost_hands_sticks.obj` | both drumsticks (glowing), 400 triangles |
| `tools/ghost_band_out/ghost_hands.blend` | open in Blender: the armature, weights and IK targets |
| `documentation/blender/ghost_band/preview_hands_rest.png`, `preview_hands_strike.png` | renders |

## The idea in plain words

- **Armature / skeleton.** A few straight **bones** joined end to end. Each bone has a
  **head** (where it turns, like a joint) and a **tail** (where the next bone starts).
  Ghost hands per arm: `upper` (shoulder to elbow) -> `forearm` (elbow to wrist) -> `hand`
  (wrist to the middle of the fist) -> `stick` (fist to the tip bead).
- **Weights.** Each skin point says which bones it follows and how much: a point on the
  knuckles follows `hand` 100%, a point on the wrist follows `forearm` 60% and `hand` 40%,
  so the wrist bends smoothly instead of tearing. At most **2 bones per point**, and the
  two weights always add up to 1.
- **Skinning.** Each frame the sketch moves every bone, then moves every skin point by
  its bones, mixed by its weights. It happens in the vertex shader, so it costs almost
  nothing on the CPU.
- **Sockets.** Named spots fixed to a bone, like `stick_tip_r`: "where is the right stick's
  tip right now?" The scene aims sockets at strike points; it never needs to know what
  the mesh looks like.
- **Rest pose.** The pose the files are stored in: here the "ready" pose, both stick tips
  about 12 cm above their home drum.

## Axes and units

Same as the kit (`mesh_format.md`): metres, **+Y up**, **+Z toward the audience**, **+X the
audience's right**, floor top at y = 0. Everything is in **stage coordinates** (the hands are
stored where they hover over the kit, not around the origin). Draw under the same
`scale(1, -1, 1)` stage root as the kit and use all numbers as they are.

## Mesh files

Kit OBJ lines plus two new per-vertex lines:

```
v  x y z r g b        rest pose position, then colour (sRGB 0..1)
vn nx ny nz           one per v, same order
vb b0 b1 w0 w1        one per v: two bone indices (0-based into bones[]) and their weights
va a                  one per v: opacity 0..1 (0 = invisible, the mist at the elbow)
f  a//a b//b c//c     triangles, 1-based, counter-clockwise seen from outside
```

- `w0 + w1 = 1` exactly as written (3 decimals), `w0 >= w1`. A point on one bone only:
  `vb 6 6 1.000 0.000`. Weights only use bones with `deforms: true`.
- The 4 per-vertex line types come in blocks (`v`... then `vn`... then `vb`... then `va`...),
  each block in the same vertex order. Read them into 4 lists; vertex i = entry i of each.
- Colour for the ghost skin = ghost tint darkened in creases (baked ambient occlusion), so
  fingers read even when the skin glows. Sticks: flat glow hue, tip bead whiter.
- Every mesh is closed with outward normals (checked). A triangle never mixes two limbs.

## Rig file (`<name>.json`)

```
{ format: "ghostband-character", version: 1, name, units: "m", up: "+Y", audience: "+Z",
  kit: "../meshes/ghostband.json",          the kit whose strike points this was posed for
  max_bones_per_vertex: 2, triangles,
  meshes: [ {file, blend, triangles, vertices} ],
  bones:  [ {name, parent, head, tail, length, deforms} ],
  sockets: { <name>: {bone, position, offset, contact_radius?} },
  limbs:  [ {name, bones, anchor?, tip_socket, home, targets, bend, root_travel, reach} ],
  poses:  { "<limb>/<target>": {bones: {<bone name>: {head, rotation}}, tip} } }
```

| Field | Meaning |
|-------|---------|
| `meshes[].blend` | `translucent` (ghost skin: see-through, denser at the outline), `emissive` (self-lit glow), `opaque` (normal) |
| `bones[]` | parents listed before children; `parent` = index or -1. `head`, `tail` in stage coordinates, rest pose. A child's head = its parent's tail. Read indices from the file, never hard-code them |
| `bones[].deforms` | false = moves other bones but no skin (the invisible `upper` arm lost in the mist) |
| `sockets.<name>` | `bone` index, `position` at rest (stage), `offset` = position - bone head. `contact_radius`: the stick bead's radius; on impact bead centre = `strike.point + strike.normal * contact_radius` |
| `limbs[].bones` | the IK chain: `[0]` root (head = elbow, may float), `[1]` joint (head = wrist), more bones ride rigidly on the last one |
| `limbs[].anchor` | optional non-deforming bone above the root (head = shoulder). Use it to swing the elbow round a shoulder, or ignore it and float the elbow |
| `limbs[].tip_socket` | the socket the IK aims at the strike point |
| `limbs[].targets` | kit part names this limb can hit, in order of preference |
| `limbs[].home` | part the hand hovers over when idle (rest pose) |
| `limbs[].bend` | stage direction the wrist joint bends toward |
| `limbs[].root_travel` | metres the root (anchor, or elbow) may move from rest to reach far targets |
| `limbs[].reach` | sum of the chain's bone lengths (root head to tip socket, straight) |
| `poses` | solved by Blender's IK, ready to blend toward: `<limb>/<part>` = bead touching that part's strike point, `<limb>/lift` = backswing high above home. Per bone: posed `head` and `rotation` [w, x, y, z]; `tip` = posed tip socket |

### Bone frames and the skinning formula

**Bone frames at rest are not rotated**: a bone's rest frame has the stage axes, origin at
its head. So the skinning matrix of a bone is just

```
M = translate(head_now) * R * translate(-head_rest)       R = the bone's world rotation from rest
p_now = w0 * M[b0] * p_rest + w1 * M[b1] * p_rest
n_now = normalize(w0 * R[b0] * n + w1 * R[b1] * n)
```

A pose in `poses` gives exactly `head_now` and `R` (as a quaternion) per bone of one limb;
bones not listed stay at rest (`R` = identity, `head_now` = `head_rest`). To blend from rest
toward a pose: slerp each bone's rotation from identity, then rebuild heads down the chain:
`head_child = head_parent_now + R_parent * (head_child_rest - head_parent_rest)`.
`tools/ghost_hands_check.py` runs this formula on the stick mesh and proves the bead lands
on the drum in every strike pose.

## Strike points (in the kit manifest)

`ghostband.json` parts that a stick can hit carry an extra field (added in the character
update, older readers ignore it):

```
strike: { point, normal,                 stage coordinates, part at rest
          point_local, normal_local }    the part's own frame, before rest_rotation
```

Parts: `snare_skin` (centre), `hihat_top` (out on the bow, side nearest the drummer, open
position), `crash` (same, near edge). The kick skin is played by the pedal, so it has none.
Use the `_local` pair when the part is moving: put it through the same
`translate(pivot); rotate(rest); <motion>` as the mesh. Both are found by shooting a ray
onto the real mesh, and `tools/ghost_band_check.py` checks they sit on the surface.

## Ghost hands: what is in this character

| Limb | Home | Targets (preference order) | Notes |
|------|------|-----------------------------|-------|
| left (drummer's left, +X) | hihat_top | hihat_top, snare_skin | open-handed: no crossed arms |
| right (drummer's right, -X) | snare_skin | snare_skin, crash, hihat_top | crash needs about 0.1 m of shoulder float |

- Sizes: forearm 0.26 m, hand 0.09 m, 16 inch stick held 0.10 m from its butt, bead radius
  5.5 mm. Skin fades from opacity 0 at the elbow to 1 at 55% of the forearm.
- Weights: Blender's automatic weights (bone heat), then the 2 strongest kept and scaled to
  sum 1. About 470 of 2100 skin points mix forearm and hand (the wrist); the rest follow one bone.
- Sticks: separate mesh, each point 100% on its `stick` bone (rigid).
- The `.blend` opens in the strike pose: move the `ik_target_l` / `ik_target_r` empties and
  the arms follow (Blender's IK); toggle the armature's Rest Position to see the files' pose.

## Adding another character

1. Copy `tools/ghost_hands.py` to `tools/ghost_<name>.py`; change the build and bone layout.
2. Keep: stage coordinates, unrotated rest bone frames, max 2 bones per point, a `tip_socket`
   per limb, targets that exist in the kit manifest.
3. `python3 tools/ghost_hands_check.py Music_Visualizer_CK/data/ghostband/<name>/<name>.json`
   must PASS. Budget: 6000 triangles per character, 2500 per limb.
