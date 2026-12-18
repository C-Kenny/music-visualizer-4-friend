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

### Phase 3. Use the results in the show (built 2026-12-18)

- `export.py` writes `triage.tsv` (engine, bucket, bytes, path) to the user
  milkdrop folder (or `--to`; the scene also reads `MV_MILK_TRIAGE`).
- `MilkDropScene` skips presets in `black`, `shader_error`, `load_error`,
  `crash`, `timeout` for its engine (`MV_MILK_ENGINE`, default
  `projectm-3.1.12`). `dim`/`static`/`slow` stay visible: they are a review
  queue. A preset whose file size changed since triage is shown again.
- `B` toggles showing the hidden ones; the footer says how many.
  Covered by `scripts/test/preset-lab.sh`.
- **Approved folder (user decision 2026-12-18):** the scene reads only
  bundled presets plus `<user milkdrop>/approved/` (built by `approve.py`,
  9,203 presets, `SOURCES.tsv` traces every copy to its original). Decision
  and reasons: `documentation/milkdrop_approved_presets.md`.
- Not done: rank by liveliness so show mode starts on the strongest presets.
- When switching the helper to projectM 4, set `MV_MILK_ENGINE=projectm-4.1.8`
  (or make the helper report its engine and drop the variable).

### Phase 4. Interaction (separate track)

Neither engine can set a preset's own variables while it runs (checked in
the 4.1.8 headers 2026-12-18). Controls that work for every preset:

- **projectM 4 only, inside the picture:** `projectm_touch(x, y, pressure,
  type)` / `projectm_touch_drag` add or move extra waveforms at a screen
  point, which the preset's warp and feedback then smear like its own.
  Sticks could steer two waveforms, A could spawn one, B clear them
  (`projectm_touch_destroy_all`). `projectm_set_beat_sensitivity` fits a
  trigger ("how hard it reacts"). These need the helper to receive
  controls, see the protocol sketch below.
- **Both engines, on our side:** post-effects in Processing on the received
  texture (zoom, rotation, kaleidoscope, hue, mirror, feedback), driven by
  sticks and triggers. No helper change. Cheap: one shader pass.
- **Preset fix-ups and variants:** `projectm_load_preset_data` loads from a
  string, so a preset can be loaded with edits (joined split lines,
  overridden `zoom`/`rot`/colours) without temp files and without touching
  the original. Changing these restarts the preset, so it suits presets
  "flavours", not live knobs.

**Built 2026-12-18 (MVP of the "our side" option):** controller/keyboard
effects layer, see "Live effects" in `documentation/milkdrop_gallery.md`.

Protocol sketch for controls (not built): keep the 2048-byte PCM block,
then send a fixed 32-byte control block after it when the helper was
started with `--controls` (reply tag stays `MLK2`): touch x, y, pressure,
touch type, flags (spawn, clear), beat sensitivity, as little-endian
floats. Fixed size keeps the reader as simple as today's.

## How to run it

```bash
# helper (projectM 3.1.12); PREFIX = where libprojectM-dev lives
PREFIX=/usr bash tools/milkplay/build.sh          # -> .docker-out/milkplay/renderer
# first pass, all collections, 8 s clip, resumable
python3 tools/milkplay/triage/triage.py --helper .docker-out/milkplay/renderer \
  --textures Music_Visualizer_CK/milkdrop/textures --jobs 4 \
  Music_Visualizer_CK/data/milkdrop Music_Visualizer_CK/milkdrop/cream-of-the-crop \
  /home/xdd/Documents/code/presets-milkdrop-original /home/xdd/Downloads/milkdrop-presets
# projectM 4 reference (build steps in tools/milkplay/build4.sh)
PM4_PREFIX=/abs/pm4-install bash tools/milkplay/build4.sh   # -> .docker-out/milkplay/renderer4
python3 tools/milkplay/triage/triage.py --helper .docker-out/milkplay/renderer4 \
  --engine projectm-4.1.8 ... <same folders>
python3 tools/milkplay/triage/compare.py --a projectm-3.1.12 --b projectm-4.1.8   # -> compare.html
# second pass: slow starters get 30 s
python3 tools/milkplay/triage/triage.py ... --seconds 30 --recheck black,dim,static <same folders>
python3 tools/milkplay/triage/report.py            # -> .milk-triage/index.html
python3 tools/milkplay/triage/export.py            # -> Music_Visualizer_CK/milkdrop/triage.tsv
```

