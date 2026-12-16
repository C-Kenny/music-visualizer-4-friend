# Blender pipeline: making 3D assets for the visualizer

This guide has two halves:

1. **Learn** - plain-words explanations of the 3D words you will meet, a
   glossary, and phrases for asking an agent for what you want. Written for
   someone who has never opened Blender.
2. **Best practices** - the rules agents follow when they make Blender assets
   for this repo, plus a checklist.

How sure each statement is: **[verified]** means it was checked against code or
files in this repo (or by running Blender) on 2026-12-16. **[estimate]** means
a reasoned guess that still needs measuring. **[unverified]** means someone
reported it and nobody has checked it yet.

---

## Part 1 - Learn

### The big picture in one paragraph

Blender is a free 3D program. We use it as a **factory**, not as the show
itself: a Python script tells Blender to build a shape, Blender saves the shape
to a plain text file (`.obj`), and the visualizer (Processing, Java) loads that
file at startup and draws it on the graphics card every frame, moving and
lighting it to the music. Blender never runs during a show.

```
tools/heart_crown.py  --(blender --background)-->  data/models/heart_crown.obj  --(loaded in warmUp)-->  AstraScene
   recipe (source)                                   the built shape (output)                           the live show
```

### Words, each with a tiny example

**Mesh.** A 3D shape made of flat pieces, like a paper model. A cube mesh is
6 square pieces glued at the edges. Everything we draw in 3D is a mesh.

**Vertex** (plural vertices). A corner point, three numbers: x, y, z. A cube
has 8. In an OBJ file a vertex is one line: `v 1.0 2.0 0.5`.

**Face / triangle.** A flat piece between vertices. Blender lets faces have 4
or more corners ("quads", "n-gons"), but the graphics card only draws
**triangles**, so we always export triangles. A cube = 6 squares = 12
triangles. In an OBJ file: `f 1 2 3` means "a triangle between vertex 1, 2
and 3" (counting starts at 1, not 0).

**Normal.** An arrow sticking straight out of a surface, saying which way it
faces. Lighting needs it: a face pointing at the light is bright, one pointing
away is dark. **Winding** is the order the corners are listed in (clockwise or
anticlockwise seen from outside); it decides which side counts as "outside".
Get it wrong and a shape looks inside-out. `tools/heart_crown.py` checks this
by asserting the solid has positive volume [verified].

**Flat vs smooth shading.** Flat: one normal per triangle, so every facet has
its own brightness (a cut diamond). Smooth: normals blended across corners, so
it looks rounded (a pebble). The Astra heart is deliberately flat: its loader
computes one normal per triangle (`AstraScene.loadCrown`) [verified].

**Origin / pivot.** The point an object turns around and scales from. A door
must pivot on its hinge, not its middle. In a file, the pivot is simply the
point `0, 0, 0`, so the mesh must be built (or moved) so the hinge sits at 0.

**Transforms.** Move (translate), turn (rotate), size (scale). In Blender
they are stored on the object, separately from the mesh. "Apply transforms"
bakes them into the vertex numbers, so the file contains what you see.
Forgetting this is the classic "my model exported tiny / sideways" bug.

**Z-up vs Y-up.** Programs disagree on which axis points up.
- Blender: **Z is up**.
- OBJ files (by convention), Processing's 3D maths: **Y is up/down**.
- Processing's screen: **Y points down** (0 is the top of the window).

So a model goes Blender Z-up, is exported Y-up, and is then flipped once more
in the scene. Example from the repo: AstraScene draws the heart with
`pg.scale(size, -size, size)`, the minus sign turning Y-up into Processing's
Y-down [verified, AstraScene.pde line 130]. Blender's OBJ exporter does the
Z-to-Y swap for you with `up_axis='Y', forward_axis='NEGATIVE_Z'`: a cube
placed 1 unit above the floor in Blender came out at y = 0..2 in the file
[verified by running Blender 5.3.1 headless].

**Units.** Blender says "metres" but a file just has numbers. We pick a
convention per asset (see Part 2) and write it down, so a drum is not the size
of a planet.

**UVs (and why we avoid them).** UVs are instructions for wrapping a flat
picture (a texture) around a 3D shape, like the pattern pieces of a sewn toy.
They take skill to lay out, the pictures need licences, files and memory, and
picture lookups cost the graphics card time on every pixel. Our look is
neon, glass, metal and glow, which shaders calculate from the normal and
position alone. So: **no UVs, no image textures** unless there is a real reason.
None of the current OBJ files contain UVs (`vt` lines) [verified].

