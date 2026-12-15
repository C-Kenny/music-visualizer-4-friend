# Performance Profiling - methodology & worked examples

How the perf wins in 2.5.6/2.5.7/2.5.8 were found, so the next session can
do more of the same. Layers, cheapest first:

1. `FrameBudget` HUD (F8) - what is slow right now.
2. `FrameMetrics` session recorder + `scripts/frame_report.py` - which scenes
   were slow over a whole session (rehearsal or show), and why.
3. async-profiler (`profile.sh`) - which methods are hot.
4. Java Flight Recorder (`MV_JFR=1`) - hot methods, GC pauses and memory,
   recorded for a whole run with no attaching.
5. Future: graphics card (GPU) profiling - what the Java tools cannot see.

## Layer 1 - in-sketch `FrameBudget` HUD

`Music_Visualizer_CK/src/core/FrameBudget.pde`. Toggle with **F8**.

Shows per-phase frametime as a small bottom-left panel:

```
FRAME BUDGET (F8)
audio     0.31 ms   3%  ▓
input     0.12 ms   1%  ▓
scene     7.42 ms  74%  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓
postfx    0.05 ms   0%
compose   1.82 ms  18%  ▓▓▓
hud       0.40 ms   4%  ▓
sum       10.12 ms
frame     11.45 ms / 87 fps
```

Phases wrap the relevant calls in `draw()` with `System.nanoTime()` taps
(see `FrameBudget.begin(phase)` / `.end()`). Cost: ~6 nanoTime calls per
frame, <1 µs total. Colour code: green <2ms, yellow <6ms, red ≥6ms.

**Use for:** spotting which phase dominates *right now* on *this scene*.
If `scene` is red but `postfx` is green, the scene's code is the problem.
If `compose` is red and recorder is running, the encode pipeline is the
problem. Quick triage, no profiler needed.

**Limit:** phase totals only. Doesn't tell you which method inside the
scene is hot - that's Layer 2.

## Layer 1b - `FrameMetrics` session recorder

`Music_Visualizer_CK/src/core/FrameMetrics.pde`. Always on (a few array
writes per frame), fed by `FrameBudget`. The F8 panel's last line shows
this scene's session numbers: `session  p95 18 p99 31 ms  slow 12/5400`.

**What counts as a frame's time:** the *interval* from one scene render to
the next. (`draw()` runs at up to 999/s but the scene only renders on the
60 Hz fixed-timestep ticks; the draws in between re-show the last picture,
so a smooth scene reads ~16.7 ms.) That is what the audience sees, including the wait
for the graphics card and the screen, which `FrameBudget`'s phase timings
cannot see. The phase timings are stored alongside, to explain *why*.

- **slow** = interval over 33.3 ms (under 30 fps, a visible stutter)
- **hitch** = interval over 100 ms (a visible freeze)
- Frames within 10 frames of a scene switch are marked `switch` (loading
  cost, not steady-state cost). Loading-screen frames are not recorded.

**Files** (user data folder, `metrics/`; `Music_Visualizer_CK/metrics/` under
`./run.sh` and `./show.sh`, `~/.config/music-visualizer/metrics/` when
installed), one pair per session, saved every 30 s and at exit:

- `frames-<session>.json` - per scene: frames, seconds on screen, p50 / p95 /
  p99 / worst interval, slow and hitch counts, average ms per phase
- `slow-<session>.csv` - every slow frame: when, scene, interval, whether it
  was right after a switch, and each phase's ms (capped at 5000 lines)

**Read them:**

```bash
python3 scripts/frame_report.py            # newest session
python3 scripts/frame_report.py --list     # all sessions found
python3 scripts/frame_report.py --top 25   # more of the slowest frames
```

The report sorts scenes by p95, flags any with more than 2% slow frames or
a p95 worse than 30 fps, names each scene's heaviest phase, and lists the
slowest frames. A slow frame whose phases add up to far less than its
interval was waiting on something the CPU timings don't cover: the
graphics card, the screen, or a garbage collection pause (Layer 2b / JFR
tells GC apart).

