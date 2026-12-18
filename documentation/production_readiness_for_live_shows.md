# Production Readiness for Live Shows

Gap analysis for deploying the visualizer at raves, festivals, and other live
events. Ranked by blast radius - the top items are what turns a "cool demo"
into "I can book this."

Note: **live audio input (DJ mixer line-in / loopback) is excluded** from this
list for now - dev machine has no mixer. It remains the single biggest gap for
a real gig and must be addressed before the first booking. Track separately.

---

## Status as of 2026-05-06

- ✅ #1 Crash resilience - `SceneGuard` (try/catch + blacklist) + `FrameWatchdog` (>2s stall detection)
- ✅ #2 Fullscreen + display select - `DisplayManager` (F11, Ctrl+1..9, persisted)
- ✅ #3 Emergency kill switch - `KillSwitch` (Esc, Back+Start chord)
- ✅ #4 Strobe safety cap - `StrobeSafety` (F12, auto-on with fullscreen, persisted)
- ✅ #5 Tap tempo / BPM lock - `TempoLock` (`\` tap, `|` clear)
- ✅ #6 MIDI bridge - `MidiBridge` (F4 toggle, pad note → SCENE_ORDER)
- ⏳ #7 Operator HUD on secondary display - deferred, needs 2nd screen for testing
- ✅ #8 Setlist - `Setlist` (`]` next, `[` back, `}` auto, `{` reload)
- ✅ #9 Live text overlay - `TextOverlay` (F3 toggle, Shift+F3 layout)
- ⏳ #10 Preset snapshots - deferred, needs per-scene `getPreset/applyPreset` retrofit
- ✅ #11 Output recording to mp4 - `Recorder` (F5, ffmpeg subprocess pipe)
- ⏳ #12 Session settings file - partial (per-component prefs: `.display`, `.strobe`)

Remaining gating gap for actual gigs: live audio input (mixer line-in / loopback) - see `feature_audio_device_input` memory; deferred until DJ mixer hardware is on the dev rig.

## Status as of 2026-07-31

- ✅ #13a Drop prediction - `DropPredictor` pre-scans the whole track in a
  background thread (bass-band FFT energy contrast against its own rolling
  average, not raw waveform loudness) and produces ranked drop timestamps
  before the song finishes loading. Feeds `AutoSwitcher`, `AudioAnalyser`,
  `HourglassScene`, `ParalyzedScene` as before.
- ⏳ #13b Global drop choreography - `DropChoreographer` exists (trigger/
  timing/seek-resync logic, `z` toggle) and composites into the same buffer
  `StrobeSafety` samples so any effect it draws is automatically capped by
  the existing luma-jump/flash-rate safety limits. The first cut (a plain
  white full-screen flash) was too jarring on every scene. Replaced with a
  color-matched flash: `sampleDominantColor()` averages the scene buffer's
  own pixels (subsampled, pre-flash) and punches up saturation/brightness
  before compositing, so the pulse reads as an intensity hit of whatever's
  already on screen instead of a white-out. Still disabled by default
  (`enabled = false` in `DropChoreographer.pde`) pending visual approval -
  remaining candidates if this doesn't land: radial shockwave ring (no
  luminance spike at all), a brief PostFX burst (bloom/chromatic-aberration
  intensity bump), or a kinetic punch (zoom/shake, no brightness change).

## Status as of 2026-11-15 (pre-concert hardening)

Operator instructions and the full failure / fallback table live in
`documentation/show_day_runbook.md`.

- ✅ Whole-frame crash containment - `RenderGuard` wraps `draw()` and
  `keyPressed()`. Previously only `drawScene()` was guarded; an exception in
  audio, input, post-FX, HUD or a scene's `onEnter()` still stopped the render
  thread for good.
- ✅ Process supervision - `./show.sh` runs an exported build (no debugger
  attached, unlike `./run.sh`) and relaunches it on crash, hang or out of
  memory. `FrameWatchdog` now exits for a restart after a 20 s freeze.
- ✅ Session resume - `SessionState` restores scene, audio source, capture
  device and song position after a supervised restart, with no startup dialog.
- ✅ Audio signal-loss fallback - idle pulse on silent or missing live input,
  capture device retried every 10 s, file <-> device fallback in both
  directions. The sketch no longer exits when no audio can be loaded.
