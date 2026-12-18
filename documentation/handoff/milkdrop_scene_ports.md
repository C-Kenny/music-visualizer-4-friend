# Our scenes as MilkDrop presets: plan, status and handover

Owner so far: agent `maze-vis` (Claude), 2026-12-18. Branch `perf/milk-upload`.
Companion to `documentation/handoff/milkdrop_triage.md`. Update **Log** when
you stop.

## Goal

The user asked for MilkDrop presets that look like our own scenes, "for a full
meta immersion trip": our scenes running inside MilkDrop, blending with each
other and with community presets through MilkDrop's feedback and warps.

Why it is worth it:

- **We own them.** Unlike community presets (authors keep copyright), ours can
  ship in `data/milkdrop/` and appear in the blog.
- **The bundled ten are minimal** (33-line files: waveform only, no shaders or
  feedback). Ports are the replacement.
- **The triage tools are the test loop**: render headless on both engines,
  thumbnails, no window.

## What a preset can and cannot do

Can: two full-screen pixel shaders (warp, composite) with a feedback buffer,
per-frame and per-pixel equations (zoom, rotation, warp mesh), 4 custom waves
of 512 points with per-point code, 4 custom shapes with up to 1024 instances,
audio (`bass`, `mid`, `treb`, `*_att`, waveform and spectrum in waves), images
from the texture folder, 32 `q` variables from per-frame code to shaders.

Cannot: 3D meshes, controller input (see triage doc phase 4), physics for
thousands of objects, text, more state than the `q` variables and user
variables in per-frame code.

## Approach

1. **Source format, not hand-edited .milk.** Each port is a folder in
   `tools/milkdrop_ports/<name>/`:
   - `preset.ini`: plain `key=value` MilkDrop settings (decay, echo, waves off ...)
   - `per_frame.eel`: per-frame code, one statement per line
   - `warp.hlsl`, `comp.hlsl`: shaders, written normally
   - `README.md`: which scene, what maps to what, what differs
   `build.py` turns each folder into `Music_Visualizer_CK/data/milkdrop/Our scenes/<Title>.milk`
   (the backtick-prefixed `warp_N=`/`comp_N=` lines, numbered per-frame lines).
   Readable diffs, no split-line bugs (see the Dome in the triage doc).
2. **Two flavours per scene:**
   - **Faithful**: no feedback (`fDecay=0`, warp outputs black), the composite
     shader draws the scene. Checked against the scene's own capture.
   - **Trip**: same picture fed through feedback (slow zoom, swirl, fade), so
     it trails and melts. This is the "immersion" one; it is judged by eye.
3. **Reference pictures:** `scripts/docker.sh capture <Scene> --song <wav>`
   with the triage reference track written as a WAV
   (`tools/milkplay/triage/reference_audio.py --wav`), next to the preset's
   triage thumbnails on both engines (`compare_port.py`, side by side).
4. **Done means** for a port: builds, `load_error`-free and `ok` on projectM
   3.1.12 **and** 4.1.8, frame time p95 under 16.7 ms at 1080p, side-by-side
   sheet looked at, README filled in, user visual check in the app.

## Translation rules (GLSL scene shader -> MilkDrop HLSL)

Grows with every port; record surprises here.

| Our GLSL | MilkDrop | Note |
|---|---|---|
| `vec2/vec3/vec4` | `float2/float3/float4` | |
| `fract`, `mix`, `mod` | `frac`, `lerp`, `fmod` | `fmod` keeps the sign of x: use `x - y*floor(x/y)` where negatives matter |
| `atan(y, x)` | `atan2(y, x)` | |
| `gl_FragCoord`, `u_resolution` | `uv` (0..1), `texsize.xy` | centred, height = 1: `(uv - 0.5) * float2(texsize.x/texsize.y, 1)` |
| `u_time` | `time` | |
| `u_bass/u_mid/u_high` (0..1, eased) | `bass_att`, `mid_att`, `treb_att` (about 1 = average) | mapped in per-frame code, passed as `q` |
| accumulated Java state (`travel += ...`) | user variable in per-frame code, then `q` | per-frame variables persist between frames |
| `u_beat` (1 on beat, fades) | per-frame pulse from `bass` rising past its average | |
| scene knobs (`p_*`) | constants for now | later: live control, triage doc phase 4 |
| `gl_FragColor = vec4(c, 1)` | `ret = c;` | always a full `float3`: `ret = 0;` made projectM 4 fall back silently |
| `1.0`, `0.0` (whole numbers with a point) | `1`, `0` | projectM 3.1.12 turns `1.0` into something GLSL rejects ("could not implicitly convert"); `build.py` refuses them |
| feedback ("trails") | draw in the **warp** shader over `sampler_main * fade` | only the warp output feeds the next frame; the composite only decorates the screen |
| screen position in the warp shader | `uv`, not `uv_orig` | on 3.1.12 `uv_orig` is not the plain screen position (tunnel drifted off-centre) |
| shared maths between flavours | `#include "file"` (build.py) | |

## Order

1. **Shader Tunnel** (pilot): already one GLSL file, no loops.
2. Spirograph or Lissajous Knot: custom waves (per-point curves).
3. Kaleidoscope: feedback and mirroring, the "trip" flavour by nature.
4. Mirror Tide, Glass Choir: more shader-scene ports.
5. Sri Yantra / Dot Mandala: shapes with instances.
6. Then the user's favourites (ask), one at a time.

Not candidates: Maze Puzzle, Ghost Band, Kart Race, Table Tennis (3D models,
game logic), Fable Murmuration (thousands of boids), text scenes.

## Debugging a port

- `projectM 4` hides shader errors: it falls back to a default shader
  silently. Build the debug library (`-DMILKDROP_PRESET_DEBUG`, see
  `tools/milkplay/build4.sh`) and run `renderer4-debug` by hand: it prints
  "[Composite Shader] Error ..." lines. projectM 3.1.12 prints its errors.
- Probe with tiny presets (one-line shaders) to bisect: change one thing,
  render 3 s on both engines, compare brightness.

## Risks

- **Two engines, two shader translators.** 3.1.12 rejects some HLSL that 4
  accepts. Write simple HLSL; test both every time.
- **Audio scale differs.** MilkDrop's `bass` is relative to its own running
  average (about 1), ours is 0..1 absolute; motion speed and pulses will not
  match exactly. Tune by eye with the side-by-side sheet.
- **Upside-down `uv`.** MilkDrop's `uv.y` may run the other way from
  `gl_FragCoord.y`; check orientation in the side-by-side sheet.
- **Ownership.** Only port our own scenes. A scene built on someone else's
  shader (check its header) needs that licence first.

## Log

### 2026-12-18 (maze-vis)

- Plan written. Starting the Shader Tunnel pilot.
- **Pilot done: Shader Tunnel**, two presets in
  `data/milkdrop/Our scenes/`: `Shader Tunnel` (faithful, matches the
  captured scene on both engines) and `Shader Tunnel Trip` (feedback: zoom
  into the tunnel, bass turns it, about one second trails, blur glow).
  Both `ok` on 3.1.12 and 4.1.8, p95 under 4 ms at 960x540 headless.
- Found on the way: the projectM 4 helper read the wrong framebuffer, so
  every composite shader was invisible on v4 (fixed in renderer4.cpp; the
  triage v4 results before 2026-12-18 evening are invalid, see the triage
  doc). Translation rules added to the table above.
- Next: user visual check of both tunnel presets in the app, then
  Spirograph (custom waves) as port 2.
