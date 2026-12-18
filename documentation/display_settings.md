# Set a drawing target

Create `display.properties` in the user data directory and restart the
visualizer. With `./run.sh`, use `Music_Visualizer_CK/display.properties`.
Installed Linux builds use `$XDG_CONFIG_HOME/music-visualizer` or
`~/.config/music-visualizer`. An explicit `MV_USER_DATA_DIR` takes priority.

For a laptop, start with this file.

```properties
profile=laptop
```

The laptop profile requests 60 fps. Desktop requests 144 fps with
`profile=desktop`. To request a different rate, set `fps=30` or any
integer from 30 through 240. This overrides the profile. Vsync stays
enabled where supported. Processing targets a rate, and the actual rate
depends on hardware, the display and the scene.

Deleting the file or using only `profile=auto` restores the original
999 fps request with vsync. Unknown keys, invalid values and files over
1024 bytes discard all overrides. Smoke and fixed-time tests ignore the
file. Run `bash scripts/test/display-settings.sh` to check parsing.

This target applies to the whole sketch. For original MilkDrop files,
[Preset Lab playback settings](preset_lab.md#reduce-native-playback-load-on-a-laptop)
can reduce the helper's resolution and request rate independently.
