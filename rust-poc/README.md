# Rust port of Music Visualizer for a Friend

A Rust port of the visualizer, growing scene by scene. It started with the
first scene in the rotation, **Original** (the "Mandala", the Halo 3 emblem
tribute), and the parts of the app every scene needs: song playback, live
input, the FFT and band analysis, the beat clock, controller and keyboard
input, the HUD, the frame loop, scene switching on the beat and the
crossfade between scenes. It is a separate program; the Java app is
untouched.

## Scenes ported so far

In the Java rotation order (`--list-scenes` prints them, `--scene NAME`
starts on one):

| Scene | Notes |
|---|---|
| Original | the Mandala, with tunnel, plasma and polar plasma backgrounds |
| Lissajous Knot | a 3D Lissajous curve and torus knot inside a generated skybox |
| Prism Codex | light rings that fly into letters, shapes and constellations; Enter to type a word |
| Gravity Strings | strings that sag with loudness, plucked by kick, snare and hats |
| Neural Weave | the woven mesh, synapse bridges, lab overlay (LT / RT) |
| Fractal | recursive branches with an endless zoom |
| Shader | the live GLSL console: edit `live_shader.glsl`, it reloads |
| Worm | the worm colony |
| Recursive Mandala | branching arms through a glow shader |
| Void Bloom | petals follow the spectrum, rings, particles, stars |
| Sacred Geometry | Flower of Life, Metatron's Cube, Seed of Life, tube torus |
| Torus Knot | a (p, q) torus knot in 3D |
| Rose Curve | spirograph layers with a rainbow along the path |
| Psychedelic Eye | the Alex Grey eye, a shader |
| Cosmic Lattice | figures holding hands across the web, three figure styles |
| Merkaba Star | the star tetrahedron, octahedron and great circles |
| Pentagonal Vortex | the n-gon tunnel (3D) and phi spiral (2D), prism shader |
| Strange Attractor | 25,000 particles through six attractors, morphing on beats |
| Hyperspace Bloom | a superformula bloom with pollen |
| Fable Murmuration | a 2,400-point flock flying between four shapes |
| Paralyzed | the cracking pane and the spark you fly |
| Sacred Fractals | the ten-fractal gallery with the Flower of Life halo |
| Shader Tunnel | the neon tunnel shader |
| Coast Globe | the planet with New Zealand and Canada's Pacific coast |
| They Don't Know | the party diorama from Blender meshes |
| Afterglow | the ringed planet's horizon, with the eye, visitors and meteors |
| Astra | the faceted ruby heart (its own vertex shader) between waveform wings |
| Claude Loom | the song woven into cloth, with the friend's emblem and the song title |
| Ghost Band | the neon stage where ghost hands play along on the beat grid, skinned on the GPU |
| Glass Choir | a braided glass ribbon shader |
| Halo Emblem | the friend's emblem as a spinning rotor over the Original backgrounds |
| Meridian | the hourglass from Blender meshes; sand pours with the bass |
| Mirror Tide | a boat on a mirror sea at sunset, the crew dancing |
| Octave Earth | eight octaves of sines that bend into a ring |
| Seedlight | the sunflower that unfolds to the golden angle |
| Museum | five optical illusions (outside the rotation, as in Java) |

Still to come: Maze Puzzle, Table Tennis 3D, Sim Cube, Kart Race, the two
reefs, MilkDrop and Preset Lab (they need the projectM helper) and the
scenes outside the rotation. Claude Loom takes your own PNG pictures from
the user data folder's `loom` directory (Java also took JPG and GIF).

### Shaders

The shader scenes run the sketch's own GLSL files from
`Music_Visualizer_CK/data` on the GPU, unchanged: `src/shader.rs`
translates their OpenGL 2 style GLSL to the Vulkan style wgpu compiles
(uniforms set by name, samplers, y flipped where GL and wgpu disagree).
A test runs every shipped shader through the compiler and validator. Like
Java's ShaderCanvas, full-screen shaders drop to a smaller picture (75 /
50 / 35 %) when frames get slow, so built-in laptop graphics keep up.
Shaders with their own vertex stage (`loadShader(frag, vert)`) draw the
Blender meshes, with Processing's matrices; a second test compiles all ten
of those pairs.

## Run it (Debian 13)

```sh
sudo apt install build-essential pkg-config libasound2-dev libudev-dev \
                 libxkbcommon-x11-0 fonts-dejavu-core mesa-vulkan-drivers
curl https://sh.rustup.rs -sSf | sh        # if Rust is not installed yet
cd rust-poc
./run.sh                 # random song from ~/Music
./run.sh ~/Music/x.mp3   # one song, or a folder
./run.sh live            # react to what the computer plays (Spotify, YouTube...)
./run.sh -- --help       # all options
```