**Use for:** "how did the venue laptop cope with the whole set?" Run the show,
copy `metrics/` off the laptop, read the report. Percentiles matter more
than averages here: a scene averaging 12 ms can still stutter visibly if 1
frame in 100 takes 80 ms.

## Layer 2 - async-profiler

`profile.sh` is a wrapper. Wants `tools/async-profiler-3.0-linux-x64/`
installed (one-time `wget` + untar - see comments at the top of the
script).

### Run

```bash
./run.sh                          # leave it running, switch scenes
scripts/dev/profile.sh 60                   # 60s CPU sample, opens flame.html
scripts/dev/profile.sh 60 alloc             # alloc events (find GC pressure)
```

Wrapper auto-finds the sketch PID via `pgrep`, attaches via JVMTI,
samples at ~50Hz (using `itimer` event - works without kernel perms),
writes a flame graph HTML.

### Caveats on the dev box

- **CPU event needs `kernel.perf_event_paranoid=1`** (one-time sudo
  sysctl, lasts until reboot). Without it, async-profiler falls back to
  `itimer` (signal-based) - slightly lower fidelity but no sudo needed.
  `profile.sh` defaults to whatever it can get.
- **Sampling**, not tracing - methods that allocate get under-counted
  vs. methods that loop. For allocation pressure use `-e alloc`.
- **Dev box vs X1 ThinkPad** - CPU hotspots translate; GPU
  hotspots do not. Profile on the target hardware when possible.

### Reading the collapsed output

`profile.sh` writes both `flame.html` (visual) and the underlying
**collapsed** text file. Collapsed format is grep/awk-friendly - each
line is `frame1;frame2;...;leafFrame count`. Self-time of a method =
sum of counts where it's the leaf.

Pre-made one-liners:

```bash
# Top 30 self-time leaves (where CPU is *spent*, not just on stack)
awk '{n=split($0,a," "); count=a[n];
      $0=substr($0,1,length($0)-length(count)-1);
      m=split($0,f,";"); leaf=f[m]; sum[leaf]+=count}
     END{for(k in sum) print sum[k], k}' /tmp/flame.collapsed \
  | sort -rn | head -30

# Inclusive time per scene (cost of being inside that scene's drawScene)
awk '{n=split($0,a," "); count=a[n];
      $0=substr($0,1,length($0)-length(count)-1);
      m=split($0,f,";");
      for(i=1;i<=m;i++) if (f[i] ~ /Scene\.drawScene/) {sum[f[i]]+=count; break}}
     END{for(k in sum) print sum[k], k}' /tmp/flame.collapsed \
  | sort -rn | head -25

# Who calls a specific hotspot (e.g. trig)
awk '/libmCos|libmSin/' /tmp/flame.collapsed \
  | awk '{n=split($0,a," "); count=a[n];
          $0=substr($0,1,length($0)-length(count)-1);
          m=split($0,f,";");
          for(i=m;i>=1;i--) if (f[i] ~ /Scene\./) {sum[f[i]]+=count; break}}
         END{for(k in sum) print sum[k], k}' \
  | sort -rn | head -10
```

The "who calls X" form is the most useful: collapsed format preserves
the full stack, so you can ask "where does CPU spent in `cos()`
actually come *from*" and get scene-level attribution.

## Layer 2b - Java Flight Recorder (JFR)

Built into the JDK, nothing to install in the sketch. Records CPU samples,
garbage collection pauses, allocation, threads and memory for a whole run.

```bash
MV_JFR=1 ./run.sh      # "profile" settings (~2% overhead) -> profiles/run-<time>.jfr
MV_JFR=1 ./show.sh     # "default" settings (~1%, fine during a show) -> .show/logs/show-<time>.jfr
```

The file is written when the sketch quits (press q). Open it in **JDK Mission
Control** (`jmc`; download from Adoptium or Oracle if your distro lacks it):

- *Method Profiling* - hot methods (same question as async-profiler, but no
  attaching and no `perf_event_paranoid` setup)
- *Garbage Collections* - pause lengths; line them up with hitches in the
  `slow-*.csv` (both are timed from session start, near enough)
- *Memory* - heap growth over the run (leaks show as a rising floor)