- ✅ `./preflight.sh` - read-only venue checklist.
- ⏳ Not yet verified on the real rig: the items above compile and the
  restart loop is tested with a stand-in process, but a rehearsal run through
  the runbook's "Before doors" list is still owed.
- ⏳ No long soak test (several hours) has been run for memory growth.

## Status as of 2026-12-14 - sound server stalls: known risk, NOT a blocker

Decision (2026-12-14): the sound-server stall is downgraded from go-live
blocker to a known risk, handled at the venue with the workarounds below.
The partial fix is parked on `bugfix/audio-startup-deadline` (not merged).

### What can go wrong

| # | When | What you see | Venue workaround |
|---|------|--------------|------------------|
| 1 | Sound server (PipeWire/PulseAudio) **frozen at launch** | develop/release builds: the app hangs on the loading screen forever (Java's device listing waits inside native ALSA code). The parked branch starts on the idle pulse instead and gets audio back once the server answers. | Run `./preflight.sh device` first; if `pactl info` does not answer within a second or two, restart the sound server (`systemctl --user restart pipewire pipewire-pulse wireplumber`), then launch. If the app is already stuck, quit it and relaunch. |
| 2 | Sound server **not running at launch**, started later | App starts and runs the idle pulse, but never finds an audio device, even after the server is back. Cause: ALSA defines its `default` device through the `pulse_load_if_running` hook (`/etc/alsa/conf.d/99-pulse.conf`), which runs once, when ALSA first loads its config; the config then stays cached for the life of the process. On a laptop with real sound hardware you may get a raw hardware device instead, bypassing PipeWire (so `live` speaker capture is lost). | Start audio first, then the visualizer. If the visuals run but ignore the music, quit and relaunch once the sound server is up. |
| 3 | Sound server **frozen or killed mid-set** | Picture keeps moving (Docker test 2026-12-13): only Minim's reader thread waits. Whether audio comes back by itself after a kill + restart is not verified. | If the visuals stop reacting after a sound-server hiccup, quit and relaunch (`./show.sh` resumes the session). |
| 4 | **USB interface unplugged** or real PipeWire stalls | Untested: the Docker container has PulseAudio and no real hardware. | Before doors: plug in, run a test track, and do not unplug the interface during the set. Rehearse an unplug once on the venue laptop to know what happens. |
| 5 | Dev only: `./run.sh` freezes on exit or startup | The Processing CLI debugger suspends every thread on an exception (see below). | Use `./show.sh` (exported build, no debugger) at a venue. |

### If it is picked up again

- Case 2 fix: call ALSA's `snd_config_update_free_global()` (through JNA, which
  Processing ships; check the exported build can load it) once the server
  answers, then list devices again. Fallback: exit cleanly and let `show.sh`
  relaunch.
- Re-test cases 1-3 on the exported build, not `./run.sh`.
- Docker repro script (modes `control`, `freeze`, `dead`): freeze/kill the
  container's pulseaudio before `./run.sh device`, resume at t=25 s, watch the
  `[Audio]` lines. Start the JVM with `-XX:+StartAttachListener` for `jcmd`.

## Status as of 2026-12-12 - (superseded 2026-12-14: no longer a blocker)

### Was a blocker: a stalled sound input can freeze live (device) mode

**What we saw:** the smoke test hung at startup in about half of its local
runs (3 of 6 on 2026-12-12). Each time the last line printed was
`[AUDIOTEST] DeviceMode opened device ... "default"`: reading the live input's
buffer (`audioInput.mix.get()`) never returned. Minim's buffer reads are
synchronized, and when the sound server (PipeWire/PulseAudio via ALSA) stops
delivering samples, the read waits forever. CI never hits it because its dummy
audio device always answers.

**Smoke test: NOT fixed yet.** A first attempt (run the probe on its own
thread, startup waits at most 3 s) still hung 2 of 2 runs, and the 3 s
warning never printed: the main thread is blocked too, probably on a lock
inside Minim/JavaSound that both threads share. Next step is a thread dump of
a hung run. The snap blocks `jcmd`/`jstack` (private /tmp) and Processing's CLI
swallows `kill -3` output, so run the sketch from an exported build, or the
Docker toolchain, to get one. Until then, push with `--no-verify` when the
pre-push hook hangs at "DeviceMode opened device"; CI's smoke test still runs.

