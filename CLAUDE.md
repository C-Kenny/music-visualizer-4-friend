# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working with this repo.

> **CRITICAL RULE**: after a new feature or bug fix, ask the user for a visual check with `./run.sh`, so they can confirm it. Run the headless checks in `AGENTS.md` first, and only start `./run.sh` when the user says so (agents share one monitor).

> **Post your status first, even for read-only work.** The user watches the agent-hub board (http://127.0.0.1:8765). Before anything else, and then at least every 15 minutes and on every state change:
> `agent-hub post --project music-visualizer --agent <name> [--parent <who spawned you>] --state working --task "one line" --eta 20m`
> States: `working`, `blocked` (with `--blocker "..."`), `waiting`, `done`, `failed`. Each post also prints your unread messages.

> **Several agents work here at once.** Before your first edit, read `AGENTS.md`: one worktree and branch per agent, only the lead merges into `develop`, no `git stash`.

## Running the Visualizer

```bash
# Once per clone: the project's own Processing 4.5.2 in .tools/ (like a venv;
# CI's version, never updates itself, touches nothing outside the project).
# Why: documentation/architecture/06_local_toolchain.md
bash scripts/dev/install-processing.sh

# Dev run (plays a random song from ~/Music; asks for a file only when it has none).
# For the song/audio picker use ./show.sh, or the app menu entry (scripts/install-desktop-entry.sh)
./run.sh

# React to whatever this computer plays (Spotify, YouTube, ...): live input on
# the default output's monitor. Only the visualizer's own stream is routed; the
# system default input is never changed. Also: ./show.sh live
./run.sh live

# Hot-reload dev mode (restarts on .pde file changes)
scripts/dev/watch.sh

# Live show: exported build (no debugger), relaunched on crash/hang, resumes session
./show.sh [device] [--no-build]
./preflight.sh [device]   # read-only venue checks

# Docker toolchain (any OS, headless, no window): Processing 4.5.2 like CI
scripts/docker.sh build     # once, or when Processing, libs or docker/Dockerfile change
scripts/docker.sh compile   # compile check, exit 0 = OK
scripts/docker.sh smoke     # CI-style smoke test (--full for the whole matrix), exit 0 = PASS
scripts/docker.sh export    # CI's Linux release build (tar.gz + .deb) from HEAD into .docker-out/
scripts/docker.sh screenshot Original3DScene,HeartGridScene [--at 4.25,8] [--size 1280x720] [--sheet] [--out DIR]
                            # pictures safe to share (test pulse, no text, no metadata, OCR-checked), exit 0 = clean
scripts/docker.sh run       # NOT headless: the visualizer on the real screen (sound, GPU, pad, media keys, ~/Music); ask the user first
bash scripts/install-git-hooks.sh   # once per clone: pre-push runs the above headless (export on tag pushes)
```

**Screenshots:** always `scripts/docker.sh screenshot`, never `./run.sh` or a screen grab. It never hears a real song, hides every HUD and scene readout, strips PNG metadata and fails a picture whose OCR shows a path, an audio file name or your user/host name (details: `documentation/docker.md`, "Screenshots"). A scene that draws its own readout must skip it when `hudAllowed()` is false. Look at the picture before committing it.

Docker runs mount the repo read-only and write only `.docker-out/`; code edits need no rebuild. Safe to run while the user is on the main monitor. See `documentation/docker.md`.

**Dev overrides** (gitignored, inside `Music_Visualizer_CK/`):
- `.devmode` - Skip file picker, use random/default song
- `.devsong` - Override song path
- `.devscene` - Override starting scene number (e.g. `10`)
- `.resolution` - Render/window size, e.g. `1920x1080` (or pass `--resolution=1920x1080`; `./show.sh` forwards it). Default = whole display. Use it to preview the 1080p venue laptop on a bigger screen. Not dev-only: kept in the user data folder like `.display`.
- `.devpreview` - Save frame to `/tmp/vis_preview.png` every 5s (for visual verification). **Never leave active** - `saveFrame()` blocks the render thread and causes visible stuttering.

No automated tests. Manual testing = run sketch, verify scene visually.

## Architecture

**Runtime:** Processing 4 (Java). Entry point: `Music_Visualizer_CK/Music_Visualizer_CK.pde`.

### Core Singletons (global, declared at top of main file)

| Variable | Class | Purpose |
|----------|-------|---------|
| `config` | `Config` | All flags and tuneable parameters |
| `audio` | `Audio` | Minim wrapper: FFT, beat detection, playback |
| `controller` | `Controller` | GameControlPlus wrapper for Xbox 360 input |

### State Machine

`config.STATE` holds active scene (integer). Each frame `draw()` runs:
1. `audio.forward()` - FFT snapshot (computed once, read by all scenes)
2. `audio.beat.detect()` - Beat detection
3. `getUserInput()` - Keyboard + controller routing
4. `switch(config.STATE)` → `scene.drawScene()`
5. HUD overlays + crossfade compositing

Scene cycling order defined in `SCENE_ORDER[]`. LB/RB bumpers step through it; number keys jump directly.

### Adding a New Scene

Scenes live in one registry (`src/core/SceneRegistry.pde`), so parallel scene work doesn't collide:

1. Create `Music_Visualizer_CK/src/scenes/MyScene.pde` (any folder under `src/` works: `scripts/build/flatten-sketch.sh` flattens it for Processing; `.pde` names must be unique) with a class implementing `IScene`:
   - `void drawScene(PGraphics pg)` - required
   - `void applyController(Controller c)`, `String[] getCodeLines()` - optional
2. Add **one line** to `registerNewScenes()` in `SceneRegistry.pde`, **in alphabetical order of class name**: `r.add(new MyScene());`. Alphabetical keeps two people's additions on different lines, so git merges them cleanly.
3. Optional overrides, **in the scene's own file** (defaults in `IScene.pde`): `inRotation()` (default true), `sceneGroup()` (web picker folder), `claimsDpad()`, `claimsKey()`.

Never: add a `SceneIds` constant (closed list of the original scenes' fixed numbers), edit `SCENE_COUNT`/`SCENE_ORDER`/`SceneGroups`, or add a `config.STATE == ...` special case in the main file. New scenes get numbers automatically, and saved files store them by class name, so their numbers may change.

**Done means** (headless, safe while the user is on the main monitor):
- `rendersEveryFrame()` returns true and all motion uses elapsed time (`frameClock.frameSeconds`, `ease()`, `beatOnce()`; see `documentation/frame_rate_independence.md`). 144 Hz is the venue minimum.
- `python3 scripts/check_reserved_names.py`, `scripts/docker.sh compile`, `scripts/docker.sh smoke --scenes MyScene`, `scripts/docker.sh speed MyScene` (PASS) and `scripts/docker.sh lint` (0 findings).
- Heavy first frame: implement `needsWarmUp()`/`warmUp(pg)`.

**3D assets (Blender):** read `documentation/blender_pipeline.md` first. Every mesh ships with a headless generator script in `tools/` (see `tools/heart_crown.py`, `tools/ghost_band.py`), exports Y-up triangles with no UVs, loads in `warmUp()`, and stays inside the laptop triangle budget given there. Processing's `loadShape` drops OBJ vertex colours, so baked lighting needs the scene's own loader (see `GhostBandRig.pde`).

### Audio

```java
analyzer.bass / .mid / .high / .master   // 0..1 band averages + overall level
analyzer.isBeat              // true on the tick a beat fires (BeatClock: steady, nod-along)
analyzer.beatPhase           // 0 on the beat -> 1 just before the next (smooth pulses); .bpm, .hasTempo
analyzer.kick / .bassLine / .vocals / .snare / .hats   // .level 0..1, .hit (tick), .sinceHit (s)
audio.fft.getAvg(i)          // FFT band i (log-averaged)
audio.beat.isOnset()         // same beats as analyzer.isBeat
audio.player.left.get(i)     // raw left channel sample (oscilloscope use)
```

Prefer `analyzer.*` over raw FFT. Instruments are frequency-range approximations (InstrumentLanes.pde). Press `/` for the beat debug scene: it draws exactly these values. Beat detection is measured with `scripts/beatbench/run.sh` (songs stay in gitignored `.beatbench/`).

Frequency band convention across scenes:
- **Bass:** bands `0` to `fftSize/6`
- **Mid:** `fftSize/6` to `fftSize/2`
- **High:** `fftSize/2` to `fftSize`

Always `lerp()` FFT values toward target - prevents per-frame flicker.

### Controller

`controller.read()` called once per frame. Scenes call `applyController(controller)`.

- **Sticks:** `lx, ly, rx, ry` - mapped to `0..width` / `0..height`
- **Triggers:** `lt`, `rt` - approx. `0..1` depression (absent axes stay `0`)

> [!WARNING]
> **Held State vs Rising Edge (CRITICAL)**
> Use correct button property to avoid flickering or flashing:
> - **`aButton`, `lbButton`, etc. (Held State)**: Use ONLY for sustained actions, chords (e.g. `c.chord(c.lbButton, c.rbButton)`), or continuous modifiers ("while A is held"). Always map to continuous value via `lerp()`:
>   `float target = c.aButton ? 1.0 : 0.0; effect = lerp(effect, target, 0.12);`
> - **`aJustPressed`, `lbJustPressed`, etc. (Rising Edge)**: Use ONLY for single-frame events - toggling menu, stepping array index, spawning quick particle burst. Returns true exactly *one frame*. Used for sustained behavior = instant flash and decay.

Scene **14 (Neural Weave)** uses extra global-key exclusions in `Music_Visualizer_CK.pde` so `B`/`G`/`X`/stick-clicks don't clash with scene bindings; see `documentation/neural_weave.md`.

### HUD System

Two overlay styles - don't mix both in same scene (causes double-HUD):

- `drawCodeOverlay(String[] lines)` - left-side dark panel, formula/educational text; toggled by `` ` ``
- `drawSceneControlsHUD(String[] lines)` - right-side green terminal panel, live control readout

### Crossfade

Transitions copy the outgoing scene picture on the GPU into `crossfadeBuffer` (`beginCrossfade()`; never `get()`, a full-window readback hitch), composite over new scene with decaying alpha for `CROSSFADE_SECONDS` (time, not frames). **Always call `blendMode(BLEND)` before composite step** - scenes using `ADD` or other modes corrupt overlay otherwise.

### Performance Notes

- **Object pooling:** `ParticleFountainScene` pre-allocates and recycles `Particle` objects to avoid GC stutter.
- **Render scaling:** Use `RENDER_SCALE` (e.g. 4×) for per-pixel Java loops - render at reduced resolution, scale up.
- FFT computed once in `draw()` before scene switch - never call `audio.forward()` inside scene.
- **Profiling:** F8 = live per-phase HUD; `FrameMetrics` records every session to `metrics/` (read with `python3 scripts/frame_report.py`); `MV_JFR=1 ./run.sh` for Java Flight Recorder. See `documentation/performance_profiling.md`.
- **High refresh (144 Hz):** vsync paces `draw()` to the display. Scenes render on 60 Hz logic ticks unless `rendersEveryFrame()` returns true; only opt in once every animation moves by elapsed time (see `ease()`/`fade()`/`beatThisTick()` in `UnderwaterReefScene`).
- **Heavy first frames:** implement `needsWarmUp()`/`warmUp(pg)` so the work happens behind the startup loading screen, not on a live switch.

## Releasing (git flow)

Versions are bare `X.Y.Z` tags; the tag is the only version source. Pushing a tag runs `release.yml` (Linux + Windows builds, then GitLab/Codeberg mirrors).

1. `git flow release start X.Y.Z` (or `hotfix start` from master).
2. Write the `CHANGELOG.md` entry by hand for people downloading the app: a short headline and a few plain-words bullets (Improved / Fixed / Moved), no scopes, file names or jargon. `python3 scripts/gen_changelog.py` prints the commits since the last tag as raw notes; it never edits the file. Commit `CHANGELOG.md`.
3. `scripts/docker.sh smoke` and `scripts/docker.sh export` (the pre-push hook runs both on a tag push, and skips any the same code already passed: stamps in `.docker-out/stamps/`, so run them once on a clean tree), plus a visual check with `./run.sh`. If any page in `documentation/architecture/` changed, `python3 scripts/render_diagrams.py` and commit the PNGs (the hook and `release.yml` refuse stale ones).
4. `git flow release finish -m "X.Y.Z - summary" X.Y.Z`, then one push: `git push origin master develop X.Y.Z`.
5. Watch the Release Build; every job (both builds, both mirrors) should be green.

CI uses Processing **4.5.2**, newer local installs differ: `scripts/check_reserved_names.py` catches names its grammar rejects (`record`, `to`, ...). The pre-push hook (`scripts/git-hooks/pre-push`) runs in Docker on 4.5.2 when the image exists, so it opens no window; without Docker it falls back to a local `./run.sh` smoke run. git-flow `release finish -m` passes the message through `eval`: no parentheses or apostrophes in tag messages.

## Library Dependencies

Bundled as zips in `Music_Visualizer_CK/libraries/` (upstream download links rotted). Install into the sketchbook with `bash scripts/build/ci-install-libs.sh`; the Docker image already has them. Attribution: `Music_Visualizer_CK/libraries/THIRD_PARTY_LICENSES.md`.
- **Minim** - audio analysis (FFT, beat detection, playback)
- **Game Control Plus v1.2.2** - Xbox 360 controller
- **Handy** - hand-drawn line aesthetic
- **PeasyCam** - 3D camera (Shapes3DScene only)
- **DashedLines** - dashed line rendering