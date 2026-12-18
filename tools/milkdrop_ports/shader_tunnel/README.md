# Shader Tunnel port

Source: `ShaderTunnelScene` + `data/shaders/tunnel.glsl` (ours).
Flavour: faithful (no feedback; the composite shader draws everything).

| Scene | Preset |
|---|---|
| `travel += dt * speed * (0.35 + 0.9 * smoothBass)` in Java | `travel` in `per_frame.eel`, passed as `q1` |
| `smoothBass/Mid/High` (ShaderCanvas, eased 0..1) | `bass_att*0.5` etc, eased, `q2..q4` |
| `u_beat` pulse | per-frame beat from `bass` vs its average, `q5` |
| knobs twist 1, spokes 12 | constants |

Checked 2026-12-18 against `scripts/docker.sh capture ShaderTunnelScene` with
the triage reference WAV: same picture on projectM 3.1.12 and 4.1.8. Ring
depth and colour drift differ in headless tests only (projectM reads the wall
clock, the test renders faster than real time).
