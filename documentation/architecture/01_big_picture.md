---
title: Big picture
source: Music_Visualizer_CK/Music_Visualizer_CK.pde; Music_Visualizer_CK/src/core/Audio.pde; Music_Visualizer_CK/src/core/AudioAnalyser.pde; Music_Visualizer_CK/src/core/Controller.pde; Music_Visualizer_CK/src/core/FeatureFlagServer.pde; Music_Visualizer_CK/src/core/ControllerWebSocket.pde; Music_Visualizer_CK/src/core/Streamer.pde; Music_Visualizer_CK/src/core/MidiBridge.pde; Music_Visualizer_CK/src/core/Recorder.pde; Music_Visualizer_CK/src/core/SceneRegistry.pde
---

# Big picture

> Diagrams not showing? Open the [pictures](images/index.html) instead.

Unlike a web service, almost everything here is **one program on one
computer**: a Java process (Processing sketch) that reads sound, turns it
into numbers, and draws pictures with the graphics card. The network only
appears when phones join, either to control the show or to watch it.

## Everything on one page

```mermaid
flowchart TB
  subgraph SOUND["Sound in"]
    direction LR
    FILE["Song file<br/>mp3 / wav"]
    LIVE["Live sound<br/>Spotify, YouTube...<br/>speaker monitor or mic"]
  end

  subgraph HANDS["Hands in"]
    direction LR
    PAD["Xbox controller<br/>Game Control Plus"]
    KEYS["Keyboard"]
    MIDI["MIDI pads<br/>MidiBridge"]
    PHONEC["Phone controller<br/>controller.html"]
  end

  subgraph APP["Visualizer process: one JVM on the show laptop"]
    AUDIO["Audio<br/>Minim playback + FFT"]
    ANALYSER["AudioAnalyser<br/>bass / mid / high / beat<br/>kick, snare, hats, pitch"]
    WEB["FeatureFlagServer :8080<br/>ControllerWebSocket :8081"]
    INPUT["Controller + getUserInput<br/>sticks, buttons, keys"]
    SCENES["Active scene<br/>scenes[config.STATE].drawScene"]
    POST["PostFXStack<br/>bloom, scanlines..."]
    HUD["HUD + crossfade"]
  end

  subgraph OUT["Out"]
    direction LR
    SPEAKERS["Speakers<br/>file mode only"]
    SCREEN["Projector / screen"]
    REC["Recorder<br/>video file"]
    STREAM["Streamer<br/>ffmpeg -> MediaMTX"]
  end

  PHONEV["Phone or TV viewer<br/>stream.html"]

  FILE --> AUDIO
  LIVE --> AUDIO
  AUDIO --> ANALYSER --> SCENES
  AUDIO --> SPEAKERS
  PAD --> INPUT
  KEYS --> INPUT
  MIDI --> INPUT
  PHONEC -->|"HTTP + WebSocket, LAN"| WEB --> INPUT
  INPUT --> SCENES
  SCENES --> POST --> HUD --> SCREEN
  POST --> REC
  POST --> STREAM -->|"WebRTC / HLS, LAN"| PHONEV
```

Read it top to bottom: **sound and hands go in, pictures come out.**
Every scene reads the same analysed numbers and the same controller state,
so a scene never touches audio hardware or the network itself.

## The three singletons

Declared at the top of `Music_Visualizer_CK.pde` and used everywhere:

```mermaid
flowchart TB
  CONFIG["config: Config<br/>flags, STATE = active scene,<br/>tuneable parameters"]
  AUDIOS["audio: Audio<br/>player, fft, beat"]
  CTRL["controller: Controller<br/>lx ly rx ry, lt rt,<br/>aButton / aJustPressed..."]
  AN["analyzer: AudioAnalyser<br/>reads audio once per tick"]
  SCENE["Every IScene"]
  AUDIOS --> AN
  AN -->|"analyzer.bass, analyzer.isBeat..."| SCENE
  CTRL -->|"applyController(controller)"| SCENE
  CONFIG -->|"config.STATE picks the scene"| SCENE
```

## Where the scenes come from

```mermaid
flowchart LR
  REG["SceneRegistry.pde<br/>original scenes: fixed ids<br/>registerNewScenes: one line each"]
  ARR["scenes[]<br/>SCENE_COUNT"]
  ORDER["SCENE_ORDER<br/>curated order, then every<br/>new scene with inRotation"]
  STATE["config.STATE"]
  REG --> ARR
  REG --> ORDER
  ORDER -->|"LB / RB, number keys,<br/>AutoSwitcher, Setlist, MIDI, phone"| STATE
  STATE -->|"index into"| ARR
```

How to add a scene: see "Adding a New Scene" in `CLAUDE.md`.
