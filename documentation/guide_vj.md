# Guide: Performing Live (VJ)

You're driving this in front of people. This guide is workflow-first: what to
set up before doors, what to touch during the set, and what to hit if
something goes wrong. Full hotkey reference lives in
[controls.md](controls.md) - this is the "what order do I actually do
things in" version.

## What's built in for shows

- **Crash resilience** - a scene that throws is logged to `crash_log.txt`,
  skipped after 3 failures, and frame stalls are detected.
- **Kill switch** - `Esc` (controller: Back + Start) fades to black.
- **Fullscreen + display** - `F11`, `Ctrl+1..9`, or `Ctrl+Enter` for showtime
  (fullscreen + strobe safety). Remembered between runs.
- **Strobe safety** - `F12`; on by itself in fullscreen. Caps flashes at 3 a second.
- **Tap tempo** - `\` four times to lock the BPM, `|` to clear.
- **Setlist** - `]` `[` `}` `{`: next, previous, auto-advance, reload.
- **MIDI** - `F4`; pad notes pick scenes.
- **Bluetooth remote / media keys** - play / pause and skip songs from
  across the room (Linux, file mode). See [media keys](media_keys.md).
- **Text overlay** - `F3` for a DJ name or track title.
- **Recording** - `F5` to an mp4. **LAN stream** - `F6`/`F7` to phones and TVs.
- **Phone control** - touch controller over WiFi, with PIN and admin lockdown.
- **Sit-back modes** - `F9` auto-switcher, `:` knob autopilot.
- **Headache-free mode** - calmer palette for long sets (`featureflags.json` or the admin page).

Still open: [production readiness](production_readiness_for_live_shows.md).

## Before doors

**1. Get your song library / live input sorted.**

- Playing from files: `./run.sh` (or launch the installed app) opens a file
  picker. `n` / `N` skip to the next / a random track once running.
- Playing from a DJ mixer / live source instead: press **`'`** (apostrophe)
  to open the audio source picker. It lists every PulseAudio source it can
  see, with a **★ RECOMMENDED** entry at the top - the monitor of whatever's
  currently your default output, i.e. "hear whatever the speakers are
  playing." Arrow keys / `j`/`k` to move, Enter to select. If your mixer
  shows up as a real input (not a monitor) instead, it'll be listed under
  `[INPUT]`.
- This picker is the easy path - you generally don't need `scripts/audio/loopback.sh`
  manually anymore, that's the advanced/scripted fallback if the picker
  doesn't see your source for some reason (see `documentation/audio_capture_strategy.md`).
- **Start audio before the visualizer.** Make sure the sound server is up
  (`./preflight.sh device` passes, music plays from the laptop) *before*
  launching. If the visuals run but ignore the music, or the app sits on the
  loading screen, quit and relaunch once audio works. Details and other
  failure cases: `documentation/production_readiness_for_live_shows.md`
  ("Status as of 2026-12-14").

**2. Build a setlist (optional but recommended for a planned set).**

Press **`{`** once to write a template `setlist.txt`, then edit it. Each line
is a scene name or number, with an optional timing:

```
RoseCurveScene @duration 90
45              @duration 60
GravityStringsScene
```

- **`]`** / **`[`** - next / previous setlist entry
- **`}`** - toggle auto-advance (uses each entry's `@duration`; entries
  without one just sit until you advance manually)
- **`{`** - reload from disk if you edit it mid-set

**3. Decide your safety defaults before you're in front of people.**

- **`F12`** - strobe safety cap. Auto-enables when you go fullscreen, but
  check it's on if you're not going fullscreen for some reason. It dampens
  flash rate / brightness jumps that could bother a photosensitive audience
  member - leave it on unless you have a specific reason not to.
- Know where the kill switch is: **`Esc`** (or **Back+Start** on the
  controller) instantly fades to black. Re-press to bring the visuals back.
  This is your "something's wrong, cut it now" button - muscle-memory it.

**4. Get on the right screen.**

- **F11** or **L3 + R3** toggles fullscreen on the current display. Click both sticks together and release both before toggling again. Single clicks still control the scene.
- **`Ctrl+1`..`Ctrl+9`** moves the window to display N first, if you're
  running multi-monitor and need it on the projector/LED wall specifically.
- **`Ctrl+Enter`** - "showtime" macro, does fullscreen + strobe safety in one
  press. Good one-key "we're live" button. Safe to hit again if you're
  already in that state.

## During the set

**Switching scenes** - controller **LB / RB** (previous/next) is the
lowest-friction way to do this live without looking down. Keyboard
equivalents: **`<`** / **`>`**, or **`1`-`9`/`0`** to jump straight to a
favorite slot, or **`Tab`** for a visual picker if you want to browse.

**Reading the room / hands-off moments** - **`F9`** turns on the
auto-switcher if you need to step away or want scenes to cycle themselves for
a stretch; **`Shift+F9`** cycles its mode (sequential / random / weighted
toward favorites). Controller **L3** does the same toggle, **R3** cycles
mode, so you don't have to reach for the keyboard.

**Tempo** - tap **`\`** four times on the beat to lock BPM (some
scenes/effects use this for timing); **`|`** clears the lock.

**Visual intensity** - **`G`** cycles through post-processing one effect at
a time (bloom → chromatic aberration → scanlines → vignette → pixel-sort),
**`Shift+G`** kills all of them at once if things get too busy.

**Per-scene control** - every scene has its own stick/trigger/button
mappings. Press **`i`** to bring up the live control guide for whatever
scene's currently up, so you're not guessing.

**Telling people what's playing** - **`F3`** toggles a text overlay (track
title / your name), **`Shift+F3`** cycles where it sits on screen.

**Recording the set** - **`F5`** starts/stops an mp4 recording (downscaled,
piped through ffmpeg) if you want a copy for socials afterward.

**Streaming to a screen elsewhere in the venue** (a lobby TV, a second room,
someone's phone) - **`F6`** (or **`F7`** if your window manager eats F6)
toggles a LAN stream; **`Shift+F6`/`F7`** switches to a low-bandwidth profile
if the venue WiFi is weak. This is LAN-only - see the venue tech guide if
you're setting this up for the first time at a new space.

## If something goes wrong

- **Frozen / a scene misbehaving** - the visualizer catches scene crashes on
  its own (`SceneGuard`): it'll show a brief "scene recovering" card and
  auto-skip to the next scene if a scene fails 3 times in a session. You
  usually don't need to do anything but keep going.
- **Need it black right now** - `Esc` or Back+Start. Always works.
- **Audio cut out / wrong source** - apostrophe (`'`) to reopen the source
  picker, pick again.
- **Lost your place** - `Tab` for the visual scene picker, or `?` for the
  full onscreen hotkey cheat sheet if your memory blanks under pressure.

## After

- `q` quits cleanly (stops audio properly first, so you don't leave a
  process holding the audio device for the next thing you do).

## Playing Mirror Tide and Glass Choir

Open **Tab** and select either scene, or cycle with
**RB** or **>**. Use Shift for uppercase keys in this table.
Release a stick, trigger or D-pad direction to hold its setting. The five
stick and trigger controls are also on the phone's Tweaks tab.

| Keyboard | Xbox | Mirror Tide | Glass Choir |
|---|---|---|---|
| j / k | Left stick horizontal | Sun position | Twist |
| y / u | Left stick vertical | Sun height | Scale |
| d / f | Right stick horizontal | Wave height | Fold depth |
| e / r | Right stick vertical | Drift speed | Rotation speed |
| J / K | LT / RT | Zoom out / in | Narrow / widen ribbons |
| A | A | Pulse from the fishing lure | Pulse through the braid |
| B | B | Reverse drift | Reverse rotation |
| D | X | Toggle eclipse | Toggle six petals |
| F | Y | Toggle aurora | Toggle prism echoes |
| Y / U | D-pad left / right | Shift hue | Shift hue |
| E / R | D-pad down / up | Adjust glow | Adjust glow |
| x | Keyboard only | Reset controls | Reset controls |

X and Y can be layered together. LB + X/Y still control global post-processing.
The D-pad changes the scene colours here without changing the global background.

The skiff in Mirror Tide shows the four dancers and the seated angler from
the reef scenes above the surface. Look for the fishing line just left of
the stern. Tap A as the beat drops to send a ring across the reflection.
The old rings stay where they started even when you reverse the drift.
Watch for teal fins surfacing and diving. Every 12 seconds the angler reels
in a gold fish and drops it back with a splash. The four dancers keep their
own rhythm even when you reverse the drift. The upper limit of the left
stick tracks the top of the sky at every zoom level.

For a quiet intro, lower the sun toward the mountains and ease back the
swell. Bass lifts waves, beats bend the reflection and highs pick out the
crests. For a build, switch to Glass Choir and increase the fold until the
three ribbons cross. Bass opens the braid and highs light the glass edges.
At zero speed the drift stops while the music still moves the picture.

## Playing Astra

Select **Astra** in the Tab picker. Four faceted diamonds frame the stereo signal. Their highlights
follow the high frequencies. Bass drives the heart and flight speed. The vocal and
hi-hat bands lift and light the wings.

Tap **A** one second before a musical accent to put the constellation at
its widest point on the accent. The heart comes back together after two
seconds. Repeated presses during the cue are ignored. A major drop that
reverses the analyser's rotation also triggers the effect.

| Xbox | Keyboard | Action |
|---|---|---|
| Left stick | j / k and y / u | Turn and tilt the heart |
| Right stick | d / f and e / r | Twist the vault and adjust flight speed |
| LT / RT | Shift + J / K | Shrink or grow the heart and halo |
| A | Shift + A | Open the constellation |
| Keyboard only | a | Switch between prominent and subtle diamonds |
| B | Shift + B | Fold or unfold the waveform wings |
| X | Shift + D | Morph the arches into a diamond vault |
| Y | Shift + F | Reverse flight |
| D-pad left / right | Shift + Y / U | Shift the palette |
| D-pad down / up | Shift + E / R | Dim or brighten stage lights |
| Keyboard only | x | Restore defaults |

The phone's Tweaks panel controls turn, tilt, twist, speed, scale, stage
lighting and diamond size. The packaged heart mesh runs without Blender. To regenerate it,
use the Blender command in `tools/heart_crown.py` from the project root.

## Playing Meridian

Choose Meridian from Tab. Let the hourglass fill, then press Space or Xbox A
to flip on an accent. Use [ or ] or Xbox X to change skies. The left stick
orbits and tilts. The right stick adjusts response horizontally and zoom
vertically. Keyboard controls are j/l for orbit, k/u for zoom, y/r for
response and x for reset. Use the class name `MeridianScene` for saved cues.
