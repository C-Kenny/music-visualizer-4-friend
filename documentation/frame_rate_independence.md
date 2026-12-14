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

## Done for a scene

1. Every frame-tied spot in the scene's files converted or listed as left on
   purpose.
2. `boolean rendersEveryFrame() { return true; }` added to the scene class.
3. `scripts/docker.sh compile` passes.
4. A short note in your report: what was tricky, and anything to check by eye.

`UnderwaterReefScene` (and the Canada reef) were the first converted, with
their own `ease()`/`fade()`/`beatThisTick()`; they keep them.

## Test mode

`MV_FIXED_FPS=144` makes every draw exactly 1/144 s of pretend time, so runs
at 60 and 144 can be compared frame by frame at the same moments
(`scripts/test/speed-test.sh`).
