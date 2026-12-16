---
title: Phones and network
source: Music_Visualizer_CK/src/core/FeatureFlagServer.pde; Music_Visualizer_CK/src/core/ControllerWebSocket.pde; Music_Visualizer_CK/src/core/WebController.pde; Music_Visualizer_CK/src/core/WebQueueManager.pde; Music_Visualizer_CK/src/core/ClientRegistry.pde; Music_Visualizer_CK/src/core/PinManager.pde; Music_Visualizer_CK/src/core/Streamer.pde; web/remote/controller.html; web/remote/admin.html; web/remote/stream.html; documentation/venue_network_setup.md
---

# Phones and network

> Diagrams not showing? Open the [pictures](images/index.html) instead.

The only networked part. Everything stays on the **local network** (no
internet, no cloud): phones talk straight to the show laptop. Bring your own
router; venue Wi-Fi often blocks phones from reaching each other
(see [`venue_network_setup.md`](../venue_network_setup.md)).

## What listens on which port

```mermaid
flowchart LR
  subgraph PHONES["Phones and laptops on the LAN"]
    CTRL["controller.html<br/>virtual gamepad"]
    ADMIN["admin.html / operator.html<br/>venue staff"]
    WATCH["stream.html<br/>watch the show"]
  end

  subgraph LAPTOP["Show laptop"]
    subgraph JVM["Visualizer JVM"]
      HTTP["FeatureFlagServer<br/>HTTP :8080<br/>pages, /input/*, /admin/*,<br/>/scene, /param, /featureflags"]
      WS["ControllerWebSocket<br/>WS :8081<br/>sticks + buttons, low latency"]
      WC["WebController<br/>merges all clients"]
      Q["WebQueueManager<br/>whose turn to drive"]
      REG["ClientRegistry + PinManager<br/>identity, PINs, bans, rate limits"]
      STR["Streamer<br/>frames -> ffmpeg"]
    end
    FF["ffmpeg<br/>H.264 + AAC"]
    MTX["MediaMTX<br/>RTSP in :8554<br/>WebRTC :8889, HLS :8888"]
  end

  CTRL -->|"GET page, POST /input/hello"| HTTP
  CTRL <-->|"JSON frames"| WS
  ADMIN -->|"/admin/* with session"| HTTP
  WATCH -->|"WebRTC, falls back to HLS"| MTX
  HTTP --> REG
  WS --> REG
  HTTP --> WC
  WS --> WC
  Q --> WC
  STR --> FF -->|"rtsp://127.0.0.1:8554"| MTX
```

If 8080 or 8081 is taken (say, a leftover instance), `findFreePort()` walks
up to the next free one and tells `controller.html` the real WebSocket port.

## A phone joining and driving

```mermaid
sequenceDiagram
  participant P as Phone
  participant H as HTTP :8080
  participant R as ClientRegistry / PinManager
  participant Q as WebQueueManager
  participant W as WS :8081
  participant C as WebController
  participant S as Active scene

  P->>H: GET / (QR code on screen)
  H-->>P: controller.html, WS port filled in
  P->>H: POST /input/hello clientId, nickname, PIN
  H->>R: check PIN, ban, rate limit
  R-->>H: role guest / primary / admin
  H->>Q: join the queue
  P->>W: hello, then sticks and button frames
  W->>C: write this client's slot
  Q-->>P: your turn / wait about N minutes
  loop every 60 Hz tick
    C->>S: applyTo controller: merged sticks and buttons
  end
```

## How many phones become one controller

`WebController.applyTo()` folds every allowed client into the same
`controller` the Xbox pad uses, so scenes need no phone-specific code:

```mermaid
flowchart LR
  A["Phone A sticks"] --> SUM["sticks: sum, clamp to circle"]
  B["Phone B sticks"] --> SUM
  A2["Phone A buttons"] --> OR["held buttons: OR<br/>taps: fire once if anyone tapped"]
  B2["Phone B buttons"] --> OR
  A3["Phone A trigger"] --> MAX["triggers: max"]
  B3["Phone B trigger"] --> MAX
  SUM --> CTL["controller<br/>same object as the Xbox pad"]
  OR --> CTL
  MAX --> CTL
  PAD["Xbox controller"] --> CTL
  CTL --> SCENE["scene.applyController"]
```

Spectators and banned clients are left out of the merge; the queue decides
who counts as the current driver.

## Watching the show on a phone or TV

```mermaid
flowchart LR
  PIC["Final picture<br/>after post effects"] -->|"downscaled RGBA,<br/>render thread"| STR["Streamer"]
  SND["Speaker monitor<br/>pulse source"] --> FF
  STR -->|"stdin pipe"| FF["ffmpeg<br/>H.264 video, AAC audio"]
  FF -->|"RTSP push"| MTX["MediaMTX"]
  MTX -->|"WebRTC, 100-300 ms"| PH["stream.html"]
  MTX -->|"HLS fallback, 1-3 s"| PH
```

Admins turn it on and off with `/admin/stream/toggle`.