**Material vs shader.** A *material* is Blender's description of a surface
(colour, shiny, rough, glass). A *shader* is a small program that runs on the
graphics card and decides each pixel's colour. Blender materials do **not**
come across into Processing. We write the look ourselves as GLSL shaders, for
example `data/meridian/metal.frag` (silver to gold metal, sand, glass, all in
one shader picked by a `part` number) [verified]. So in Blender, materials are
only for previews.

**Vertex colour.** A colour stored on each vertex instead of in a picture. It
is the cheap way to give a shape painted detail (dark body, bright rim) with
no UVs. Blender's OBJ exporter writes it as `v x y z r g b` [verified].

**Baking.** Doing expensive work once, ahead of time, and saving the result.
"Bake lighting into vertex colour" means: let Blender work out soft shadows and
ambient darkness in corners (slow, maybe minutes), store the result as vertex
colours, and at show time the shader just reads them (free). The look of a
proper render at the cost of a cartoon.

**Shape keys.** Saved alternative positions of the same vertices: "mouth
closed" and "mouth open", blended between 0 and 1. Great for squash, breathe,
bulge. To use one live we export each key's positions as extra per-vertex data
and blend in the vertex shader with a music value.

**Geometry Nodes.** Blender's visual programming for shapes: "scatter 500
spines over this sphere, each pointing outwards, random length". Powerful and
repeatable. For our pipeline the node setup must still be built or driven by a
script so it can be re-run.

**Cell Fracture.** A Blender add-on that cracks a mesh into chunks, like
smashed glass. Each chunk can then fly apart in the shader on a beat. Astra
does a similar trick per triangle, storing each triangle's centre and a random
number so its vertex shader can tumble facets apart (`facet` and `corner`
attributes in `AstraScene.loadCrown` and `shaders/astra_gem.vert`) [verified].

**Impostor.** A flat picture standing in for a 3D object, usually far away. A
forest in the distance as one painted card instead of 10,000 trees.

**Polycount.** How many triangles. More = more detail = more work for the
graphics card. Count what is *drawn per frame*, not what is in the file: a
mesh drawn twice costs double. Meridian draws its crown twice (top and
mirrored bottom) [verified].

**Draw call.** One "please draw this" message from Java to the graphics card.
Each has a fixed overhead, so 1 mesh of 10,000 triangles is much cheaper than
1,000 meshes of 10 triangles. That is why static scenery should be merged into
one mesh.

**Fill rate / overdraw.** The graphics card colours every pixel of every
triangle it draws. Overdraw = painting the same pixel several times (layers of
see-through glass, smoke, big glows). On a laptop's built-in graphics chip
this, not triangle count, is usually what runs out first [estimate]. A huge
transparent shape covering the screen can cost more than a 50,000-triangle
model.

**MSAA.** Anti-aliasing: smoothing jagged edges by sampling each pixel several
times. The main scene buffer uses 4 samples (2 in low-power mode)
(`sceneBuffer.smooth(config.LOW_POWER_MODE ? 2 : 4)`) [verified]. It multiplies
fill cost, which is another reason to keep overdraw low. Thin, high-contrast
edges (wire, facets) show jaggies most.

### Glossary (one line each)

| Word | Means |
|---|---|
| Bake | Pre-compute something slow and store the result |
| Bevel / chamfer | Slightly cut-off edge that catches a highlight |
| Draw call | One draw request from Java to the graphics card |
| Fill rate | How many pixels per second the graphics card can colour |
| Flat shading | One normal per triangle, faceted look |
| Fragment shader | Shader program that colours each pixel (`.frag`) |
| GLSL | The language shaders are written in |
| Headless | Running a program with no window (`blender --background`) |
| iGPU | Graphics chip built into the laptop's processor; the venue laptop has one |
| Impostor | Flat picture standing in for a 3D object |
| Manifold / watertight | Closed surface with no holes or stray edges |
| Mesh | Shape made of triangles |
| MSAA | Edge smoothing that samples each pixel several times |
| Normal | Arrow saying which way a surface faces |
| OBJ | Plain text 3D file format: `v` lines are points, `f` lines are triangles |
| Origin / pivot | Point an object rotates and scales around |
| Overdraw | Same pixel painted several times in one frame |
| PShape | Processing's object holding a loaded mesh on the graphics card |
| Polycount | Number of triangles |
| Shape key | Saved alternative vertex positions to blend between |
| Uniform | A value Java hands to a shader each frame (for example bass level) |
| UV | Coordinates for wrapping a picture onto a mesh (we avoid them) |
| Vertex | Corner point (x, y, z) |
| Vertex colour | Colour stored per vertex |
| Vertex shader | Shader program that moves each vertex (`.vert`) |
| Winding | Corner order of a triangle; decides which side is outside |
| Z-up / Y-up | Which axis means "up" (Blender Z, OBJ and Processing Y) |

