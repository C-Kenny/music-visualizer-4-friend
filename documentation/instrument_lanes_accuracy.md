# Instrument lanes: how accurate are they?

The sketch gives every scene five "instrument lanes" (`Music_Visualizer_CK/src/core/InstrumentLanes.pde`):

| Lane | Field | What it tries to follow |
|------|-------|-------------------------|
| Kick | `analyzer.kick` | the bass drum |
| Bass | `analyzer.bassLine` | the bass guitar or synth bass |
| Vocals | `analyzer.vocals` | the singer (and other melody) |
| Snare | `analyzer.snare` | snare drum and claps |
| Hats | `analyzer.hats` | hi-hats and cymbals |

Each lane has `.level` (0..1 loudness), `.hit` (true on the tick a new hit starts),
`.sinceHit` (seconds since the last hit) and `.confidence` (0..1, see below).

A finished song is one mixed signal. Live, there is no way to pull the real
instruments apart, so each lane listens to the frequency range where its
instrument mostly lives. Instruments share ranges, so lanes "bleed": a bass
note can look like a kick, a voice can look like a snare. The lane bench
measures how much.

## How the bench knows the right answer

The beat bench songs (`.beatbench/`, gitignored, never named in git) were split
by Demucs, an AI model, into one track per instrument ("stems"): drums, bass,
vocals, guitar, piano, other. Those stems are the answer key:

- **Kick, snare, hats hits**: found in the *drums stem only*, each in its own
  range (kick 30-150 Hz, snare 1-5 kHz, hats 7-16 kHz). A hit is a sudden jump
  of at least 3 dB. Nothing but drums is in that track, so no bass note or
  voice can fool the answer key.
- **Bass and vocals loudness**: how loud the bass stem and vocals stem are,
  block by block.

The real lane code (not a copy) then runs over the full song, fed exactly
like the live sketch (1024-sample blocks, 60 Hz logic tick). It also runs over
the song with one stem removed (for example the song without its drums) to see
what a lane does when its instrument is missing.

The answer key is not perfect either: Demucs leaves a little of each
instrument in the others, and "a sudden 3 dB jump" is a rule of thumb. Treat
the numbers as good for comparing two versions of the lane code, not as
absolute truth.

## What the numbers mean

