# Preset Lab

Select **New scenes > Preset Lab** in the web picker or set the development
override `Music_Visualizer_CK/.devscene` to `PresetLabScene`. This scene
stays outside automatic rotation. It starts with a procedural tunnel.
Press Shift+Y for the silk ribbons. Both respond to bass, mids and treble.

## Make a preset

1. Open Tweaks on the phone or use the left stick for speed and hue, right
   stick for density and twist, triggers for glow. A resets the five knobs
   to the last loaded values. The existing autopilot may move idle knobs.
2. On a keyboard, press the backtick for the code overlay. Comma and period
   select a knob, minus and plus adjust it. The overlay shows the current
   value, mode and most recent file operation.
3. Shift+U saves a new copy in the first free slot from 1.json to 99.json.
   It never replaces an existing file. Shift+J and Shift+K browse saved
   files in number order. Shift+R reads the current slot again.
4. Edit a file externally, then reload it. A successful load replaces all
   five controls and mode together. A rejected file leaves the picture
   running with the previous settings. Switching presets keeps motion
   continuous. Save changes before switching or leaving the scene.
   Re-entry restarts travel and tries the current slot. A fresh process
   starts at slot 1.

The folder is `preset-lab` under the [user data directory](../Music_Visualizer_CK/src/core/UserPaths.pde).
With run.sh it is `Music_Visualizer_CK/preset-lab/`. To install the
[two examples](../examples/preset_lab) from the checkout root without
overwriting local work, run

```sh
mkdir -p Music_Visualizer_CK/preset-lab
cp -n examples/preset_lab/*.json Music_Visualizer_CK/preset-lab/
```

Use a flat UTF-8 object up to 4096 bytes. Spell all seven fields literally,
once each. Use integer version 1, mode "tunnel" or "alternate" and numeric
speed 0 to 3, hue 0 to 1, density 2 to 24, twist -3 to 3 and glow 0 to 2.
Speed zero stops travel while sound still shapes the picture.

```json
{"version":1,"mode":"alternate","speed":0.7,"hue":0.85,"density":7,"twist":-1.7,"glow":0.75}
```

## Layer Vault and Silk

Copy [4.json](../examples/blend/4.json) to an unused numbered slot in
your preset-lab directory. Browse to it with Shift+K. The optional
`"blend":0.35` adds 35% of the other effect to the selected mode.
Shift+Y swaps the proportions. Edit the value and press Shift+R to
reload. Try 0.5 for equal parts or 1 for just the other effect.

Omitting blend or setting it to zero retains the original single effect.
Intermediate values draw both effects and can cost more GPU time.
Shift+U saves the mix. Older builds reject files containing blend.
The MilkDrop wave exporter stores the mix in its comment for reimport.
External players display only a wave based on the selected mode.

## Bring in a MilkDrop idea

After creating the folder, try the supplied example with an unused slot.
Run without the flag first to preview losses. That dry run exits 2.

```sh
python3 tools/preset_exchange.py examples/preset_exchange/orbit.milk Music_Visualizer_CK/preset-lab/3.json --allow-lossy
python3 tools/preset_exchange.py Music_Visualizer_CK/preset-lab/3.json remix.milk --allow-lossy
```

