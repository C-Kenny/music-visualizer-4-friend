# Known Issues & Learnings

## Mirror Code jobs failed on GitLab and Codeberg (fixed 2026-12-19)

**Symptom:** red "Mirror Code" runs after every release. Codeberg and GitLab rejected tags with `! [rejected] 3.2.0 -> 3.2.0 (already exists)`; GitLab also rejected `master` and `develop` with `fetch first`. Releases themselves were fine (judge them by the **Release Build** run).

**Cause 1, tags (both mirrors):** on a tag push, `actions/checkout` fetches the tag that started the run as a *lightweight* tag. The tag-triggered mirror run copied that to the mirrors, and every later run, holding GitHub's real *annotated* tag (same name, same commit, different object), was rejected. 2.10.0, 3.0.0, 3.1.0, 3.1.1 and 3.2.0 were affected. **Fix** (`mirror-code.yml`): `git fetch --force --tags origin` after checkout, and replace a mirror tag that is a lightweight copy of the same commit. A tag pointing at another commit still fails loudly.

**Cause 2, GitLab branches:** GitHub's history was rewritten on 2026-12-13 around 2.8.0 (same messages, new hashes). GitLab kept the old copy, so GitHub could no longer fast-forward it. **Fix:** one manual run of Mirror Code with `accept_rewrite` ticked. GitLab refused it at first (`You are not allowed to force push code to a protected branch`): "Allowed to force push" had to be switched on for `master` and `develop` under GitLab, Settings, Repository, Protected branches, for that one run. GitLab's old refs are kept locally under `refs/backup/gitlab-pre-rewrite/` in the lead's checkout.

**Lesson:** after any history rewrite on GitHub, run Mirror Code once by hand with `accept_rewrite`, or the mirrors stay red. A GitLab banner about SSO and HTTPS passwords is unrelated: the workflow uses a token.

## Controller axis naming (GameControlPlus on Linux)

**Problem:** Calling `c.stick.getSlider("lt").getValue()` or `"rt"` throws a `NullPointerException` - these named sliders don't exist on the Xbox controller config on Linux.

**Fix:** Use `"z"` for the combined trigger axis. LT and RT share one axis: `-1.0` = LT fully pressed, `+1.0` = RT fully pressed.

```java
try {
  float z = c.stick.getSlider("z").getValue();
  speedScale = map(z, -1, 1, 0.3, 2.2);  // LT=slow, RT=turbo (or invert as needed)
} catch (Exception e) { /* no trigger axis */ }
```

Always wrap in try/catch in case the axis doesn't exist on a different controller setup.

## Crossfade blend mode artifact

**Problem:** During crossfades between scenes, if the previous scene left the blend mode set to `ADD`, `EXCLUSION`, etc., the crossfade snapshot drawn with `tint()` + `image()` would composite incorrectly (flickering, wrong colours).

**Fix:** Explicitly call `blendMode(BLEND)` before the crossfade `image()` call.

## Double HUD on worm scenes

**Problem:** Scenes 3 (Worm Colony) and 9 (FFT Worm) have their own internal left-side HUD inside `drawScene()`. If `drawCodeOverlay()` is also called inside the switch case, two overlapping HUDs appear.

**Fix:** Remove `if (config.SHOW_CODE) drawCodeOverlay(scene.getCodeLines())` from case 3 and case 9. These scenes use `drawSceneControlsHUD()` (right-side panel) after the switch block instead.

## FFT Worm radius formula - "big circles" bug

**Problem:** Using `r = lerp(14, 3, t) + amp * 2.2` caused head segments to expand to 70+ px radius at high bass, merging the worm into a blob of overlapping circles.

**Fix:** Cap the radius and reduce the amplitude contribution:
```java
float r = constrain(lerp(14, 3, t) + amp * 0.5 + rip * 5, 3, 24);
```
Similarly, perpendicular wiggle amplitude should be small (`amp * 0.45`) to keep the worm silhouette intact.

## Scene accessibility - state numbers vs keyboard keys

**Problem:** States 10 and 11 can't be reached by number keys (only 1–9 supported) and were at the end of SCENE_ORDER where LB/RB cycling is awkward.

**Fix:** Use unused/lower state slots. Worm Colony moved to state 3, FFT Worm to state 9. SCENE_ORDER updated accordingly.

## Two watch.sh instances

**Problem:** Running `watch.sh` in a terminal tab AND having Claude spawn a background `watch.sh` simultaneously caused two Processing instances to launch on each file save.

**Fix:** Always kill all existing watch.sh instances before starting a new one. Only one should run at a time.

## pushStyle() does NOT save blend mode

Processing's `pushStyle()` / `popStyle()` saves most style attributes but **not** `blendMode()`. If a scene sets a non-standard blend mode, it must manually call `blendMode(BLEND)` to reset it before returning control.

## Halo2LogoScene performance

**Problem:** Per-pixel loops iterating `width × height` (e.g. 2560×1440 = ~3.7M pixels) in Java cause severe frame rate drops (~25fps).

**Fix:** Render at `1/RENDER_SCALE` resolution (RENDER_SCALE=4 → 1/16th pixels), then scale up with `image(frame, 0, 0, width, height)`. Adjust spatial frequencies in the shader-style loops by multiplying by RENDER_SCALE to compensate.

## Worm Colony - intensity tuning