Cost: about 0.5 s per preset per job at 960x540 on the RX 6750 XT; 4 jobs
do the 10,389 presets in about 90 minutes. Use `--sample N` for a quick look.

## Findings

- **Buckets are a review queue, not a verdict.** `dim` includes presets that
  are dark by design (thin lines on black, e.g. `404.milk`). Only `black`,
  `shader_error`, `crash` and `timeout` should be hidden automatically.
- **Slow starters.** `martin - the Dome ps2` is black for the first 8 s: its
  picture is gated on q-variables (`q10`, `q25`) driven by the preset's own
  beat counter, so nothing shows until several beats register. With 30 s of
  the reference track it builds a green glow (bucket `ok`). Whether that
  matches the author's intent (a textured dome floor) is unknown until a
  reference engine renders it: that is exactly the phase 2 question. Hence
  the `--recheck` second pass.
- Ruled out for the Dome: the split per-frame line (`k1 = is_` /
  `beat*...`); joining it changes nothing.
- **Shader errors** are real projectM 3.1.12 translation failures (HLSL to
  GLSL), e.g. `martin - this beautiful planet`: "could not implicitly
  convert operands to arithmetic operator". Nothing in our code can fix
  these; projectM 4 has a rewritten translator.

- **CORRECTION (2026-12-18 evening): the first v4 results were wrong.**
  projectM 4 leaves its own framebuffer bound for reading, and
  `renderer4.cpp` read that (the warp buffer) instead of the finished frame,
  so no composite shader ever showed on v4. Fixed (`glBindFramebuffer(
  GL_READ_FRAMEBUFFER, 0)` before reading). The partial v4 pass was stopped;
  its rows were moved to `.milk-triage/stale-v4.jsonl` and v4 is rerun. The
  claims below about v4 were made on the broken helper: recheck them against
  the rerun before relying on them.
- **projectM 4.1.8 looked like the biggest single fix (to recheck).** Built from
  source (no system install), helper `renderer4.cpp`. On a 24-preset sample
  it drew all 6 presets 3.1.12 left black or broken and broke none
  (2 moved ok to dim, same picture slightly darker). Examples: `martin -
  Funky illusions+2 [4x4]` (black -> lava planet), `$$$ Royal - Mashup
  (430)` (black -> tunnel), `orb - acid sunrise` (flat blue -> nebula).
- **projectM 4's parser is stricter.** `martin - the Dome ps2` fails to load
  on 4.1.8 because a per-frame line is split mid-word (`k1 = is_` then
  `beat*...`); 3.1.12 tolerated it. A load-time fix-up (join such lines in a
  temp copy, never edit the original) may recover a class of presets; count
  them in the full v4 run (`load_error` bucket) before building it.
- projectM 4 reports every load failure as a bare `std::exception`; the
  message does not say why. Rerun the preset by hand to investigate.
- Results repeat within about 1% across runs (Dome three times), so one
  pass per engine is enough.

## Blog material (user idea, 2026-12-18)

The user wants this work as a future blog post about building the
visualizer. Story beats, in order:

1. "Why is it blurry?" 640x360 frames stretched to 1080p, then the pipe
   bottleneck and the shared-memory fix (1080p frame 20 ms -> 6.9 ms,
   `documentation/milkdrop_render_path.md`).
2. One scene, thousands of presets: J/K browsing, community packs read in
   place, never copied.
3. "Many are black": why eyeballing 10,000 presets does not scale, and the
   triage tool (same generated music for every preset, buckets, thumbnails).
4. Two engines side by side: projectM 3.1.12 vs 4 in `compare.html`, the
   fixed/broken counts, and the Dome (a preset that waits for its own beat
   counter; a stricter parser that rejects a half-word line break).
5. What it decided: engine upgrade, hiding broken presets, live controls.