Sound goes through ALSA, which PipeWire (`pipewire-alsa`) and PulseAudio both
serve on Debian. `./run.sh live` sets `PULSE_SOURCE` to the default
speaker's monitor, like the Java `run.sh live`. To pick another device:
`--list-devices`, then `--device <part of its name>`.

Tested under X11; Wayland should work too (winit and wgpu support it) but
is untested.

## Graphics

Drawing runs on the GPU through wgpu, over Vulkan or, where Vulkan is
missing, OpenGL (ES) 3. It asks for no more than WebGL2-level limits, so
integrated graphics (Intel, AMD APUs) work. Shapes are tessellated on the
CPU with lyon, as Processing does, and drawn in a handful of draw calls.

Quality picks itself from the GPU, or set it:

| `--quality` | Anti-aliasing | Render size | Default on |
|---|---|---|---|
| `high` | 4x | full | graphics cards |
| `medium` | 4x | 3/4 | integrated graphics |
| `low` | none | 2/3 | software GPUs (llvmpipe) |

`--render-scale 0.5` overrides the render size (the picture is scaled up
for free when shown), `--no-vsync` stops waiting for the display. Text is
drawn at full resolution at any render size. With no GPU at all, Mesa's
software one (`mesa-vulkan-drivers`) still runs it, at 60 fps at 1280x720
on 4 CPU cores at `low`.

## Controls

Same keys and buttons as the Java app. App-wide:

