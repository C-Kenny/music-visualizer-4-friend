# Measuring the optional projectM bridge

Set `MV_MILK_SIZE` before starting the visualizer. Both the helper and the
sketch need the same setting because MLK1 has no dimension fields. Rebuild
the helper when updating the sketch. Missing and unrecognized values
select 640x360. Try 960x540 first for sharper edges, then 1280x720 if
the host can sustain it. Keep 640x360 as the default until testing the
full display path. Raw traffic at 60 frames/s is 55, 124 and 221 MB/s
respectively, before the Java copy and texture upload.

From the checkout root, with the [build dependencies](README.md) ready,
run the following offscreen on hardware GL. Avoid concurrent GPU tests.

```sh
helper=$(bash tools/milkplay/build.sh)
for size in 640x360 960x540 1280x720; do
  EGL_PLATFORM=surfaceless MV_MILK_SIZE=$size python3 tools/milkplay/test-frames.py "$helper" tools/milkplay/orbit.milk
done
```

## Local Linux measurements

projectM 3.1.12 on the hardware GL host, one run per case with the original mono protocol before the stereo update. A is the
included orbit fixture. B is a Debian projectM community sample with
SHA-256 prefix 5c0a92056a8d, kept outside the repository. Both cases
produced 60 lit frames and 59 changing pairs at each size.

| Size | Case | First ms | Warm p50 ms | Warm p95 ms | Warm max ms |
|---|---|---:|---:|---:|---:|
| 640x360 | A | 242.64 | 0.86 | 1.15 | 1.68 |
| 640x360 | B | 247.59 | 0.78 | 0.97 | 1.70 |
| 960x540 | A | 256.71 | 1.66 | 2.02 | 2.25 |
| 960x540 | B | 230.35 | 1.77 | 2.72 | 3.74 |
| 1280x720 | A | 240.01 | 3.07 | 3.73 | 6.92 |
| 1280x720 | B | 246.55 | 2.63 | 3.62 | 4.71 |

First includes process startup. Warm timings cover requests 11 through
60 from synthetic PCM submission to full frame read, with no deliberate
pacing. All 300 warmed requests finished within 16.67 ms. Invalid size
also passed both cases at 640x360. Expect visible startup delay when
switching presets. These short runs exclude Java, display, live audio and
long-run contention. They cannot establish show frame rates.

## Shared-memory frames (2026-12-18)

The helper now reads pixels into a `/dev/shm` file the sketch maps
(`MV_MILK_SHM`) and replies `MLK2`; the pipe no longer carries pixels.
The sketch uploads the raw BGRA bytes with `glTexSubImage2D`, with no
per-pixel Java work on the render thread. `MLK1` pipe frames remain a
fallback. Measured on the RX 6750 XT with the real `MilkFramePipe` class
and the orbit fixture: submit PCM, wait for the frame to be ready for
upload, 65 warm frames. The old column also excludes the render-thread
`updatePixels` conversion the new path removed.

| Size | Old p50 / p95 ms | New p50 / p95 ms |
|---|---:|---:|
| 1280x720 | 11.35 / 13.61 | 3.08 / 6.57 |
| 1920x1080 | 20.03 / 22.62 | 6.87 / 10.74 |
| 2560x1440 | 31.99 / 34.97 | 8.38 / 11.43 |
| 3840x2160 | 71.36 / 76.15 | 14.73 / 17.47 |

Inside the helper at 1080p: render 2.1 ms, readback 3.2 ms. The old pipe
spent 12.5 ms just moving the 8 MB frame. 1080p and 1440p now fit a 60 Hz
preset clock with room to spare; 4K is borderline. Not yet measured on an
integrated-graphics laptop or with the full show (effects, overlays, live audio).