**Update 2.7.0 (2026-12-12): likely trigger found and fixed, stall itself
still open.** The startup hangs followed unclean exits: after a copy was
force-killed (`kill -9`) or left running, the next launch hung; with each copy
stopped politely, 6 of 6 launches passed. Cause: Processing 4 calls
`dispose()` on quit and never the sketch's `stop()`, so the old tidy-up
(close Minim lines, stop ffmpeg/MediaMTX, servers) never ran and a dying or
stray copy could keep the sound device. 2.7.0 moves it to `shutdownCleanly()`,
called from `dispose()` and a shutdown hook (SIGTERM), once, with a 3 s
deadline. Verified: Q, window close, SIGTERM and the Docker smoke test all
log `[Exit] tidy-up done` within 1 s and leave nothing running. A
`StallReporter` now writes `stall_audio_device_probe.txt` (thread dump) if the
probe passes 8 s, so the next real hang leaves evidence.

The venue risk below is NOT fixed by this (but see the 2026-12-13 update: a stall
mid-set did not freeze `draw()` in Docker): a sound server that stalls mid-set
was expected to block `draw()`.

**Why it matters at a venue:** live input mode (`./show.sh device`) reads the
same buffer every frame on the drawing thread (`Audio.getMix()` returns
`audioInput.mix`, which the FFT reads each frame). If the sound server stalls
mid-set, the same lock blocks `draw()`: the picture freezes until
`FrameWatchdog` exits after 20 s and `show.sh` relaunches. That is a 20 s
frozen screen, and it may repeat if the stall persists.
Not yet reproduced in live mode, but it is the same code path.

**Fix sketch (own `bugfix/` branch):**
- Read the live input on a dedicated audio thread; hand finished sample
  blocks to `draw()` through a lock-free handoff (double buffer or ring
  buffer). `draw()` must never wait on Minim's lock.
- If no new block arrives for ~500 ms, treat it as signal loss: reuse the
  existing idle-pulse fallback and retry the device, so the picture keeps
  moving instead of freezing.
- Test: simulate a stalled input (e.g. suspend the source with `pactl
  suspend-source`, or a stub input that blocks) and confirm frames keep
  flowing and the no-signal badge shows.
- Add it to the runbook's "Before doors" list once fixed.

### Update 2026-12-13: Docker stall test changes the picture

Tested in the Docker toolchain by suspending (`SIGSTOP`) or killing the
container's own PulseAudio while the sketch ran in DEVICE mode, with thread
dumps from `jcmd` (start the JVM with `-XX:+StartAttachListener`, or a wedged
JVM will not answer).

| Case | Result |
|------|--------|
| Sound server frozen 15 s mid-set | Picture keeps moving. Only Minim's reader thread waits (inside `DirectTDL.read`); the buffer lock `draw()` uses is not held. The theory above is wrong for this case. |
| Sound server killed mid-set, restarted 15 s later | Picture keeps moving. |
| Sound server frozen before launch | Startup hangs forever, still stuck after the server resumes. |

Startup hung in two layers:

1. **`pactl` with no time limit - FIXED (bugfix/pactl-timeout).**
   `healPulseDefaultSource()` ran `pactl` in `setup()` and waited on
   `readLine()` forever. The same pattern was in the audio source picker
   (`AudioSourceSwitcher.runShell`, drawing thread, mid-set) and
   `Streamer.detectPulseMonitor`. All three now go through
   `runShellWithTimeout()` (`src/core/TimedShell.pde`): 2 s limit, kills the
   command and its children, returns null so callers skip the step.
2. **Java's sound system listing devices - OPEN.** Next,
   `AudioDeviceSelector.refresh()` -> `AudioSystem.getMixerInfo()` blocks in
   native ALSA code (`DirectAudioDeviceProvider.nGetNumDevices`, through the
   ALSA Pulse plugin) while holding a JavaSound class lock. Native code cannot
   be interrupted, and any other JavaSound call (Minim included) would wait on
   the same lock. Fix direction: do the first JavaSound contact (device list +
   opening the input) on a background thread with a deadline; if it misses
   the deadline, start with the idle-pulse picture and no JavaSound, and show
   an "audio unavailable" badge instead of a frozen window.

Not covered by the container: real PipeWire, and a USB interface stalling or
being unplugged. Recheck those on the venue laptop.

### Dev-only: `./run.sh` freezes come from the Processing debugger

`./run.sh` starts the sketch through `processing cli`, which attaches to it as
a debugger (JDWP, `-agentlib:jdwp=...suspend=y`) to report exceptions. When an
exception fires at a bad moment, the debugger suspends **every** thread and
sometimes never resumes them. Proven with `gdb` on 2026-12-13
(`ThreadSelfSuspensionHandshake` in the suspended threads):