### What to ask an agent for (phrasing examples)

Good requests say **what it is, how it moves, what is music-driven, how big
the budget is**, and ask for the recipe script.

- "Make a Blender script in `tools/` that builds a kick drum: shell, skin,
  hoop. Skin is a separate part with its pivot at the centre so the shader can
  bulge it on kicks. Under 3,000 triangles total. Commit the script and the OBJ
  together."
- "Bake ambient occlusion into vertex colours for the stage mesh so corners
  look dark without real-time shadows."
- "Give me a 2-second pre-baked animation of the petals opening, exported as
  two shape keys (closed, open), and let the bass decide how far it opens."
- "The far background should be impostors: render the mountains once to a
  picture and draw them as one flat card."
- "Show me a headless preview render from the audience camera, no song name
  visible, so I can judge the look before it goes into the scene."
- "How many triangles does this scene draw per frame, and how many draw
  calls? Is that inside the laptop budget in `blender_pipeline.md`?"
- "Explain in plain words why you chose flat shading here."

Things to avoid asking for: "make it photoreal", "use this model I found
online" (licence, see below), "render the whole song as a video".

---

## Part 2 - Best practices (for agents)

### 1. Every asset ships with its source

An OBJ without its recipe cannot be fixed, resized or re-tuned. Rules:

- Each generated file has a generator script committed in the same change.
  Existing pattern: `tools/heart_crown.py` writes
  `Music_Visualizer_CK/data/models/heart_crown.obj` [verified].
- The OBJ (or a comment at the top of the script) names the command that
  rebuilds it.
- Generators are deterministic: same script, same file, byte for byte (fixed
  random seeds, sorted output). `heart_crown.py` sorts its triangles because
  BMesh face order is not guaranteed [verified, comment in the script].
- No hand-edited `.blend` file as the only source. A `.blend` may be kept as a
  preview aid, but the script is the truth.

**Known gap: Meridian has no script, only a `.blend` outside the repo.** The
five meshes in `Music_Visualizer_CK/data/meridian/` (Crown, Crystal, Pillars,
Sand, Studs) were exported by Blender 5.3.1 (header line `# Blender 5.3.1`)
and added in commit c8120cf, which contains no generator for them [verified].
The repo, all git history (`git log --all -- tools/` shows only
`heart_crown.py`), `.worktrees/*` and `~/.codex/worktrees/*` hold no script
or `.blend` for them. A filesystem search did find
`~/.codex/visualizations/2026/12/15/01a27724-7568-78a2-8d57-ac8c04853519/studio/meridian/Hourglass.blend`
(the "meridian" agent's private studio). Opened read-only in Blender, it holds
objects Crown, Crown.001, Crystal, Pillars, Sand, Studs, Studs.001 and no
embedded script; their face counts doubled match the shipped OBJ triangle
counts (Crown 1,632 quads = 3,264 triangles) [verified]. So that `.blend` is
very likely the hand-made source, but it is outside the repo, not a
reproducible script, and could be lost. The same folder's `escapement.py`
builds the later "Meridian 2.0" gears (Escapement, Astrolabe, Needle), not
these five meshes [verified by reading it]. Recommended: copy
`Hourglass.blend` into the repo (or rewrite it as a script) before relying on
it; until then treat the OBJ files as frozen.

### 2. Headless, reproducible scripts

Pattern (from `tools/heart_crown.py`) [verified]:

```bash
blender --background --factory-startup --python-exit-code 1 --python tools/<asset>.py
```

- `--background`: no window (safe while the user is on the main monitor).
- `--factory-startup`: ignore the user's Blender settings and add-ons, so it
  runs the same on every machine. Note that the default cube is still in the
  scene; delete it or export only your own objects.
- `--python-exit-code 1`: a Python error fails the command (otherwise Blender
  exits 0 even when the script crashed).
- Build geometry with `bmesh` or `bpy`, then **assert** quality before writing:
  manifold edges, no zero-area triangles, positive volume (outward normals).
  `heart_crown.py` does all three [verified].
- Print a one-line summary: path, vertex count, triangle count.
- Write paths relative to the script (`Path(__file__).resolve().parents[1]`),
  never absolute home paths.
- Blender on the dev box: 5.3.1 at `~/.local/bin/blender` [verified]. Write
  the Blender version that was used in the script's docstring.

### 3. Axes and units

- Build in Blender's Z-up. Export **Y-up, forward -Z** (exporter
  `up_axis='Y', forward_axis='NEGATIVE_Z'`) [verified: produces Y-up].
