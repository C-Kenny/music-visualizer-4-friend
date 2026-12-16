# Tempo lock: when can a scene trust the beat?

`BeatClock` (`Music_Visualizer_CK/src/core/BeatClock.pde`) listens to the music and keeps a
beat grid: a tempo (BPM) plus the time of the next beat. It always has a best guess, but a
guess made from 2 seconds of music, or in the middle of a DJ crossfade, is often wrong.
Scenes that play ALONG with the music (the Ghost Band hands) need to know when the guess
is good. That is what "lock" means.

## Why live tempo tracking is hard

- **No look-ahead.** At a venue the sound cannot be delayed, so the clock only knows the
  past. It must predict the next beat, not find it afterwards.
- **It needs a few bars first.** One kick says nothing about tempo. The clock looks for the
  repeat time of the onsets (sudden energy rises) over the last 8 seconds.
- **Music lies a little.** Triplets, swing, half-time breakdowns and busy hi-hats all
  repeat too. Double or half the real tempo is the most common mistake.
- **DJ transitions.** For 8 to 32 seconds two songs play at once, often at two tempos.

## The fields (read them from `analyzer`, set once per tick)

| Field | Type | Meaning |
|---|---|---|
| `analyzer.tempoLocked` | boolean | The grid is trustworthy: play on it only while this is true. |
| `analyzer.tempoConfidence` | float 0..1 | How well the recent beats match the grid (0 = no tempo). |
| `analyzer.tempoChanges` | int | +1 every time a new tempo takes over (the first one too). Keep a copy; when it changes, back off and re-listen. |
| `analyzer.secondsLocked` | float | Seconds since the lock last switched on (0 while unlocked). Use it to fade in. |

`isBeat`, `beatPhase`, `bpm` and `hasTempo` keep their old meaning.

## How lock and re-lock work

Every half second the clock measures the tempo and where the beat falls. Two checks score
the grid:

1. **Tempo agreement**: the new tempo measurement matches the tempo in use.
2. **Phase steadiness**: the new beat position lands where the grid already expected it.
   A right grid barely needs correcting; a wrong one keeps getting pushed around.

Their smoothed product is `tempoConfidence`. The lock uses two thresholds (hysteresis), so
it does not flicker: it switches ON after 3 checks (1.5 s) at 0.8 or more, and OFF after 2
checks (1 s) below 0.5, or at once when a different tempo takes over (`tempoChanges` goes
up). During a DJ crossfade the steadiness drops, the lock lets go, and when the new song's
tempo has won a few checks the lock comes back on the new grid.

## Measured (tempo bench)

`scripts/tempobench/run.sh` replays audio exactly like the live sketch (1024-sample blocks,
60 Hz ticks, no look-ahead) and compares with reference beats. "Grid OK" = every predicted
beat of the last 2 s within 70 ms of a real beat (or half-beat at double tempo).
44 bench songs, 60 s each, plus 12 synthetic DJ mixes (`run.sh mixes`, in the gitignored
`.beatbench/transitions/`: crossfades of 8-32 s, beatmatched fades, hard cuts, slow drift).

| | before | after |
|---|---|---|
| Live input (automatic gain on): tempo right | 3.9% of the time | 62.4% |
| Live input: grid OK | 0.4% | 52.8% |
| Time claiming a tempo while the grid is wrong, per song | 30.4 s (mean) | 4.2 s while locked |
| Start-up: first lock (median / worst) | (always "locked" at 2.5 s) | 9.1 s / 39.5 s |
| Start-up: first good grid (median) | 13.0 s | 10.9 s |
| DJ mixes: locked while grid wrong, per mix | 24.6 s | 4.7 s |
| DJ mixes: re-lock after the fade ends (median / worst) | - | 5.5 s / 12.6 s (2 of 12 never) |

Fixes behind those numbers:

- **Live-input bug (the big one).** Live input passes through an automatic gain that
  changes a little every tick, so the same audio block came back with slightly different
  values and was counted twice. The clock then saw 60 blocks a second instead of 43 and
  read every tempo about 0.7 times too slow (128 BPM became ~92). The block check now
  ignores loudness.
- **Start-up.** The onset loudness average started at 0, so the first ~2 s of onsets were
  10-100 times too big and ruled the tempo search for ~8 s. It now starts as a plain
  average.
- **The 87 BPM test pulse in Docker smoke** is a quirk of the synthetic idle pulse, not a
  clock bug: `Audio.fillIdlePulse` makes a fresh block starting "now" every tick (blocks
  overlap) instead of back-to-back blocks like a real stream. Fix belongs in `Audio.pde`
  (snap the start time to whole blocks); handed to the lead.

## Known limits

- About 1 song in 7 is tracked at a wrong tempo (often 4:3 on swung hip-hop or lofi, or a
  noisy reference). The lock usually stays off there, but the worst song still claims lock
  on a wrong grid for ~20 s of 60.
- Predicted beats land on average ~10 ms early against the reference; well inside 70 ms.
- CPU: the whole bench (43 minutes of audio) runs in ~7 s, about 0.3% of real time.
