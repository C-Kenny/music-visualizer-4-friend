# Shared modules: build on what is already here

Before you write something new, look here. Every entry is already used by at
least one scene and works at any frame rate. If you build a piece another
scene could use, put it in its own file (not inside your scene class), add a
line here, and say so in your handoff. Two scenes using one module beats two
copies that drift apart.

Paths are under `Music_Visualizer_CK/src/`.

## Motion and timing (use these in every scene)

| Module | What it gives you |
|---|---|
| `core/FrameClock.pde` | `ease(k)`, `decay(k)` (frame-rate-independent `lerp` and `*=`), `newTick()` (true on 60 Hz logic ticks), `beatOnce()` (a beat, once, on a tick), `frameClock.frameSeconds`. See `documentation/frame_rate_independence.md`. |
| `core/IScene.pde` | Override `onAudioTick()` for motion that needs every 60 Hz analysis update, including multiple updates before one draw. Keep drawing in `drawScene()`. See AstraScene for interpolation with `tickProgress()`. |
| [MilkFramePipe](../Music_Visualizer_CK/src/core/MilkFramePipe.pde) | Exchanges audio and frames asynchronously with the optional [projectM helper](../tools/milkplay/README.md). |
| [LabPreset](../Music_Visualizer_CK/src/core/LabPreset.pde) | Validates and serializes the five bounded controls in [Preset Lab v1](preset_lab.md). |
| `core/SceneParam.pde` | A named, bounded knob. The controller, keyboard and phone/web UI all drive the same object; `ParamAutoPilot` drifts it when nobody is playing. |

## Listening to the music

| Module | What it gives you |
|---|---|
| `core/AudioAnalyser.pde` (`analyzer`) | `bass/mid/high/master`, `isBeat`, `beatPhase`, `bpm`. Prefer it to raw FFT. |
| `core/InstrumentLanes.pde` | `analyzer.kick/.bassLine/.vocals/.snare/.hats`: `.level`, `.hit`, `.sinceHit`. |
| `core/PitchTracker.pde` | Which of the 12 notes is sounding and how strongly (chord colours, key-aware palettes). |
| `core/SpatialAudio.pde` (`spatial`) | Where the sound sits left-right, and whether it circles the head (8D audio). |
| `core/DropPredictor.pde`, `core/DropChoreographer.pde` | Drops found ahead of time in a song file (bass energy against its own recent average), and a planned big moment for each. File playback only, not live input. |

## Drawing

The global `core/TransitionEngine.pde` composites a frozen outgoing image with the live scene before safety and recording. Use `switchScene(index)` for queued changes. F2 cycles Fade (default), Ripple, Collapse, Mirrors, Colour, Portal, Shatter and Cut. Shift+F2 switches back to the previous scene for repeated previews. The console prints the selection. Shader transitions last two beats (0.45 to 2 seconds), or 750 ms without tempo. Headache-free mode and strobe protection force Fade.

| Module | What it gives you |
|---|---|
| `core/IForeground.pde` | Use `RoseCurveScene`, `SacredGeometryScene`, `SacredFractalsScene` or `SriYantraScene` as layers. Keep a separate instance per layer, call `onEnter()` when entering the host (builds Yantra shapes), then `drawForeground(pg)` once per frame inside the host draw pass and `onExit()` on exit. For standalone Yantra glow, set ADD before drawing it. Each returns to BLEND. |
| `core/Emblem.pde` | Draw the startup emblem with `drawLayers(pg, cx, cy, side, pointAngle, rotorAngle, spread)`. Angles are radians. Spread uses the 70-unit design grid. |
| `core/ShaderCanvas.pde` | Plumbing for a full-screen shader scene: most of a new scene is then one `.glsl` file. |
| `core/LaneShapes.pde` | Small versions of the familiar shapes, one per instrument lane (kick ring, bass rose, ...). |
| `core/MathSprites.pde` | Sea creatures from equations: one function, a whole family; no image files. |
| `core/PlasmaOrb.pde` | Glass sphere with a refracted plasma core. Call prepare() on entry, then drawOrb(pg, radius, phase, energy, charged) with no stroke and a ribbon fill. |
| `core/ProceduralSkybox.pde` | Copyright-free generated skyboxes, plus the venue's own packs. Always load through `loadSkyboxByName()`. |
| `scenes/GarbageFreeBezierFill.pde` | Filled bezier outlines without Processing's tessellator garbage (GC stutter). |
| `core/HudRoundRect.pde` | Rounded HUD boxes without per-frame garbage. |
| `core/ShortcutStrip.pde` | A wrapping row of key chips ("SPACE loop") for scenes that show their own controls. |
| `core/StrobeSafety.pde` | Flash limiter (3 per second). It runs on the final picture: do not build your own. |

## Games and physics

| Module | What it gives you |
|---|---|
| `scenes/games/BallSpin.pde` | Faked spin for any bouncing ball: the kick off a surface (topspin skids, backspin checks, sidespin kicks), the bounce height, a turning seam, a "topspin/backspin" label. Used by both table tennis scenes and the Sim Lab. |

## Tools for agents

| Tool | What it does |
|---|---|
| `scripts/dev/new-worktree.sh` | A worktree and branch for your task, with the dev overrides copied in. |
| `scripts/dev/procs.py` | Who owns each running visualizer; stop only your own. |
| `scripts/dev/handoff.py` | Writes `HANDOFF.md` from the branch's real state. |
| `scripts/docker.sh` | Headless compile, smoke, speed, lint, capture, export. |
| `core/TimedShell.pde` | Run `pactl` and friends with a hard time limit, so a stuck sound server can never freeze the show. |

## When not to reuse

Reuse when the module does what you need with at most a small, general
addition. If you would have to bend it out of shape (special cases for your
scene, flags only you use), copy the idea instead and write your own. Then
say so in your handoff, so nobody "merges" them later by mistake.