- In the scene, flip Y once to Processing's Y-down, for example
  `pg.scale(s, -s, s)` (Astra) [verified]. A negative scale also reverses
  triangle winding; that only matters if a shader or culling relies on
  winding, so test it.
- Units: decide per asset and write it in the script. Existing examples:
  the heart is normalised to half-width 1 [verified, `scale = 1 / max x`];
  Meridian's sand is a unit cylinder (y 0..1) deformed in the vertex shader
  [verified, comment in MeridianScene.pde and `metal.vert`]. For stage-like
  scenes, metres with the floor at y = 0 (Ghost Band contract below).
- Moving parts: pivot at `0,0,0` in the file, stage position given
  separately (a manifest or a constant in the scene).

### 4. Export settings

Two proven routes:

**A. Write the OBJ yourself** (heart_crown.py style): `v` and `f` lines only,
fixed decimal places, sorted. Smallest, fully deterministic, no surprises.
Best when the scene computes its own normals.

**B. Blender's OBJ exporter** (Meridian style). Options that worked in Blender
5.3.1 [verified by running them]:

```python
bpy.ops.wm.obj_export(
    filepath=str(out),
    export_selected_objects=True,     # not the default cube
    apply_modifiers=True,
    export_triangulated_mesh=True,    # triangles only
    export_normals=True,              # vn lines
    export_uv=False,                  # no UVs (see Learn)
    export_materials=False,           # no .mtl file, the look is our shader
    export_colors=True,               # only if vertex colours are used
    forward_axis='NEGATIVE_Z', up_axis='Y')
```

Gotchas found while checking:

- **Vertex colours are written in sRGB.** Setting a colour attribute's
  `.color` to 0.5 (linear) wrote 0.7372 to the file; use `.color_srgb` to set
  the value you want to see, or convert in the shader [verified, Blender
  5.3.1, BYTE_COLOR and FLOAT_COLOR both].
- **Processing's `loadShape()` drops vertex colours.** In Processing 4.5.2,
  `PShapeOBJ.parseOBJ` reads each `v` line into a 3-number `PVector`, so the
  `r g b` fields have nowhere to go; colour comes only from `.mtl` materials
  [verified from the class signature in the 4.5.2 core jar; not run]. If you
  need vertex colours, parse the OBJ yourself like `AstraScene.loadCrown`
  does with `loadStrings()`.
- Every current OBJ is triangles only, no UVs, no materials [verified].
- Meridian's exports include `s 1` (smooth groups) and shared normals;
  `loadShape()` uses the `vn` normals as written [verified that they are in
  the files; how Processing uses `s` lines is unverified].

### 5. File layout

| What | Where |
|---|---|
| Generator scripts | `tools/<asset>.py` (existing: `tools/heart_crown.py`) |
| Single meshes shared by scenes | `Music_Visualizer_CK/data/models/<asset>.obj` |
| A scene's own meshes and shaders | `Music_Visualizer_CK/data/<scene>/` (existing: `data/meridian/`) |
| Preview renders | not in git; `.docker-out/` or the scratchpad. Never a song name in a picture |
| Notes for humans | this file |

Keep file names unique and lower-case where you can; Processing loads data
paths relative to `data/` (`loadShape("meridian/Crown.obj")`) [verified].

**Gotcha: `tools/` is git-ignored.** `.gitignore` line 77 ignores the whole
`tools/` folder (it was meant for the local async-profiler install).
`tools/heart_crown.py` is tracked only because it was force-added; any new
script there is silently skipped by a normal `git add` [verified with
`git check-ignore -v`]. Until the rule is narrowed (for example to
`tools/async-profiler-*`), add generator scripts with `git add -f` and check
`git status --ignored` before committing.

Blender also writes a backup next to every saved `.blend` (`name.blend1`).
Never commit those; a `.blend` itself is optional (the script is the source).

### 6. Triangle and draw-call budgets (venue laptop, 144 Hz)

**All numbers here are estimates until measured on the real venue laptop.**
Every frame time recorded so far comes from the dev desktop (AMD RX 6700 XT),
which is many times faster than a business laptop's integrated graphics;
`documentation/performance_profiling.md` notes that GPU hotspots do not
translate from the dev box to the ThinkPad [verified, that doc]. At 144 Hz a
frame has 6.9 ms in total, shared with audio, HUD and compositing.

