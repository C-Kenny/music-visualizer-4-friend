# Music Visualizer for a Friend

[![Smoke Test](https://github.com/C-Kenny/music-visualizer-4-friend/actions/workflows/smoke-test.yml/badge.svg?branch=master)](https://github.com/C-Kenny/music-visualizer-4-friend/actions/workflows/smoke-test.yml)
[![Latest tag](https://img.shields.io/github/v/tag/C-Kenny/music-visualizer-4-friend?label=release&sort=semver)](https://github.com/C-Kenny/music-visualizer-4-friend/tags)

Put on a song, pick up a controller, and play with the music. Dozens of
scenes react to the beat, the bass and the voices, and every scene does
something different with the sticks.

A friend of mine passed away. We used to play a lot of Halo together. This
visualizer is dedicated to him, using his Halo 3 emblem as inspiration.

![Halo 3 Emblem](media/h3_emblem.jpg)

## Scenes

<table>
  <tr><td><img src="media/previews/astra.webp" alt="Astra" width="100%"></td><td><img src="media/previews/mirror_tide.webp" alt="Mirror Tide" width="100%"></td></tr>
  <tr><td><img src="media/previews/meridian.webp" alt="Meridian" width="100%"></td><td><img src="media/previews/glass_choir.webp" alt="Glass Choir" width="100%"></td></tr>
  <tr><td><img src="media/previews/original.webp" alt="Original" width="100%"></td><td><img src="media/previews/heart_grid.webp" alt="Heart Grid" width="100%"></td></tr>
  <tr><td><img src="media/previews/dot_mandala.webp" alt="Dot Mandala" width="100%"></td><td><img src="media/previews/nz_reef.webp" alt="NZ Reef" width="100%"></td></tr>
</table>

[See all scenes](documentation/scene_list.md)

## You play it too

It doesn't just react to the music, it reacts to you. Watch the controller:
the same moves change each scene in its own way.

![One controller over four scenes: its left stick, then A and X, light up while every scene reacts](media/previews/input/you-play-it.webp)

## Install

Download the latest build from [Releases](https://github.com/C-Kenny/music-visualizer-4-friend/releases). Only Linux is supported for now.

- **Linux:** `sudo dpkg -i music-visualizer_*.deb`, then run `music-visualizer`.
- **Windows (not officially supported):** a build is included, unzip `MusicVisualizer-windows*.zip` and run the app inside.

A file picker opens: choose a song and you're in. To react to Spotify,
YouTube or a DJ mixer instead, press **`'`** and pick an audio source.

### Run from source

Needs [Processing 4.5](https://processing.org/download) (or Docker, see
[development](documentation/development.md)).

```sh
git clone https://github.com/C-Kenny/music-visualizer-4-friend.git
cd music-visualizer-4-friend
./run.sh          # file picker: choose a song
./run.sh live     # react to whatever this computer plays (Spotify, YouTube...)
./run.sh --help   # all options
```

The installed app takes the same options: `music-visualizer --help`.

### Add to the app menu or desktop (Linux)

The `.deb` adds a menu entry by itself. From a source checkout or the
extracted `tar.gz`, one command adds **Music Visualizer** to your app menu
(under Multimedia / Sound & Video), with its icon, for your user only (no sudo):

```sh
bash scripts/install-desktop-entry.sh                       # source checkout
bash Music_Visualizer_CK/data/install-desktop-entry.sh      # extracted tar.gz
```

- Add `--desktop` to also put an icon on your desktop. If your desktop shows
  it as untrusted, right-click it and choose "Allow Launching".
- Right-click the menu entry for **React to what this computer plays** (live
  input from Spotify, YouTube...).
- Undo with `--uninstall`: it removes exactly what it added.
- From a source checkout the entry runs `./show.sh`, so each launch builds the
  app from your checkout first (about half a minute before the window opens)
  and then opens the song / audio picker. Install Processing first:
  `bash scripts/dev/install-processing.sh`.
- Moved the folder? Run the command again from the new place.

## Controls

![Controller basics](media/readme/controller-basics.svg)

| Keyboard | Controller | Action |
|----------|------------|--------|
| `<` `>` | LB  RB | change scene |
| `Tab` | | pick a scene |
| `i` | | this scene's controls |
| `s` | Start / Back | play / stop the song |
| `n`  `o` | | next song, open a song |
| `F11` or `Alt+Enter` | click both sticks | fullscreen |
| `F9` | L3 | change scenes by itself |
| `Esc` | Back + Start | fade to black |
| `?` | | show all shortcuts |

Everything else: [all controls](documentation/controls.md).

## Phone control

No controller? Anyone in the room can join from their phone, no app to
install. Open the address shown in the bottom-left corner of the screen
(same WiFi), enter the venue PIN and take a turn: a full gamepad, plus live
sliders for the scene on screen. Guests queue up and get a few minutes each.

![Phone control: a touch gamepad in landscape and live scene sliders](media/readme/phone-ui.webp)

Running it at a venue (PIN, lockdown, operator dashboard): [venue guide](documentation/guide_venue_admin.md).

## Bluetooth remotes and media keys

Pause, skip and go back a song from the couch. The play / pause, next and
previous keys on your keyboard or headset work, and so does a **Bluetooth
remote**: connect your Bluetooth speakers to the computer and their remote
controls the visualizer, just like it controls Spotify. The desktop's media
widget shows the song too. Linux only.
More: [media keys and Bluetooth](documentation/media_keys.md).

## Python tools

For a source checkout, create a virtual environment once per worktree with
[uv](https://docs.astral.sh/uv/). Run these commands from the repository root.

```bash
uv venv .venv
source .venv/bin/activate
scripts/python scripts/check_reserved_names.py
```

Activate it in each new shell before using bare Python commands in the guides.
Install optional dependencies with `uv pip install` in that environment.
The launch scripts, pre-push hook and executable Python tools use the active
virtual environment or the checkout's `.venv`. They stop if neither is usable.
For Docker, rebuild with `scripts/docker.sh build` to use the image's own
environment. Rebuild beatbench images separately if you use those tools.

## Guides

- [At home](documentation/guide_casual.md) - put on music and enjoy it
- [Performing live](documentation/guide_vj.md) - live input, setlists, what to do if something breaks
- [Running a venue](documentation/guide_venue_admin.md) - network, streaming to screens, phone control
- [Development](documentation/development.md) - run from source, project layout, tests, adding a scene
- [Changelog](CHANGELOG.md)

## Credits

- [Luis Gonzalez](https://luis.net/) - Processing tunnels + plasma backgrounds
- ttaM - incredible help on Bezier curves (fins)

Built with [Processing](https://processing.org/), [Minim](https://code.compartmental.net/tools/minim/)
and [Game Control Plus](http://lagers.org.uk/gamecontrol/).
