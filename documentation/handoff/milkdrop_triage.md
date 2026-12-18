# MilkDrop preset triage: plan, status and handover

Owner so far: agent `maze-vis` (Claude), 2026-12-18. Branch `perf/milk-upload`.
Read this first if you pick the work up. Update the **Status** and **Log**
sections whenever you stop.

## Goal

About 10,400 MilkDrop presets are now reachable in `MilkDropScene` (bundled
ten, projectM "Cream of the Crop", the user's Milkdrop-original and
downloaded packs). Many show black or very little light. We need a
**scalable** way to know, for every preset, whether it works in our engine,
why not, and what it should look like, and then to keep only working
presets in front of an audience.

## Background facts (verified 2026-12-18)

- Engine: projectM **3.1.12** (Debian `libprojectm-dev`, the only packaged
  version). Helper: `tools/milkplay/renderer.cpp`, one process per preset.
- Frames reach the sketch through shared memory (`MV_MILK_SHM`, reply
  `MLK2`); see `documentation/milkdrop_render_path.md`.
- Two failure kinds seen so far:
  1. **Shader compile failure**: projectM prints
     `Failed to compile shader 'Fragment: Warp'` (or Composite) to stderr.
     Example: `martin - this beautiful planet.milk`. Engine limit.
  2. **Silent black**: no error, nothing drawn. Example:
     `martin - the Dome ps2.milk` (blur passes, noise and worms textures,
     waveform alpha 0.001). Cause unknown.
- Earlier sweeps (40 to 90 presets each): roughly 5 in 6 render. All presets
  cost 4 to 7 ms a frame at 1080p on the RX 6750 XT.
- Running stock projectM (`projectm-sdl`) uses the same 3.1.12 engine, so it
  separates **our integration bugs** from **engine limits**, but cannot say
  what a preset is meant to look like. That needs a different engine.

## Plan

### Phase 1. Triage tool (this agent, in progress)

`tools/milkplay/triage/triage.py`. For every preset:

- Run the real helper headless (EGL surfaceless, shared-memory frames) with
  a fixed, generated reference track (`reference_audio.py`): 8 s, 124 BPM,
  quiet intro then kick, bass line, hats and pads. Same audio for every
  preset and every engine, no copyright.
- Record: exit status, stderr shader errors, per-frame time, mean
  brightness, lit-area share, motion between samples, colour spread, and
  three thumbnails (1 s, 4 s, 7.5 s).
- Classify into a bucket: `ok`, `shader_error`, `black`, `dim`, `static`,
  `crash`, `timeout`, `slow`.
- Store one JSON line per preset in `results.jsonl`, keyed by preset file
  SHA-256 + engine id, so reruns skip finished work (resumable) and an
  engine upgrade rechecks everything.
- Run several helpers in parallel (`--jobs`).
- `report.py` builds a static HTML contact sheet: filters by bucket and
  folder, thumbnails, the error text, the original file path.

Outputs live in `.milk-triage/` at the repo root (gitignored). They contain
thumbnails of third-party presets, so they never go into git.

### Phase 2. Reference renderers (next agent)

Side by side with ours, same audio, same thumbnail times:

- **projectM 4** built from source (CMake). Also the likely upgrade, since
  its shader translator is much newer. Add as engine id `projectm-4.x`
  through a second helper binary; `triage.py --helper` already takes any
  helper that speaks the MLK protocol.
- **butterchurn** (WebGL MilkDrop) headless in Chromium. Independent
  implementation. Needs presets converted (milkdrop-preset-converter).
- Real MilkDrop under Wine only for disputed cases.
- Similarity score per preset (brightness ratio, colour histogram distance)
  so the report can sort by "most different from reference".

Decision rule: references show it and we do not → our bug. Nobody shows it
→ preset needs unsupported features, hide it.

### Phase 3. Use the results in the show (later)

- `MilkDropScene` reads the triage results and hides presets that are not
  `ok` for the running engine id by default; a key toggles showing all.
- Optional: rank by liveliness so show mode starts on the strongest presets.

### Phase 4. Interaction (separate track)

projectM 3.1.12 has no API to change a preset's variables while it runs.
Scalable controls that work for every preset:

- Post-effects in Processing on the received texture (zoom, rotation,
  kaleidoscope, hue, feedback), driven by sticks and triggers.
- Engine controls projectM exposes: beat sensitivity, transitions/blend.

## Status

See the log below; the newest entry is the current state.

## Log

### 2026-12-18 (maze-vis)

- Plan written (this file).