| Item | Suggested limit [estimate] |
|---|---|
| Triangles drawn per frame, whole scene | aim under 50,000; treat 150,000 as a ceiling |
| One hero mesh | 2,000 - 20,000 |
| A small moving part (drum skin, mic head) | under 1,000 |
| Draw calls (each `shape()` / `beginShape` batch) | aim under 50 |
| Full-screen transparent layers | 2 or fewer |

Reference points from the repo [verified counts, from the files]:

| Asset | Triangles in file | Drawn per frame |
|---|---|---|
| Astra heart (`heart_crown.obj`) | 1,836 | 1,836 |
| Meridian Crown / Studs | 3,264 / 3,840 | drawn twice each (top and mirror) |
| Meridian Pillars | 5,376 | once |
| Meridian Crystal (glass) | 31,872 | once, transparent |
| Meridian Sand | 18,432 | up to twice |
| Meridian total | | about 88,000 worst case |

Meridian passed the 60 vs 144 Hz comparison on the dev desktop (hub post by
astra: 1.6 % difference) [reported, not re-run]. Whether ~88,000 triangles
plus a full-screen glass shape holds 144 Hz on integrated graphics is
**unknown**. Reef studies exported much lighter live meshes (618 and 594
triangles, hub posts by reef-canada and reef-nz) [reported].

To measure: `scripts/docker.sh speed <SceneName>` (60 vs 144 Hz behaviour
check, headless) and, on the real laptop, `MESA_HUD=fps,frametime,GPU-load`
as described in `performance_profiling.md` [verified, those docs].

### 7. Load in `warmUp`, never mid-show

Loading and uploading a mesh takes time; doing it on the first live frame of
a scene causes a visible hitch. Override `needsWarmUp()` to return true and
load in `warmUp(pg)`, which runs behind the startup loading screen
[verified, `IScene.pde` defaults and both MeridianScene and AstraScene]. Load
once (`if (mesh == null) ...`), keep the `PShape`, never reload per frame.

### 8. Motion on the graphics card, not in Java loops

A loaded `PShape` lives on the graphics card. Moving it with a transform
(`rotateY`, `translate`) or bending it in a vertex shader with a few
uniforms costs almost nothing per frame. Rebuilding thousands of vertices in a
Java `for` loop every frame is slow and makes garbage-collector stutter.

Patterns in the repo [verified]:
- Meridian's sand is one unit cylinder; `metal.vert` reshapes it to any fill
  level from three uniforms (`startY`, `endY`, `peak`).
- Astra bakes each triangle's centre and a random seed into vertex attributes
  once at load, then `astra_gem.vert` flies the facets apart from one
  `u_pose` uniform.
- Pass music values (bass, kick pulse) as uniforms with `shader.set(...)`;
  let the shader do the per-vertex maths.
- All motion by elapsed time (`frameClock.frameSeconds`, `ease()`), and
  `rendersEveryFrame()` returns true; see `frame_rate_independence.md`.

### 9. P3D line and stroke cost

In P3D a `strokeWeight` above 1 is built as triangles in model space, so a
`scale()` on the matrix scales the line width too: a 1-pixel line under
`scale(367)` becomes a huge bar. Fix: put the scale into the vertex numbers
and keep the matrix to translate and rotate; `HyperspaceBloomScene` does this
with its pre-scaled `sx/sy/sz` arrays [verified, comment at line 228].
Meridian works around it the other way, with a tiny `strokeWeight(.014f)`
inside its scaled space [verified]. Also batch many points or lines into one
`beginShape(POINTS)` / `beginShape(LINES)`, never hundreds of separate
`point()` / `line()` calls (each is its own draw). Prefer modelling edges as
thin geometry or doing them in a shader (Astra's `corner` attribute draws
edge glints without any lines) [verified].

### 10. Licensing

- Only original work (made by our scripts) or assets with a licence that
  allows redistribution in a free download, with attribution recorded in
  `Music_Visualizer_CK/libraries/THIRD_PARTY_LICENSES.md` or next to the
  asset.
- No models, textures or HDRIs downloaded from the internet without a clear
  licence. "Free to download" is not "free to redistribute".
- **Skyboxes never ship**, because their copyright is unclear: the app uses
  generated skyboxes plus venue-supplied packs (`documentation/skybox_assets.md`)
  [verified, that doc]. Do not bake a downloaded sky or HDRI into a mesh's
  vertex colours or an impostor either: that is still shipping the picture.
- No song names or artists in asset names, renders or logs.

### 11. Checklist before an asset is "done"

