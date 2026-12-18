# MilkDrop gallery

In **New Scenes** choose a Milk entry to play one bundled visual.
These are ten original designs, independent of chart rankings and audio
tracks. Each uses the currently selected audio input. They stay outside
automatic scene rotation and do not occupy your numbered Preset Lab slots.

| Scene | File in data/milkdrop | Motif |
|---|---|---|
| Milk Orbit | 1.milk | Turquoise orbiting pentagon |
| Milk Tide | 2.milk | Three blue beads on crossing tides |
| Milk Lantern | 3.milk | Gold and green lanterns on a tall loop |
| Milk Halo | 4.milk | Paired translucent halos |
| Milk Comet | 5.milk | Two triangular tracers |
| Milk Lotus | 6.milk | Four rotating hexagonal petals |
| Milk Helix | 7.milk | Green and cyan octagons on crossing loops |
| Milk Compass | 8.milk | Four rotating squares |
| Milk Cascade | 9.milk | Three fast falling triangles |
| Milk Eclipse | 10.milk | Dark disc moving against a warm disc |

For original playback, build the [optional projectM helper](../tools/milkplay/README.md)
and set MV_MILK_RENDERER to its absolute path before launching. Each scene
has a distinct procedural fallback while loading or if the helper is
unavailable. The fallback uses the preset editor's shader effects and is
visually different. Press Shift+B to toggle playback or Shift+R to retry.
The backtick overlay reports the active renderer. The
[local playback settings](preset_lab.md#reduce-native-playback-load-on-a-laptop)
also apply here.

Run `bash scripts/test/preset-lab.sh` with the helper set and unset to
exercise scene selection, exit and re-entry. Smoke and fixed-time tests
always use the fallback. The GPU is needed for native playback tests.
