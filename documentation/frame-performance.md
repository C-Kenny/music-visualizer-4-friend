# Frame performance audit

Measurements started at ef9b3c6. The performance branch subsequently integrated develop 3ac2cd1 (3.9.0). The 10-minute menu log and paired measurements cover the earlier build. The later startup and menu changes need their own measurements.

## What the data supports

The latest desktop session had 66,446 frames at 1920x1000 with five intervals over 100 ms. Original and MilkDrop both had p99 of 8 ms but worst frames of 264 and 261 ms. Recorded phase times do not explain every long interval. There is no matching desktop GC log, thread dump or GPU trace. Do not attribute those stalls to GC from a different run.

Headless checks used Processing 4.5.2, Java 17.0.8.1, G1, a Ryzen 7 3700X host with 31 GiB visible and software GL. No venue GPU, real audio device or physical controller was benchmarked. These are engineering checks, not show-machine FPS. Other Docker jobs overlapped, especially during the second allocation run.

| Scene | Render thread KiB/draw before | After | GC count before / after | Total pause ms before / after | Max pause ms before / after |
|---|---:|---:|---:|---:|---:|
| Seedlight | 7855.2 | 2540.2 | 7 / 10 | 23.6 / 106.5 | 5.3 / 14.9 |
| Original | 713.6 | 689.3 | 1 / 3 | 2.5 / 40.8 | 2.5 / 31.3 |
| MilkDrop | 88.5 | 92.3 | 0 / 1 | 0 / 11.8 | 0 / 11.8 |

Weighted JFR samples, 1,440 draws per scene, synthetic 144 Hz, seconds 3 to 13, 640x360. This comparison preceded the metrics writer change. Seedlight fell 67.7%. The small Original and MilkDrop differences need repetitions. The MilkDrop run used the fallback shader path. Native renderer IPC and texture transfer remain unmeasured. GC got worse in these captures. Lower allocation per draw alone does not establish smoother playback.

## Changes and next targets, in priority order

1. **Menu stalls.** AudioSourceSwitcher.toggle calls rebuildEntries in the key handler, including two synchronous pactl queries and device enumeration. The log measures key dispatch through the whole draw. Profile each probe separately. Next test a single background inventory worker and publish immutable snapshots on the render thread. Reject stale results after close and revalidate a selection by device ID before activation. This changes freshness semantics so it is deferred.
2. **SeedlightScene.drawSeed.** Previously up to 720 calls to `beginShape() ... endShape(CLOSE)` per draw plus glows. Three GLU allocation sites accounted for about 3.8 MiB/draw. Now `beginShape(TRIANGLE_FAN)` with a centre and repeated first perimeter point through shape 2. Same perimeter, order and animation. Keep GLU for concave fin transitions. Different triangulation changes edge pixels. At 640x360 the largest observed difference across six comparisons was 3,146 of 230,400 pixels, around 1.37% of positions. Check the 10 to 15 second morph on the actual display. Remaining hotspots include two glow ellipses per small seed.
3. **PitchTracker.findNote.** Previously filled the entire YIN array then searched it. Now stop at the first non-decreasing sample after the first qualifying dip. Preserve the right interpolation neighbour and fallback minimum. Work falls from O(1024 x maxLag) to O(1024 x visitedLags), same worst case on noise. Four 500-call trials on a 48 kHz 440 Hz sine went from 955-969 to 86-88 microseconds per search (host JDK 21). Compared 1,200 updates across silence, noise and varying tones at 22.05, 44.1, 48 and 96 kHz. Pitch, MIDI, confidence, note presence and chroma matched exactly.
4. **OriginalScene.** Replace N-1 `pg.line` calls with one `beginShape(LINES)` and the same independent vertex pairs. Preserve the duplicated audio reads and round caps. This reduces Processing submissions. Only a GPU capture can count driver calls. The dominant remaining site is drawBezierFins with repeated GLU tessellation. Cache the three local curves by Y offset and detail, keeping the hand-drawn fill, rotation and stroke modes separate. Compare translucent overlaps and cap coverage before enabling. Never sort translucent primitives across layers.
5. **FrameMetrics.recordFrame.** Seven `String.format` calls per slow frame created varargs, boxed floats and formatting internals. Now append to fixed primitive arrays and copy the six phase counters. The writer formats the immutable prefix after releasing the monitor. Payload cost 305,000 bytes per metrics instance. A host ThreadMXBean harness measured 5,613 to 0 allocated bytes per slow record after warm-up. A fixed-clock CSV comparison covered 5,010 calls, multiple flushes, reused phase input and the 5,000-row cap. Output matched. JSON serialization still holds the metrics monitor every 30 seconds. Check jdk.JavaMonitorEnter before changing synchronization.
6. **WebController.applyTo.** Two temporary boolean arrays and one optional float[4] become render-owned scratch, cleared on every apply. Keep previousHeld separate for disconnect releases. ConcurrentHashMap entry iterators still cost O(clients) per pass. Avoid pooling shared client state or exposing scratch to getRoleSticks. Use a published array of active inputs only if many-phone traces justify it. No dominant application stream pipeline was evident. HashMap key iterators under Processing ellipse and vertex are renderer internals. A primitive map in scene code would not remove them.
7. **Other costs.** MilkDropScene shuffle repair has a nested candidate scan, worst case quadratic after sorting. It runs on library changes. Precompute folder keys and benchmark crowded folders before changing ordering. Cache static badge layout using text, font and scale as a single bounded key. Keep dynamic text live. Never reuse mutable Minim snapshots across audio and render threads.

