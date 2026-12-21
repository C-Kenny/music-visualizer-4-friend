# MilkDrop scene

One scene plays every MilkDrop preset: **Milk Drop** in New Scenes (out of
automatic rotation). Switch presets inside it:

| Input | Action |
|---|---|
| k or D-pad right | Next preset |
| j or D-pad left | Previous preset |
| Shift+K or D-pad down | First preset of the next folder |
| Shift+J or D-pad up | First preset of the previous folder |
| R | Rescan the preset folders |
| Z | Auto-advance on/off (on by default: next preset every 30 s, on the beat) |
| U | Filter: all presets, not rated yet, rated, favourites (a tag shows while one is on; every session starts with all) |
| D | Add or remove the preset from favourites |

## Big community packs (download per machine, never commit)

The bundled ten are deliberately simple originals. For the classic trippy
MilkDrop look, fetch projectM's "Cream of the Crop" pack (9,795 presets in
theme folders: Dancer, Drawing, Fractal, Geometric, Hypnotic, Particles,
Reaction, Sparkle, Supernova, Waveform) plus the texture pack:

```sh
bash scripts/milkdrop/fetch-presets.sh            # into Music_Visualizer_CK/milkdrop (gitignored)
bash scripts/milkdrop/fetch-presets.sh /some/dir  # elsewhere; then MV_MILK_DIR=/some/dir
```

These presets carry no licence (authors keep copyright; projectM only
assumes public domain), so like skyboxes they stay on the machine that
fetched them and never go into git or a release. The scene skips the
`! Transition` folder (fade-to-black presets meant for crossfades) and
`.git`. Textures are found automatically in `<milkdrop folder>/textures`.

Sweep on the RX 6750 XT at 1080p, 40 presets across all folders: every
preset renders in 4 to 7 ms a frame; about one in six stays black with
projectM 3.1.12, most likely shader features it does not support.

Presets come from `data/milkdrop/` (ten original designs below) plus your
own `.milk` files in `<user data>/milkdrop/`. **When `<user data>/milkdrop/approved/`
exists, the scene reads only the bundled presets and that folder**: presets
that drew a picture in triage, see `documentation/milkdrop_approved_presets.md`
(why, how to rebuild). `MV_MILK_LIBRARY=all` restores the full list below:
the user folder, then every folder listed in
`MV_MILK_DIR` (separated by `:` like `PATH`, `;` on Windows). Folders are
read in place and never copied, so the footer always shows the original
file, and textures kept beside a preset load from that folder too.
To test one preset directly, start with `MV_MILK_PRESET=9` or
`MV_MILK_PRESET=cascade` (a number, or part of the file name), for example
in `config/performance.env`.

| File in data/milkdrop | Motif |
|---|---|
| 01 Orbit.milk | Turquoise orbiting pentagon |
| 02 Tide.milk | Three blue beads on crossing tides |
| 03 Lantern.milk | Gold and green lanterns on a tall loop |
| 04 Halo.milk | Paired translucent halos |
| 05 Comet.milk | Two triangular tracers |
| 06 Lotus.milk | Four rotating hexagonal petals |
| 07 Helix.milk | Green and cyan octagons on crossing loops |
| 08 Compass.milk | Four rotating squares |
| 09 Cascade.milk | Three fast falling triangles |
| 10 Eclipse.milk | Dark disc moving against a warm disc |

Native playback needs the [projectM helper](../tools/milkplay/README.md):
set `MV_MILK_RENDERER` to its absolute path and `MV_MILK_SIZE` to the render
size (see `config/performance.env.example`). Without it, and in smoke or fixed-time
tests, the scene shows the shader preview. The render path is explained in
[milkdrop_render_path.md](milkdrop_render_path.md).

Run `bash scripts/test/preset-lab.sh` with the helper set and unset to
exercise scanning, stepping, playback and exit.

Your own collections (2026-12-18 sweep at 1080p): Milkdrop original pack
26/30 sampled render, the martin and Yohei Nishitsuji downloads 49/60. Every
failure is projectM 3.1.12 rejecting the preset's shader ("Failed to compile
shader"); projectM 4 translates far more, but Debian only packages 3.1.12, so
upgrading means building projectM 4 and bundling it.

## Live effects (controller and keyboard)

One shader pass over the finished MilkDrop picture (`data/shaders/milk_fx.glsl`,
`src/scenes/MilkFx.pde`), so it works with every preset on either engine.

| Input | Effect |
|---|---|
| Left stick | spin (left/right) and zoom (up/down); hold to keep going, it stays where you leave it |
| Right stick | swirl and fisheye bulge; springs back when released |
| LT | kaleidoscope, 2 to 12 mirrored slices by how far it is held |
| RT | colours cycle while held |
| A | reset every effect |
| `e` / `E` | next ready-made look (kaleidoscope, spin tunnel, whirlpool, mirror bloom) / reset |
| kick drum | small zoom punch (`FX Kick punch` knob) |

The resting values are scene knobs, so the phone/web remote shows sliders
for them. The idle auto-pilot leaves them alone (`SceneParam.drifts = false`):
drifting them would spin presets and add kaleidoscopes with nobody playing.
`MV_MILK_FX_LOOK=<n>` starts on a look, for testing. Effects stay on while
browsing presets. With every effect at rest the pass is skipped entirely.

## Getting there and seeing what is on

LB/RB reach the MilkDrop scene like any other scene. After each preset
switch its name shows large at the top for about 4 seconds, then as one
small line at the bottom. The full footer (path, fix) appears only when
something needs attention: no presets, an unreadable file, no helper.
The full path is always in the `` ` `` code overlay.