All numbers are per song, then averaged over the songs. The first 3 seconds
of each song are skipped (lanes need a moment to learn the song's loudness).

| Number | Lanes | Meaning | Good |
|--------|-------|---------|------|
| **F** | kick, snare, hats | One score for hits: 1.0 = every real hit found and no extra hits, 0 = nothing right. It combines P and R. | high |
| **P** (precision) | kick, snare, hats | Of the hits the lane fired, the share that were real hits. Low P = fires on things that are not its drum. | high |
| **R** (recall) | kick, snare, hats | Of the real hits, the share the lane caught. Low R = misses hits. | high |
| **bleed** | kick, snare, hats | Share of the lane's hits that line up *only* with another instrument starting (a bass note, a word, a guitar chord) and not with its own drum. This is "the kick lane fired because of the bass". Even a perfect input scores about 0.1-0.2 here by pure coincidence (things start on the beat together). | low |
| **corr** | all | Do `.level` and the real instrument's loudness rise and fall together? 1 = exactly together, 0 = unrelated, below 0 = opposite. (Rank correlation: only the ups and downs count, not the exact scale.) | high |
| **false** | bass, vocals | Share of the time the instrument is silent (20 dB below its usual loudness) while `.level` still shows more than half. | low |
| **ghost** | all | Same song with the instrument's stem removed: how much activity is left, as a share of the activity with it. 0 = the lane goes quiet when its instrument is gone, 1 = it cannot tell the difference. | low |
| **share** (matrix) | all | Which instruments' loudness explains each lane's movement (a regression; each row adds up to 1). The lane's own instrument should have the biggest share. | own share high |
| **conf_auc** | all | How well `.confidence` tells "instrument playing" from "not playing" (the song without the stem counts as not playing). 0.5 = coin flip, 1.0 = always right. | high |
| **conf_mean / conf_ghost** | all | Average confidence in the real song / in the song without the instrument. The second should be lower. | gap large |

"Worst songs" lists the three songs with the lowest F (hit lanes) or corr
(level lanes), by index number only.

## Running it

```bash
scripts/lanebench/run.sh all              # current InstrumentLanes.pde, report in .beatbench/lanes/report_current.txt
scripts/lanebench/run.sh compare baseline current
LANES_PDE=/path/to/copy.pde scripts/lanebench/run.sh all trial   # bench a changed copy
```

It needs the beat bench data and stems (`scripts/beatbench/run.sh prepare`,
then `scripts/beatbench/run.sh stems`), Java 17+ and python3 with numpy and
scipy. It runs on the host, opens no window and takes about two minutes.
Reports name songs by index only.

## Results (2026-12-16, 43 songs, 16 genres)

Song 31 has no audio, so it is left out. Full reports:
`.beatbench/lanes/report_baseline.txt` (before) and `report_improved.txt` (after).

### Before and after

| Lane | Number | Before | After | In plain words |
|------|--------|--------|-------|----------------|
| kick | F | 0.50 | 0.53 | finds a few more real kicks per wrong one |
| kick | P / R | 0.48 / 0.56 | 0.57 / 0.54 | far fewer false kicks, slightly more missed |
| kick | bleed | 0.31 | 0.27 | fewer kicks fired by bass notes |
| kick | ghost | 0.94 | 0.76 | without drums it fires 24 % less (still too often) |
| bassLine | corr | 0.15 | 0.43 | before, it barely followed the bass at all |
| bassLine | own share | 0.25 | 0.46 | bass is now the biggest thing it follows |
| vocals | corr | 0.45 | 0.45 | unchanged (tried changes did not help) |
| snare | F | 0.56 | 0.58 | slightly better hits |
| snare | ghost | 0.90 | 0.77 | fires less without drums |
| hats | F | 0.64 | 0.65 | about the same |
| hats | ghost | 0.75 | 0.67 | fires less without drums |

The upper limit: the same lane code fed the *drums stem alone* (no bleed
possible) scores kick F 0.68, snare 0.69, hats 0.76. So roughly half of what
is missing is bleed, and half is the hit detector itself.

New confidence (`conf_auc`, 0.5 = coin flip): bassLine 0.82, hats 0.77,
vocals 0.67, snare 0.67, kick 0.66.

### Level-bleed matrix after the change

Each row: what the lane's `.level` actually follows (adds up to 1).

| lane | kick drum | snare | hats | bass | vocals | other instruments |
|------|-----------|-------|------|------|--------|-------------------|
| kick | 0.32 | 0.02 | 0.02 | **0.45** | 0.05 | 0.13 |
| bassLine | 0.22 | 0.01 | 0.01 | **0.46** | 0.11 | 0.19 |
| vocals | 0.01 | 0.14 | 0.06 | 0.06 | **0.45** | 0.27 |
| snare | 0.02 | **0.31** | 0.15 | 0.04 | 0.31 | 0.17 |
| hats | 0.02 | 0.19 | **0.42** | 0.04 | 0.22 | 0.11 |

Read the kick row as: "`kick.level` moves more with the bass than with the
kick drum". That is why scenes should use `kick.hit` for kicks, not
`kick.level`. Vocals pick up guitars, pianos and synths ("other
instruments"); the snare level is as much voice as snare.

### What to trust (for scene makers)

- **Good:** `hats.hit`, `snare.hit`, `kick.hit` (in that order), `bassLine.confidence`.
- **Usable with care:** `bassLine.level`, `vocals.level`, `hats.confidence`.
- **Noisy:** `kick.level` (mostly bass), `snare.level` (half voice), and every
  `.level` as "is it playing?": levels scale to the recent loudest, so they
  sit near full whenever anything plays. Use `.confidence` for that instead.
- **`.confidence`** is slow on purpose (about a second to settle). Use it for
  glow and opacity, never for hit timing.

Worst songs (by index): kick 33, 02, 37; bass 37, 43, 42; vocals 26, 12, 07;
snare 33, 37, 09; hats 43, 09, 37. The orchestral (33), spoken word (37)
and acoustic (42, 43) excerpts show up most: there is little or no drum kit
or bass to find, so a few wrong hits weigh a lot.

Songs that got worse: kick F fell in 9 songs (most 0.08, song 01), rose in
29. Bass corr fell in 6 (song 21 by 0.28), rose in 36. Snare F fell in 6
(at most 0.04), hats F in 9 (at most 0.03).

### What changed in InstrumentLanes.pde and why

1. **Sustained / sudden split.** Each frequency's middle value over the last
   15 blocks (about a third of a second) is its "sustained" part; anything
   above it now is "sudden". A drum hit is too short to move the middle
   value, a held bass note is not.
2. **Bass lane moved to 40-250 Hz and listens only to the sustained part.**
   Most bass notes sit below 120 Hz, where the old lane (120-300 Hz) did not
   listen at all. The sustained-only part keeps the kick out.
3. **Kick hits must be at least 15 % sudden.** A new bass note looks like a
   kick in loudness, but most of its sound is sustained. A stricter 30 % gave
   a higher average but hurt hardstyle (long, tonal kicks) by up to 0.26, so
   15 % was kept: it helps most songs and hurts none by more than 0.08.
4. **Snare moved to 2-8 kHz and hats/snare hits use spectral flux** (how
   many frequencies jumped, not how much the whole range got louder).
5. **New `.confidence` field.**

Cost: about 0.1 ms per new audio block (about 43 blocks a second), so under
half a percent of one laptop CPU core. The old code took about 0.02 ms.

Tried and dropped (no gain on the whole set): taking snare and hats hits
from the sudden part only, a percussive-only kick lane, wider or narrower
kick bands (the FFT has only 43 Hz per bin there, so most kick bands are the
same three bins), and moving the vocals lane to 200-4000 Hz (about as many
songs worse as better).

### Ideas not tried yet

- Let kick hits lean on the beat clock: a hit near the predicted beat needs
  less proof. Probably the biggest kick win left, but it ties the lanes to
  BeatClock.
- A longer FFT (2048 or 4096 samples) for the bass lane only, to tell kick
  and bass apart by pitch.