Licence rule for the post: thumbnails of community presets need the
author's permission and credit (Cream of the Crop: authors keep copyright).
Use the bundled presets, ones we write, or ones whose authors agree;
numbers, charts and the tool itself are ours to show.

## Risks

- **Thresholds are guesses** tuned on about 30 thumbnails (`LIT_LUMA`,
  `DIM_*`, `STATIC_MOTION` at the top of `triage.py`). Check the contact
  sheet before trusting counts; retune and rerun `report.py` only if the
  stored metrics suffice (they do for every threshold except the clip).
- **GPU contention.** Other GPU work during a run (another agent, a game,
  a compile) inflates `ms_p95` and can push presets into `slow`. Recheck
  `slow` alone, ideally with `--jobs 1`.
- **Time base.** projectM 3.1.12 reads the wall clock for `time`, so a
  preset rendered faster than real time sees less elapsed time per frame
  than it would live. Time-driven presets may look calmer in triage.
- **Synthetic audio.** One generated track; presets tuned to vocals or
  long breakdowns may behave differently with real music.
- **projectM 4 is not packaged** in Debian 13. Shipping it means bundling
  our own build of libprojectM-4 with the app (license LGPL-2.1, fine to
  ship as a shared library with attribution) and the build in CI/Docker.
  Windows needs its own build too.
- **Helper libraries.** Resolved 2026-12-18: the user installed
  `libprojectm-dev`, and `renderer` now links `/usr` (rebuild with
  `bash tools/milkplay/build.sh`). `renderer4` still links the source
  build in `.docker-out/milkplay/pm4`, which a wipe of `.docker-out`
  deletes; rebuild with the steps in `build4.sh`.
- **Licensing.** Thumbnails show third-party presets: `.milk-triage/` is
  gitignored, never commit or publish it.

## Status

See the log below; the newest entry is the current state.

## Log

### 2026-12-18 (maze-vis)

- Plan written (this file).
- Phase 1 tool built and committed: `triage.py`, `reference_audio.py`,
  `report.py`. Trial on 24 presets matched what the thumbnails show.
- Full first pass started (10,389 presets). First 300: ok 74%, dim 17%,
  static 5%, black and shader_error 2% each.
- Dome investigated (see Findings), `--seconds`/`--recheck` added.
- projectM 4.1.8 built from source (`.docker-out/milkplay/pm4`, gitignored)
  with `renderer4.cpp` + `build4.sh`; `compare.py` added; first v4 sample
  shows the upgrade fixes most black presets (see Findings).
- v3 full pass finished: 7,653 ok, 1,307 dim, 226 static, 9 slow, 749 black,
  445 shader_error (10,389). Approved folder built from it (9,203).
- v4 rerun with the fixed helper running (`.milk-triage/run4b.log`); then
  compare, then the 30 s recheck of black/dim/static for both engines.
- Preset switch lag fixed (user report: noticeable delay between presets).
  Measured: a fresh helper needs ~0.35 s before its first frame (SDL/EGL
  0.12 s, projectM setup 0.17 s, preset load 0.03 s), plus the sketch's
  new frame buffers and shm file. Now one helper serves every preset of a
  folder: with `MV_MILK_SWITCH=1` it answers `MLKR`, and a request block
  starting with `MV-MILK-SWITCH-1` carries the next preset path instead of
  sound; reply `MLKS` + int32 (0 loaded + frame, 1 failed, 2 other folder).
  Both helpers: median 16 ms, p95 25 ms per switch; +9 MB RSS over 300
  switches. Another folder, an older helper or a too-long path still
  starts a fresh helper (projectM 3 reads sibling textures only at start).
  Tests: fake-helper switch failure, native same-process switching.
- `.docker-out/milkplay/renderer4` was NOT rebuilt (the v4 triage run uses
  it). After the run: `PM4_PREFIX=$PWD/.docker-out/milkplay/pm4 bash
  tools/milkplay/build4.sh`. Without that, v4 just restarts per preset.
- `MV_MILK_PRESET` checked: works (now unit-tested). The "wrong start"
  was a D-pad press; the raw D-pad probe reads centred at connect.
