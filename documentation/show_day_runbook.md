# Show Day Runbook

How to run the visualizer in front of an audience, what it does by itself when
something breaks, and what the operator does when it cannot fix itself.

## Launch

```bash
./preflight.sh device     # read-only checks; fix every FAIL line
./show.sh device          # live audio input, supervised
./show.sh                 # file playback (startup dialog), supervised
./show.sh --no-build      # reuse the last build - fast relaunch at the venue
```

Then press **Ctrl+Enter** (fullscreen + strobe safety). Display choice and
strobe setting are remembered, so do this once at soundcheck.

With strobe safety on, a scene that flashes faster than 3 times a second
(on the whole screen or any twelfth of it) is held back: the picture briefly
freezes or ghosts between the allowed flashes. That is the limiter working,
not a hang. The badge then reads "dampening".

Use `./show.sh` on stage, never `./run.sh`. `run.sh` goes through Processing's
runner, which attaches a Java debugger. That debugger has crashed the whole
JVM before (the `hs_err_pid*.log` files in the repo root). `show.sh` runs a
standalone build with no debugger and relaunches it if it dies.

Build once at home or at soundcheck, then use `--no-build` so a relaunch does
not depend on Processing being healthy on the day.

Stop the show with **q** in the sketch window or **Ctrl+C** in the terminal.
Anything else that ends the process is treated as a crash and it comes back.

## What recovers by itself

| Failure | What the audience sees | Mechanism |
|---|---|---|
| A scene throws an exception | "scene recovering" card for 1 s, then the scene retries. After 3 failures it is skipped for the session. | `SceneGuard` |
| A scene's controller / enter / exit code throws | Same as above | `enterSceneSafely`, input guard in `drawFrame()` |
| A scene hangs for more than 2 s | Picture freezes, then jumps to the next scene | `FrameWatchdog` |
| Post-FX fails (shader, GL buffer) | Effect turns off, scene keeps playing | guard around `postFX.process` |
| Recorder or LAN stream fails | Nothing; that feature stops | per-subsystem guards |
| HUD, overlay, audio analysis or key handler throws | At worst one skipped frame | `RenderGuard` around the whole frame |
| Frames keep failing for about 3 s | About 3-5 s of desktop or black, then back on the same scene | `RenderGuard` asks `show.sh` to restart |
| Render thread frozen for 20 s | Frozen picture, then restart as above | `FrameWatchdog` hard-stall |
| JVM crash, out of memory, driver crash | Restart as above | `show.sh` relaunch loop |
| Live input goes silent for 10 s (cable, muted channel) | Audio-driven pulses stop unless the operator enabled the synthetic fallback | idle pulse in `Audio.forward()` |
| Capture device missing at launch | Silence by default. The input is retried every 10 s and picked up when it appears | `retryMissingCaptureDevice()` |
| Capture device fails and a song is queued | Falls back to file playback | `loadSongToVisualize()` |
| No playable audio file | Falls back to live input, then silence by default | `fallBackToLiveInputOrIdlePulse()` |
| A song file is corrupt | Next song in the folder is tried | `loadSongToVisualize()` |

A restart resumes the scene, audio source, capture device and (file mode) song
position from `session_state.txt`, written every 2 s. If the sketch crashes
twice within 30 s of launching, the saved scene is assumed to be the cause and
it starts on the default scene instead.

The audio badge (bottom right) shows `NO SIGNAL - idle pulse running` while
the optional fallback is active. Set `MV_IDLE_PULSE=1` before launch to enable it.

## What needs the operator

| Symptom | Do this |
|---|---|
| Anything on screen that must not be | **Esc** (or controller Back+Start): fade to black. Esc again to restore. Works even when the rest of the frame is failing. |
| `NO SIGNAL` badge | Check the cable and the desk send. **'** opens the source picker. |
| Visuals too hot / too flat on live input | **+ / -** adjust input gain |
| Wrong screen after a restart | **Ctrl+1..9** picks the display, **F11** toggles fullscreen |
| A scene looks wrong but has not crashed | Skip it: **RB** / number keys / **Tab** scene switcher |
| It keeps restarting | Ctrl+C, then `./run.sh` on a known-good scene as a last resort. Read `.show/logs/`. |
| Projector lost signal | Not us: check HDMI and the projector input. The laptop keeps rendering. |

## Smoother frames (try at rehearsal)

`MV_GC=zgc ./show.sh device` uses a low-pause garbage collector. In headless
tests it cut memory clean-up pauses from 10-22 ms to under 1 ms, which removes
small hitches at 144 Hz. It is not the default yet: rehearse the set with it on
the venue laptop, then compare `python3 scripts/frame_report.py` (the "missed"
column) against a run without it. Keep whichever drops fewer frames.

## Before doors

1. `./preflight.sh device` shows no FAIL lines. Read its WARN lines too:
   - **Display:** the projector should run at its fastest rate (144 Hz at our
     venues). A projector left at 60 Hz looks fine but judders on every pan.
   - **Graphics:** a FAIL on "software rendering" means the graphics driver is
     not loaded. Don't play the show on it.
   - **Power profile:** `power-saver` throttles the graphics. Switch it with
     `powerprofilesctl set performance`.
   - **Last session:** the scenes that dropped frames on this machine at the
     last rehearsal. Take them out of the setlist or lower their settings.
2. Laptop on mains power, notifications off, Wi-Fi off unless phone control or
   the LAN stream is in use.
3. `./show.sh device`, Ctrl+Enter, confirm the picture is on the right screen.
4. Play audio through the desk: badge shows `AUDIO DEVICE` and the gain settles.
5. Pull the audio cable for 15 s: verify silence or the selected fallback. Plug it back and verify signal recovery.
6. Rehearse the kill switch: Esc, Esc.
7. Rehearse a crash: `pkill -f 'java.* Music_Visualizer_CK'`. It should be back
   on the same scene within a few seconds.
8. Run the full setlist once at soundcheck. Any scene that ends up in the
   red blacklist badge should be taken out of the rotation for the night.
   Then quit and run `./preflight.sh` again: its "Last session" line now
   lists any scene that dropped frames during that run.

## Where the evidence goes

- `.show/logs/show-<time>.log` - everything the sketch printed, plus one line
  per launch and exit with the exit code.
- `.show/logs/hs_err_<pid>.log` - JVM crash reports.
- `Music_Visualizer_CK/crash_log.txt` - stack traces from every guard.

## Known limits

- A restart takes a few seconds and the audience sees the desktop meanwhile.
  Set a black wallpaper and hide the desktop panels on the output display.
- While the window is minimised the render loop stops; that is not treated as
  a hang. Keep the window on the output display.
- Nothing here protects against the laptop, GPU or projector itself failing.
  For a headline slot bring a second laptop with the same build and a way to
  switch inputs.
