# Docker toolchain

Compile-check and smoke-test the sketch on any OS with Docker, with no local
Processing install and no window on your screen. The image is a toolchain
(like a virtualenv): Processing 4.5.2 with its bundled JDK (the version CI
uses), the bundled contributed libraries, Xvfb (virtual screen) and a private
PulseAudio with a dummy sink. Your source is NOT baked in.

## Commands

Run from anywhere in the repo:

```bash
scripts/docker.sh build          # build the image (once, or when Processing, libs or docker/Dockerfile change)
scripts/docker.sh compile        # headless Processing --build; exit 0 = compiles
scripts/docker.sh smoke          # QUICK smoke test, same as CI; exit 0 = PASS
scripts/docker.sh smoke --full   # full input matrix, like the pre-push hook
scripts/docker.sh smoke --scenes worm,reef   # smoke test on only these scenes (names or numbers)
scripts/docker.sh speed worm,CoastGlobe      # same scene at pretend 60 and 144 fps, pictures compared; exit 0 = PASS
scripts/docker.sh alloc 2,26 | all            # garbage made per frame per scene (Java Flight Recorder); ranking.txt in .docker-out/
scripts/docker.sh soak                       # long run through every scene (30 min): memory / thread / file leaks; exit 0 = PASS
scripts/docker.sh soak --minutes 5 --scenes worm,54 --dwell 4   # short soak on a few scenes
scripts/docker.sh lint [--warn] [files]      # frame-lint of scenes that draw every frame (host Python, no Docker)
scripts/docker.sh export         # Linux release build from HEAD: tar.gz + .deb, like the Release Build
scripts/docker.sh screenshot Original3DScene,HeartGridScene --at 4.25,8 --sheet   # pictures safe to share; see "Screenshots"
scripts/docker.sh shell          # bash in the toolchain, repo at /src (read-only)
scripts/docker.sh run            # the visualizer on THIS screen, with sound, GPU, controller, media keys
scripts/docker.sh run --music ~/Songs live   # extra music folder; anything else goes to run.sh
```

### Desktop mode (`run`)

`scripts/docker.sh run` is `./run.sh` inside the container, on your own
screen (Linux desktops). It passes in only the host pieces the visualizer
uses, each only when it exists:

| Part | How |
|------|-----|
| Picture | `DISPLAY`, the X socket and your `XAUTHORITY` cookie, read-only; host network, so the cookie's host name matches |
| GPU | `/dev/dri`, plus its groups |
| Sound | your sound server socket (`$XDG_RUNTIME_DIR/pulse`); plays through it, loads and changes nothing |
| Media keys, Bluetooth remotes | your D-Bus session socket |
| Controller | `/dev/input` with a device rule, so a pad plugged in later still appears |
| Songs | `~/Music`, the folder of your `.devsong`, and every `--music DIR`, **read-only at the same path** |

The sketch runs as **your user**, not root: the sound server and D-Bus only
talk to the user who owns them (this is what made earlier attempts fail),
and nothing it writes is owned by root. Root in the container only copies
the sketch to `/work` and hands over with `setpriv`. Your `.devvolume`,
`.devsong`, `.devscene`, `.devmode`, `.resolution` and `.display` come along;
settings and session made in the container are thrown away when it stops.

One desktop container at a time (one screen, one pair of speakers, the same
web ports as `./run.sh`); agents keep using the headless commands side by
side. NVIDIA needs nvidia-container-toolkit; AMD and Intel work as is.

Known differences from `./run.sh` (checked 2026-12-20, AMD, KDE Wayland):
Java in the container sees only the default sound input (1 instead of 5), so
the `'` audio-source picker offers fewer choices; song playback is the same.
The `amdgpu` warning about `os_same_file_description` is harmless (Docker's
filter blocks the `kcmp` call the driver uses to compare files).

Exit codes: `0` pass, `1` compile error or smoke FAIL, `2` no result file was
written (sketch crashed or failed to compile), `3` smoke test timed out.

Output goes to `.docker-out/` (gitignored):

| File | What |
|------|------|
| `compile.log` | Processing compiler output |
| `smoketest.log` | full sketch output of the last smoke run |
| `smoketest_result` | the sketch's result file (`PASS`/`FAIL`, `scenes=`, `checks=`, `perf=`) |
| `smoketest_thread_dump.txt` | only after a timeout: `jcmd Thread.print` of the sketch JVM |
| `speed/<scene>/fps60/`, `fps144/`, `*.log` | speed-test pictures (`02.25s.png` ...) and sketch logs; see `documentation/frame_rate_independence.md` |
| `soak/soak.csv`, `soak.log`, `report.txt`, `crash_log.txt` | soak run: one CSV row per scene visit, the sketch log, the verdict, any scene crashes |
| `export.log` | release export + `.deb` build output |
| `MusicVisualizer-linux-amd64.tar.gz`, `music-visualizer_<version>_amd64.deb` | the release files from `export` |

## How it works

