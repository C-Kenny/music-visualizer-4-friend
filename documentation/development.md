# Development

Everything for working on the code. If you only want to use the visualizer,
the [README](../README.md) is enough.

**AI agents:** read [`AGENTS.md`](../AGENTS.md) (how several agents share this
repo: worktrees, branches, the status board) and [`CLAUDE.md`](../CLAUDE.md)
(architecture, adding a scene, the checks a change must pass) before editing.

## Run from source

The visualizer is a [Processing 4](https://processing.org/download) sketch
(Java). CI and the Docker toolchain use **Processing 4.5.2**; newer versions
usually work too.

```bash
git clone https://github.com/C-Kenny/music-visualizer-4-friend.git
cd music-visualizer-4-friend
./setup.sh                               # once: checks the machine and installs what is missing (no sudo)
./run.sh                                 # random song from ~/Music (picker only if none)
```

`./setup.sh` reports every requirement and can install the project-local parts
in one go: the checkout's Python virtualenv (`.venv`), Processing 4.5.2 with
its settings and the bundled libraries (`.tools/`), and optionally an app menu
entry. It never installs system packages or changes settings; it prints the
exact `sudo apt install ...` (or `dnf` / `pacman`) command for anything missing.
Read-only check: `./setup.sh --check` (or `--json` for scripts). Details:
[setup](setup.md).

Manual equivalents (same result, step by step):

```bash
uv venv .venv                            # or: python3 -m venv .venv
bash scripts/dev/install-processing.sh   # Processing 4.5.2 + bundled libs in .tools/
```

`install-processing.sh` puts Processing 4.5.2 (the version CI uses), its
settings and the bundled libraries in the gitignored `.tools/` folder, like a
virtualenv; `run.sh` and `show.sh` use it automatically and keep its libraries
up to date. Why, and how it works:
[local toolchain](architecture/06_local_toolchain.md).

Without it, the scripts fall back to the Processing snap; then install the
libraries with `bash scripts/build/ci-install-libs.sh`, and re-run it when a release adds a bundled library (3.11.0
added `dbusjava` for [media keys](media_keys.md)); without it the sketch
does not compile.

Other ways to start it:

```bash
./run.sh live            # react to whatever this computer plays (Spotify, YouTube, ...)
./run.sh device          # start on live audio input (line-in, mixer)
./show.sh live           # live show: exported build, restarts itself on a crash
./preflight.sh live      # read-only venue checks (see show_day_runbook.md)
scripts/dev/watch.sh     # hot reload: restarts when a .pde file is saved
```

On Windows use `run_windows.bat`.

### Libraries

You don't need Processing's Contribution Manager. The libraries are bundled
as zips in `Music_Visualizer_CK/libraries/` (upstream download links have
broken over the years), and `scripts/build/ci-install-libs.sh` unzips them
into `~/sketchbook/libraries` (set `SKETCHBOOK_LIBS` for another sketchbook).
Licences: [`THIRD_PARTY_LICENSES.md`](../Music_Visualizer_CK/libraries/THIRD_PARTY_LICENSES.md).

| Library | Used for |
|---------|----------|
| Minim | audio playback, FFT, beat detection, live input |
| Game Control Plus 1.2.2 | Xbox controller |
| Handy | hand-drawn line style |
| PeasyCam | 3D camera (Shapes3D scene) |
| DashedLines | dashed lines |

### Docker (no window, any OS)

`scripts/docker.sh` runs the same Processing 4.5.2 as CI without opening a
window, so it is safe while someone is using the main screen. Details:
[`docker.md`](docker.md).

```bash
scripts/docker.sh build     # once, or when Processing, libraries or docker/Dockerfile change
scripts/docker.sh compile   # does it compile?
scripts/docker.sh smoke     # run every scene briefly, catch crashes
scripts/docker.sh capture AstraScene   # pictures of a scene, see below
bash scripts/install-git-hooks.sh       # once per clone: pre-push runs these
```

## Where things live

```text
run.sh, show.sh, preflight.sh   the commands you type (run_windows.bat on Windows)
Music_Visualizer_CK/            the Processing sketch
  Music_Visualizer_CK.pde       entry point: setup(), draw(), scene switching
  src/core/                     audio analysis, input, HUD, settings, web control
  src/scenes/                   one file per scene (src/scenes/games/ for games)
  src/fractals/                 fractal renderers shared by scenes
  data/                         shaders, fonts, images the sketch loads
  libraries/                    bundled Processing libraries (zips)
scripts/                        build/ (packaging, CI), test/, dev/ (hot reload,
                                profiling, capture), audio/, stream/, beatbench/
docker/                         headless toolchain image (used by scripts/docker.sh)
documentation/                  guides, design notes, plans
web/remote/                     phone controller and admin pages
media/                          artwork and README previews (songs are never committed)
tests/                          JUnit and Python checks (scripts/test/run-tests.sh)
```

Processing only compiles `.pde` files that sit directly in the sketch folder,
so every launcher first copies the `src/` tree flat into `.build/` with
`scripts/build/flatten-sketch.sh`. Put new code anywhere under `src/`; two
`.pde` files with the same name stop the build with a clear message.

New scene? Follow "Adding a New Scene" in [`CLAUDE.md`](../CLAUDE.md): one
file plus one line in `src/core/SceneRegistry.pde`.

## Dev overrides

Files in `Music_Visualizer_CK/`, all gitignored:

| File | Effect |
|------|--------|
| `.devmode` | skip the file picker, play a random song from `~/Music` |
| `.devsong` | song path to play |
| `.devscene` | start scene, by number or class name (`echo SimCube > .devscene`) |
| `.devvolume` | start volume 0-100 (`echo 5 > .devvolume`) |
| `.devdemo` | synthetic controller input, same as `MV_DEMO_MODE=1` |
| `.devpreview` | save a frame to `/tmp/vis_preview.png` every 5 s. **Don't leave on**: it stutters |
| `.smoketest` | headless pass through every scene, then exit (what `scripts/test/smoketest.sh` runs) |
| `.resolution` | render size, e.g. `1920x1080` (or `--resolution=1920x1080`) |
| `.display` | saved display + fullscreen choice (set by `F11` / `Ctrl+1..9`) |
| `featureflags.json` | per-machine flags (HEADACHE_FREE_MODE, BLOOM_ENABLED, AUTO_SWITCH_MODE, ...) |

Low-power machines: `./run.sh --args --lowpower` drops MSAA (4x to 2x) and
turns off bloom.

## Tests

No automated visual tests: run the scene and look at it. The headless checks:

```bash
python3 scripts/check_reserved_names.py   # names Processing 4.5.2 rejects
scripts/docker.sh compile
scripts/docker.sh smoke                   # --scenes Name for one scene
scripts/docker.sh lint                    # frame-rate independence lint
scripts/test/run-tests.sh                 # JUnit (needs mvn)
python3 scripts/gen_controls_doc.py --check   # documentation/controls.md matches HelpOverlay.pde
python3 scripts/gen_scene_list.py --check     # documentation/scene_list.md matches the registry
```

## README previews

The animations in `media/previews/` come from one of two scripts:

- `scripts/docker.sh capture <Scene>` renders headless in Docker, no window
  and no song needed (it uses a synthetic test pulse; `--song FILE` for real
  music). Pass dense `CAPTURE_SECONDS` to get animation frames:

  ```bash
  CAPTURE_SECONDS="$(python3 -c "print(','.join(f'{4+i/25:.2f}' for i in range(150)))")" \
    scripts/docker.sh capture AstraScene     # 6 s at 25 fps, ~4 min for four scenes
  ffmpeg -framerate 25 -pattern_type glob -i '.docker-out/capture/AstraScene/[0-9]*s.png' \
    -vf scale=480:-1:flags=lanczos -c:v libwebp_anim -quality 70 -compression_level 6 \
    -loop 0 media/previews/astra.webp
  ```
- `scripts/dev/capture.sh` records the real window with synthetic
  controller input. Needs `xdotool`, `ffmpeg`, `pactl` and the screen.

Prefer animated WebP: GitHub plays it like a GIF at about a quarter of the
size (1.5 MB instead of 6+ MB), in full colour. Previews never show song
names or artists: look at the frames before committing.

The "You play it too" grid shows three scenes reacting to the controller. A
scripted pad (`MV_DEMO_SCRIPT` in `DemoInputDriver.pde`) moves the left stick
up, then left, then taps A and X; one see-through controller laid over
the middle of the four scenes lights up the same input at the same moment.
It is one animated file (Markdown can't layer images, so the layering is
baked in), so nothing can drift apart:

```bash
scripts/dev/input-clip.sh capture OriginalScene,MirrorTideScene,AstraScene,MeridianScene   # headless, ~1 min a scene
scripts/dev/input-clip.sh grid .docker-out/capture/OriginalScene .docker-out/capture/MirrorTideScene \
  .docker-out/capture/AstraScene .docker-out/capture/MeridianScene media/previews/input/you-play-it.webp
```

Older scenes draw their own debug text in the corners; the README previews
crop it off with `-vf crop=814:458:73:62,scale=480:-1` (from 960x540 frames).

The phone picture (`media/readme/phone-ui.webp`) is real pages from a
headless sketch: run the toolchain image with `--network host` and the
`capture` entrypoint, so its web server walks past any running visualizer's
8080/8081 to a free pair. Check the served `controller.html` injects that
pair's WebSocket port before opening it, or the browser drives the live
session. Then screenshot at 390x844 through Chrome DevTools, with
`vis.nickname`/`vis.pin` seeded in localStorage so no prompt blocks.

The controller picture in the README is drawn by
`scripts/dev/make_controller_basics_svg.py`.

## More reading

- [Architecture](architecture.md), [coding standards](coding_standards_processing.md)
- [Frame-rate independence](frame_rate_independence.md) (144 Hz is the venue minimum)
- [Performance profiling](performance_profiling.md)
- [Scene list](scene_list.md), [controller mappings per scene](controller_mappings.md)
- [Live-show readiness](production_readiness_for_live_shows.md), [roadmap](roadmap.md)
- [Known issues and learnings](known_issues_and_learnings.md)
