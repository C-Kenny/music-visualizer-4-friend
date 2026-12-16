---
title: Build pipeline
source: run.sh; show.sh; scripts/build/flatten-sketch.sh; scripts/build/stage-release.sh; scripts/build/build-deb.sh; scripts/build/ci-install-libs.sh; scripts/docker.sh; docker/Dockerfile; docker/docker-entrypoint.sh; .github/workflows/release.yml; scripts/check_reserved_names.py
---

# From `.pde` files to a program on your machine

> Diagrams not showing? Open the [pictures](images/index.html) instead.

The code is written in Processing, which is Java with a friendlier front end.
Nothing here is a native binary compiled from C: the end product is **Java
bytecode plus a bundled Java runtime**, wrapped in a small launcher so it
starts like any other app.

## The short version

```mermaid
flowchart LR
  SRC["src/**/*.pde<br/>about 180 files in folders"]
  FLAT[".build/Music_Visualizer_CK/<br/>all .pde in ONE folder"]
  JAVA["Music_Visualizer_CK.java<br/>one big class extends PApplet"]
  CLASS["*.class bytecode<br/>+ library jars"]
  RUN["JVM runs it<br/>window opens"]
  APP["Exported app<br/>launcher + lib/ + java/ runtime"]

  SRC -->|"flatten-sketch.sh"| FLAT
  FLAT -->|"Processing preprocessor"| JAVA
  JAVA -->|"Java compiler"| CLASS
  CLASS -->|"processing cli --run"| RUN
  CLASS -->|"processing cli --export"| APP
```

### Step by step

1. **Flatten.** Processing only compiles `.pde` files sitting directly in
   the sketch folder, but ours live in `Music_Visualizer_CK/src/<folders>/`.
   `scripts/build/flatten-sketch.sh` copies them all into one folder. It is
   the *only* place that knows this rule; every runner calls it. Two files
   with the same name would overwrite each other, so it stops the build.
2. **Preprocess.** Processing glues every `.pde` together into a single
   Java source file: one class named after the sketch, extending `PApplet`.
   Our `class WormScene { ... }` becomes an *inner class* of it. That is why
   every scene can see globals like `audio` and `config` without imports,
   and why a top-level name the preprocessor treats as special (`record`,
   `to`, ...) breaks the build. `scripts/check_reserved_names.py` catches
   those before Processing 4.5.2 (the CI version) does.
3. **Compile.** The generated Java is compiled to `.class` bytecode, linked
   against the libraries in the sketchbook (Minim, Game Control Plus,
   Handy, PeasyCam, DashedLines; installed by `scripts/build/ci-install-libs.sh`).
4. **Run or export.**
   - `--run` starts it straight away in a JVM, with a debugger attached.
   - `--export --variant=linux-amd64` (or `windows-amd64`) writes a
     standalone app: a launcher executable, `lib/*.jar`, `data/`, and a
     bundled Java runtime under `java/`, so the venue laptop needs no Java.

## The four ways it gets built

Same four steps, different wrapping:

```mermaid
flowchart LR
  FLATTEN["flatten-sketch.sh"]

  subgraph DEV["./run.sh: development"]
    direction LR
    D1["symlink data/, libraries/, media/<br/>+ .devsong / .devscene / .devvolume"]
    D2["processing cli --run<br/>debugger attached"]
    D1 --> D2
  end

  subgraph SHOW["./show.sh: live show"]
    direction LR
    S1["processing cli --export<br/>linux-amd64"]
    S2["run exported app<br/>relaunch on crash or hang,<br/>resume same scene"]
    S1 --> S2
  end

  subgraph DOCKER["scripts/docker.sh: headless checks"]
    direction LR
    K1["Processing 4.5.2 in a container<br/>repo mounted read-only"]
    K2["compile / smoke / speed / lint<br/>export -> .docker-out/"]
    K1 --> K2
  end

  subgraph CI["release.yml: on a version tag"]
    direction LR
    C1["stage-release.sh<br/>copy data/, libraries/, web/remote,<br/>used media only"]
    C2["export linux-amd64 + windows-amd64"]
    C3["tar.gz + zip<br/>build-deb.sh -> .deb"]
    C4["GitHub release<br/>+ GitLab and Codeberg mirrors"]
    C1 --> C2 --> C3 --> C4
  end

  FLATTEN --> DEV
  FLATTEN --> SHOW
  FLATTEN --> DOCKER
  FLATTEN --> CI
```

| Runner | Debugger | Output | Use it for |
|--------|----------|--------|-----------|
| `./run.sh` | yes (JDWP) | runs in place | coding, visual checks |
| `./show.sh` | no | `.export/` app, supervised | the live show |
| `scripts/docker.sh` | no | `.docker-out/`, no window | checks while someone uses the monitor |
| `release.yml` | no | `.tar.gz`, `.zip`, `.deb` | releases people download |

> **Why `./show.sh` and not `./run.sh` at a venue.** The debugger that
> `--run` attaches can pause *every* thread when an exception is thrown,
> which looks exactly like a frozen show. The exported build has no
> debugger, and `show.sh` relaunches it within about a second if it dies.

## What is inside the `.deb`

```mermaid
flowchart LR
  EXP[".export/Music_Visualizer_CK/<br/>launcher, lib/, data/, java/"]
  DEB["build-deb.sh"]
  PKG["music-visualizer_X.Y.Z_amd64.deb"]
  SYS["/opt app files<br/>+ music-visualizer command<br/>+ app-menu entry"]
  EXP --> DEB --> PKG -->|"sudo apt install ./..."| SYS
```

Skyboxes are never packaged (copyright); the venue brings its own, see
`documentation/skybox_assets.md`.