| Keyboard | Controller | What it does |
|---|---|---|
| `1`-`9`, `0` | | jump to the 1st-10th ported scene (on the next beat) |
| `<` / `>` | LB / RB (on release) | previous / next scene (on the next beat) |
| `s` | | pause / play |
| `n` / `N` | | next / random song |
| arrows | | seek ±10 s, volume ±5 % |
| `` ` `` | | code overlay |
| Esc | Back + Start | kill switch (fade to black) |
| F11, Alt+Enter | | fullscreen |
| `q` | | quit |

A switch waits for the next beat (at most a second), then the old scene
fades out over the new one in 0.75 s, as in Java. Each scene keeps its own
keys and buttons from the Java version; the HUD lists them. The Original
scene's:

| Keyboard | Controller | What it does |
|---|---|---|
| `w` | | waveform on/off |
| `x` | X, left stick click | stacking (trails) on/off |
| `f` / `F` | A (rainbow) | fins on/off / rainbow fins |
| `y` | Y | flip fin rotation |
| `z` | right stick click | inner diamonds |
| `b` | B | next blend mode name (see "Differences") |
| `d` / `D`, `r` / `R` | | diamond depth / width |
| | left stick up/down | fin offset |
| | right stick | waveform height, diamond shape |
| | LT | tunnel zooms in |
| `t` / `p` / `P` | D-pad up / left / right (on release) | tunnel / plasma / polar plasma |
| | D-pad down | backgrounds off |
| | D-pad left/right (on press) | the scene's own background cycle |
| `H` | | hand-drawn colours on/off |
| mouse click | | freeze / resume the animation |

## Java libraries and their Rust stand-ins

| Java (Processing 4) | Used for | Rust |
|---|---|---|
| Processing core (P3D `PGraphics`) | shapes, beziers, transforms, images, text | `wgpu` (GPU) with `lyon` tessellation behind a small Processing-like layer (`src/gfx.rs`), `fontdue` glyphs in a GPU atlas |
| Processing window (NEWT/JOGL) | window, keys, mouse, fullscreen | `winit` + `wgpu` surface |
| `noise()`, `random()` | fin wobble, plasma palette | ported: `src/noise.rs` is Processing's noise, `src/rng.rs` a small seeded RNG |
| Minim `AudioPlayer` (+ JavaZoom MP3) | decoding and playing songs | `symphonia` (MP3, FLAC, OGG, WAV, AAC/M4A) + `cpal` (ALSA) |
| Minim `AudioInput` | live capture | `cpal` input stream |
| Minim `FFT` (`logAverages`, `getAvg`, `getBand`) | band analysis | `rustfft`, wrapped so band edges and magnitudes match Minim (`src/fft.rs`) |
| Minim `BeatDetect` / `BeatClock.pde` | the beat | `BeatClock` ported line by line (`src/beat_clock.rs`) |
| Game Control Plus (JInput) | Xbox controller | `gilrs` |
| Handy | hand-drawn lines | not needed: in this scene Handy only gets seeds, nothing is drawn with it |
| DashedLines | dashed lines | not needed: the scene moves the dash offset but never draws a dashed line (the number is kept) |
| PeasyCam, dbus-java, Java-WebSocket, Janino | other scenes, media keys, phone control, live coding | not used by this scene, not ported |

Everything here is pure Rust apart from ALSA, udev (controllers) and the
system's Vulkan or OpenGL driver.
No Java library was left without an equivalent for this scene.

## What works

- The whole scene as in `OriginalScene.pde`: square pillarbox, grey
  background, waveform, the four diamonds (and inner diamonds), the fins
  that grow and shrink, wobble with noise and rotate, stacking/trails,
  rainbow and hand-drawn colours, song name, progress line and the HUD.
- All three backgrounds: tunnel (with its frame-on-frame blending), plasma
  and polar plasma, through keys and the D-pad.
- Music reactivity: the same 60 Hz logic tick and thresholds. Bass > 0.9
  flips the blend name and dash speed, mid > 0.8 moves the diamonds, highs
  flip the fins (10 s cooldown), level drives the plasma seed, bass sustain
  speeds the tunnel, and every beat pushes the tunnel zoom.
- Frame-rate independence (`FrameClock`): the same motion at 60 or 144 fps.
- Song files, auto-advance through ~/Music, pause, seek, volume; live input
  with the Java automatic gain.
- Headless rendering to PNG with no window and no sound card, on the GPU
  or a software one:
  `music-visualizer-rs --headless --frames 600 --out /tmp/frames song.wav`
  (`--keys 120:t,240:p` presses keys on given frames; the song
  `test-signal` plays the Java smoke test's synthetic pulse).

## Differences from Java

- **Blend modes**: in Java, `b` cycles the window's blend mode, but the scene
  picture is then copied onto the window with REPLACE, so only the name in
  the HUD changes. The port does the same (only the name changes).
- **Beat clock input**: Java hands it the newest audio block once per tick.
  The port hands it every block completed since the last tick, each at its
  own time, so bursty audio servers don't drop blocks. Same algorithm.
- **Waveform**: drawn as one connected line instead of a thousand capped
  segments; it looks the same and is several times faster.
- **Plasma, polar plasma, tunnel**: still computed per pixel on the CPU at
  640x360 (tunnel: a third of the square), as in Java, then uploaded and
  scaled by the GPU. Moving them into shaders is a later step.
- **Number keys**: they pick the n-th *ported* scene, so until every scene
  is ported, `2` is not Java's scene 2.
- **Overlays**: the HUD-free overlays (code panel, crossfade, kill switch)
  are drawn on top of the scene picture, not into it, so a scene that
  draws over its last frame (stacking) never smears them.
- **Rotation direction**: `analyzer.rotDir` stays +1; Java flips it on
  drops found by the drop predictor, which is not ported yet.
- **Transition styles**: only the plain fade; Java's Ripple, Portal and the
  other transition shaders come later.
- **Shortcuts in the 3D scenes**: the glass orbs that Merkaba Star (in
  rainbow mode) and Hyperspace Bloom draw with a 3D shader are plain
  spheres for now; mouse-wheel zoom and the 8D spatial-audio orbit are not
  ported. Strokes in 3D are tested against the depth buffer but don't
  write it, so a glow line drawn under a core line doesn't hide it.
- **Skyboxes**: only the three generated skies; venue skybox packs in the
  user data folder aren't read yet.
- **Idle autopilot**: as in Java, after 30 s without input the scene's
  knobs drift with the music (`:` toggles it). Headless runs leave it off.
- **Not ported yet (app-wide)**: post effects, the startup menu and song
  picker, the Tab scene switcher, web/phone control, MIDI, recording and
  streaming, setlists, the drop predictor, strobe safety, saved settings.

## Checks

On the host, `rust-toolchain.toml` pins the Rust version (like a
virtualenv): rustup installs and uses exactly that version inside
`rust-poc/`, whatever your system default is.

```sh
cargo test --release     # FFT, beat clock (finds 120 BPM), a 12 s end-to-end
                         # run at 144 fps through all backgrounds, and every
                         # scene drawing and switching to the next
cargo clippy --release
cargo fmt --check
```

The same in Docker (Debian 13 + the pinned Rust, nothing installed on the
host but Docker), the way `scripts/docker.sh` works for the Java app: the
source is mounted read-only, build output and the crate cache stay in
`.docker-out/rust-poc/`, and files there belong to you, not root.

```sh
rust-poc/docker.sh build    # once, or when rust-toolchain.toml or docker/Dockerfile change
rust-poc/docker.sh test     # cargo test
rust-poc/docker.sh clippy
rust-poc/docker.sh fmt
rust-poc/docker.sh smoke [SONG]   # headless run (default: the test pulse); fails if no
                                  # beats were found; pictures in .docker-out/rust-poc/frames
rust-poc/docker.sh check    # test + clippy + smoke
rust-poc/docker.sh shell
```

The image includes Mesa's software GPU, so tests and pictures need no
graphics card.

Not checked in the cloud: a real GPU (everything ran on Mesa's software
one), a real sound card (tested through PulseAudio's null sink, including
live capture of its monitor), a physical controller, and a real monitor
(tested on a virtual X display).
