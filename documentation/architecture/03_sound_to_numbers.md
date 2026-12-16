---
title: Sound to numbers
source: Music_Visualizer_CK/src/core/Audio.pde; Music_Visualizer_CK/src/core/AudioAnalyser.pde; Music_Visualizer_CK/src/core/InstrumentLanes.pde; Music_Visualizer_CK/src/core/BeatClock.pde; Music_Visualizer_CK/src/core/BeatClockDetect.pde; Music_Visualizer_CK/src/core/TempoLock.pde; Music_Visualizer_CK/src/core/PitchTracker.pde; Music_Visualizer_CK/src/core/PlayerAudioCapture.pde; Music_Visualizer_CK/src/scenes/CyberGridScene.pde
---

# Sound to numbers

> Diagrams not showing? Open the [pictures](images/index.html) instead.

A scene never sees sound. It sees a few numbers, recomputed 60 times a
second, that say *how loud the low, middle and high parts are* and *whether a
beat is happening*. This page follows one slice of music all the way to
those numbers. The formulas are in
[`documentation/math/00_audio_analysis.md`](../math/00_audio_analysis.md).

## The whole path

```mermaid
flowchart TB
  subgraph SRC["1. Where the sound comes from"]
    F["Song file<br/>minim.loadFile"]
    L["Live input<br/>minim.getLineIn"]
    P["One music player only<br/>PlayerAudioCapture, pw-record"]
  end

  WIN["2. Newest 1024 samples<br/>about 23 ms of sound"]
  GAIN["Live only: auto gain<br/>quiet input scaled up,<br/>idle pulse if silent"]

  subgraph ANA["3. Audio.forward + AudioAnalyser.update"]
    FFT["FFT<br/>512 frequency bins, 43 Hz apart"]
    BANDS["40 log bands<br/>fft.logAverages 22, 4"]
    NORM["normalisedAvg<br/>each band / its recent peak"]
    GROUPS["bass / mid / high<br/>band groups 0-5, 6-15, 16-39"]
    LANES["InstrumentLanes<br/>own FFT, 5 frequency ranges"]
    BEAT["BeatClock<br/>onsets -> tempo -> phase"]
    PITCH["PitchTracker<br/>strongest note + chroma"]
    RMS["master<br/>RMS loudness"]
  end

  OUT["4. analyzer.* read by every scene"]

  F --> WIN
  L --> GAIN --> WIN
  P --> GAIN
  WIN --> FFT --> BANDS --> NORM --> GROUPS --> OUT
  WIN --> LANES --> OUT
  WIN --> BEAT --> OUT
  WIN --> PITCH --> OUT
  WIN --> RMS --> OUT
```

Runs **once per 60 Hz logic tick**, before any scene draws
(`audio.forward()`, `audio.detectBeat()`, `analyzer.update(audio)` in
`drawFrame()`). Scenes must never call `audio.forward()` themselves.

## Worked example: kick + voice + hi-hat

Imagine one 23 ms slice where three things sound at once:

| Sound | Main frequency | Real-world example |
|-------|----------------|--------------------|
| Kick drum | 60 Hz | the "boom" |
| Singer | 440 Hz | the A above middle C |
| Hi-hat | 10 kHz | the "tss" |

### Step 1: the window

The waveform is just a list of numbers between -1 and 1. The newest 1024
of them (at 44 100 samples per second) are one window: 1024 / 44 100 = 23.2 ms.

### Step 2: FFT, "which tones are in here?"

The FFT turns the window into 512 bins, each 44 100 / 1024 = **43.07 Hz**
wide. Each bin says how much of that tone is present.

| Sound | Lands in FFT bin | Because |
|-------|------------------|---------|
| Kick 60 Hz | bins 1 and 2 (43 and 86 Hz) | 60 / 43.07 = 1.4 |
| Voice 440 Hz | bin 10 (431 Hz) | 440 / 43.07 = 10.2 |
| Hi-hat 10 kHz | bin 232 (9 992 Hz) | 10 000 / 43.07 = 232.2 |

### Step 3: 40 log bands

Ears hear pitch on a log scale (50 to 100 Hz sounds like the same step as
1 000 to 2 000 Hz), so bins are grouped into bands that double in width each
octave: 10 octaves x 4 bands = **40 bands**. Low bands hold one bin each;
the top band holds about 128 bins.

```mermaid
flowchart LR
  B0["bands 0-5<br/>0 to 65 Hz<br/>KICK lands here"]
  B1["bands 6-15<br/>65 to 345 Hz"]
  B2["bands 16-39<br/>345 Hz to 22 kHz<br/>VOICE and HI-HAT land here"]
  B0 --> BASS["analyzer.bass"]
  B1 --> MID["analyzer.mid"]
  B2 --> HIGH["analyzer.high"]
```

> **Surprise worth knowing.** The singer at 440 Hz counts as **high**, not
> mid: "mid" stops at about 345 Hz. And a kick's thump at 80 to 100 Hz
> counts as **mid**. When a scene reacts "wrong" to a genre, this is the
> first place to look. The instrument lanes below use friendlier ranges.

