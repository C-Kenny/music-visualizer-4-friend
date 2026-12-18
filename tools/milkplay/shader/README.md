# Native shader benchmark

From the checkout root run `bash tools/milkplay/shader/run.sh` with g++, SDL2 and desktop OpenGL development libraries on Linux with hardware EGL. The script locks the GPU benchmark queue and uses SDL offscreen. No projectM dependency. Check the printed renderer before comparing.

Orbit is a manual shader translation of the included [reference](../orbit.milk). Its five-sided shape follows the frame equations, varies radius with synthetic bass and decays the previous frame by 0.8. The polygon distance, gradient, aspect correction and radius convention are approximations. This does not parse arbitrary presets. Vault and Silk use the actual [Preset Lab source](../../../Music_Visualizer_CK/data/preset_lab.glsl) with fixed mid/high and sinusoidal bass.

All three render at the indicated pixel size into RGBA8 textures, then sample the result in a second fullscreen composite into another same-size FBO. Only Orbit samples feedback. The timer includes uniform submission, both draws and glFinish. Each case discards 30 warmup frames and measures 240 frames. Readbacks after frames 20 and 269 (zero based) are outside timing. The changed count measures pixels with green-channel difference above 8. Percentiles use nearest rank. FPS is inverse mean completed frame time.

RX 6750 XT, radeonsi, Mesa 25.0.7, GL 4.6 compatibility. Times in ms.

| Case | FPS | p50 | p95 | p99 | max | Above 6.944 ms | Changed |
|---|---:|---:|---:|---:|---:|---:|---:|
| Orbit 2560x1440 | 5276 | 0.173 | 0.200 | 0.793 | 1.054 | 0 | 391927 |
| Vault 2560x1440 | 4047 | 0.221 | 0.259 | 1.094 | 1.141 | 0 | 1477532 |
| Silk 2560x1440 | 2454 | 0.374 | 0.455 | 1.243 | 1.255 | 0 | 2266515 |
| Orbit 3840x2160 | 3303 | 0.284 | 0.312 | 0.799 | 1.154 | 0 | 881961 |
| Vault 3840x2160 | 2423 | 0.385 | 0.440 | 1.042 | 1.284 | 0 | 3324479 |
| Silk 3840x2160 | 1271 | 0.745 | 1.172 | 1.637 | 1.701 | 0 | 5099952 |

These short runs characterize GPU rendering headroom for three known effects. Processing, display swap, live PCM analysis, other show layers and sustained thermal behavior are excluded. For a production experiment use full resolution in the host on these known shaders, measure actual display cadence and preserve the projectM fallback for unsupported effects.
