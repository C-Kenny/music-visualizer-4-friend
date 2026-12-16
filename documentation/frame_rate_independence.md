# Frame rate independence

Scenes used to move "per frame at 60 fps". Drawn at 144 fps they would run
2.4 times too fast, so the frame loop only draws them on 60 Hz logic ticks,
and on a 144 Hz projector they judder. Converting a scene makes it move by
elapsed time, so it can draw on every screen refresh and look the same at any
frame rate.

The helpers live in `src/core/FrameClock.pde`. At exactly 60 fps each one
returns the old number, so **a converted scene looks identical at 60 fps**.
That is the test: same look, same speed, smoother.

## Where code runs

| Code | Runs | Convert? |
|---|---|---|
| `drawScene()` and everything it calls | every drawn frame (60-240 per second) | **yes** |
| `applyController()`, `onEnter()`, key handlers | 60 Hz logic tick or once | no, leave as is |

If a helper method is called from both, look at what it does per call.

## The conversions

| Per frame at 60 fps (old) | Any frame rate (new) |
|---|---|
| `x = lerp(x, target, 0.1)` | `x = lerp(x, target, ease(0.1))` |
| `angle += 0.02` | `angle += stepAt60(0.02)` |
| `x += vx` (vx in pixels per 60 fps frame) | `x += stepAt60(vx)` |
| `vy += gravity` | `vy += stepAt60(gravity)` |
| `speed *= 0.95` | `speed *= decay(0.95)` |
| `life -= 2` / `alpha -= 5` | `life -= stepAt60(2)` |
| `x += random(-2, 2)` (random shake each frame) | `x += jitterAt60(random(-2, 2))` (scales by the square root of time) |
| `if (random(1) < 0.1) spawn()` | `if (chance(0.1)) spawn()` |
| spawn 3 particles every frame | `spawnDebt += stepAt60(3); while (spawnDebt >= 1) { spawn(); spawnDebt--; }` |
| `sin(frameCount * 0.05)` / `noise(frameCount * 0.01)` | `sin(animationFrames() * 0.05)` |
| `if (frameCount % 30 == 0)` | field `Every halfSecond = new Every(0.5);` then `if (halfSecond.ready())` |
| `if (analyzer.isBeat)` | `if (beatOnce())` |
| `if (analyzer.kick.hit)` (any `.hit`, `audio.beat.isOnset()`) | `if (analyzer.kick.hit && newTick())` |
| `frameCount` used as a counter, e.g. `frameCount - startFrame > 120` | seconds: `sceneSeconds() - startSeconds > 2.0` |

Leave alone:
- `random()` for one-off choices (pick a colour, a start position).
- `millis()`, `System.nanoTime()`, `analyzer.beatPhase`: already time.
- `lerp(a, b, t)` used to **mix** two values (colour blend, positions along a
  line), not to chase a target over frames. Only chasing lerps get `ease()`.
- Smoothing of audio that is read once per tick in `applyController()`.

Keep the old 60 fps number in the call: `ease(0.1)`, not a new constant. If a
constant is named, keep its name (`ease(BASS_SMOOTHING)`).

## Tricky cases (check each one by eye)

- **Trails** made by painting translucent black each frame
  (`fill(0, 20); rect(0, 0, w, h)`): the fade per frame must shrink at high
  fps. `fill(0, 255 * ease(20 / 255.0))`. Alpha is 8 bits, so small values
  round badly at 144 fps: an alpha of 10 becomes 4. Under about 6 the trail
  never fully clears. Note any such spot in your report.
- **Accumulating drawings** (scene never clears and adds shapes every frame)
  get denser at high fps. Scale what is added per frame, or add on `newTick()`.
- **Physics** with springs or collisions: many small steps are fine; if the
  scene steps a simulation `n` times per frame, keep that per tick by running
  it when `newTick()` is true, or scale `n` with `stepAt60(n)`.
- **Ring buffers / history** pushed every frame (waveform trails, ribbons):
  push on `newTick()` so the history still covers the same seconds.
- `pow`, `exp(-k)` per frame: `exp(-k)` per frame becomes `decay(exp(-k))`.

## Simulate per tick, draw every frame

Some motion cannot be scaled by frame length and stay exact: stiff springs,
chaotic steering, anything driven by audio values (they only change on 60 Hz
ticks, and at 144 fps a tick lasts 2 or 3 frames, so per-frame sums weight
ticks unevenly). For those, keep the tuned 60 Hz step and slide the drawing:

```java
if (newTick()) stepSimulation();          // exact old numbers, 60 times a second
float ahead = tickProgress();             // 0..1: how far into the next tick we are
drawAt(x + stepX * ahead, y + stepY * ahead);   // smooth at any frame rate
```