## Rendering follow-up

For Seedlight, transform each centre by the existing rotation, translation and zoom. Skip only when a conservative bounding circle including petals, halo and highlight misses the viewport. For Reef, frustum-test spatial groups of static geometry expanded by maximum sway. Draw opaque groups front to back. Test occlusion only for large opaque groups with conservative bounds and delayed query results, never wait for a GPU result in draw. Keep glass, additive effects and feedback passes in order. LOD should keep projected silhouette error below half a pixel with hysteresis. Test at 720p and 1440p before shipping.

Warm-up samples point to MeridianScene.mesh and ReefMeshes.build. Meridian's five OBJ files contain 62,784 faces. Try one indexed mesh per material preserving normals and alpha order, then measure startup allocation and residency. Group shader changes per material, cache unchanged uniform values per program and invalidate on relink. Inspect texture allocation and sub-image uploads in a graphics capture before changing the native bridge. No evidence here establishes upload bandwidth as the limit.

## Heap and threads

Two live class histograms ten seconds apart during a separate headless Seedlight speed run measured 760,051,040 and 760,074,176 shallow bytes. Histogram collection can force collection, so do it outside latency measurements. Stable counts include 8,360,401 int arrays (381,896,368 bytes), 334,055 float arrays (255,796,000 bytes), 62,813 PShapeOpenGL objects (43,215,344 bytes) and 62,870 int matrices (33,179,984 bytes). The second sample had 10,460,920 byte-array bytes, 864,744 char-array bytes and 1,001,832 String object bytes. These do not dominate. No long-session retained sizes can be inferred from histograms or allocation weights.

| Suspect | Size evidence | Confirm and remediate |
|---|---|---|
| Meridian and reef geometry | 41.2 MiB shallow shapes plus unknown array ownership | Compare MAT dominators and paths to roots after repeated enter/exit cycles. Expect one mesh set per cached scene. Batch OBJ faces if stable, release obsolete generations on rebuild if growing. |
| ClientRegistry.tempBanIds and tempBanIps | One 48-byte registry. Retained map size unknown | Expired keys are skipped in JSON and removed on lookup. Test unique IDs across expiry, sweep via conditional remove(key, expiry) during periodic pruning if growing. Check disconnected byId entries even without admin polling. |
| MilkDropScene.shuffleRank | One 272-byte scene. File keys and boxed ranks unknown | Compare after rescans and repeated folder changes. Prune removed files after a completed scan if retained, preserving ranks for live files. |

