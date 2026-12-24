# One-command setup

`./setup.sh` is the one-click setup for a source checkout. It finds out what
this computer needs to run the visualizer, prints a short report, and can
install the missing project-local parts with one command. It never uses sudo,
never installs system packages, never changes audio or display settings, and
never launches the sketch.

```bash
./setup.sh            # report, then ask before installing anything
./setup.sh --check    # report only; exit 0 = ready, 1 = something missing
./setup.sh --install  # install the missing project-local pieces, no prompts
./setup.sh --json     # the same report as JSON for scripts and agents
```

## What it checks

| Check | Required? | What it looks at |
|-------|-----------|------------------|
| Platform | yes | Linux x86_64. Windows users get the release `.zip`; macOS is not built. |
| Python `.venv` | yes | The checkout's virtualenv used by `run.sh`, `show.sh` and `scripts/`. |
| Processing | yes | `MV_PROCESSING`, the project copy in `.tools/`, the snap fallback, or `processing` on PATH. The snap is usable but reports a warning. |
| Download tools | needed to install | `curl` and `unzip`, used to download and unpack Processing. |
| Bundled libraries | yes | Minim, Game Control Plus, Handy, PeasyCam, DashedLines and dbusjava from `Music_Visualizer_CK/libraries/*.zip`. |
| Audio | warning | `pactl` reaches PulseAudio/PipeWire and how many capture sources exist. File playback can work without it; live input needs it. |
| Music | warning | At least one playable file in `~/Music`. Without one, the app opens a file picker. |
| Display and graphics | warning / yes | `DISPLAY` or `WAYLAND_DISPLAY`, and whether OpenGL is hardware or software (`llvmpipe` is a hard failure). |
| Controller | optional info | `/dev/input/js*`; the keyboard and phone controller work without one. |
| ffmpeg | optional info | Recording and LAN streaming. |
| App menu entry | optional info | The user-level `.desktop` shortcut from `scripts/install-desktop-entry.sh`. |

Every non-OK line prints the reason and the exact fix. Exit code 0 means no
required item is missing; warnings and optional info do not fail the check.

## Flags

| Flag | Effect |
|------|--------|
| `--check` (or `--dry-run`) | Read-only report. Writes nothing, exits 0/1. |
| `--json` | Read-only JSON report: `ready`, `platform`, `repo`, `checks[]`, `system_packages`. |
| `--install` (or `--fix`) | Install everything missing that is project-local, without prompts. |
| `--desktop-entry` | With an install, also add **Music Visualizer (dev)** to your app menu. |
| `--desktop` | Same as `--desktop-entry`, plus a desktop icon. |
| `-h`, `--help` | Usage text. |

Without arguments, `./setup.sh` prints the report. If something installable is
missing and the terminal is interactive, it lists what it would change and
asks `Install these now? [Y/n]`; if the terminal is not interactive it only
prints the report and suggests `--install`. `NO_COLOR=1` turns off colours.

Power users and agents can use `./setup.sh --check` or `./setup.sh --json`
safely in scripts: both are read-only.

## What `--install` changes

Only files inside the checkout, or inside your own home folder when you ask
for the app menu entry. No sudo, no system folders, no audio or display
settings.

| Piece | Where | Undo |
|-------|-------|------|
| Python virtualenv | `<checkout>/.venv` | `rm -rf .venv` |
| Project Processing 4.5.2 (about 500 MB download, SHA-256 checked) | `<main checkout>/.tools/processing-4.5.2/` | `rm -rf .tools` or `bash scripts/dev/install-processing.sh --remove` |
| Bundled libraries | `.tools/processing-4.5.2/sketchbook/libraries/` (or `~/sketchbook/libraries` when using the snap fallback) | removed with `.tools` or `bash scripts/build/ci-install-libs.sh` reinstall |
| App menu entry (only with `--desktop-entry` or `--desktop`) | `~/.local/share/applications/music-visualizer-dev.desktop` and its icon | `bash scripts/install-desktop-entry.sh --uninstall` |

Worktrees share the main checkout's `.tools/` folder, so Processing is
downloaded once. Each worktree has its own `.venv` (or activate an existing
virtualenv before running tools). `--install` refuses to download Processing
when less than about 1.5 GB is free on the checkout's filesystem.

## System packages are printed, never installed

Some missing tools belong to the operating system and need `sudo` or a package
manager. `./setup.sh` never runs those commands. It prints the one to paste
instead, using the package manager it detects:

```text
System packages (not installed by setup; run this yourself):
  sudo apt install curl unzip
Optional system packages:
  sudo apt install pulseaudio-utils mesa-utils ffmpeg
```

It detects `apt` (Debian/Ubuntu), `dnf` (Fedora) and `pacman` (Arch); on other
distros it prints the package names and asks you to install them with your
package manager. `python3-venv` is suggested when `python3` exists but cannot
create virtualenvs and `uv` is not installed.

## Release builds and other users

- **Linux `.deb`** (normal users): install with one command,
  `sudo apt install ./music-visualizer_*.deb`. No Processing, Python or setup
  script is needed.
- **Linux `tar.gz`**: extract and run
  `bash Music_Visualizer_CK/data/install-desktop-entry.sh` once (add `--desktop`
  for a desktop icon).
- **Windows**: download the release `.zip` and run the app inside. Source
  setup reports Windows and points at the release zip.
- **macOS**: no build is published (see the [roadmap](roadmap.md)).

`./setup.sh` is for source checkouts. The existing developer and power-user
paths are unchanged: `scripts/dev/install-processing.sh`,
`MV_PROCESSING=...`, `scripts/build/ci-install-libs.sh`, `config/performance.env`,
`./preflight.sh` and the Docker toolchain (`scripts/docker.sh`). Docker and CI
bring their own Processing and Python environment and need no local setup.

## Common fixes

- **Processing snap warning**: the snap auto-updates and has shipped broken
  launchers. `.tools/` is fixed at 4.5.2, the same build CI and Docker use.
  `./setup.sh --install` downloads it without touching the snap.
- **No audio / live input silent**: start PipeWire or PulseAudio, then run
  `pactl list short sources` to check for a monitor source. `./run.sh live`
  listens to the default output's monitor and never changes the system default.
- **Software rendering (`llvmpipe`)**: the graphics driver is not loaded.
  Install the Mesa driver for AMD/Intel or the NVIDIA driver, then check
  `glxinfo -B`.
- **No display session**: running over SSH allows the read-only checks, not
  the sketch. Run from a desktop terminal.
- **No songs in `~/Music`**: add music there, or pick a file when the app asks.
- **A fresh clone fails with "Python virtual environment required"**: run
  `./setup.sh` once.

## Tests

`scripts/test/setup-test.sh` stubs the machine (PATH commands, HOME, Processing
and installers) and checks the report, JSON, install planning and read-only
guarantees without downloading anything or touching the real system:

```bash
PATH="$PWD/.venv/bin:$PATH" bash scripts/test/setup-test.sh
```