- **SIGTERM exit:** JOGL throws while closing its window; the debugger
  suspends `CleanShutdown` and the shutdown hook, so `[Exit] tidy-up done`
  never prints and the process never exits. Reproduced 3 of 3 times.
- **Docker "frozen at launch":** the drawing thread blocked over 5 s, JOGL
  threw "Waited 5000ms", the VM was suspended, so a `join(5000)` never
  returned and `jcmd` could not attach. It looked like a JVM-wide wedge.

`./show.sh` runs an exported build with no debugger, so a venue run should
not hit this. Debug recipe: the snap blocks `jcmd` and swallows `kill -3`, but
`gdb -p <pid> -batch -ex "thread apply all bt 14"` works.

---

## Critical - will ruin the set if missing

### 1. Crash resilience
Any uncaught exception inside a scene currently kills the whole sketch. Mid-set
crash = black screen + audience sees you restart the laptop.

**Fix sketch:**
- Wrap each `scene.drawScene(pg)` call in `try/catch`.
- On exception: log full stack trace to a rotating log file, render a clean
  "scene N unavailable" black card for a few seconds, then auto-cycle to the
  next scene in `SCENE_ORDER`.
- Optional: freeze the offending scene ID for the rest of the session so it
  isn't re-entered by accident.
- Add a watchdog thread that detects >2s frame stalls and force-resets to a
  safe scene.

### 2. Fullscreen + display selection hotkey
Currently windowed. At a venue you plug into a projector/LED wall as a second
display and want output there, not on the laptop.

**Fix sketch:**
- `F11` or `Alt+Enter` - toggle fullscreen on current display.
- `Ctrl+1` / `Ctrl+2` / `Ctrl+3` - move the sketch window to display 1/2/3.
- Persist the last-used display index in a settings file.
- Remember to hide the OS cursor when fullscreen on the output display.

### 3. Emergency kill switch (fade-to-black)
Venues demand an instant way to black the screen (wardrobe malfunction,
technical issue, house lights need to come up, etc.).

**Fix sketch:**
- `Esc` - smooth 300 ms fade-to-black and hold. Re-press to fade back.
- Also exposable via MIDI cue button and controller combo (e.g. Back+Start).
- Critically: this must bypass any scene logic - draw black directly over the
  final `sceneBuffer` composite.

### 4. Strobe / flash safety cap
Many venues (UK, EU, parts of US) require epilepsy-safe output. Photosensitive
seizure thresholds are roughly: no more than 3 full flashes per second, and
brightness delta capped over a 100 ms window.

**Fix sketch:**
- Global `StrobeSafety` filter applied to the final composite. Track luminance
  delta over a 100 ms sliding window; if it exceeds threshold, blend in a
  damped version of the previous frame to flatten the spike.
- Toggleable per-venue via HUD / settings. Off for private/home use, on by
  default when fullscreen is engaged.

**Status (2026-12-15, after the 144 Hz work):** the first version did not
hold the limit at any frame rate. It mixed in the raw previous frame, which
only blurred the first frame of each flash, and its flash counter only
watched the whole-screen average crossing one brightness level. A 10 Hz
white strobe reached the screen as 10 flashes per second at 60 and at
144 fps. The rewrite (`FlashLimiter` in `StrobeSafety.pde`):
- counts WCAG 2.3.1 transitions (10% relative-luminance swings, and the
  saturated-red measure for red flashes) per tile of a 4x3 grid, in real
  seconds, on the picture actually shown;
- when a tile already had 3 flashes in the last second, mixes the previously
  shown picture back in until that tile cannot flash again (a full hold
  repeats the last picture and never flashes);
- eases big single jumps by the same amount per second at any frame rate.
An off-screen test of the same class (square strobes 4-12 Hz, red strobe,
grey pulse, one-tile strobe; at 60, 144 and jittery 60-90 fps) shows at
most 3.0 flashes in any second, against 4.5-12.5 before.

Known gaps: the 64x36 probe misses flashes in small or thin shapes between
sample points; a pattern whose halves flash in opposite phase inside one
tile (fine checkerboard) averages out and is not seen; the HUD, text overlay
and scene crossfade are drawn after the filter. The drop flash
(`DropChoreographer`) is composited before the filter, so it is limited.