Start with these [Eclipse MAT queries](https://help.eclipse.org/latest/topic/org.eclipse.mat.ui.help/reference/oqlsyntaxfrom.html), one at a time. Inspect incoming references and retained sets. JFR OldObjectSample over a longer soak can identify candidate allocation stacks.

```sql
SELECT * FROM processing.opengl.PShapeOpenGL
SELECT * FROM Music_Visualizer_CK$MeridianScene WHERE crown != null
SELECT * FROM Music_Visualizer_CK$ClientRegistry WHERE tempBanIds != null
SELECT * FROM Music_Visualizer_CK$MilkDropScene WHERE shuffleRank != null
```

Three jcmd Thread.print snapshots five seconds apart during the menu test gave RUNNABLE 18/17/18, BLOCKED 0/0/0, WAITING 23/23/23 and TIMED_WAITING 9/9/8. No contended monitor owner or deadlock cycle appeared. Short lock waits and native waits can be missed. Check JFR JavaMonitorEnter, ThreadPark and process waits around the actual hitch. No evidence of a JDBC pool, Hibernate session, servlet pool, Log4j queue, thread-local growth or hot-reload classloader leak. Recheck listener registration counts and open connections after many reconnects before declaring a leak.

## Reproduction

Run the same commands in isolated before and after checkouts, one at a time, with identical display, audio, scene and JVM. Copy the two new test scripts into the baseline checkout for comparison. Use separate output names. The alloc runner replaces its named results directory.

```sh
export MV_AGENT=frame-perf
scripts/test/frame-capture.sh OriginalScene
java scripts/test/FrameReport.java .docker-out/frames-EXAMPLE/frames.jfr
ALLOC_WINDOW=3,13 ALLOC_TOP=16 ALLOC_OUT_NAME=perf-trial \
  ALLOC_JAVA_OPTIONS='-Xlog:gc*:file=/out/perf-trial/gc-%p.log:time,uptime,level,tags' \
  scripts/docker.sh alloc OriginalScene,SeedlightScene,MilkDropScene
```

The frame capture adds markers only to the disposable sketch after 100 warm-up draws. It measures wall-clock draw intervals over 20 seconds with synthetic 60 Hz logic. Replay needs a marked JFR. The 15 slowest intervals list up to five allocation sites by sample weight on the rendering thread. Empty samples do not imply zero allocations. The 1% low is 1000 divided by mean milliseconds of the slowest ceil(N/100) intervals. This measures draw cadence, not display presentation. In one paired Original run the baseline had 774 draws, 38.70 average FPS and 18.65 low. The candidate had 870 draws, 43.49 average and 19.58 low. The 3.9.0 integration run measured 811 draws, 40.54 average and 17.30 low. Its worst draw lasted 77.93 ms including 40.81 ms of GC pause. The other 14 slowest draws had no recorded GC pause overlap. On the earlier pair, just one baseline top-15 interval overlapped GC (9.42 ms) and none did on the candidate. Repeat at least five alternating pairs under idle conditions and compare medians before treating the difference as a gain.

G1 started at 504 MiB with an 8,004 MiB limit. No full GC, evacuation failure or exhausted to-space appeared in the six logs. Baseline Seedlight young collections returned near 913-936 MiB with one survivor region late in the run. No evidence supports forcing survivor sizes or raising Xmx. First keep the existing heap and collector and collect `-Xlog:gc*,safepoint:file=gc-%p.log:time,uptime,level,tags:filecount=5,filesize=20M`. Then test one change per run, such as `-XX:+UseG1GC -XX:MaxGCPauseMillis=20` with the same heap or the existing `MV_GC=zgc` option with default heap and no G1 flags. The pause target is a goal. Track CPU, resident memory, allocation stalls and lows. Keep defaults unless a full show-length run improves. See [Oracle's G1 tuning guide](https://docs.oracle.com/en/java/javase/17/gctuning/garbage-first-garbage-collector-tuning.html).

## Release monitoring

FrameMetrics writes a per-scene JSON summary and a slow-frame CSV locally every 30 seconds and at shutdown. On Linux, installed builds use `$XDG_CONFIG_HOME/music-visualizer/metrics` or `~/.config/music-visualizer/metrics`. Development runs use `Music_Visualizer_CK/metrics`. Use `python3 scripts/frame_report.py --list` to locate sessions and `python3 scripts/frame_report.py PATH` to inspect one. Older sessions still work. The files contain no track names. There is no upload or remote telemetry service.

Packaged releases carry the staged version. The writer adds used and maximum Java heap bytes and JVM-wide cumulative collector counts and time. Heap usage includes objects awaiting collection. Collector time is not a pause trace. Soak, smoke and fixed-step sessions have the automated flag. CSV output stops after 5,000 slow rows per session. The app keeps prior sessions locally.

For optional Linux AMD counters start `python3 scripts/gpu_record.py --seconds 600` alongside a test. Select a card with `--card card0` on multi-GPU systems. Ctrl+C stops only the sampler when run in its own terminal. Output goes to a new CSV in `profiles/` in the current directory. Samples are device-wide at approximately 4 Hz. Unsupported optional fields are blank. Use the epoch milliseconds for alignment, and keep other GPU work idle. A quarter-second sample cannot diagnose a single missed refresh. JFR and GPU capture stay opt-in.

## First desktop check of combined commit db5d2be

At 2560x1360 on the RX 6750 XT, the frame summary contained 9,887 frames across eight scenes, 16 intervals over 33.3 ms, and seven over 100 ms. Five of those seven occurred in StartupScene and the worst was 1,023 ms. Device-wide graphics busy was 12% median and 29% peak in 263 samples collected after launch. That recording misses startup and cannot rule out brief GPU waits. The launch also exposed a background geometry preparation error. Hold this combined commit until the renderer path is repaired or reverted and validated on the same hardware.

The 77-second JFR contains a 136.46 ms G1 pause for a humongous allocation (GC 46 at 07:47:41.613 UTC) and a 34 ms pause at GC 48. The largest allocation sample weights in the 1.6 seconds before GC 46 were float arrays under Reef3DView.drawWithShader, followed by double arrays under Emblem.drawLayers and int arrays under the reef renderer. These are candidates for profiling. The samples do not identify the specific allocation that triggered GC or account for the earlier one-second hitch.

## Issue #42: checking a choppy desktop session

Run the same scene, audio source, resolution and display refresh for each
comparison. Check windowed and fullscreen separately. Compare 3.10.0,
3.12.0 and this branch. Use the same warm-up time and inspect p99 and
slow frames per minute with `python3 scripts/frame_report.py --top 30`.
Fixed-clock Docker comparisons do not exercise live recovery or desktop
presentation. A single headless OriginalScene run per tag measured 138
and 142 FPS respectively, which did not reproduce the desktop problem.

For each slow frame the CSV now includes two additional measurements.

- `draw_cpu_ms` counts CPU consumed by the drawing thread between render
  starts, left blank if unsupported. Phase timers measure elapsed time.
- `between_draws_ms` adds the gaps between returning from draw and the
  next frame start, including intervening draws that reused the picture.
  A large gap can include presentation, driver work or scheduling delays.
  CPU and gap time can overlap. Do not add the two values.

If gaps dominate, correlate the affected intervals with a matching JFR
trace before changing vsync or preloading. If CPU dominates, profile the
hot phase. Compare non-switch intervals separately from scene startup.
The live clock now allows at most two catch-up ticks per picture. This
limits repeated work after a hitch but can slow simulation below 30 FPS.
The fixed clock and the reset after pauses longer than 100 ms are unchanged.