- The repo is mounted read-only at `/src`. The entrypoint copies the sketch,
  `run.sh`, `scripts/` and `web/remote/` into a throwaway `/work` and runs
  there, so source edits need no rebuild and the run cannot change your tree.
  Only `.docker-out/` is written, owned by your user.
- Per-developer state (`.devsong`, `.devscene`, `.resolution`, feature flags,
  admin token, metrics, old results) is not copied, so every run starts clean
  like CI. The smoke test plays the tracked `data/smoke-test.wav`.
- `media/` (songs, copyrighted) never enters the image: `.dockerignore` is an
  allowlist of the three files the Dockerfile copies. At run time `media/` is
  only visible through the read-only mount (for skyboxes).
- Audio is a PulseAudio null sink inside the container; host audio is never
  touched.
- The pass/fail decision comes from the first line of the result file, not
  from `run.sh`'s exit status: `run.sh` exits 0 even when scenes fail.
- The entrypoint has a watchdog (`SMOKE_TIMEOUT_SECONDS`, default 900). On a
  hang it saves a thread dump with the image's `jcmd` before stopping the
  sketch. `scripts/docker.sh` adds an outer `timeout` on every container run.
- `scripts/docker.sh` runs `docker/docker-entrypoint.sh` from the mount, so edits to
  it also need no rebuild. The image keeps a copy for `docker compose`; rebuild
  after changing it if you use compose.

## Several agents at once

Each agent works in its own worktree, and its checks start their own
containers, named `mv-toolchain-<agent>-<pid>` (from `MV_AGENT`), so `docker ps`
shows whose run is whose. Headless containers publish no ports (each has its
own virtual screen inside) and use no GPU (they render on the CPU), so the
shared resource is the CPU:

- Ordinary checks (compile, smoke, capture, export, ...) share a few load
  slots: `MV_DOCKER_SLOTS`, default one per 4 CPU cores. Extra runs wait and
  say so.
- `speed`, `alloc` and `soak` measure frame times, so they run alone: they
  wait for other checks to finish, and others wait for them.
- The locks are `flock` files in `~/.cache/music-visualizer/docker-slots/`.
  They are released when the run ends, even after a crash, so they can't go
  stale. `MV_DOCKER_NO_SLOTS=1` turns them off.
- `scripts/docker.sh run` (the real screen) and `shell` take no slot.

Tested by `bash scripts/test/docker-slots.sh` (stand-in docker, a few seconds).

## Soak test (long-run leaks)

A show runs for hours and switches scenes hundreds of times. `scripts/docker.sh
soak` runs the sketch (640x360, silent test song) and steps through every
scene again and again with real switches (`onExit`, `onEnter`, crossfade), the
way the bumpers do. Options: `--minutes N` (default 30), `--cycles N` (stop
after N full rounds), `--dwell S` (seconds per scene, default 6),
`--scenes a,b` (names or numbers). One full cycle of all scenes takes about
8 to 9 minutes at the default dwell, so 30 minutes is about 3 cycles.

Before leaving each scene the sketch forces a garbage collection and writes a
CSV row (`Music_Visualizer_CK/src/core/SoakProbe.pde`, active only with
`MV_SOAK=1`): heap after the collection, GC count and time, threads, open
files, process memory (under software GL this includes textures and
framebuffers), Processing's live GL objects (textures, framebuffers, shaders,
vertex buffers) and the `createGraphics` / `loadImage` / `loadShader` calls the
scene made during its visit.

`scripts/test/soak-report.py` reads it and prints growth per cycle from cycle 2
on (cycle 1 is warm-up), the scenes on screen at the biggest memory jumps, the
scenes that make new buffers / images / shaders on every visit, thread groups
that grew, exceptions and SceneGuard blacklistings. FAIL when growth per cycle
(trend line, same scene one cycle later, and the most recent cycle all agree, so a
one-off step such as a cache filled late does not count) is over a limit (heap 5 MB, process memory 30 MB, half a thread, 2 files, 10 GL
objects; change with `SOAK_REPORT_ARGS="--heap-mb-per-cycle 8"`), a scene was
blacklisted, or the log has an `OutOfMemoryError`. The report can be re-run on
an old CSV: `python3 scripts/test/soak-report.py .docker-out/soak/soak.csv --log .docker-out/soak/soak.log`.

## Screenshots

For any picture that leaves this machine (docs, issues, PRs, the board), use:

```bash
scripts/docker.sh screenshot <SceneClass>[,<SceneClass>...] [--at S[,S]] [--size WxH] [--sheet] [--out DIR]
scripts/docker.sh screenshot --request shots.txt [--size WxH] [--sheet] [--out DIR]
```

- `--at`: pretend seconds into the scene (default `4.25`: warm-up done, midway between beats).
- `--size`: render size (default `1280x720`).
- `--sheet`: also `<SceneClass>-sheet.png`, all times of a scene in one labelled grid.
- `--out DIR`: also copy the pictures there. They always land in `.docker-out/screenshots/` first.
- `--request FILE`: one scene per line, optionally with its own seconds (`HeartGridScene 2.25,6`);
  `#` starts a comment. Scenes sharing a time list run in one container. Made for tools that
  run it for someone else (the agent-hub supervisor for Codex workers).