- [ ] Generator script in `tools/`, rebuild command at its top, Blender version noted
- [ ] Script runs headless with `--factory-startup --python-exit-code 1`
- [ ] Re-running it gives an identical file
- [ ] Asserts: manifold (if a closed solid), no zero-area triangles, outward normals
- [ ] Output re-imported (Blender importer or a checker script like `tools/ghost_band_check.py`) and found where it should be
- [ ] If light is baked: long edges split first, buried corners refilled
- [ ] Triangles only, no UVs, no `.mtl` unless intended
- [ ] Axis convention and units written down; pivot of each moving part at 0,0,0
- [ ] Y flip in the scene checked (model not upside down or mirrored)
- [ ] Triangles drawn per frame and draw calls counted, compared to section 6
- [ ] Loaded in `warmUp()`, once
- [ ] Motion in transforms or shaders, timed by elapsed time
- [ ] Original or properly licensed; no skybox or HDRI content baked in
- [ ] Headless checks for the scene pass (`check_reserved_names.py`, docker compile, smoke, speed, lint)
- [ ] Visual check by the user with `./run.sh`, only when the user says so

---

## Pre-rendering: what makes sense

The visualizer reacts live to music it has never heard. Anything pre-made has
to leave room for that.

| Idea | Verdict | Why |
|---|---|---|
| Render the whole show as a video | **No** | It cannot react to the music, to the controller, or to a song change. Large files, and it is no longer a visualizer. |
| Bake lighting into vertex colours | **Yes** | Soft shadows and dark corners at zero cost per frame; the live shader adds music-driven glow on top. |
| Bake motion | **Yes** | Pre-render *the motion*, let *the music choose the timing*. Store poses (shape keys, keyframed hinges, a fracture's chunk paths) and let a beat or the bass pick how far along the pose is. The lotus study (36 keyframed hinges, hub post by lotus) is this kind of asset [reported]. |
| Impostors | **Background only** | A far mountain range or crowd as a flat card saves thousands of triangles. Up close the flatness shows, so keep hero objects as real meshes. |

---

## Case study: Ghost Band (2026-12-16)

Two agents are building a "ghost band" scene today: **ghost-blender** (T2)
makes the meshes with a Blender script, **ghost-scene** (T3) writes the
Processing scene and shaders. This section is updated as they report.

**The contract** (proposed by ghost-scene, 2026-12-16) [reported]:

1. OBJ, triangles only, normals and vertex colours (`v x y z r g b`). The
   scene parses OBJ itself because `loadShape()` drops vertex colours
   (confirmed above), so no `.mtl`.
2. Metres, Y-up export (forward -Z), stage floor y = 0, stage centre at
   x = 0, z = 0, audience looking from +Z toward -Z.
3. One OBJ per **moving** part with its vertices relative to its pivot (pivot
   = 0,0,0 in the file). Everything that never moves merged into one
   `static.obj` in stage coordinates, to save draw calls.
4. A manifest `data/ghostband/meshes/ghostband.json` lists each part's file,
   pivot, and extras (drum skin radius, beater hinge axis, speaker positions
   as instances).
5. Drum skins are flat discs with several rings of vertices, so the vertex
   shader can bulge them by distance from the centre; speaker cones are
   dishes pushed along +Z.
6. Budget under about 30,000 triangles in total. Dark bodies (brightness 0.05
   to 0.25) with brighter rims where the shader's neon tint should catch.
7. Missing part = placeholder drawn, so meshes can arrive one at a time.
8. Layout off-centre: kit left of centre, speakers far right, mic front-left
   (follows the "break the centre-subject composition" direction for new
   scenes).

Why it is a good contract, in plain words: the pivot rule lets the scene
swing a beater or shake a cymbal with one rotation; the static merge keeps
draw calls low; the disc rings give the shader vertices to bend (a skin with
only a centre and an edge cannot bulge); and agreeing axes and units first
avoids the "tiny, sideways, upside-down" first import.

**What ghost-blender built** (`tools/ghost_band.py` with
`ghost_band_shapes.py`; checker `tools/ghost_band_check.py`) [verified by
reading the scripts and running the checker, 2026-12-16]:

- One headless command rebuilds everything: the OBJ files and manifest in
  `Music_Visualizer_CK/data/ghostband/meshes/`, an explorable
  `tools/ghost_band_out/ghost_band.blend`, and preview renders in
  `documentation/blender/ghost_band/`. The docstring says "never hand-edit the
  outputs".
- **Baked light.** Cycles renders soft light (256 samples) into a colour per
  triangle corner (`bake(type='DIFFUSE', target='VERTEX_COLORS')`), multiplied
  by the base colour. Corners buried inside another piece (baked light below
  2 %) are filled in, so they do not show as black specks.
- **Its own OBJ writer**, like heart_crown: `v x y z r g b` with colours
  converted to sRGB (see the sRGB gotcha above), one `vn` per `v`, sorted
  vertices and triangles so the same model always writes the same bytes.
- **Z-up to Y-up as a rotation, not a mirror**: `(x, y, z) -> (x, z, -y)`.
  A rotation keeps triangle winding and rotation directions the same; a mirror
  (swapping two axes) would turn every shape inside out.
- **Manifest** `ghostband.json` records units (`m`), up (`+Y`), audience
  (`+Z`), the generator, and per part: file, triangle count, bounds, pivot,
  and motion type (static, bulge with axis and maximum, swing...).
- **Checker without Blender**: `python3 tools/ghost_band_check.py` re-reads
  the files the way the sketch does and tests unit normals, outward winding,
  closed pieces, Y-up placement, pivots and the budget. Result on 2026-12-16:
  `drawn per frame: 12728 triangles (budget 30000)`, `PASS`.

**How ghost-scene uses it** (`GhostBandScene.pde`, `GhostBandRig.pde`,
`data/ghostband/shaders/stage.vert`) [notes from ghost-scene; the code parts
marked verified were read on 2026-12-16]:

- Reads the OBJ text itself (`GhostBandRig.appendObj`, `loadStrings`), because
  `loadShape()` drops vertex colours [verified]. Once, at warm-up.
- Copies every part into **one** `PShape` (about 10,000 triangles), so the
  whole stage is about 3 draw calls: haze backdrop, stage, light beams
  [reported].
- Each vertex also stores its part number and its pivot as vertex attributes
  (`attrib("pivot", ...)`, `attrib("rig", ...)`) [verified]. To turn a part,
  the vertex shader moves it so the pivot is at zero, rotates, and moves it
  back. A wrong origin in Blender means the cymbal spins around the wrong
  point.
- The manifest's `rest_rotation` (cymbal tilt, beater lean) is baked into the
  vertices on load, so the shader only adds the music's motion [verified,
  comment in GhostBandRig.pde].