---

## Important - looks amateur without these

### 5. BPM lock + tap tempo
Minim's beat detector drifts on four-on-the-floor house/techno. Beat-synced
scenes (crossfades, TriggerEngine drops) go off-grid, which reads as broken.

**Fix sketch:**
- `T` - tap tempo. Four taps → average BPM. Ten taps → lock.
- While locked, replace onset-based beat detection with a metronome seeded
  from the lock moment. Onsets can still kick the visual pulse but timing grid
  is authoritative.
- HUD shows current BPM + "locked / following" status.
- `Shift+T` - clear lock.

### 6. MIDI controller support
Xbox pad is fine for you, but industry-standard VJ rigs use Launchpad /
APC40 / Ableton Push. A gig operator may want to run your visualizer without
learning a gamepad.

**Fix sketch:**
- Add MIDI input via `themidibus` or `javax.sound.midi`.
- Pad grid → scene select (8×8 = 64 scene slots, with color feedback).
- Faders → per-scene macro params (density, zoom, threadWarp, etc.).
- Encoder knobs → hue shift, BPM nudge, strobe-cap threshold.
- Config file maps MIDI CC to logical parameter name so any device can be
  mapped without code edits.

### 7. Operator-only HUD on secondary display
Audience sees clean visuals. Operator sees BPM, scene queue, FPS, audio level,
active TriggerEngine values, next-up scene, controller state, strobe-cap
warnings.

**Fix sketch:**
- A second `PGraphics` window (or overlay on operator display only) rendering
  the control panel.
- Main `sceneBuffer` stays pure.
- When fullscreen is on display 2 (projector), display 1 (laptop) becomes the
  operator HUD automatically.

### 8. Setlist / scene queue
At a gig you pre-plan the scene arc: opener, build, peak, breakdown, cooldown.
Manual scene jumping during peak time is error-prone.

**Fix sketch:**
- Plain-text setlist file: `setlist.txt` with one scene ID or scene name per
  line, optional `@BPM` and `@duration` annotations.
- `N` advances the queue to the next entry with crossfade.
- Auto-advance option: when annotated with `@duration 90s` or `@bars 32`.
- HUD shows now / next / next-next.

---

## Polish - makes everything feel pro

### 9. Live text overlay
DJ name, track title, gig name, sponsor logo. Fade in/out on hotkey so the
overlay doesn't distract during peaks.

**Fix sketch:**
- Overlay layer composited after scene render but before strobe safety.
- Source: `text_overlay.json` reloaded on change (live edit during set).
- `O` toggles; `Shift+O` cycles layouts (top-left, bottom-center, ticker).

### 10. Preset snapshots
Per-scene knob state (density, hue, warp, figure style, blend mode, etc.)
saved to named slots. Recall instantly without rebuilding by hand.

**Fix sketch:**
- Each scene exposes `getPreset()` / `applyPreset(Map)` returning its own
  parameter state.
- `Ctrl+S` saves the current scene's state to a slot; `1–9` recalls.
- Presets stored per-scene in `presets/scene_NN.json`.

### 11. Output recording to mp4
Capture the final composite to disk for highlight reels and social posts.

**Fix sketch:**
- Processing's `VideoExport` library or a ffmpeg pipe from `sceneBuffer.save()`
  frames.
- `R` starts/stops, HUD shows red dot + elapsed time.
- Write at half-resolution, 30 fps, so the recorder doesn't starve the render
  loop.

### 12. Session settings file
One place for all the above: preferred display, locked BPM, strobe cap
threshold, MIDI device name, operator HUD toggle. Not committed - lives
alongside `.devmode` and friends.

---

## Suggested work order

1. Crash resilience (#1) - underpins everything else; we should not ship new
   features on top of a sketch that can crash mid-scene.
2. Emergency kill switch (#3) - cheapest to add, massive safety win.
3. Fullscreen + display selection (#2) - unlocks actual projector testing.
4. Strobe safety cap (#4) - required before any public show.
5. Tap tempo / BPM lock (#5) - beat-sync work compounds once the grid is
   reliable.
6. Operator HUD + setlist (#7, #8) - together these turn the visualizer into a
   real instrument.
7. MIDI (#6), overlays (#9), presets (#10), recording (#11) - rolling polish.

Live audio input (excluded above) should be tackled the moment a DJ mixer or
loopback device is available for dev - it is non-negotiable for an actual
booking.
