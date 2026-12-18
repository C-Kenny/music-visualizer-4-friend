# Optional MilkDrop playback probe

Run `bash tools/milkplay/check.sh` on Debian 13 amd64 with g++, SDL2
development files, OpenGL development files and libprojectm-dev
3.1.12-4+b2 (libprojectM.so.3, C++ API). Exit 77 means the optional
development package is absent. The sketch has no dependency on this tool.
For a local package extraction without installing projectM:

```sh
deps=$(mktemp -d)
(
  cd "$deps" || exit
  apt download libprojectm-dev=3.1.12-4+b2 libprojectm3=3.1.12-4+b2
  for f in *.deb; do dpkg-deb -x "$f" .; done
)
PREFIX="$deps/usr" bash tools/milkplay/check.sh
```

The disposable SDL offscreen process selects malformed input, then switches
to an original orbiting pentagon. Only run the included fixtures. The
timeout limits execution time but does not sandbox native code. This build
reported rejected=0 on malformed input, so the load flag alone is unreliable.
It also logged missing preset/texture directories. Neither fixture uses
external textures. The test checks selected URL, GL errors, horizontal motion
and green area under two quiet/pulse cycles of 512 stereo signed 16-bit
samples per frame. It drives synthetic PCM directly without audio devices.

Measured on Mesa 25.0.7, RX 6750 XT, GL 4.6 compatibility, 320x320:
mean green pixel counts 536, 5014, 665, 1842 and horizontal centroid
travel 127 pixels. The probe requires at least double the preceding quiet
area on each pulse and travel of at least 64 pixels.

This proves standalone playback only. Forced software rendering with SDL
offscreen crashed on this system. Keep the backend isolated. Processing
texture sharing, resize, exported builds, performance, Windows and projectM 4
remain unverified. No libraries are bundled. Review projectM LGPL terms
and transitive dependencies before redistribution.

## Preset Lab bridge

On Linux x86-64 use the same dependencies as the probe. Set PREFIX to
the absolute extracted usr folder if the development files are local.
From the repository root run

```sh
export MV_MILK_RENDERER="$(bash tools/milkplay/build.sh)"
test -x "$MV_MILK_RENDERER"
EGL_PLATFORM=surfaceless python3 tools/milkplay/test-frames.py "$MV_MILK_RENDERER" tools/milkplay/orbit.milk
bash scripts/test/preset-lab.sh
mkdir -p Music_Visualizer_CK/preset-lab
cp -n tools/milkplay/orbit.milk Music_Visualizer_CK/preset-lab/1.milk
```

Keep the extracted libraries around for playback. Launch the normal
visualizer from that shell. Select Preset Lab, press Shift+B, then use
Shift+J/K to browse, Shift+R to reload or Shift+B to return. The backtick
overlay shows status. Only add trusted files, numbered 1.milk through
99.milk, up to 1 MiB each. Do not point the environment variable at a
downloaded executable. Separate processes give crash isolation, no sandbox.
The child can access the same files and GPU as the host.

Rebuild after updating. The sketch invokes the helper with the preset
path and `--stereo`. Each request carries 512 signed little-endian 16-bit
samples from the left channel followed by 512 from the right. File input
uses separate channels. Device input duplicates the gain-adjusted analysis
signal to preserve player filtering and idle behavior. These windows are
sampled roughly 60 times a second by default and may skip or repeat samples.

Each reply is MLK1 plus bottom-up BGRA. Default 640x360 uses about
55 MB/s at 60 Hz. Set `MV_MILK_SIZE=960x540` or `MV_MILK_SIZE=1280x720`
before launch to try higher resolutions. Rebuild the helper before using
the experimental 1920x1080, 2560x1440 or 3840x2160 settings. Each still
uses the CPU pipe and the scene requests at most about 60 frames/s.
Since the shared-memory change, 1080p and 1440p fit a 60 Hz preset clock
on the RX 6750 XT and the sketch redraws the latest frame at the display
rate. See [GPU comparison](gpu-comparison.md) and [measurements](performance.md).
See [playback settings](../../documentation/preset_lab.md) for the optional
30 fps laptop profile and size overrides. The helper reads each frame into
a /dev/shm file the sketch maps (MLK2); the sketch uploads the raw bottom-up
BGRA bytes straight to its texture and Processing flips them while drawing.
MLK1 frames on the pipe remain a fallback. The host can redraw the
same frame at higher refresh rates. No shared GL context is required.
Switches keep the last frame visible until the new renderer responds. Worker exit, broken framing or five
seconds without a complete reply returns to the JSON scene. Blank but
well-formed frames cannot be diagnosed automatically. No texture pack
resolution, full MilkDrop compatibility or guaranteed show throughput.

The Python check measures lit and changing frames on synthetic PCM. The
Java harness uses the real scene and pipe with stub graphics, switches
slots and tests termination and timeout recovery. Docker smoke and speed
exercise the default JSON path. Check actual native display, latency and
scene transitions on the target machine before show use.

## Browse a collection

Run these commands from the repository root. Replace the directory and ID
with a trusted local collection and an ID printed by the first command.

```sh
python3 tools/milkplay/library.py /path/to/presets --search tunnel --page 1
python3 tools/milkplay/library.py /path/to/presets --install 0123456789abcdef
```

The scanner reads local files each time. It searches all relative paths
case-insensitively, shows 20 unique SHA-256 prefixes per page and skips
symlinks, binary, empty and oversized files. No shaders run during a scan.
The same bytes keep their ID after a rename. An install copies only the
preset, checks its hash and takes the first unused numbered .milk slot.
Use `--slot 17` to request one specific free slot or `--folder DIR` to
target an installed app's preset-lab directory. The destination must
support hard links. Never assume that an ID or a successful scan means
that the preset is safe to execute. Texture dependencies stay external.

## Reproduce the display checks

```sh
export MV_AGENT=your-board-name
bash scripts/test/milk-p3d.sh
bash scripts/test/milk-p3d.sh --native
python3 tools/milkplay/test_library.py
python3 tools/milkplay/preview.py "$MV_MILK_RENDERER" preview.mp4 tools/milkplay/orbit.milk
```

The first Docker check uses known quadrants to verify color channels
and orientation in real Processing P3D. The second connects the container
to the host's hardware GL helper through private FIFOs. It checks the
reference shape moves and grows under a synthetic bass pulse, then exits
the scene and verifies cleanup. The separate preview command uses FFmpeg
to record four seconds per trusted preset at 960x540, 60 fps. It accepts
multiple files and writes a silent video. This is an offscreen renderer
capture with generated PCM, independent of desktop display speed.
