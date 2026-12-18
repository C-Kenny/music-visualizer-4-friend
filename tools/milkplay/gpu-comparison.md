# Choosing a renderer for 1440p and 4K

The Linux GPU experiments are standalone. Preset Lab still uses the
isolated CPU pipe for original presets. The experiments measure whether
a frame can reach a composited offscreen color buffer by a deadline.
They exclude window presentation, live audio analysis, controller and HUD
work, and the rest of Processing. An offscreen pass is a prerequisite for
a live test. It cannot establish display refresh or prove a show is safe.

## What limits a smooth picture?

At 144 Hz the monitor starts a refresh every 6.94 ms. Imagine the drummer
hits a snare. The program samples the audio, updates the scene, draws the
image and hands it to the display. A fast drawing step leaves time for
the other steps. A single long wait can still make the screen repeat an
image. Look at missed deadlines alongside the average.

The host and the preset can run at different rates. A 144 Hz desktop
can show the same 30 fps preset frame for four or five refreshes while
the controls keep responding. Lower the preset rate to reduce work.
Lower its resolution to reduce the work per frame. These settings belong
to the machine, so sharing the artwork does not change a friend's settings.

### Where the pixels go

- **Current bridge.** The helper draws on the GPU. It copies pixels back
  to system memory, sends them through a pipe to Java, then Processing
  uploads them for display. At 2560 x 1440 with four bytes per pixel a
  single frame is 14.75 MB. At 144 fps just one copy would move about
  2.12 GB each second. Waiting for a copy can cost time even on a laptop
  where the CPU and GPU share physical memory.
- **Shared texture.** The helper passes a handle to GPU memory. Both
  processes must agree when drawing has finished and when that memory
  can be reused. This keeps a separate helper that can be restarted.
  It still depends on driver support and a working GPU.
- **Direct rendering.** projectM draws into an image owned by the host
  (a framebuffer attachment). There is less coordination, but a native
  crash could take the visualizer down with it.
- **Native shaders.** Our own effects run on the GPU. We choose what
  controls are exposed to presets. Porting an effect by hand means
  recreating its behavior, including any use of the previous frame.

### How to read the tests

A p99 of 2 ms means about 99 of every 100 measured frames finished in
2 ms or less. The slowest frames still matter. A late frame took longer
than the interval from its scheduled start to the next refresh. These
short tests can rule out an approach for a given workload. They cannot
guarantee an uninterrupted performance.

For now, use the built-in JSON effects by default. For trusted original
files keep the optional helper and try [laptop settings](../../documentation/preset_lab.md)
first on integrated graphics. The next desktop experiment should test
sharing a texture with Processing behind an opt-in switch. Keep the pipe
available when importing a texture fails. Test a stalled helper, repeated
switches and recovery with live audio before selecting any new default.
Measure delivered frames during a long set on both the desktop and an
integrated GPU, including power-saving mode on the laptop.

## Measured deadlines

| Run | Method | Resolution | Hz | Late / total | Worst case p99 (ms) |
|---|---|---|---:|---:|---:|
| [Concurrent checks](gpu-144.csv) | direct | 1440p | 144 | 0 / 3600 | 1.358 |
| [Concurrent checks](gpu-144.csv) | direct | 2160p | 144 | 1 / 3600 | 2.411 |
| [Concurrent checks](gpu-144.csv) | share | 1440p | 144 | 18 / 3600 | 6.374 |
| [Concurrent checks](gpu-144.csv) | share | 2160p | 144 | 9 / 3600 | 5.898 |
| [Concurrent checks](gpu-144.csv) | shader | 1440p | 144 | 0 / 2160 | 1.761 |
| [Concurrent checks](gpu-144.csv) | shader | 2160p | 144 | 0 / 2160 | 0.997 |
| [Solo repeat](gpu-repeat.csv) | share | 1440p | 144 | 0 / 3600 | 2.226 |
| [Solo repeat](gpu-repeat.csv) | share | 2160p | 144 | 4 / 3600 | 4.019 |
| [Earlier stretch test](gpu-240.csv) | direct | 2160p | 240 | 1 / 3600 | 2.147 |
| [Earlier stretch test](gpu-240.csv) | share | 2160p | 240 | 8 / 3600 | 3.829 |
| [Earlier stretch test](gpu-240.csv) | shader | 2160p | 240 | 0 / 2160 | 1.541 |

The first 144 Hz sweep overlapped headless Docker checks. The shared
texture test missed 18 deadlines at 1440p. After those checks ended,
the same ten shared cases missed zero at 1440p and four at 4K.
Background work is a possible cause, but these runs cannot isolate it.
Methods ran sequentially and experienced different loads. Each p99 in
the table is the highest individual preset p99 for that row. Shader
cases use different artwork. The 240 Hz data came from the previous
session. We have no 244 Hz measurements.

## Test design

