---
title: Frame loop
source: Music_Visualizer_CK/Music_Visualizer_CK.pde; Music_Visualizer_CK/src/core/FrameClock.pde; Music_Visualizer_CK/src/core/FrameWatchdog.pde; Music_Visualizer_CK/src/core/SceneGuard.pde; Music_Visualizer_CK/src/core/PostFXStack.pde; Music_Visualizer_CK/src/core/Recorder.pde; Music_Visualizer_CK/src/core/Streamer.pde; Music_Visualizer_CK/src/core/IScene.pde; documentation/frame_rate_independence.md
---

# The frame loop

> Diagrams not showing? Open the [pictures](images/index.html) instead.

Processing calls `draw()` once per screen refresh (60, 144 or more times a
second, paced by vsync). `draw()` calls `drawFrame()`, which does
everything below, in this order.

## One frame, top to bottom

```mermaid
flowchart TB
  START(["draw: one screen refresh"])
  HOUSE["Housekeeping<br/>web queue, Setlist, MIDI,<br/>FrameWatchdog stall check"]
  SWITCH["applySceneChange<br/>if config.STATE changed"]
  ACC["accumulator += time since last frame"]

  subgraph TICK["while accumulator >= 16.67 ms: one 60 Hz logic tick"]
    SONG["song ended? shuffleSong"]
    AUD["audio.forward<br/>audio.detectBeat<br/>analyzer.update<br/>spatial.update"]
    INP["getUserInput<br/>controller read, scene applyController"]
    AUTO["AutoSwitcher, ParamAutoPilot,<br/>picker menus"]
    SONG --> AUD --> INP --> AUTO
  end

  RENDER{"a tick ran, or scene<br/>rendersEveryFrame?"}
  SCENE["sceneBuffer.beginDraw<br/>scenes[STATE].drawScene sceneBuffer<br/>guarded by SceneGuard"]
  FX["postFX.process sceneBuffer<br/>CPU effects, then GLSL ping-pong"]
  SHOW["image toDisplay to the window"]
  TAPS["recorder.tick, streamer.tick<br/>same picture"]
  HUD["HUD: badges, code overlay,<br/>scene controls"]
  XF["crossfade: old scene picture<br/>fading out on top, blendMode BLEND"]
  OVER["metadata, pickers, help, kill switch"]

  START --> HOUSE --> SWITCH --> ACC --> TICK --> RENDER
  RENDER -->|"yes"| SCENE --> FX
  RENDER -->|"no: reuse last picture"| FX
  FX --> SHOW --> TAPS --> HUD --> XF --> OVER
```

## Why logic runs at a fixed 60 Hz

Screens differ: a laptop at 60 Hz, a venue monitor at 144 Hz. If motion
moved a fixed amount per `draw()`, it would run 2.4 times faster at 144 Hz.
So the loop keeps an **accumulator** of real elapsed time and runs one logic
tick per 16.67 ms of it, however many `draw()` calls that takes:

```mermaid
sequenceDiagram
  participant S as Screen 144 Hz
  participant D as drawFrame
  participant T as 60 Hz tick
  participant R as Scene render
  Note over S,R: 144 draws per second, 60 ticks per second
  S->>D: draw 1, 6.9 ms elapsed
  D->>R: no tick yet, render only if rendersEveryFrame
  S->>D: draw 2, 13.9 ms
  D->>R: still no tick
  S->>D: draw 3, 20.8 ms
  D->>T: accumulator passed 16.67 ms, run 1 tick
  T->>T: audio, analyzer, input
  D->>R: render scene
```

- A scene that only moves on ticks renders at 60 fps even on a 144 Hz
  screen.
- A scene whose motion uses elapsed time (`frameClock.frameSeconds`,
  `ease()`, `stepAt60()`) returns `rendersEveryFrame() = true` and draws
  every refresh, so it looks smooth at 144 Hz. All new scenes must.
  Details: [`frame_rate_independence.md`](../frame_rate_independence.md).

## The buffers

```mermaid
flowchart LR
  SB["sceneBuffer<br/>P3D PGraphics, render size"]
  PF["PostFXStack temp buffers<br/>ping-pong for shaders"]
  WIN["Window<br/>full screen"]
  XB["crossfadeBuffer<br/>copy of the old scene,<br/>GPU copy, never get"]
  SB -->|"postFX.process"| PF -->|"image"| WIN
  SB -.->|"beginCrossfade on switch"| XB -->|"tint alpha, fading"| WIN
```

A scene draws only into the `PGraphics pg` it is given, never straight to
the window. That is what lets post effects, recording, streaming and
crossfades all work on its picture without the scene knowing.

## When a scene breaks

```mermaid
stateDiagram-v2
  [*] --> Drawing
  Drawing --> Recovering: drawScene throws, failure counted
  Drawing --> SkipToNext: FrameWatchdog sees over 2 s gap, failure counted
  Recovering --> Drawing: recovery card shown, retry
  Recovering --> Blacklisted: 3rd failure, MAX_FAILURES_PER_SCENE
  Blacklisted --> SkipToNext: nextNonBlacklistedScene
  SkipToNext --> Drawing
```

The show keeps going: a broken scene is skipped, not fatal. Failures are
counted per scene by `SceneGuard.recordFailure`; three and the scene is
left out until restart.
