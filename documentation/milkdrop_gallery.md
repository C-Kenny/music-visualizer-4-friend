# MilkDrop scene

One scene plays every MilkDrop preset: **Milk Drop** in New Scenes (out of
automatic rotation). Switch presets inside it:

| Input | Action |
|---|---|
| K or D-pad right | Next preset |
| J or D-pad left | Previous preset |
| R | Rescan the preset folders |

Presets come from `data/milkdrop/` (ten original designs below) plus your
own `.milk` files in `<user data>/milkdrop/` or the folder in `MV_MILK_DIR`.
To test one preset directly, start with `MV_MILK_PRESET=9` or
`MV_MILK_PRESET=cascade` (a number, or part of the file name), for example
in `performance.env`.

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
size (see `performance.env.example`). Without it, and in smoke or fixed-time
tests, the scene shows the shader preview. The render path is explained in
[milkdrop_render_path.md](milkdrop_render_path.md).

Run `bash scripts/test/preset-lab.sh` with the helper set and unset to
exercise scanning, stepping, playback and exit.