Browse to slot 3. The [converter](preset_exchange.md) maps static controls
to one of [two original effects](preset_demo.md). Equations, custom shapes,
textures and shader code do not run in the sketch. The result will look
different. For original files, enable the optional [Linux projectM bridge](../tools/milkplay/README.md#preset-lab-bridge).
Press Shift+B to toggle playback, Shift+J/K to browse numbered .milk
files and Shift+R to reload. The JSON controls apply to Vault and Silk only.

For local collections, [search and copy by content ID](../tools/milkplay/README.md#browse-a-collection).
The optional [preview recorder](../tools/milkplay/README.md#reproduce-the-display-checks)
can show several trusted presets in one silent MP4 with synthetic audio.

For a beginner's guide to the [GPU measurements](../tools/milkplay/gpu-comparison.md),
start with the frame budget and follow the pixels between processes.

## What was verified

The Debian projectM data collection (3.1.12-4) contained 4,189 files
with 2,622 distinct hashes. The static converter accepted 4,187 files
and rejected two malformed rotation values. Each accepted result could
be serialized back to a wave preset. These counts include duplicates.
They measure parsing and serialization only. The native sample check
covered four community presets and one reference shape.

The P3D test measured the moving shape on the Processing canvas. Its
green area grew from 203 to 2,050 pixels under a synthetic bass pulse.
The separate quadrant test checks orientation and channel order. File
playback sends distinct stereo channels, while the device path follows
the mono analysis signal. A monitor rehearsal with real audio is still due.

## Next experiments

- Compare the exported wave with the same file on Windows MilkDrop 2 and
  projectM. Record geometry, color and motion differences before adding mappings.
- Test isolated playback with resize and repeated scene transitions, GPU
  resource tracking, startup without libraries and recovery from renderer
  failure. Keep it out of the show process while crashes remain unresolved.
- For more authoring freedom, add a versioned list of bounded layers with
  individual audio mappings. Give each saved composition a stable identity
  before allowing it in setlists. Today a cue selects only the scene class.

Regression checks use `bash scripts/test/preset-lab.sh` with JDK 17+ and
`python3 tools/test_preset_exchange.py`. Use the repository Docker checks
for rendering.

## Reduce native playback load on a laptop

Create `playback.properties` alongside your numbered presets in the
`preset-lab` folder. Leave and re-enter Preset Lab to apply changes.

```properties
size=640x360
fps=30
```

This requests half as many new frames and audio snapshots as the default
60 per second. The sketch reuses the latest frame between requests. Motion
may look less smooth and audio response may change. The monitor refresh,
JSON effects and other scenes are unaffected. Test on your own GPU before
a show.

Both keys are optional. MilkDrop and Preset Lab read the same settings
on entry. Each later source overrides only the keys it supplies.

1. The Picture menu sets detail (default 1280x720). A valid launch
   `MV_MILK_SIZE` overrides the menu. `MV_MILK_FPS` sets the frame cap
   (default 60).
2. `preset-lab/playback.properties` accepts `size` and `fps`. Unknown keys,
   invalid values or more than 1024 bytes invalidate the whole file.
3. An optional `.env` in the user data directory (beside the `preset-lab`
   folder) accepts plain lines like `MV_MILK_SIZE=960x540` and
   `MV_MILK_FPS=45`. Comments start with `#`. Other keys are ignored.
   Invalid playback values or more than 16384 bytes discard this entire
   override. The app never executes the file.

Sizes are 640x360, 960x540, 1280x720, 1920x1080, 2560x1440 and 3840x2160.
Frame caps are 24, 30, 45, 60, 72, 90, 120 and 144. Remove both files
to return to the launch and menu settings.

## Check a live beat

Press **M** in Preset Lab to expand the audio panel with metadata.
Press it again to collapse. The apostrophe opens the source picker.
For a dedicated detector comparison press **/** to visit Beat Debug.

- The source line distinguishes an isolated application from a device
  or the computer's output mix. A browser can have multiple streams.
  The stream number identifies the one being sampled. No fresh samples
  means the reader has not received a block for over 300 ms.
- Raw RMS shows average signal strength before automatic gain. Peak
  shows the largest sample in the block. Both use dB relative to full
  scale. The quiet label on a level means below -100 dB. The separate
  QUIET state uses a raw peak threshold of 0.0005 (about -66 dB).
- The full mix is a reference while following a player. If it moves
  while the selected signal stays quiet, check which player is active.
  Noise in the selected signal can still be amplified by the gain shown.
- The green trace holds three seconds of input levels. Gold marks above
  are measured kick attacks. Blue marks below are clock beats, which
  can be predictions. A stable four-on-the-floor kick should put these
  close together. The tempo estimate may take several seconds to lock.

The lines brighten and thicken in place on the blue beat marks while
the clock is locked, including manual tempo lock. Until then they follow
the gold kick marks. The wave paths and tunnel travel use elapsed time,
so changing bass levels cannot move the camera.

Pause the player for 12 seconds. The trace should empty, no new marks
should appear and the last kick should fade. The JSON effect keeps moving
at its configured speed. Native presets receive silence and control their
own motion. The optional
MV_IDLE_PULSE=1 show fallback deliberately generates audio on loss of
signal and is labelled separately. Other scenes can still animate on
their own. Run `bash scripts/test/live-beat.sh` for the synthetic check.
