# Same-context direct render experiment

Use a Linux x86-64 host with hardware OpenGL, SDL2 and Debian projectM
3.1.12 as in [the helper setup](../README.md). Run trusted inputs only,
using absolute paths. The script locks each case with flock and times out
after 180 seconds. MV_BENCH_FRAMES defaults to 240 and accepts 100 to 100000.

```sh
MV_BENCH_FRAMES=240 bash tools/milkplay/direct/check.sh "$PWD/tools/milkplay/orbit.milk" /absolute/path/to/sample.milk
```

The process owns a single hidden SDL offscreen compatibility context.
Each timed frame binds a host RGBA8 FBO, submits 512 stereo samples,
renders the selected preset, blits the FBO at 1:1 into the default buffer
and waits for GPU completion with glFinish. Samples alternate 15 silent
and 15 bass frames. Timing excludes PCM generation, startup, 30 warmups,
and readbacks after timing. Readbacks require illuminated RGB channels
and changes across 12 frames. This checks activity, not visual fidelity.

On this build, passing the actual aligned target dimensions to resetGL
produced a 2544x1424 or 3824x2144 feedback texture. Adding one pixel
did not fix it. The benchmark requests 16 extra pixels on both axes
and locally interposes glViewport to map the padded final pass back to
the exact host target. On warmup frame 30 a glCopyTexSubImage2D wrapper
checks actual feedback copy, texture and viewport dimensions. The final
viewport and bound draw FBO must also match. The wrappers require the
tested dynamic linkage. Never globally preload this viewport adjustment
in a real host. Use a version-specific renderer fix or API instead.

## Local results

RX 6750 XT, radeonsi, LLVM 19.1.7. A is the included orbit preset. B is
a local Debian sample with SHA-256 prefix 5c0a92056a8d. Times in ms,
nearest rank. FPS is total frames divided by summed frame durations.

| Input | Target | FPS | p50 | p95 | p99 | Max | Above 1000/144 ms |
|---|---|---:|---:|---:|---:|---:|---:|
| A | 2560x1440 | 1622.01 | 0.495 | 1.092 | 2.795 | 3.228 | 0/240 |
| A | 3840x2160 | 1171.76 | 0.672 | 1.812 | 3.102 | 5.233 | 0/240 |
| B | 2560x1440 | 1217.42 | 0.566 | 1.959 | 3.448 | 7.077 | 1/240 |
| B | 3840x2160 | 1044.86 | 0.740 | 1.642 | 3.977 | 5.100 | 0/240 |

All four cases passed feedback, viewport, GL error and motion checks.
Default preset and texture directories were absent. Neither input needs
those resources. The measurements exclude JVM integration, graphics
state restoration, host effects, presentation, vsync and real audio.
Embedding projectM inside the JVM would also remove crash isolation.
Keep this a standalone benchmark until those costs and risks are tested.
