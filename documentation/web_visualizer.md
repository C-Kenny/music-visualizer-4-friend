# Browser version

TypeScript port of the desktop visualizer: the scenes and analysis live under
`web/visualizer/src/`, and `src/processing/` implements Processing's drawing
calls, with three.js drawing them through `src/processing/renderer.ts`. The
current Vite app is the TypeScript code; the older JavaScript proof of concept
is still reachable in git at 7b2d0dc.

## Run it

```bash
cd web/visualizer
npx vite --port 5190          # development, http://127.0.0.1:5190
npx vite build                # dist/, with Music_Visualizer_CK/data copied as data/
npx tsc --noEmit
npx vitest run                # all tests (parity tests need a JDK and unzip)
npx vitest run scenes         # scene drawing-call checks, 132 checks, ~10 min
SHARD=0/6 npx vitest run tests/scenes.test.ts   # one sixth of them; run 0..5 side by side
scripts/dev/serve-web.py --phone   # serves dist/ over https for a phone
```

Vite serves the sketch's `Music_Visualizer_CK/data/` at `/data/` and provides
`/data-files.json`; `src/browser/data-files.ts` fetches it before the first
scene starts so scenes can keep reading files synchronously.

## Still mode and scene selection

- `?still=4.25` draws the synthetic 120 BPM test pulse at 4.25 s and stops,
  matching the desktop's fixed-rate capture. Add `&w=640&h=360` or
  `&w=1280&h=720` for the picture size, and `&hud=1` to show the shared HUD and
  song name (hidden by default, like `scripts/docker.sh screenshot`).
- `?scene=Astra` (or the class name ending in `Scene`) chooses any scene.
- Without `?still`, the page runs the live app: the start dialog offers songs,
  microphone, shared tab or silent demo; `?demo` starts the silent demo at once
  without a click. `[` and `]` (or Left/Right arrows) switch scenes in the
  show order, and so do the arrow buttons beside the scene's name. The old
  scene keeps playing until the new one has loaded. `S` pauses/plays, `N` is next, `M` toggles the readout, `Esc`
  toggles the blackout fade, `F11` is full screen.

## Java library to browser

| Desktop | Browser | Notes |
|---|---|---|
| Processing P3D | three.js 0.188 | `src/processing/renderer.ts`. All strokes are drawn above all fills, as P3D does |
| Minim, playback | `<audio>` + Web Audio | `src/browser/audio-input.ts`: songs, with a `BlockFeeder` and `Audio` player |
| Minim, line in | `getUserMedia`, `getDisplayMedia` | `src/browser/audio-input.ts`: microphone and shared tab |
| Minim, FFT | `src/audio/fft.ts` | Not `AnalyserNode`'s own FFT: other window, decibels, smoothing |
| BeatClock.pde | `src/core/beat-clock.ts` | Line-for-line port, checked against Java |
| StrobeSafety.pde | `src/core/flash-limiter.ts` | Line-for-line port, checked against Java; `ThreeRenderer.show()` reads a 64x36 probe back from the GPU and mixes the previous frame when needed (slow because of the readback) |
| Game Control Plus | Gamepad API, touch | Pending |
| Handy | none | Desktop scenes now draw with PGraphics only |
| dbus-java (media keys) | Media Session API | Wired in `AudioInput` for play, pause, next, previous and seek |
| DashedLines | none | The desktop scene moves a dash offset but never draws a dashed line |
| PeasyCam | none yet | Three.js controls pending |

## Checking the picture

`?still=4.25&scene=Original` was compared with the desktop screenshot
`.docker-out/screenshots/OriginalScene-4.25s.png` from the `web-port` worktree:
94.2% of pixels are identical and 0.5% differ by more than 16/255. The visible
difference is the waveform colour at the exact 255-frame modulo boundary: the
shared frame clock stays 64-bit in TypeScript while the desktop's is Java
32-bit `float`. At frame 256 (`?still=4.2666667&w=640&h=360&hud=1&scene=Original`)
the result matches the Java trace `OriginalScene-256.png` to 93.7% identical
pixels; remaining differences are browser text antialiasing and line edges.

Headless Chrome 159 with SwiftShader also checked the live path: the start
dialog opens, clicking Silent demo closes it and fills the readout with bands
and `demo`, and a generated 4.5 s tone WAV fed through the hidden file input
shows as a song, advances its seek bar, and reports about 121 bpm with
`flash guard ok`. The tests feed the same kind of generated tone through a
fake Web Audio graph at 48 kHz in `tests/audio-input.test.ts`, including fake
microphone and shared-tab streams and their ended fallback to no source. The
scene drawing-call suite (132 checks) also passes.

The guard was tested on an alternating black/white full-frame WebGL canvas:
with it on, 99 of 120 frames were held (maximum hold 0.75 of the previous
picture) and the shown brightness never flipped fully; with it off all 119
frame transitions flipped between black and white. The frame readback costs
speed; on a desktop Radeon RX 6750 XT every scene still reaches 60 fps at
1920x1080 once it has loaded (the first second of Maze Puzzle, Kart Race and
Canada Reef is slower).

## Known desktop bug found earlier

`BeatClock.addBlock()` guesses lost blocks from the time gap: `round(gap / blockSeconds) - 1`.
For 48 kHz songs a block lasts 21.3 ms, so a normal gap of two ticks (33.3 ms)
counts as one lost block, silence is added to the history and tempo reads about
0.78x (126 bpm reads 100) and never locks. 44.1 kHz is fine. Reproduced with the
unchanged Java class. The browser passes the exact number of skipped blocks
instead of guessing.

## Not there yet

- Shared scene-option HUD panels, post effects, transition engine, gamepad and
  touch input. The HTML readout and basic start dialog, player and safety
  controls work; the scene HUD stays hidden on the web page in live mode.
- Per-instrument lanes and pitch tracking are updated every live logic tick
  through `AudioAnalyser`, but only scenes that read them see the values.
- Microphone and shared-tab permissions, real song playback on a phone, and
  Media Session media keys were not tested with real hardware.
- MilkDrop, Preset Lab and StartupScene are only draft ports outside the tree.
- A dedicated development server for live TS without Vite, CI, and a Tauri shell.
- A real phone, integrated graphics and WebGL context loss are untested. Checks
  ran in headless Chrome, including a phone-sized touch screen. The phone path
  (`scripts/dev/serve-web.py --phone`) serves the Vite build and has not been
  tried on a real phone yet.
