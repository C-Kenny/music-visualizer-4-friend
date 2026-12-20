# MilkDrop handoff (start here)

State at the end of 2026-12-18 (agent maze-vis). Branch `feature/milkdrop-controls`
(same commit as `perf/milk-upload`), pushed, waiting for the lead to merge into
`develop`. Worktree: `.worktrees/milk-upload`.

Deeper notes:
- `milkdrop_triage.md` - finding broken presets at scale, both engines, the log.
- `milkdrop_scene_ports.md` - our own scenes rebuilt as MilkDrop presets.
- `../milkdrop_approved_presets.md` - why the scene only reads the approved folder.
- `../milkdrop_gallery.md` - user-facing: controls, live effects, folders.

## Done and approved by the user (visual check on the real controller)

| What | Where |
|---|---|
| One MilkDrop scene, J/K and D-pad browse presets and folders | `src/scenes/MilkDropScene.pde` |
| Only triage-approved community presets are read (9,203) | `milkdrop/approved/` (gitignored, rebuilt by `tools/milkplay/triage/approve.py`) |
| Live controller effects over any preset: sticks spin/zoom/swirl/bulge, LT kaleidoscope, RT colour cycle, A reset, `e`/`E` looks, kick punch | `src/scenes/MilkFx.pde`, `data/shaders/milk_fx.glsl` |
| Effect knobs never drift with the idle auto-pilot | `SceneParam.drifts`, `ParamAutoPilot.pde` |
| Scene reachable with LB/RB; saved scene orders now gain newer scenes | `inRotation()` removed; `SceneSwitcher.loadPrefs` |
| Preset name: big banner after a switch, then one small line; full footer only for problems | `MilkDropScene.drawNameBanner/drawNameLine` |
| Preset switching in about 16 ms instead of about 0.4 s or more: one helper switches in place | `tools/milkplay/renderer.cpp`, `renderer4.cpp`, `src/core/MilkFramePipe.pde` |
| Alt+Enter fullscreen | branch `feat/alt-enter` (separate, also waiting for merge) |

The switch protocol: the sketch sets `MV_MILK_SWITCH=1`. The helper answers `MLKR`. A
request block that starts with `MV-MILK-SWITCH-1` carries a preset path instead of
sound, and the reply is `MLKS` plus an int32: 0 loaded (a frame follows), 1 failed,
2 another folder. An older helper, another folder or a path that is too long starts a
fresh helper, as before.

## In progress when we stopped

1. **projectM 4 triage rerun** (background, `.milk-triage/run4b.log`): 5,700 of
   10,415 done, about 55 minutes left. When it ends, `.milk-triage/after-v3.sh` runs
   `compare.py`, which rebuilds `.milk-triage/compare.html`. If the machine was
   restarted, rerun it: `triage.py` skips rows it already has
   (`milkdrop_triage.md`, "How to run it").
2. **Rebuild the v4 helper after that run.** It was left alone because the run uses
   it, so v4 still restarts per preset:
   `PM4_PREFIX=$PWD/.docker-out/milkplay/pm4 bash tools/milkplay/build4.sh`
3. Then correct the v4 numbers in `milkdrop_triage.md` (Findings) from compare.html,
   optionally run the 30 s recheck, and run `export.py` for `triage.tsv`.

## Next ideas (not started)

- Switching across folders still restarts (projectM 3 reads textures beside presets
  only at startup). The approved folder has no images, so the scene could allow
  cross-folder switches there; check that textures from `MV_MILK_DATA` still load.
- Prefetch, or a short blend between presets (`selectPreset(index, false)` and
  `softCutDuration` on v3, `projectm_load_preset_file(..., true)` on v4).
- Render size matching the window (`MV_MILK_SIZE=2560x1440` in `config/performance.env`):
  the user's 2560x1386 window looked better at 1440p.
- More scene ports: Spirograph next (`milkdrop_scene_ports.md`). The two tunnel
  presets are still waiting for a visual check.
- Bluetooth / media keys for playback: in the ideas backlog (owned by the ideas agent).

## Running it for a visual check

Ask the user first (one shared monitor). Build `scripts/docker.sh export`, unpack
the tar.gz somewhere, copy `.devvolume .resolution .devscene .devsong`, then:

```bash
MV_USER_DATA_DIR=<worktree>/Music_Visualizer_CK MV_MILK_SIZE=2560x1440 \
MV_MILK_RENDERER=<worktree>/.docker-out/milkplay/renderer ./Music_Visualizer_CK
```

`MV_MILK_PRESET=<number or part of a name>` picks the first preset, and
`MV_MILK_FX_LOOK=<n>` the first effect look. Each switch logs `[MilkDrop] preset ...`.

## Checks that must pass

`bash scripts/test/preset-lab.sh` (with and without `MV_MILK_RENDERER`), then
`python3 scripts/check_reserved_names.py`, `scripts/docker.sh compile`,
`scripts/docker.sh lint`, `scripts/docker.sh smoke` and
`scripts/docker.sh speed MilkDropScene`. All passed at the last commit.

## Lessons

- Measure before fixing. The switch lag was helper startup (graphics and projectM
  setup), not preset loading, so keeping the helper running was the fix.
- projectM 4 leaves its framebuffer bound for reading: bind 0 before
  `glReadPixels`, or every frame reads back black.
- Never call a "wrong start" a bug before reading the log. The D-pad presses were
  real.
