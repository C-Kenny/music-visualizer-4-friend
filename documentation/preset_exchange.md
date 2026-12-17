# Remix static MilkDrop controls

Run from the checkout root with Python 3. Review the diagnostics first.
The first command exits with status 2 and writes nothing. The next two
create new files. Use fresh names for another attempt.

```sh
python3 tools/preset_exchange.py examples/preset_exchange/orbit.milk orbit.json
python3 tools/preset_exchange.py examples/preset_exchange/orbit.milk orbit.json --allow-lossy
python3 tools/preset_exchange.py orbit.json remix.milk --allow-lossy
python3 tools/test_preset_exchange.py
```

Edit the generated JSON to change the look. Keep all seven fields and
integer version 1. The table describes our artistic mapping of
[projectM static controls](https://github.com/projectM-visualizer/projectm/blob/master/src/libprojectM/MilkdropPreset/PresetState.cpp).

| Preset Lab | Exported wave | Import |
|---|---|---|
| mode | tunnel gives nWaveMode 0, alternate gives 6 | any nonzero mode gives alternate |
| speed 0 to 3 | zoom = 1 + speed / 100 | reverse and clip |
| twist -3 to 3 | rot = twist / 100 | reverse and clip |
| density 2 to 24 | fWaveScale = density / 8 | reverse and clip |
| glow 0 to 2 | fWaveAlpha = glow / 2 | reverse and clip |
| hue 0 to 1 | wave_r/g/b from HSV with saturation 0.85 and value 1 | RGB clipped to 0 to 1, grey gives hue 0 |

MilkDrop input must fit within 1 MiB and use one [preset00] section
with simple assignments. Numeric MILKDROP_PRESET_VERSION, PSVERSION,
PSVERSION_WARP and PSVERSION_COMP metadata may precede the section.
The importer reports and discards incomplete per_frame_N and wavecode_N_ lines. It warns on
non-UTF-8 bytes, tolerating them in comments and discarded values only.
Mapped controls must be ASCII numbers. JSON input remains UTF-8. At least one mapped field
must exist. Review reported defaults and discarded lines. The converter
never runs equations, loads textures or copies shader code. A remix loses
all of those features, along with the original geometry and audio response.
Keep the original for playback. Both bundled JSON examples exported to moving waves in Debian
projectM 3.1.12 at 640x360 using synthetic audio. Run the Preset Lab
harness with MV_MILK_RENDERER set to repeat this check. It measures
light and motion only. Visual fidelity and MilkDrop 2 remain unverified. Output requires a filesystem supporting hard links so a
concurrent save cannot overwrite another file.

## Returning to Preset Lab

Export a saved Preset Lab v1 JSON file and import the resulting wave again.

```sh
python3 tools/preset_exchange.py 1.json share.milk --allow-lossy
python3 tools/preset_exchange.py share.milk restored.json --allow-lossy
```

The exporter appends a single `// PresetLab-v1` comment containing the
validated mode and five values. This preserves fine adjustments and the
distinction between hue 0 and 1, which both produce red. Import checks
the comment against all eight mapped wave fields. If a mapped value
changes, a field disappears or the comment is invalid, duplicated or
stripped by a player, import uses the ordinary approximate mapping for
the whole file. Unmapped equations still have no effect. The comment
restores controls only. Other players still see a static wave remix.