- Drum skins get a bulge weight per vertex, `1 - (distance / radius)^2`: 1 in
  the middle, 0 at the rim [verified, GhostBandRig.pde line 110]. The shader
  pushes each vertex by weight times the kick amount, so the skin domes. This
  is why the skin needs inner rings of vertices.
- Per frame Java sends about 40 numbers (per part a swing axis and angle, a
  push, a glow, plus 4 neon colours). Thousands of vertices move, but the CPU
  only runs about 10 small spring calculations and allocates nothing
  [reported].
- The files stay exactly as Blender exported them (Y-up); the whole stage is
  drawn under one `scale(1, -1, 1)` for Processing's Y-down [verified].
- The baked light in the vertex colours does the shaping for free; the shader
  only adds a cheap neon rim (surfaces seen edge-on glow) and fog. The neon
  strips are their own file marked `"emissive": true` in the manifest, so a
  pale drum head cannot glow by accident [verified: one emissive part, and
  the flag is carried per vertex in GhostBandRig.pde].
- Hits move parts through a damped spring advanced with its exact formula
  (`GhostSpring`, using `exp`, `cos`, `sin` of the elapsed seconds), so the
  motion is the same at 60 and 144 Hz [verified, GhostBandRig.pde line 311];
  `scripts/docker.sh speed` reported 2.7 %, PASS [reported by ghost-scene].

**Lessons from ghost-blender, in plain words** (techniques verified in
`tools/ghost_band.py` on 2026-12-16):

1. **Put each part's origin on its real hinge** (beater on the pedal axle,
   cymbal on the stand tip, skin at its centre). Then animating it is just
   "rotate here". In a script: build the mesh around 0,0,0 and move the
   object, not the vertices.
2. **Convert axes with a turn, and prove it.** The script re-imports its own
   OBJ files with Blender's importer every run (`wm.obj_import`) and checks
   they land where the originals were. The scene then does one
   `pg.scale(1, -1, 1)` at the stage root for Processing's Y-down [verified,
   GhostBandScene.pde line 579].
3. **Normals outward, pieces closed.** `bmesh.ops.recalc_face_normals` points
   a closed piece's normals outward; a positive signed volume proves it.
   Closed (manifold) pieces also matter for baking: light leaks through
   holes.