### Step 4: normalise, so quiet and loud songs both look lively

Each band is divided by its own recent peak (`Audio.normalisedAvg`). The
peak jumps up instantly and fades slowly (half-life about 3.9 s for files,
1.2 s for live input). So a band reads 1.0 when it is as loud as it has
been lately, whatever the song's volume.

Made-up values for our slice, to show the shape:

```mermaid
xychart-beta
  title "Example: normalised band groups for kick + voice + hi-hat"
  x-axis ["bass", "mid", "high"]
  y-axis "0 = silent, 1 = recent peak" 0 --> 1
  bar [0.92, 0.35, 0.58]
```

`high` is a 24-band average: the voice and hi-hat each light a few of those
bands, the rest stay low, so the average sits in the middle.

### Step 5: instrument lanes, closer to how musicians think

`InstrumentLanes` runs its own windowed FFT on the same samples and sums
fixed frequency ranges:

| Lane | Range | Our slice |
|------|-------|-----------|
| `analyzer.kick` | 40-120 Hz | kick |
| `analyzer.bassLine` | 120-300 Hz | (nothing) |
| `analyzer.vocals` | 300-2 500 Hz | voice |
| `analyzer.snare` | 2.5-6 kHz | (nothing) |
| `analyzer.hats` | 6-16 kHz | hi-hat |

Each lane gives `.level` (0..1 against its own peak), `.hit` (true for one
tick when the level jumps clearly more than it usually does) and
`.sinceHit` (seconds since the last hit):

```mermaid
flowchart LR
  R["rawLevel this block<br/>log of summed bins"]
  RISE["rise = rawLevel - previous"]
  TEST{"rise bigger than usual?<br/>mean + k x spread,<br/>and long enough since last hit"}
  HIT["hit = true for one tick<br/>sinceHit = 0"]
  NOHIT["hit = false<br/>sinceHit grows"]
  R --> RISE --> TEST
  TEST -->|"yes"| HIT
  TEST -->|"no"| NOHIT
```

These are approximations: a bass guitar note at 100 Hz still lights the
kick lane. Real instrument separation is not done.

### Step 6: the beat

Minim's own detector fires on any loudness jump (a vocal stab counts like a
kick). People nod to a *steady pulse* instead, so `BeatClock` predicts it:

```mermaid
flowchart LR
  ON["1. Onset strength<br/>new energy per block,<br/>mostly kick/bass range"]
  TEMPO["2. Tempo<br/>autocorrelation over<br/>the last few seconds"]
  PHASE["3. Phase<br/>pulse train that best<br/>lines up with recent onsets"]
  OUT["analyzer.isBeat<br/>analyzer.beatPhase 0 -> 1<br/>analyzer.bpm, hasTempo"]
  TAP["TempoLock<br/>tap tempo, if locked<br/>it wins"]
  ON --> TEMPO --> PHASE --> OUT
  TAP -.-> OUT
```

Beats fire on the **predicted** time, so there is no detection lag and the
grid keeps going through a missing kick. `beatPhase` rises from 0 on the
beat to 1 just before the next, which lets a scene *swell into* the beat
rather than flash and fade. `MV_BEAT=classic` switches back to Minim's
detector for comparison; `scripts/beatbench/run.sh` measures both.

```mermaid
xychart-beta
  title "beatPhase at 120 BPM: a ramp per beat, isBeat at each reset"
  x-axis "seconds" [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]
  y-axis "beatPhase" 0 --> 1
  line [0, 0.5, 0, 0.5, 0, 0.5, 0, 0.5, 0]
```

(At 120 BPM a beat lasts 0.5 s, so the phase climbs 0 to 1 every 0.5 s; the
chart samples it twice per beat, so the climb shows as 0, 0.5, then reset.)

## What a scene does with the numbers

From `CyberGridScene.drawScene()`, where bass speeds up the flying terrain
and pushes the hills taller:

```java
flying -= stepAt60(map(analyzer.bass, 0, 1, 0.02, 0.2) * pSpeed.value);
terrain[x][y] = map(noise(xoff, yoff), 0, 1, -80, 80)
              * pRelief.value * (1 + analyzer.bass * pPunch.value);
```

Typical patterns, with a scene that does each:

```mermaid
flowchart LR
  BASS["analyzer.bass"] -->|"lerp toward it, ease 0.1<br/>HourglassScene, DotMandalaScene"| SIZE["size / zoom / height"]
  KH["kick.hit / isBeat"] -->|"one tick<br/>MeridianScene"| BURST["spawn burst, flash, drop"]
  PITCH["pitch.midiNote"] -->|"ScaleDemo"| NOTE["shape per note of the scale"]
  PH["beatPhase"] -.->|"only BeatDebugScene so far"| PULSE["breathing pulse in time"]
```

`beatPhase`, `pitch.chroma` and most instrument lanes are newer than most
scenes, so few scenes use them yet: open ground for new scenes.

Rule of thumb: **levels** (`bass`, `.level`) are eased with `lerp()` so they
do not flicker; **events** (`.hit`, `isBeat`) start something once. Press
`/` in the app for `BeatDebugScene`, which draws all of these live.