Hardware was an RX 6750 XT with the radeonsi driver, Mesa 25.0.7, desktop
GL 4.6 compatibility and Debian projectM 3.1.12. The primary monitor was
running at 2560x1440 and 143.91 Hz. No 4K display was involved. Separate
workers developed the prototypes concurrently and serialized local GPU
measurements with flock to avoid competition. Desktop applications could
still affect scheduling and GPU clocks.

The projectM tests used the bundled [reference](orbit.milk) and four
trusted local presets from Debian projectm-data 3.1.12-4. See the CSV
files for their SHA-256 prefixes. No external texture directories were
installed. A lit, moving frame does not establish visual equivalence to
another player. The shader test exercises a manual reference port with
feedback and the real Vault and Silk fragment shaders. Neither shader
timings nor fidelity can be generalized to arbitrary MilkDrop files.

Each case has 30 untimed warmups followed by 720 measured frames. Native
GPU tests use full-size render and composite targets and wait for GPU
completion with glFinish. The paced metric starts at the scheduled time
on a steady clock, so it includes wake-up delay. Each frame has a fixed
deadline. A delayed frame can cause further misses. For each case we
record the median, nearest-rank p95 and p99, maximum, and count finishing
after the deadline. A 144 Hz run lasts five seconds per case. A 240 Hz
run lasts three. These tests exclude startup and preset loading.

- [Shared texture](share/README.md) runs projectM and the consumer in
  separate processes. A socket carries PCM and synchronization. A linear
  GPU buffer carries the pixels. Each side waits for completion. The
  importer uses [EGL_EXT_image_dma_buf_import](https://raw.githubusercontent.com/KhronosGroup/EGL-Registry/main/extensions/EXT/EGL_EXT_image_dma_buf_import.txt).
- [Direct rendering](direct/README.md) uses one GL context and an
  application framebuffer. It avoids IPC but shares the application's
  crash domain and GL state.
- [Native shaders](shader/README.md) render a full-screen pass plus a
  second full-resolution composite. Orbit reads the previous frame.
  They use synthetic uniforms instead of projectM analysis.

The projectM prototypes check feedback dimensions during warmup. An
unadjusted target in the tested projectM build lost 16 pixels per axis
in the feedback copy. The two benchmark executables request padding
and remap the final viewport locally. This is specific to the installed
library. Do not inject it into Processing. For production, test a pinned
build exposing an explicit target framebuffer as seen in the
[upstream renderer](https://github.com/projectM-visualizer/projectm/blob/master/src/libprojectM/ProjectM.cpp).

## Existing CPU pipe

The baseline measures unpaced requests from Java through the existing
helper, including native rendering, GPU readback, binary pipe, row
conversion, and copying into a Java array. The benchmark omits upload
back to the GPU. Each of two cases runs 30 warmups and 240 measured
frames. Intermittent Java polling adds a small delay. FPS is the inverse
of mean request time. The application itself requests about 60 images
per second at most. The table reports output sizes. This helper uses
the stock feedback behavior described above.

| Output | Reference fps | Community 5c0a9205 fps | Worst p95 ms | Above 6.94 ms | Above 16.67 ms |
|---|---:|---:|---:|---:|---:|
| 1280x720 | 247.0 | 257.1 | 5.27 | 2/480 | 0/480 |
| 1920x1080 | 109.8 | 115.0 | 11.32 | 477/480 | 1/480 |
| 2560x1440 | 63.5 | 63.9 | 20.83 | 480/480 | 118/480 |
| 3840x2160 | 31.8 | 30.7 | 36.77 | 480/480 | 480/480 |

Both HD input sizes passed the P3D motion and synthetic bass checks on
a 320x180 test canvas. That test verifies transport and scaling only.
The current pipe is useful for fallback. Increasing its output size
alone cannot reach the requested cadence.

## Reproduction

Install the [helper dependencies](README.md), EGL and GBM development
headers, Python 3, flock and a JDK. Run on the Linux hardware driver
with an idle GPU. Use only trusted, reviewed local files. Additional
arguments after compare.py are optional. The examples assume the same
four local samples in slots 3 through 6. The runner prints a CSV and
stops if a subprocess fails or a case is missing. Keep its scripts
unchanged while running.

```bash
samples=( "$PWD"/Music_Visualizer_CK/preset-lab/{3,4,5,6}.milk )
python3 tools/milkplay/compare.py "${samples[@]}" > /tmp/bench-144.csv
MV_BENCH_PACED=1 MV_BENCH_HZ=144 MV_BENCH_FRAMES=720 bash tools/milkplay/share/run.sh "${samples[@]}"
python3 tools/milkplay/compare.py --hz 240 --only-4k "${samples[@]}" > /tmp/bench-240.csv
flock /tmp/preset-lab-gpu.lock bash tools/milkplay/bench-pipe.sh \
    "$PWD/tools/milkplay/orbit.milk" "${samples[0]}"
```

For longer per-case checks, use `--frames 2880` at 144 Hz. Running with
only the bundled reference still exercises all three shader cases.
