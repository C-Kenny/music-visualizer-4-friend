# Architecture Overview

> **Diagrams:** [`documentation/architecture/`](architecture/README.md) has
> Mermaid pictures of the whole system: big picture, build pipeline, sound to
> numbers (with a worked example), the frame loop, and phones/network.

## Technology

- **Processing 4** - Java-based creative coding environment
- **GameControlPlus (GCP) v1.2.2** - controller input library (`ControlIO`, `ControlDevice`)
- **Minim** - audio analysis library (FFT, beat detection)
- All `.pde` files in the same sketch folder are compiled together as a single unit

## File structure

```
Music_Visualizer_CK/
  Music_Visualizer_CK.pde   Main sketch: setup(), draw(), input, crossfade, globals
  src/core/                  Engine: Config, Audio, AudioAnalyser, Controller,
                             SceneRegistry, PostFXStack, web servers, ...
  src/scenes/                One file per scene (plus helpers)
  src/fractals/              Fractal renderers used by fractal scenes
  data/                      Fonts, images, shaders
  libraries/                 Bundled library zips
```

Processing needs every `.pde` in one folder, so `scripts/build/flatten-sketch.sh`
copies `src/**` flat before each build. See
[02 Build pipeline](architecture/02_build_pipeline.md).

## Scene state machine

`config.STATE` is the active scene number, an index into `scenes[]`. `draw()` calls `scenes[config.STATE].drawScene(sceneBuffer)`.

All scenes are listed in `src/core/SceneRegistry.pde`, which builds `scenes[]`, `SCENE_COUNT` and `SCENE_ORDER` at the start of `setup()`:
- **Original scenes** keep fixed numbers (`SceneIds.pde`, a closed list), because setlists, saved preferences, MIDI and phone clients use them.
- **New scenes** are one line each in `registerNewScenes()`, in alphabetical order (so parallel additions merge without conflicts), and are numbered after the original ones. Saved files (`.scene_prefs`, `session_state.txt`) store new scenes by class name (`sceneKey()` / `sceneIdFromKey()`), since their numbers can change.
- A scene describes itself through `IScene` defaults: `inRotation()`, `sceneGroup()` (web picker folder), `claimsDpad()`, `claimsKey()`.

Scene cycling uses `SCENE_ORDER` = `CURATED_SCENE_ORDER` (original scenes, hand-ordered in the main file) followed by every new scene whose `inRotation()` is true:
- `LB` → `prevActiveScene()` - steps backward through SCENE_ORDER
- `RB` → `nextActiveScene()` - steps forward through SCENE_ORDER
- Number keys 1–9, 0 → `SCENE_ORDER[0..9]`

### Reviewing disabled scenes

In the remote feature flags, turn on **Review all scenes (including disabled scenes)**
(`REVIEW_ALL_SCENES`). The setting persists across launches. Press Tab to browse.
The picker appends every registered scene outside the normal rotation and marks it
`[review]`. This includes experimental and diagnostic scenes. LB/RB and auto-switch
use the expanded list. Number keys and MIDI keep their usual mappings.

Turn the flag off before performing. The active scene keeps playing until you
switch. Review-only favourites remain saved but cannot enter automatic rotation
while the flag is off. The normal order file never includes review-only entries.

## Controls overlay (HUD)

Two HUD systems exist:

1. **`drawCodeOverlay(String[] lines)`** - left-side dark panel, used by most scenes when `SHOW_CODE` is true. Each scene provides `getCodeLines()`.
2. **`drawSceneControlsHUD(String[] lines)`** - right-side terminal-style green panel. Used by WormScene and FFTWormScene (which own their own internal left-side HUD already).

**Important:** Scenes 3 and 9 must NOT call `drawCodeOverlay()` inside their switch case - they have their own internal HUD in `drawScene()` and use `drawSceneControlsHUD()` after the switch block instead. Mixing both causes a double-HUD bug.

## Crossfade

When switching scenes, `beginCrossfade()` copies the old scene's last picture into `crossfadeBuffer` on the GPU (no `get()` readback). For `CROSSFADE_SECONDS` (0.75 s at any frame rate) it is composited over the new scene using `tint(255, alpha); image(crossfadeBuffer, 0, 0, width, height)`.

**Critical:** call `blendMode(BLEND)` before the tint/image call. Scenes that use `blendMode(ADD)` or other modes will cause crossfade artifacts (flickering or wrong compositing) if the blend mode is not reset first.

## Performance tips

- Halo2LogoScene uses `RENDER_SCALE = 4`: renders at 1/4 resolution then scales up. This avoids per-pixel Java loops at full resolution (which caused ~25fps on a decent PC).
- FFT band mapping: `band = (int) map(i, 0, N-1, 0, fftSize-1)` distributes N segments across the full FFT spectrum.

## Dev shortcuts

These files in the project root are gitignored and used for local dev:

| File | Effect |
|------|--------|
| `.devscene` | Contains a number - overrides starting STATE |
| `.devsong`  | Contains a path - overrides SONG_NAME |
| `.devmode`  | Enables dev-specific behaviour |
