# Browser version (proof of concept)

The first scene (`OriginalScene`, the Mandala emblem) running in a phone or desktop
browser with three.js. Code: `web/visualizer/`. No build step: plain JavaScript modules
and one bundled library. The older p5.js port in `web/` is untouched.

## Run it

```bash
scripts/dev/serve-web.py            # http://localhost:8090, this computer only
scripts/dev/serve-web.py --phone    # https on the Wi-Fi; prints the address for the phone
cd web/visualizer && npm test       # 16 checks, about 4 s (needs a JDK for two of them)
```

The phone warns once about the self-made certificate. Over plain http the microphone and
the screen wake lock do not exist; songs still work.

## Java library to browser

| Desktop | Browser | Notes |
|---|---|---|
| Processing P3D | three.js 0.188 | `src/render/`. All strokes are drawn above all fills, as P3D does |
| Minim, playback | `<audio>` + Web Audio | Volume sits after the analysis tap, so it never changes the picture |
| Minim, line in | `getUserMedia`, `getDisplayMedia` | Voice processing off, same automatic gain as DEVICE mode |
| Minim, FFT | `src/audio/fft.js` | Not `AnalyserNode`'s own FFT: other window, decibels, smoothing |
| BeatClock.pde | `src/audio/beat-clock.js` | Line-for-line port |
| StrobeSafety.pde | `src/core/flash-limiter.js` | Line-for-line port, on by default here |
| Game Control Plus | Gamepad API, touch | Left / right half of the screen = left / right stick |
| Handy | `src/render/sketch-lines.js` | Own small version of the look, not a port |
| dbus-java (media keys) | Media Session API | Lock screen and headset buttons |
| DashedLines | none | The desktop scene moves a dash offset but never draws a dashed line |
| PeasyCam | none yet | Only Shapes3DScene uses it; three.js has OrbitControls |

No Blender assets: this scene is flat shapes and formulas.

## Two different "epilepsy" settings

- **Flash guard** is the protection (`StrobeSafety`): at most three flashes a second. On by
  default, asks before turning off.
- **Epilepsy mode** is `EPILEPSY_MODE_ON`, the *intense* look: sketch lines get a new random
  shape on every tick. Off at every start, asks before turning on, does not touch the guard.
  On the desktop it currently has no visible effect in this scene, because nothing is drawn
  with Handy any more; here it shows the sketch lines so that it does something again.

## Where it differs from the desktop on purpose

- **Blend modes are visible.** On the desktop `changeBlendMode()` sets the window, which is
  reset before the picture is drawn, so only the label changes. Here the button works.
  Changing by itself on bass drops is a separate option, off, so the default look matches.
- **Tempo at 48 kHz.** See "Known desktop bug" below.
- D-pad left / right only steps through the backgrounds (the desktop also toggles plasma or
  polar plasma when the button is released).
- The scene is always drawn on a 1080-unit square and scaled, so proportions stay the same
  on every screen. The buffer drops from 1080 to 900, 720 and 540 pixels when frames are slow.

## Known desktop bug found here

`BeatClock.addBlock()` guesses lost blocks from the time gap: `round(gap / blockSeconds) - 1`.
For 48 kHz songs a block lasts 21.3 ms, so a normal gap of two ticks (33.3 ms) counts as one
lost block, silence is added to the history and tempo reads about 0.78x (126 bpm reads 100)
and never locks. 44.1 kHz is fine. Reproduced with the unchanged Java class. The browser
passes the exact number of skipped blocks instead of guessing.

## Checking the picture

`?still=4.25` draws the moment 4.25 s into the desktop's test pulse and stops. Compare with
`scripts/docker.sh screenshot OriginalScene --at 4.25`. Scene options can be added:
`?still=4.25&background=tunnel&innerDiamonds=true`.

## Not there yet

- Other scenes and scene switching, post effects, tap tempo, setlist, crossfade.
- Per-instrument lanes and pitch tracking (this scene does not use them).
- Working offline. A phone cannot capture another app's sound (Spotify); use the microphone.