It never opens a window and prints the paths of the pictures. Exit status: `0` every picture is
clean, `2` a run did not finish, `3` a picture failed the privacy check or the guard could not
run (no unchecked picture is kept), `64` usage.

**What it guarantees** (by construction, then checked):

- **No real audio.** Every shot hears the synthetic test pulse. `--song` is refused, no music
  folder is mounted (only the repo, read-only, and `.docker-out/`), and the container's copy of
  the sketch leaves out the song lists, setlist, text overlay, scores and dev overrides
  (`music_library.txt`, `music_folder.txt`, `song_browser_folder.txt`, `setlist.txt`,
  `text_overlay.txt`, `.devsong`, ...). Of `media/` it sees only the skyboxes and the emblem
  picture; user-owned folders (the MilkDrop preset triage, woven pictures, live-code editors)
  are dropped too. A run whose log shows a song loaded is failed.
- **No text overlays.** The picture is the scene buffer alone, so window overlays (FPS and F8
  HUD, toasts, controller guide, code and controls panels, notifications) are never in it. Inside
  the scene buffer, `sceneHUD()`, the song name and every scene readout that checks `hudAllowed()`
  are hidden.
- **No metadata.** Only the picture chunks are kept (IHDR, PLTE, tRNS, IDAT, IEND): no text,
  time or Exif chunk. File names are `<SceneClass>-<seconds>s.png` or `<SceneClass>-sheet.png`,
  never a user, host, path or date.
- **Automated guard** (`scripts/test/screenshot-guard.py`) fails a picture that has a bad name, any
  extra chunk, or in which OCR (tesseract, in the image) reads an absolute path, an audio file
  name, the bundled silent song's name (a sign a song name display got through) or the user's
  login, real name or host name (passed in by `scripts/docker.sh`, never printed). Reports name
  the rule that fired, never the matched text. If OCR is missing or tesseract fails, the run
  stops with no pictures (`screenshot.sh` sets `SCREENSHOT_REQUIRE_OCR=1`); a rebuilt image
  installs it. `screenshot-guard.py selftest` plants each kind of leak and checks it is caught.

**Limits.** OCR is a safety net, not proof: it can miss small, rotated or low-contrast text.
Scenes whose text is the content itself still draw it, and the guard marks their pictures
"scene text: yes": `BeatDebugScene`, `StartupScene`, `VisualizerExplainerScene`,
`InstrumentLabScene`, `MathWaveScene`, the games (`TableTennisScene`, `TableTennisSimScene`,
`SimCubeScene`, `KartRaceScene`, `MazePuzzleScene`), `TheyDontKnowScene`, `CircuitMazeScene`
and `ClaudeLoomScene` (woven words). That text is fixed strings and numbers from the code. A
new scene that draws a readout must skip it when `hudAllowed()` is false. Always look at a
picture before committing it.

## Release export and the pre-push hook

`export` builds a clean copy of HEAD (`git archive`), like CI's checkout: only
committed files go in, so bring-your-own skyboxes or songs in `media/` can
never end up in a package, and uncommitted edits are not built (it says so).
Staging rules live in `scripts/build/stage-release.sh`, which `release.yml` also
calls, so the local files match CI's (sizes within 0.01% for 2.8.0). The
version is the tag on HEAD, else `0.0.0-<date>-<sha>`, as in CI.

`bash scripts/install-git-hooks.sh` points this clone at `scripts/git-hooks/`.
The pre-push hook then runs: reserved names, compile, QUICK smoke test, and on
a tag push the release export. About 1-2 minutes, no window. Without the
image it falls back to a local `./run.sh` smoke run.

## Compose profiles (interactive)

```bash
docker compose -f docker/docker-compose.yml --profile vnc up                    # watch at vnc://localhost:5900, phone UI on :8080
docker compose -f docker/docker-compose.yml --profile host up                   # window on the host X server (Linux only)
docker compose -f docker/docker-compose.yml --profile smoke run --rm vis-smoke  # same as scripts/docker.sh smoke
```

If a host port is taken, override it: `MV_VNC_PORT=15900 MV_HTTP_PORT=18080
MV_WS_PORT=18081 docker compose -f docker/docker-compose.yml --profile vnc up`. The `vnc` and `host` profiles start in dev mode (random/default song, no file
picker). `host` is the older form of `scripts/docker.sh run`: it runs as root, so
media keys and some sound servers do not work, and it mounts no music. Prefer
`scripts/docker.sh run`.

## Notes

- Processing's portable build is x86-64 only. On Apple Silicon the image runs
  under emulation (`--platform linux/amd64`): it works but is slow.
- Rendering is software OpenGL (Mesa llvmpipe), so `perf=` numbers in the
  result are much slower than a real GPU and are not comparable with
  `perf_baseline.json`.
- The image includes `python3-pil` for the speed test's picture comparison.
- Image size is about 1.3 GB (Processing with its JDK is most of it).