Several beat effects were too intense and were removed/reduced:
- Full-screen vignette on beat → **removed**
- Radial burst ring (`beatRing`) → **removed**
- Head flash on beat → **removed**
- Glow aura: kept but very faint (`glowR = r * 1.7 + high * 0.4`, alpha `lerp(20, 5, t) + high * 0.6`)
- Beat response: only body thickness pulse + hue jolt remain

## Lessons that used to live only in one agent's memory

Moved here so every agent and model sees them, not just the one that learned
them.

### New worktree without `.devvolume` plays at full volume
The dev overrides (`.devvolume`, `.devsong`, `.devscene`, `.devmode`,
`.resolution`) are gitignored, so a fresh worktree has none of them and the
sketch plays the song at full volume. `scripts/dev/new-worktree.sh` copies
them from the main folder; if you make a worktree any other way, copy them
yourself before the first run.

### Volume changes what the analysis hears
Minim runs effects (our volume control included) *before* it fills the player
buffers that FFT and beat detection read. At 5% volume `analyzer.master`
dropped below every scene's thresholds and scenes felt dead.
`Audio.heardAtFullVolume()` undoes the volume for analysis. Any new analysis
of the player buffers must go through it.

### P3D: `strokeWeight` scales with `scale()`
In P3D a stroke wider than 1 is drawn as geometry in model space, so
`pg.scale(367)` turns a 1 px line into a 400 px bar. Multiply the vertex
coordinates by the size yourself and keep the matrix to translate and rotate.
Also batch many `point()` calls into one `beginShape(POINTS)`: each separate
call is its own draw.

### Scenes must use `pg.width`/`pg.height`, but most use `width`/`height`
A smaller scene buffer (the old low-power mode, 2.5.4) put every scene's
picture in the wrong place, because scenes centre on the window size, not the
buffer size. The buffer is the window size again since 2.5.6. Do not make it
smaller again until every scene uses `pg.width`/`pg.height` (and P3D cameras
and `RENDER_SCALE` loops are checked).

### Snap Processing: "Could not determine a temporary executable directory"
A snap update shipped `jspawnhelper` without its execute bit, so Java could
not start child processes and JOGL failed first. `run.sh`, `show.sh` and the
smoke test fall back to `-Djdk.lang.Process.launchMechanism=FORK` only when the
JDK they launch has that broken helper (`process_launch_options` in
`scripts/dev/processing.sh`). Fallback: `sudo snap revert processing`, or use the
project's own Processing (`bash scripts/dev/install-processing.sh`).

### FORK on a working JDK makes live mode judder (issue #42)
FORK was set unconditionally from 2026-12-04. `fork()` copies the page tables
of the whole JVM (GBs of heap plus GPU mappings) and the copy-on-write faults
afterwards stall the drawing thread for ~250 ms. Live mode starts small
processes every 2 s (`busctl` for NowPlaying, `pactl` for PlayerAudioCapture),
so every scene juddered in bursts: 140 slow frames a minute on a 41-scene live
tour against 3 with the JDK default (posix_spawn). It grew with the preload work
because a bigger JVM is slower to fork. File mode spawns almost nothing, so it
looked fine. Measure with `scripts/perf/desktop-ab.sh` (AUDIO=live STEP=6).

### Scripts must never change the computer's audio setup
`pactl set-default-*`, `systemctl`, killing sound servers: none of these in
project scripts. They persist past reboot and once left the user's audio
broken. Route only the visualizer's own stream (see `core/PulseRouting.pde`).
When the audio stack misbehaves, check the system logs before blaming our
code. Any `pactl` call from the sketch goes through `core/TimedShell.pde`.

### Must run on integrated graphics
The venue laptop class is a ThinkPad with Intel graphics. Design the cheap
path first (simple shaders, little overdraw), and offer a quality setting
for the expensive one, rather than assuming a gaming GPU.

### No song names anywhere public
Songs are copyrighted and private: no song or artist names in commits, board
posts, docs or screenshots. Capture screenshots with no song loaded and the
HUD hidden, then look at every image before committing.

### Skyboxes never ship
We may not hold the copyright on downloaded skybox packs. Releases use the
generated ones (`core/ProceduralSkybox.pde`); venues drop their own into the
user data folder. See `documentation/skybox_assets.md`.

### Venue network: bring your own router
The phone stream is LAN only, no internet. Venue Wi-Fi usually blocks
phone-to-laptop traffic (client isolation), so bring a travel router.
See `documentation/venue_network_setup.md`.

### Same speed at 60 and 144 Hz: watch out for per-frame state you did not write
The speed test once failed on a scene whose own code was fine: it read
`analyzer.spectrum`, whose peak tracking updates every frame, so the game
took different decisions at 60 and 144 fps. If a scene's logic ticks read an
audio value, check that value is itself computed per tick, or use a constant.

## Missed beats when a frame spans multiple audio ticks

A display running at 30 FPS can draw after two 60 Hz analysis ticks. Reading
only the latest kick in drawScene can lose the first tick's impulse. Multiplying
the last value by elapsed time cannot reconstruct it. Integrate cumulative
motion in onAudioTick, then interpolate with tickProgress in drawScene.
Use `SPEED_PROFILE=laptop scripts/docker.sh speed AstraScene` as an example.
The comparison checks simulated motion, not the device's actual frame rate.