Without JMC: `jfr print --events jdk.GarbageCollection profiles/run-*.jfr`
or `jfr summary <file>` from the command line.

**vs async-profiler:** async-profiler gives nicer flame graphs and sees
native frames (JOGL, the graphics driver). JFR needs no setup, can stay on
for a whole show, and covers GC and memory too.

## Worked examples - 2.5.7 + 2.5.8

### Win #1 - StrobeSafety.snapshot ~3% CPU (2.5.7)

**Symptom (in flame data):**
```
99  Music_Visualizer_CK$StrobeSafety.snapshot   (3.3% of samples)
```

Surprising - strobe safety is **disabled by default**. Why is it eating
CPU at all?

**Read the code.** `maybeDampen()` early-exits when `!enabled`, but
`snapshot()` - called immediately after - didn't have the same guard. It
was doing a full-frame `image()` copy into a backing buffer every frame
regardless.

**Fix:** add `if (!enabled || src == null) return;` to the top of
`snapshot()`. Trivial. ~3% CPU back at default config.

**Lesson:** when the profile says "X is hot," ask whether X *should be
running at all* before optimizing it. Cheapest CPU is the one you don't
spend.

### Win #2 - Mandala bezier detail 20 → 10 (2.5.7)

**Symptom:**
```
600 jogamp/opengl/glu/tessellator/* (~20% of samples)
…
100 Music_Visualizer_CK$OriginalScene.drawScene
 16 Music_Visualizer_CK$OriginalScene.drawBezierFins
```

JOGL's CPU-side polygon tessellator was burning 20% of total CPU.
Mandala (the most-watched scene) was the heaviest caller.

**Read the code.** `drawBezierFins` draws 3 `pg.bezier()` curves per
fin × `fins` count per frame. Processing's default `bezierDetail` is
**20 segments** per curve. For tiny fin curves at ~140px on screen,
that's gross overkill - 10 segments looks identical.

**Fix:** one line. `pg.bezierDetail(10);` at the top of the function.
Halves vertex emission for that draw path.

**Lesson:** Processing's defaults are tuned for desktop-app demos at
arbitrary sizes. When you know the geometry is small or stylised,
override.

### Win #3 - Chladni cos() cache, ~100k calls/frame → 24 (2.5.8)

**Symptom:**
```
820  ChladniPlateScene.drawScene  (worst scene by inclusive time)
…
541  libmCos + libmSin           (~4.5% of total CPU in trig)
233  cos/sin from OriginalScene
152  cos/sin from ChladniPlateScene.uAtNorm
 79  cos/sin from ChladniPlateScene.uAtGrid
```

`uAtGrid` is called **64×64×6 = ~25k times per frame** (per-vertex mesh
eval over 6 faces). Inside, this line:

```java
s += modeAmp[k] * cos(u_time * 0.5 + phase * (k + 1)) * a;
```

The `cos(...)` only depends on `(faceIdx, k)` - **not** on the grid
position `(i, j)`. So it's computed redundantly ~100k times per frame
when it only needs 6 × ACTIVE_MODES = 24 evals.

**Fix:** add a `float[][] timeMod = new float[N_FACES][16];` field.
Populate once at the top of `drawScene()` via `refreshTimeMod()`.
`uAtGrid`/`uAtNorm` read `timeMod[faceIdx][k]` instead of calling
`cos()`.

**Result:** Chladni frametime 17.91 → 15.89 ms (-11%) on dev box. Should
be larger on the X1 (CPU-bound win scales harder when CPU is the
bottleneck).

**Lesson:** look for **loop-invariant computation in inner loops**.
Profiler shows you *that* `cos()` is hot - you have to read the code to
see *why* and confirm the value doesn't actually vary at the inner
loop's frequency.

## Suggested next targets (post-demo)

Based on the 240s flame data:

