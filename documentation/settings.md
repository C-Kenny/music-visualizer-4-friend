# Settings engine

User settings live in one place: `Music_Visualizer_CK/src/core/AppSettings.pde`.
The Settings page of the startup screen (`SettingsPage.pde`) is built from it,
so a new setting appears there without UI work.

## Where values are kept

| Source | Wins over | Notes |
|--------|-----------|-------|
| `MV_*` environment variable named by the setting | everything | `config/performance.env`, one-off test runs. The page shows the setting as locked. |
| The setting's old home (a `SettingStore`) | the file | Web flags (`featureflags.json`), strobe safety. The page edits them in place, so the web panel and the page agree. |
| `<user data>/settings.json` | defaults | Per machine: the venue laptop and a desktop each keep their own. |
| Default in the declaration | | Must equal the Medium profile. |

`settings.json` is read once, on first use (that is `settings()`, before the
window opens). A missing or broken file means defaults; a broken one is kept
as `settings.json.broken`. Saving writes a temporary file and moves it over
the old one, so a crash mid-save never leaves half a file. A value that is not
in the allowed list falls back to the default.

## Profiles

"Low", "Medium" and "High" set every setting
declared with `inProfile`. Changing one of those by hand makes the profile
"Custom". Profile values are the `profile(...)` lines in the constructor.

## Adding a setting

1. Declare it in the `AppSettings` constructor: key, group, label, one-line
   help, allowed values and their labels, default, `needsRestart`,
   `inProfile`, and an optional `MV_*` variable.
2. Read it where it is used: `appSettings.get("key")` or `appSettings.isOn("key")`.
   Add a small helper next to the others at the bottom of the file when the
   value needs parsing.
3. If it can change while running, apply it in `applyNow()`. Otherwise set
   `needsRestart`: the page then says "Takes effect when you next start".
4. If it already has a home elsewhere, give it a `SettingStore` instead of
   storing it twice.

## Current settings

| Key | Applies | Read by |
|-----|---------|---------|
| `profile` | now | `AppSettings.set` |
| `resolution` | next launch | `requestedResolution()` (after `--resolution`, before `.resolution`) |
| `frame_rate` | now | `settingsDrawTarget()` at the first draw and on change |
| `antialiasing` | now (buffer rebuilt at the next frame) | `applySceneSmoothing()` |
| `milkdrop_size` | next MilkDrop or Preset Lab entry | Menu, then `MV_MILK_SIZE`, then `playback.properties`, then `.env`. See [sizes, frame caps and file limits](preset_lab.md#reduce-native-playback-load-on-a-laptop) |
| `strobe_safety` | now | `StrobeSafety` (its own file) |
| `calm_mode` | now | web flag `HEADACHE_FREE_MODE` |
| `auto_switch` | now | web flag `AUTO_SWITCH_MODE` |
| `startup_screen` | next launch | web flag `STARTUP_SCREEN` |

## Web panel

The web panel's front page lists the same settings under SETTINGS, except
those that are web flags already (calm mode, auto switch, start screen:
they stay in the CONFIG list). `GET /settings` returns them as JSON;
`POST /settings` with `{"key": ..., "value": ...}` needs the admin login.
A web change is queued and applied by the draw thread at the next frame,
because frame rate has to be set there.

Not yet: no "Restart now" button.
