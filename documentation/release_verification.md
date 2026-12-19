# Release verification: headless checks, then the real GPU

Nothing is merged into `develop` or tagged until it has run cleanly **on real
hardware**, not just in Docker. This page is the checklist, and the reason it
exists.

## Why: the 2026-12-19 incident

The background shape loading on `perf/frame-pacing` passed every headless
check: compile, smoke on the affected scenes, speed, lint and a Docker
experiment that drew the shapes correctly. On the user's GPU it crashed three
scenes in the first minute (the crash guard switched off the start screen, NZ
Reef and Canada Reef for the rest of the session).

The cause only showed up with the real timing: Processing gives an offscreen
renderer the main window's tessellator, so the background thread and the
draw thread were corrupting each other. Docker's software renderer is slower
and different, so the race rarely fired there. Headless checks prove that the
code builds and runs; they do not prove it behaves under the venue's timing,
driver and frame rate. Hence two gates.

## Gate 1: headless (Docker, safe while someone uses the screen)

Run from the branch to be released, on a clean tree:

```bash
python3 scripts/check_reserved_names.py          # names Processing 4.5.2 rejects
python3 scripts/gen_scene_list.py --check         # scene list doc up to date
python3 scripts/gen_controls_doc.py --check       # controls doc up to date
scripts/docker.sh compile
scripts/docker.sh lint                            # 0 findings
scripts/docker.sh smoke --full                    # every scene, whole matrix
scripts/docker.sh speed MeridianScene,NZReefScene,CanadaReefScene,GhostBandScene,MilkDropScene
MV_DEMO_MODE=1 scripts/docker.sh soak --cycles 3  # long run, synthetic pad input on every scene
scripts/docker.sh export                          # the Linux release build
```

All must PASS. The soak checks memory, threads and open files for leaks over
many scene switches; `MV_DEMO_MODE=1` drives each scene with stick sweeps and
beat-timed button taps, so input paths run too.

## Gate 2: the real GPU (needs the screen: ask before launching)

Agents share one monitor: only launch when the person at the computer says
so. Record everything:

```bash
MV_JFR=1 MV_STARTUP_SCREEN=1 ./run.sh 2>&1 | tee /tmp/gpu-check.log
```

At the computer, in this order:

1. Let the start screen finish preparing. Move the mouse and the sticks
   while it prepares: it must stay smooth.
2. Press Start. Visit every scene the change touches, then step through the
   whole rotation with LB/RB, a few seconds each.
3. Open and close the song chooser, Settings and the audio menu once.
4. Close the window normally (not Ctrl+C), so the recordings are written.

Then read the evidence (an agent can do this):

```bash
# 1. Errors: must be none
grep -E "Exception|GLException|Tessellation Error|\[GUARD\]|failed" /tmp/gpu-check.log
# 2. Crash log: no new entries since the launch
tail -50 Music_Visualizer_CK/crash_log.txt
# 3. Frame times per scene (newest session)
python3 scripts/frame_report.py "$(ls -t Music_Visualizer_CK/metrics/frames-*.json | head -1)"
# 4. Only for slowness: the flight recording in profiles/ (see performance_profiling.md)
```

**Pass** means all of these:

- No exception, GL error or `[GUARD]` line in the log, and no new
  `crash_log.txt` entries.
- No scene blacklisted (`[GUARD] ... blacklisted`).
- Every `[WARMUP]` line ends without "failed".
- Frame report no worse than the last release's run on the same machine:
  typical frame (p50) and 95th percentile per scene, missed refreshes. A
  performance change must beat it.
- The person at the computer saw nothing wrong.

Fail on any point: fix, then repeat **both** gates. Keep the failed log
(copy it out of `/tmp`): it is the debugging record.

## Gate 3: the venue laptop, before the show

The release build, not the dev sketch: `./preflight.sh` (read-only checks),
then `./show.sh`. Run one full rotation and a song with the real audio
source. The show launcher keeps everything in `.show/logs/`:

| File | What |
|---|---|
| `.show/logs/show-<date>.log` | every line the visualizer printed, all relaunches |
| `.show/logs/hs_err_pid*.log` | a Java crash, if the whole program died |
| `crash_log.txt` (user data folder) | every scene failure and frame stall, with its stack |
| `metrics/frames-<session>.json` (user data folder) | frame times per scene for that session |

Bring those back after the festival: they are how a problem seen on stage
gets fixed.

## Who signs off

The agent that owns a change runs Gate 1 and reads Gate 2's evidence. The
person at the computer runs Gate 2 and confirms. Only then does the lead
merge and tag (see `AGENTS.md` and the release steps in `CLAUDE.md`).