| Hotspot | Samples | Suggested fix |
|---|---|---|
| JOGL `glu_tessellator` (~20%) | 1200+ | Convert static fin/petal geometry to cached `PShape` (retained mode) so per-frame tessellation goes away. Big lift, big payoff. |
| `OriginalScene.drawScene` trig (233 cos/sin) | 233 | Find loop-invariant `cos`/`sin` in Mandala (likely particles or stacking transforms); same pattern as the Chladni fix. |
| Strange Attractor (488 inclusive) | second-worst scene | Read `drawParticles` for allocation in hot path (HashMap iterator showed up here). Likely a per-particle `HashSet.iterator()` or similar. |
| HashMap iterator allocation (404 self) | scattered | Replace `for (X x : map.values())` patterns with index-based iteration over an `ArrayList` cache, or use `EntrySet` with reusable iterator. |
| `libgallium` GPU driver (~15%) | unavoidable until pixel budget drops | Only addressable by reducing rendered pixel count. The proper LOW_POWER_MODE fix (scenes using `pg.width`/`pg.height` so buffer resize doesn't break geometry) is the real lever - see [[feedback_lowpower_geometry]]. |

## Future - graphics card (GPU) profiling

Everything above measures the CPU. Scenes that lean on shaders (the reefs,
the tunnels, the post effects) can be limited by the graphics card instead:
the CPU finishes `draw()` quickly, then the frame waits for the GPU. The
symptom in `frame_report.py` is a slow frame whose phases add up to much
less than its interval. Ways to see inside that wait, none built yet:

- **RenderDoc** (free, works with OpenGL on Linux). Launch the sketch
  through RenderDoc, capture one frame, and it lists every draw call with
  its GPU time, the shaders and the textures. Best for "which pass in this
  scene is expensive". Needs the exported build (`./show.sh` stages one)
  rather than the Processing runner.
- **OpenGL timer queries** in the sketch. `GL_TIME_ELAPSED` queries around
  each phase (scene, postfx, compose) give GPU ms per phase every frame,
  read back a frame or two later so they never stall. This would slot
  straight into `FrameBudget` / `FrameMetrics` as extra columns ("scene
  GPU 9.1 ms"), which would make the CPU-vs-GPU question automatic.
  Access is through `((PJOGL) ((PGraphicsOpenGL) g).pgl).gl.getGL3()`.
- **Driver tools.** `MESA_HUD=fps,frametime,GPU-load` (Mesa drivers, e.g.
  the X1 Carbon's Intel graphics) overlays live GPU load with no code at
  all; `intel_gpu_top` shows the same from a terminal; `nvidia-smi` /
  Nsight on NVIDIA machines.

Suggested order: try `MESA_HUD` on the venue laptop first (free, instant);
build timer queries into FrameMetrics if GPU-bound scenes turn out to be
common.

## TL;DR workflow

1. Run sketch. Hit **F8** to see FrameBudget. Identify slow scene or
   phase. After a longer run, `python3 scripts/frame_report.py` ranks
   every scene you visited.
2. `scripts/dev/profile.sh 60` (or `240` for stepping through every scene).
3. Run the awk one-liners against `/tmp/flame.collapsed`.
4. For each top hotspot, **read the code** before "optimizing". Ask:
   should this run at all? Is the inner loop doing work that doesn't
   depend on the inner variable?
5. Smoke test (`scripts/test/smoketest.sh`) - confirms no regression and gives a
   leaderboard delta.
6. Release via git-flow.

## Garbage per frame (GC hitches)

`scripts/docker.sh alloc <scenes>|all` runs each scene headless at a pretend
144 fps with Java Flight Recorder and reports KB/frame, MB/s and the longest
garbage-collection pause, plus the top allocation sites (`.docker-out/alloc*/ranking.txt`).
Findings from 2026-12-15:
- About 95% of per-frame garbage comes from inside Processing, not scene code:
  every `vertex()`/`ellipse()`/`line()` call leaves an iterator behind, and every
  filled `bezier()`, rounded `rect(..., r)` and filled `beginShape()` goes
  through the GLU tessellator. `GarbageFreeBezierFill.pde` draws bezier fills
  without the tessellator, with identical pixels.
- The HUD's rounded-rect badges add about 45 MB/s on every scene.
- The collector matters more than the garbage: `MV_GC=zgc` (run.sh / show.sh)
  cut pauses from 10-22 ms to under 1 ms in Docker. Rehearse it on the venue
  laptop before making it the default.