Used by DeepSpace, FFTWorm, Antigravity, ParticleFountain, KartRace (race),
GravityStrings and DotMandala (springs). Games keep their rules this way too.

## Done for a scene

1. Every frame-tied spot in the scene's files converted or listed as left on
   purpose.
2. `boolean rendersEveryFrame() { return true; }` added to the scene class.
3. `scripts/docker.sh compile` passes, `scripts/docker.sh lint <file>` is
   clean (or each finding marked `// fps-ok: reason`), and
   `scripts/docker.sh speed <scene>` passes (see Checks below).
4. A short note in your report: what was tricky, and anything to check by eye.

`UnderwaterReefScene` (and the Canada reef) were the first converted, with
their own `ease()`/`fade()`/`beatThisTick()`; they keep them.

## Test mode

`MV_FIXED_FPS=144` makes every draw exactly 1/144 s of pretend time, so runs
at 60 and 144 can be compared frame by frame at the same moments
(`scripts/test/speed-test.sh`).

## Checks

Three automated checks, all headless (no window on your screen).

**Lint** - `scripts/docker.sh lint [--warn] [--all] [files]` (plain Python on
the host, no Docker). For every scene file that opts in
(`rendersEveryFrame()` returns true) it lists lines that still look
frame-tied: `frameCount`, a chasing `lerp(x, target, 0.1)` without `ease()`,
`+=`/`-=` of a constant without `stepAt60()`, `*= 0.9` without `decay()`,
`random(1) <`, `analyzer.isBeat` / `.hit` / `isOnset()` without `newTick()`
or `beatOnce()`, and `System.nanoTime()` (use `frameNanos()`). Code in
`applyController()`, `onEnter()`, `onExit()`, key handlers and constructors
is skipped. It reads text, so it has false alarms: end a line deliberately
left as is with `// fps-ok: reason`. `--all` also checks scenes that have not
opted in yet (handy before converting one). Exit 1 if anything is found.
`UnderwaterReefScene.pde` (and the Canada reef in it) is skipped.

**Speed test** - `scripts/docker.sh speed <scene>[,<scene>...]` (names or
numbers, like `.devscene`). Renders the scene twice in test mode, at a pretend
60 and a pretend 144 fps, saves the scene picture at 2.25, 4.25, 6.25 and 8.25 pretend
seconds and compares each pair (`scripts/test/speed-compare.py`). The score
is how much of what is on screen differs, in percent of the picture's
brightness; PASS at 20% or less. About 1.5-2.5 minutes per scene. Pictures and
logs land in `.docker-out/speed/<scene>/`; look at a FAIL pair side by side.

In test mode (`MV_FIXED_FPS`) everything a scene can read follows pretend
time, so two runs differ only by frame rate: logic ticks come from the draw
number, `millis()` and the beat clock read pretend time, audio analysis hears a
synthetic pulse indexed by tick (not the song), `random()`/`noise()` are
seeded when the scene starts, and the param autopilot and frame-stall recovery
are off (`src/core/SpeedTestMode.pde`). `System.nanoTime()` cannot be faked: a
scene that times itself with it must use `frameNanos()` instead, or it fails.
Options: `SPEED_CAPTURE_SECONDS=1,3,5`, `SPEED_RESOLUTION=960x540`,
`SPEED_THRESHOLD=25`, and `MV_FORCE_EVERY_FRAME=1` to draw the scene on every
frame even if it has not opted in (shows what converting it would need).

For slower machines run `SPEED_PROFILE=laptop scripts/docker.sh speed AstraScene`.
This compares 30 and 60 FPS at 2.2, 4.2 and 6.2 seconds, all exact frame
boundaries at both rates. The default comparison remains 60 and 144 FPS.
Both profiles use the same difference threshold. A simulated comparison
checks motion consistency. Verify actual frame times on the target hardware.

Calibration (worst score of the four moments, 640x360):

| Scene | Run | Score |
|---|---|---|
| WormScene (unconverted) | normal (draws on ticks) | 0.0%, PASS: runs are identical |
| CoastGlobeScene (timed by `millis()`) | forced every frame | 2.3%, PASS |
| ShaderTunnelScene (timed by `millis()`, audio smoothing still per frame) | forced every frame | 13.7%, PASS |
| BeatDebugScene (history scrolls per frame) | forced every frame | 45%, FAIL |
| WormScene (unconverted) | forced every frame | 53%, FAIL |
| NZReefScene (timed by `System.nanoTime()`) | normal | 151%, FAIL until it uses `frameNanos()` |

**Smoke subset** - `scripts/docker.sh smoke --scenes worm,CoastGlobe` runs the
smoke test on only those scenes (about 20 s instead of the whole list). A name
that matches no scene is a failure. Combine with `--full` for every input.