4. **Smooth, with sharp creases.** Shade smooth everywhere, then mark edges
   bent more than about 35 degrees as sharp (`mesh.set_sharp_from_angle`).
   Round drums look round, box edges stay crisp.
5. **Triangulate yourself** (`bmesh.ops.triangulate`). Gotcha: a long side
   made of many points in a straight line can split into zero-area slivers;
   build it from quads or a fan to a middle point instead.
6. **Bake light, not paint.** Bake `DIFFUSE` with only direct and indirect
   light (no colour), then multiply the base colour in afterwards, so colours
   stay exact. A grey sky gives ambient occlusion: creases see less sky.
7. **Light is stored only at corners**, blended across each triangle, so a
   long bare face can only fade from end to end. Split long edges before
   baking (longest edge 0.2 m here).
8. **Buried corners bake black** (a leg top hidden inside its post) and that
   black smears onto the visible part. Refill them from lit neighbours
   ("bleed") before using the colours.
9. **Sort what you write.** Blender's bevel does not keep face order between
   runs; sorting makes every run give the same bytes, so a diff shows only
   real changes. Ship the `.blend` as a generated file to explore, never to
   edit. Reruns were byte-identical (hub post by ghost-blender) [reported].

The full file format is in `documentation/blender/ghost_band/mesh_format.md`
(written by ghost-blender).

**Status (2026-12-16):** ghost-blender done (19 OBJ files plus manifest,
checker PASS, re-import PASS, 3 previews, `.blend`). ghost-scene done:
about 3 draw calls, about 10,300 triangles, reserved names, compile, lint
(0), smoke (12 checks) and speed (2.7 %) PASS [reported by ghost-scene].
User visual check done the same day: 144 fps on the dev PC, scene reads
well. User feedback: the empty mic is funny, but the drums need players.
Still open: any measurement on integrated graphics, and committing
`tools/ghost_band*.py` (see the `tools/` gotcha).

### Part 2: the first character (ghost hands with drumsticks)

The user asked for ghost hands holding drumsticks, and for "different
characters later". So the hands were built as the first character in a
shared format (`documentation/blender/ghost_band/character_format.md`),
generated by `tools/ghost_hands.py` and checked by `tools/ghost_hands_check.py`.
Two translucent forearms fade into mist at the elbow: 4,600 triangles,
8 bones, 7 pre-solved poses [reported by ghost-hands-blender].

1. **Armature** = a skeleton of straight bones joined end to end
   (shoulder, elbow, wrist, stick). Move a bone and everything hanging off
   it follows.
2. **Weights** = for each skin point, how much it follows each bone.
   Blender works them out ("automatic weights"); we keep the 2 strongest
   and make them add up to 1, so a wrist point that follows forearm and hand
   half and half bends smoothly instead of tearing.
3. **Skinning** = moving the skin by its bones every frame. It runs in the
   vertex shader on the graphics card, so a bending arm costs about the same
   as a stiff one; the laptop only sends a few bone matrices per frame.
4. **Sockets and IK.** A socket is a named spot on a bone (the stick tip).
   IK means "put the tip here, work out the joint angles for me". Blender
   pre-solves key poses; the scene blends and reaches live.
5. **Strike points** live on the instruments, not the character: each
   drum and cymbal publishes where it gets hit (found by shooting a ray onto
   the real mesh). Any character reaches for the same points.
6. **Shared character format.** A skeleton or robot later is new data files,
   not new scene code, and one checker proves any character fits.
7. **Timing beats geometry.** Hits are detected after they sound, but a
   drummer lifts the stick before. On-beat hits wind up early using the beat
   clock's prediction; surprise hits use a very fast downstroke so contact
   still looks simultaneous with the sound.

---

## Sources for this guide

Read on 2026-12-16: `tools/heart_crown.py`, `AstraScene.pde`,
`shaders/astra_gem.vert`, `MeridianScene.pde`, `data/meridian/*`,
`IScene.pde`, `HyperspaceBloomScene.pde`, `Music_Visualizer_CK.pde` (MSAA),
`documentation/frame_rate_independence.md`, `performance_profiling.md`,
`skybox_assets.md`, agent hub history (astra-sculpture, meridian,
reef-canada, reef-nz, lotus, ghost-blender, ghost-scene), `tools/ghost_band*.py`, `GhostBandRig.pde`, `GhostBandScene.pde`, `data/ghostband/meshes/ghostband.json`. Blender OBJ exporter behaviour
checked by running Blender 5.3.1 headless on a test cube; Processing's OBJ
loader checked in the 4.5.2 core jar inside the Docker toolchain image.
