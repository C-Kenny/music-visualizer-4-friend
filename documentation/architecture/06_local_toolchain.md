---
title: Local toolchain
source: scripts/dev/processing.sh; scripts/dev/install-processing.sh; run.sh; show.sh; preflight.sh; scripts/test/smoketest.sh; scripts/test/run-tests.sh; scripts/build/ci-install-libs.sh; scripts/docker.sh; docker/Dockerfile; docker/docker-entrypoint.sh; .github/workflows/smoke-test.yml
---

# Which Processing runs the sketch, and why the project brings its own

> Diagrams not showing? Open the [pictures](images/index.html) instead.

**In one line:** run `bash scripts/dev/install-processing.sh` once (or
`./setup.sh`, which also creates the Python virtualenv and reports missing
system packages). After that `./run.sh`, `./show.sh` and the test scripts use
the project's own Processing 4.5.2 in `.tools/`, the same build CI and Docker
use, and nothing outside the project folder is touched. Delete `.tools/` to
undo it.

## Why (decision, 2026-12-20)

Until 3.11 every local run used the **Processing snap** (system-wide, updates
itself). It caused three kinds of trouble:

| Problem | What happened |
|---------|---------------|
| It updates itself | On 2026-11-26 snap revision 45 (4.5.8) shipped its Java process helper (`jspawnhelper`) without the execute bit. Every sketch stopped starting until `run.sh` added the `launchMechanism=FORK` workaround. |
| Its launcher crashes | From 2026-12-19 the snap's native launcher segfaulted in `setenv` on and off, before Java even started, even for `processing cli --help` with an empty environment. Exit 139, no fix from our side possible. |
| It is not CI's version | CI and Docker build with **4.5.2**; the snap is 4.5.8. Code that compiles locally can fail in CI (that is why `scripts/check_reserved_names.py` exists). |

**Decision:** the project carries its own Processing, the way a Python
project carries a virtualenv. The user asked for no changes to the system
Processing, so the snap stays installed and remains the fallback.

Options considered:

| Option | Verdict |
|--------|---------|
| Keep the snap | Rejected: the three problems above. |
| Portable 4.5.2 in `~/Processing` | Rejected: outside the project, and still shares `~/.config/processing` and `~/sketchbook` with the snap. |
| **Portable 4.5.2 inside the project (`.tools/`)** | **Chosen.** Same build as CI, fixed version, own settings and libraries, one folder to delete. |
| Run the visualizer inside Docker with the screen, sound and GPU passed through | Possible (see [Docker](#docker-for-many-agents-and-desktop-mode) below), kept as an extra, not the daily path: more moving parts between you and the window. |

## How a script picks Processing

Every launcher sources `scripts/dev/processing.sh` and calls
`run_processing`. The first match wins:

```mermaid
flowchart TD
  START(["run.sh / show.sh / test script<br/>calls run_processing"])
  ENV{"MV_PROCESSING set?"}
  LOCAL{"project copy in<br/>main checkout .tools/?"}
  SNAP{"Processing snap<br/>installed?"}
  PATHP{"processing on PATH?"}
  USE_ENV["use the launcher you named"]
  LIBS["libraries changed?<br/>reinstall into .tools sketchbook"]
  USE_LOCAL["Processing 4.5.2 from .tools/<br/>sketchbook = .tools/.../sketchbook"]
  USE_SNAP["snap run processing<br/>(old default, ~/sketchbook)"]
  USE_PATH["processing<br/>(Docker image, CI runners)"]
  NONE["error: run install-processing.sh"]

  START --> ENV
  ENV -->|yes| USE_ENV
  ENV -->|no| LOCAL
  LOCAL -->|yes| LIBS --> USE_LOCAL
  LOCAL -->|no| SNAP
  SNAP -->|yes| USE_SNAP
  SNAP -->|no| PATHP
  PATHP -->|yes| USE_PATH
  PATHP -->|no| NONE
```

`bash scripts/dev/install-processing.sh --status` prints which one will be
used; `./preflight.sh` reports it too.

## What lives where

```mermaid
flowchart LR
  subgraph MAIN["main checkout (one per clone)"]
    subgraph TOOLS[".tools/processing-4.5.2/ (gitignored)"]
      APP["Processing/<br/>app + its own Java 17"]
      SET["settings/<br/>preferences"]
      SB["sketchbook/libraries/<br/>minim, dbusjava, ..."]
      STAMP[".libraries-stamp<br/>hash of the bundled zips"]
    end
    ZIPS["Music_Visualizer_CK/libraries/*.zip<br/>(in git)"]
  end
  subgraph WT[".worktrees/&lt;agent&gt;/"]
    WRUN["run.sh"]
  end
  subgraph HOME["your home folder: NOT touched"]
    CFG["~/.config/processing"]
    HSB["~/sketchbook"]
    SNAPD["/snap/processing"]
  end

  ZIPS -->|"ci-install-libs.sh<br/>when the hash changes"| SB
  WRUN -->|"finds the main checkout<br/>via git common dir"| APP
  APP -.->|"settings.txt<br/>settings.path"| SET
  APP -.->|"Java property<br/>processing.sketchbook.folder"| SB
```

Three mechanisms keep everything inside `.tools/`:

1. **The app itself:** the official portable zip from Processing's GitHub
   release, checked against a pinned SHA-256 before it is unpacked. It has
   its own Java, so the system Java does not matter either.
2. **Preferences:** Processing's own portable mode. A file
   `Processing/lib/app/resources/lib/settings.txt` containing
   `settings.path=<folder>` moves its preferences folder (Processing's
   portable mode, read by its `Base` class at start-up). The command line saves no
   preferences anyway; this covers anyone opening the IDE from `.tools/`.
3. **Libraries:** the Java property `-Dprocessing.sketchbook.folder` points
   the sketchbook at `.tools/.../sketchbook`. Verified: with `dbusjava` removed
   from the project sketchbook the build fails even though `~/sketchbook`
   has it, so the home sketchbook is never read.

**One install for all worktrees.** `.tools/` sits in the main checkout; a
worktree finds it through `git rev-parse --git-common-dir`. Ten agents, one
500 MB copy.

**Libraries stay current by themselves.** `run_processing` hashes
`Music_Visualizer_CK/libraries/*.zip` and reinstalls the project sketchbook
when the hash differs from `.libraries-stamp`. A release that adds a library
(3.11.0 added `dbusjava`) no longer needs anyone to remember
`ci-install-libs.sh`.

## Where each environment gets Processing

```mermaid
flowchart LR
  ZIP[("processing-4.5.2-linux-x64-portable.zip<br/>GitHub release, SHA-256 pinned")]
  CI["GitHub Actions<br/>smoke-test.yml, release.yml"]
  DOCKER["Docker image<br/>docker/Dockerfile"]
  LOCAL[".tools/ project copy<br/>install-processing.sh"]
  SNAP["Processing snap 4.5.8<br/>fallback only"]
  USERS["Downloads<br/>.deb, tar.gz, zip"]

  ZIP --> CI
  ZIP --> DOCKER
  ZIP --> LOCAL
  CI -->|"exports the app with<br/>its own Java runtime"| USERS
```

People who download the app never need Processing: the release bundles its
own Java. Processing is only a developer tool.

## Using it

```bash
bash scripts/dev/install-processing.sh            # once per clone (about 500 MB download)
bash scripts/dev/install-processing.sh --status   # which Processing run.sh will use
./run.sh                                          # now uses the project copy
bash scripts/dev/install-processing.sh --remove   # undo: back to the snap
MV_PROCESSING=/path/to/Processing ./run.sh        # try any other Processing once
```

Moving to a new Processing version: change the URL, `DOWNLOAD_SHA256` and
`MV_PROCESSING_VERSION` together (`install-processing.sh`, `processing.sh`),
plus `docker/Dockerfile` and the workflows, so every environment moves at
once.

## Docker: for many agents, and desktop mode

Docker runs the same Processing 4.5.2 in a container, so it is a second way
to avoid the system install. It has two jobs:

| Job | How | Status |
|-----|-----|--------|
| **Many agents at once** | Each container gets its own invisible screen (Xvfb) and silent sound card: `scripts/docker.sh smoke`, `soak`, `speed`, `compile`, `export`. Containers never touch the real monitor, so agents can run them side by side. | Works today |
| **Watching it yourself** | Pass the real screen, sound, GPU, controller and music folder into one container: `scripts/docker.sh run` | Works (2026-12-20) |

Desktop mode was hard before, mainly because the container ran as root. Each
part has a fix, all used by `scripts/docker.sh run` (details in
[docker.md](../docker.md#desktop-mode-run)):

| Part | How it reaches the container |
|------|------------------------------|
| Sound | Mount `$XDG_RUNTIME_DIR/pulse/native`, set `PULSE_SERVER`, run as your own user (the sound server refuses other users, root included). Verified: `pactl info` inside the container sees PipeWire. |
| Picture | Mount `/tmp/.X11-unix` and `$XAUTHORITY`, set `DISPLAY` (KDE Wayland provides XWayland `:0`). |
| GPU speed | Pass `/dev/dri`. AMD and Intel need nothing more (the image has Mesa 25.2); NVIDIA needs nvidia-container-toolkit. |
| Songs | Mount the music folder **read-only at the same path**, so saved song paths and the file picker still work. |
| Controller | Pass `/dev/input` plus a device rule for hot-plug, add its group. |
| Media keys | Mount the D-Bus session socket. |

Only one desktop container makes sense at a time (one monitor, one pair of
speakers); parallel agent work stays headless.
