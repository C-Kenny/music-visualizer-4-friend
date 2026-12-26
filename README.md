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

- **Linux `.deb`:** `sudo dpkg -i music-visualizer_*.deb`. **Music Visualizer**
  appears in your app menu (Multimedia / Sound & Video), or run `music-visualizer`.
- **Linux `tar.gz`:** extract it, then add it to your app menu with
  `bash Music_Visualizer_CK/data/install-desktop-entry.sh` (add `--desktop` for
  a desktop icon too, `--uninstall` to remove it again). No sudo needed.
- **Windows (not officially supported):** a build is included, unzip `MusicVisualizer-windows*.zip` and run the app inside.

Either way you get one stable shortcut: it always starts the version you
installed. A file picker opens: choose a song and you're in. To react to
Spotify, YouTube or a DJ mixer instead, press **`'`** and pick an audio source,
or right-click the menu entry and choose **React to what this computer plays**.
The installed app takes options too: `music-visualizer --help`.

## Developers

One command sets up a clone: it checks the machine (reports missing audio,
display, libraries and tools), creates the checkout's Python virtualenv, and
installs the project's own Processing 4.5.2 and bundled libraries. It uses no
sudo and changes nothing outside the project folder (except your home folder's
app menu entry if you ask for one).

```sh
git clone https://github.com/C-Kenny/music-visualizer-4-friend.git
cd music-visualizer-4-friend
./setup.sh        # once: check + install what is missing (--check only reports)
./show.sh         # builds the app if the code changed, then the song / audio picker
./show.sh live    # react to whatever this computer plays (Spotify, YouTube...)
./show.sh --help  # all options
```

`./setup.sh --check` prints what is present or missing without changing
anything; `./setup.sh --json` gives the same report for scripts. Missing system
packages are printed as the exact install command for you to run. Details and
undo steps: [setup](documentation/setup.md). Prefer to install by hand, or
using Docker? See [development](documentation/development.md).

`./run.sh` is the quick development loop: it skips the picker and plays a
random song from `~/Music` (it only asks when `~/Music` has no songs).

**App menu entry for developers:** `bash scripts/install-desktop-entry.sh`
(add `--desktop` for a desktop icon) adds **Music Visualizer (dev)**. It runs
`./show.sh` in the main folder of your clone, so it always follows the branch
checked out there: the first launch after a change builds first (about half a
minute), otherwise it starts straight away. Working in a git worktree? Run
`./show.sh` from that folder instead; the menu entry stays on the main folder.
Remove it with `--uninstall`.

While it builds and starts, `./show.sh` shows a small "Music Visualizer"
progress window (kdialog, zenity or a notification, whichever your desktop
has) that closes once the visualizer is on screen. If the build fails, it says
so in a window and names the log file. `MV_PROGRESS=off ./show.sh` hides it.

### Browser version (early)

Most scenes also run in a web browser, drawn with three.js. It needs
[Node.js](https://nodejs.org) 20.19 or newer:

```bash
cd web/visualizer
npm ci
npx vite --port 5190   # then open http://127.0.0.1:5190
```

More, including how to open it on a phone: [documentation/web_visualizer.md](documentation/web_visualizer.md).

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

For a source checkout, `./setup.sh` creates a virtual environment once per
worktree. To do it by hand with [uv](https://docs.astral.sh/uv/) or Python, run
these commands from the repository root:

```bash
uv venv .venv        # or: python3 -m venv .venv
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
