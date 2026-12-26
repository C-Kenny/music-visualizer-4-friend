# Changelog

What changed in each version, newest first, in plain words. The full
technical history is in git (`git log`).

## 3.16.0 - 2026-12-26

A first browser version, for people running from source. The desktop app
itself is the same as 3.15.0.

**New**
- Most of the scenes now also run in a web browser. Play your own songs,
  listen with the microphone, share another tab's sound, or watch a silent
  demo. Songs and microphone sound stay on your device.
- Works with touch: buttons on screen change the scene, song and volume.
- The flash guard is on from the start here too.
- To try it, see the browser version guide in the documentation folder. It is
  not in the downloads yet.

**Good to know**
- This is an early version. MilkDrop, controllers and scene transitions are
  missing, and it has not been tried on a real phone yet.

## 3.15.0 - 2026-12-26

Two rebuilt scenes, one new one, and a long list of scene fixes.

**New**
- Circuit Board: a real-looking circuit board where power flows from the
  battery through the chips to the lights, in time with the music.
- Tilt and turn controls on the phone controller page. Phones only allow
  these on a secure (https) address, so they do not work over a plain
  home network address yet.
- Running from source is now one command: `./setup.sh` checks what your
  computer needs and sets it up inside the project folder.
- Starting from the app menu when running from source shows a small
  progress window, so you can see that it is working.

**Improved**
- Circuit Maze is rebuilt: switches open and close, and the current that
  gets through spells out the words.
- They Don't Know is back, rebuilt as a 3D party with new quotes.
- Psychedelic Eye is redrawn, and Net Of Being has a warmer, happier look.
- Kart Race: drivers grab gold sound bars that turn into a boost on the
  next beat, and the track is more colourful.
- Fish in both reef scenes no longer all swim the same way.
- Sharper picture in Recursive Mandala, Silhouette Painting, Fluid Sim,
  Coast Globe and Kaleidoscope.
- Small touch-ups to many favourites, including Void Bloom, Shader Tunnel,
  Heart Grid, Cyber Grid and Cats Cradle.

**Fixed**
- Music could stop at the end of a song while the picture kept running.
- Aurora Ribbons showed only pink light, Shoal Lumina did not draw
  properly, and Ghost Band played out of time.
- Strange Attractor drifted off screen, and Chladni Plate's boxes were
  out of line.

**Removed**
- Eleven old scenes: RIP, Table Tennis 2D, Particle Fountain, Halo 2 Logo,
  Radial FFT, Antigravity, FFT Worm, Hourglass, Tunnel Yantra, Sprite Lab
  and Spatial Orbit. The 3D table tennis scene stays.
- Beat Debug and Instrument Lab, two test scenes, no longer show in the
  web page's scene list.

## 3.14.0 - 2026-12-22

Start the visualizer from your app menu or desktop, no terminal needed.

**New**
- Linux: add the visualizer to your app menu (under Multimedia) and,
  if you like, a desktop icon. From the download folder run
  `bash Music_Visualizer_CK/data/install-desktop-entry.sh`
  (add `--desktop` for the desktop icon, `--uninstall` to remove it).
  The `.deb` package already adds a menu entry by itself.
- Right-click the menu entry and pick "React to what this computer
  plays" to start straight on live input.

**Improved**
- For people running from source: a "Music Visualizer (dev)" menu entry
  that always runs your latest code. `./show.sh` now skips the half-minute
  build when nothing has changed since the last one (`--rebuild` forces it).

**Fixed**
- The README no longer says `./run.sh` opens a song picker (it plays a
  random song from your Music folder); it points to `./show.sh` instead.

## 3.13.1 - 2026-12-21

Tidier tools behind the scenes. The app itself is unchanged.

**Improved**
- All the project's Python tools now run inside their own environment
  (`.venv` on your computer, a separate one in the Docker toolchain),
  never the system Python. When running from source, run
  `uv venv .venv` once in the project folder.
- How changes get reviewed and merged is written down in one place
  (`AGENTS.md`, "Pull requests").

## 3.13.0 - 2026-12-21

MilkDrop keeps moving, smoother scene changes, and help on the command line.

**New**
- MilkDrop moves to the next preset every 30 seconds by itself, on the
  beat. Press Z to stay on one preset.
- `music-visualizer --help` (and `./run.sh --help`) lists the start
  options, and the README has launch steps again.
- Scene review: look through the scenes that are out of the rotation and
  mark favourites, without changing what plays normally.
- Every scene now has a line in the rating list, ready for your scores.

**Fixed**
- MilkDrop no longer gets stuck on a few presets. A filter (favourites,
  rated, not rated yet) is never kept from the last session, a tag at
  the top says when one is on, and "diamonds" are now called favourites.
- When the MilkDrop renderer is missing, the screen says so and how to
  build it, instead of quietly showing rough previews.
- No more hitch when the song changes or the Instrument Lab opens a
  sound: audio files load away from the drawing.
- The reef scenes show both coasts properly again, and the fishing boat
  has its hull below the water.
- HUD panels share one width and text stays inside its box.

**Improved**
- Performance settings live in `config/` now. An existing
  `performance.env` keeps working.
- Smoother after a slow frame: the catch-up work after a stall is capped.
- Quicker checks for changes that don't touch the app, such as docs or
  scripts.

## 3.12.1 - 2026-12-21

Smooth again when listening live.

**Fixed**
- Live mode (reacting to Spotify, a browser or any other player) no
  longer stutters every couple of seconds. Every scene now runs as
  smoothly as with a song file, windowed and fullscreen.

**Improved**
- New tools for measuring smoothness on a real screen: a tour through
  every scene with keyboard and controller input, with a song file or
  live audio, and a side-by-side report per scene.

## 3.12.0 - 2026-12-20

Two new scenes and a proper app icon.

**New**
- Afterglow: a ringed planet eclipses a mountain lake. The ridges follow
  the music, snares launch meteor showers, big drops send a wave through
  the sky, and rare visitors surface in the lake. The horizon stays
  still, so it is comfortable to watch on a big screen.
- Halo Emblem: the original emblem scene redrawn as clean shapes, true
  to the emblem it was based on, with the same moving fins, waveform and
  controls. The rainbow colours now blend smoothly around the ring.
- The app has its own icon: the emblem, sharp in the taskbar, the window
  title and the app menu.

## 3.11.2 - 2026-12-20

Clearer about where it runs.

**Changed**
- Linux is the supported system. The Windows build is still included
  with every release, but it is not officially supported.

## 3.11.1 - 2026-12-20

Same app as 3.11.0; this release fixes the project's automatic checks.

**Fixed**
- The automatic test run now picks up newly bundled libraries, so it
  passes again for 3.11.0's Bluetooth support.

## 3.11.0 - 2026-12-20

Control the music from your couch with a Bluetooth remote.

**New**
- Bluetooth remotes and media keys: play / pause, next and previous on a
  keyboard, headset or Bluetooth speaker remote now control the song, and
  the desktop's media widget shows what is playing. Linux for now.

**Fixed**
- Pausing a song no longer jumps to a random new song a moment later.
- Long shows use less memory: eight scenes stopped making new picture
  buffers and effects every time they came round.
- Downloads now include the licences of the libraries the app is built on.

## 3.10.0 - 2026-12-19

Smoother start-up and smoother scenes.

**Improved**
- The start screen stays responsive while it prepares: the reef and
  Meridian scenes now get ready in the background instead of freezing
  the picture, and open almost instantly afterwards.
- Seedlight, the original waveform scene and note detection use less
  of the computer each frame.
- Phone control causes fewer small hitches.

**New**
- Each session's performance record now says which version made it
  and how much memory it used, so problems seen at a show are easier
  to track down.

**Known issue**
- A short stutter can still appear a few seconds after launch on the
  start screen, and the first switch to Kart Race takes about half a
  second.

## 3.9.0 - 2026-12-19

Choose songs with a controller, and change settings from your phone.

**New**
- The song window works with a controller: move with the D-pad or the
  left stick, open folders and play songs with A, go back with B, jump
  between your music folders and drives with LB and RB, and pick a
  folder with Start.
- The web panel lists the settings too: quality, window size, frame
  rate, smooth edges, MilkDrop detail and strobe safety.

**Improved**
- The left stick works in every menu of the start screen, not only the
  D-pad.
- The start screen stays smoother while scenes get ready in the
  background: the heaviest ones wait until you leave the controls alone.

**Fixed**
- Buttons pressed in the song window no longer switch scenes or stop
  the song behind it.

## 3.8.0 - 2026-12-19

A new start screen with music, settings and a library that spans every drive.

**New**
- A start screen: the emblem moves gently with the music while you pick
  your music and the first scene, then press Start. Heavy scenes get ready
  in the background meanwhile, so there is no loading wait. Turn it off in
  Settings to go straight to the visuals.
- Settings: choose Low, Medium or High quality, or set the window size,
  frame rate, smooth edges and MilkDrop detail one by one. Also strobe
  safety, calm mode, changing scenes by itself and the start screen. Each
  computer keeps its own settings.
- Music folders: add folders from any drive (USB disks, a second hard
  drive, a network share). Random song and the next track play from all
  of them together. A drive that is not plugged in is skipped until it is.
- A new window to choose songs and folders, in the visualizer's green and
  black, the same on Windows and Linux, with your folders and drives one
  click away.
- MilkDrop: presets now play in a shuffled order, and presets that look
  alike are spread apart. A jumps back 10 and F ahead 10 (or hold B with
  the D-pad), X picks a random preset and Y turns shuffle on or off.

**Improved**
- The info boxes in the bottom right corner line up.
- Text on the start screen is sharp.

## 3.7.0 - 2026-12-19

A new scene: Claude Loom weaves the song into cloth, thread by thread.

![Claude Loom weaving the emblem into the cloth](documentation/changelog/3.7.0/loom-emblem.jpg)

**New**
- Claude Loom: a loom weaves one row of cloth on every beat. Loud parts
  of the song float bright threads across the cloth, the instruments pick
  the colours, and kicks ripple through it. The song title gets woven in
  once per song.
- The loom can weave pictures: the emblem, a heart, a star and more, in
  five styles, from an embroidered badge to a shimmer that only shows in
  the light. D-pad up picks the next picture, D-pad down the style.
  ![The emblem in gold brocade](documentation/changelog/3.7.0/loom-brocade.jpg)
- Bring your own pictures: put PNG or JPG files in the `loom` folder of
  your user data folder, next to `skyboxes`.
- Left alone, the loom runs its own show: new weaves, colours and camera
  angles, and now and then a picture.
  ![The loom from the side](documentation/changelog/3.7.0/loom-emblem-side.jpg)

**Fixed**
- Fullscreen (F11 or Alt+Enter) hides the title bar and taskbar again.

## 3.6.0 - 2026-12-19

Prism Codex gets a star field, brighter lines and a new way to play with words.

**New**
- In Prism Codex, press Enter, type a phrase and press Enter again to play it one letter at a time. X changes the figure and Y spells the current title when available.
- Try the new constellations and follow the light as it travels between the stars.

**Improved**
- A still emblem fades in and out at startup. Quick restarts give the previous window a moment to close.
- Gravity Strings changes sooner when left alone. Neural Weave's lights move with the music, and Maze Puzzle keeps the spectrum on the board.
- The beat follows a steadier pulse when the music suggests two different tempos.

**Fixed**
- The right stick changes the number of anchors in every Gravity Strings layout.
- The misaligned controller diagram is disabled across all scenes. Controller input still works.

## 3.5.0 - 2026-12-19

New versions reach you faster: building and checking a release now takes
minutes less.

**Changed**
- The Linux `.deb` now needs Debian 12 or Ubuntu 22.04 or newer; it
  builds much faster this way. On older Linux, use the `.tar.gz`. The full
  list of supported systems is in the README.

## 3.4.1 - 2026-12-19

**Fixed**
- The help screen (H) now lists Alt+Enter for fullscreen.

## 3.4.0 - 2026-12-19

Maze Puzzle becomes a real visualizer, and fullscreen gets an easier key.

**Improved**
- Maze Puzzle: the tiles light up with the music, kicks send rings of
  light out from the ball, a ring of spectrum bars stands around the board,
  and the sky and planet feel far away instead of blurry and close.
- Alt+Enter now switches fullscreen on and off, like F11. Handy on
  desktops that keep F11 for themselves.

**Fixed**
- Table tennis: the receiver can no longer hit the serve before it bounces.

## 3.3.0 - 2026-12-19

Scenes that keep surprising you, even when nobody touches the controller.

**New**
- Prism Codex: the points glide into letters, star constellations (Orion,
  the Big Dipper, the Southern Cross and more) and shapes like a heart or a
  lightning bolt. Once per song it spells the song title. Press X for the
  next figure, Y to spell the title.
- Gravity Strings: when left alone it changes on its own every few bars
  (spacing, shape, strings, wells), floats in quiet parts and sags in loud
  ones, and the kick, snare and hats each pluck their own strings.
- Live mode: pick which app to listen to (for example Spotify while Firefox
  is open too). Press ' to choose.

**Improved**
- MilkDrop presets now change on the beat. Press W to change them at once
  instead.
- Octave Earth runs much more smoothly.

**Fixed**
- Sim Lab and Sim Cube play real table tennis: the ball bounces before each
  hit, players aim over the net, and every table shows its net.

## 3.2.2 - 2026-12-19

Behind-the-scenes fixes only. The app is the same as 3.2.1.

**Fixed**
- The build checks pass again, and each release is copied correctly to the
  backup sites on GitLab and Codeberg.

## 3.2.1 - 2026-12-19

Rate MilkDrop presets while they play, and keep your favourites.

**New**
- MilkDrop: press + or - to vote a preset up or down, and D to add a
  stand-out preset to your favourites. A short note at the bottom confirms
  each one.
- Press U to step through only the presets you have not rated yet, only the
  rated ones, or only your favourites. It carries on where you left off after
  a restart.

**Improved**
- The app keeps a simple record of how long each scene is on screen. It stays
  on your computer and is never sent anywhere.

## 3.2.0 - 2026-12-19

A MilkDrop scene you can play with the controller, and Maze Puzzle now follows the camera.

**New**
- MilkDrop: one scene for MilkDrop presets, with ten original visuals built in.
  Browse them with J/K or the D-pad, and bend any preset live with the sticks and
  triggers (spin, zoom, swirl, kaleidoscope, colour cycle). The preset name
  shows in the bottom-right corner, like the song.
- Full MilkDrop playback and community preset packs need the optional projectM
  helper, built separately. With it, presets change almost instantly and only
  presets that passed our checks are shown. Without it, the scene shows a
  built-in shader preview.
- Maze Puzzle: collect the prism, then reach the exit.
- Explore Seedlight and Octave Earth, or blend patterns in Preset Lab.
- Use F2 to choose a transition, including six new effects. Shift+F2 returns to the previous scene.

**Improved**
- See more detail in the reef, coast, Glass Choir and radial spectrum.
- Switch fullscreen with both stick buttons and choose a lower frame rate on laptops.
- Live beat effects settle during silence while the scenery keeps moving.

**Moved**
- Kaleidoscope, Hourglass, Spatial Orbit and Museum are out of the bumper
  cycle for now. Kaleidoscope comes back once it is fixed.

## 3.1.1 - 2026-12-16

Ghost Band, better beat tracking on live music, and a refreshed README.

**New**
- Ghost Band: a neon stage where a drum kit, speakers and a mic play
  themselves, and two ghost hands with drumsticks join in. The ghosts
  listen and nod first, count in with their sticks once they have found
  the beat, then play along. Brightness is adjustable.

**Improved**
- Live music (`./run.sh live`) now follows the right tempo. Before, every
  song read about a third too slow on live input, so beat-driven effects
  drifted off the beat.
- The beat locks on sooner at the start of a song and learns the new
  tempo again after a DJ moves to the next track.
- Kick, snare, hats and bass are told apart better, so the bass no longer
  sets off the kick as often and bass-driven effects follow the bass line.
- Astra stays in time with the music even when the computer drops frames.
- Table tennis: the ball now spins, skids and kicks on the bounce, and the
  serve follows the rules.
- Controller: press both sticks (L3 and R3) together to toggle fullscreen.
- New README with scene previews, clearer controls and a guide for phone
  control. New diagrams explain how the app fits together.

**Fixed**
- Original: outlines no longer show through the black bars at the sides.
- Maze: pushing the right stick up now looks up.
- Sim Lab: the ball no longer falls through the table.

## 3.1.0 - 2026-12-15

New scenes, and smooth motion on fast screens.

**New**
- Astra: the original heart comes back in faceted glass, with four diamonds
  and wings that open to the music.
- Meridian: glowing sand pours into an hourglass, which flips on a drop.
- Mirror Tide: the reef crew above water, with a moon you can move and
  ripples on the surface.
- Glass Choir: three glowing ribbons weave around the beat.

  <table>
    <tr><td><img src="media/previews/astra.webp" alt="Astra" width="100%"></td><td><img src="media/previews/meridian.webp" alt="Meridian" width="100%"></td></tr>
    <tr><td><img src="media/previews/mirror_tide.webp" alt="Mirror Tide" width="100%"></td><td><img src="media/previews/glass_choir.webp" alt="Glass Choir" width="100%"></td></tr>
  </table>

**Improved**
- Smooth on 144 Hz screens and projectors: scenes now move by the time that
  has passed, so they run at the same speed at 60 Hz and 144 Hz instead of
  running fast or stuttering. Very low frame rates can still look different.
- Scene changes no longer pause for a moment while the old picture is saved.
- Fewer small hitches during long shows: several scenes create much less
  memory garbage, so the Java cleanup pauses that dropped frames are rarer.
- Venue checks (`./preflight.sh`) now also check the screen refresh rate,
  the graphics card and power settings.

**Fixed**
- Strobe safety really holds the limit of 3 flashes a second, at any frame
  rate. Before, it could let more through.
- Switching scenes no longer starts some scenes twice. This could open a second
  sound output in the instrument lab or leave the song muted after Math Wave.
- Particle trails in Particle Fountain were twice as bright on fast screens.
- Striped lines in Lissajous Knot, and table tennis games that played
  differently on fast screens.
- The startup loading screen is no longer reported as a frozen scene.

## 3.0.0 - 2026-12-14

A tidier download and visuals that react the same at any volume.

**Improved**
- Scenes react to the music the same way at any volume. Turning the
  visualizer down used to make many scenes go quiet.
- The download is easier to find your way around: helper scripts now live in
  `scripts/`, Docker files in `docker/` and the phone pages in `web/remote/`.
  The README has a map of the folders.
- Instrument lab: sliders and arrows instead of a wall of buttons, an icon on
  each instrument pad, and the mouse wheel changes the octave.
- New scale demo in the instrument lab (press D): plays a scale note by note
  and shows how the shapes change with each step.

  ![Instrument lab with sliders and instrument icons](documentation/changelog/3.0.0/instrument-lab.jpg)

  ![Scale demo: the heard pitch climbs and falls as the scale is played](documentation/changelog/3.0.0/scale-demo.jpg)
- Scenes can now read which musical note is playing.
- For developers: the window title shows the git branch and version when
  started with `./run.sh`, and Docker checks show progress and time estimates.

**Fixed**
- Skyboxes no longer show the edges of a box (for example the magenta box in
  the Hourglass scene).

  ![Hourglass scene with a seamless horizon sky](documentation/changelog/3.0.0/hourglass-horizon.jpg)
- Clicking in the instrument lab no longer starts or stops the loop.
- The instrument lab plays at the same volume as your music.

**Moved** (only matters if you run these by hand)
- `watch.sh`, `profile.sh`, `capture.sh` are now in `scripts/dev/`;
  `smoketest.sh` and `run-tests.sh` in `scripts/test/`; `loopback.sh`,
  `run-with-loopback.sh` and `audio-probe.sh` in `scripts/audio/`;
  `install-stream.sh` in `scripts/stream/`. `run.sh`, `show.sh` and
  `preflight.sh` stay where they were.

## 2.10.1 - 2026-12-13
- Help screen lists the beat debug (`/`) and instrument lab (`~`) scenes.

## 2.10.0 - 2026-12-13
Beat detection rebuilt.
- Beats land on time and stay steady, so scenes nod along with the song.
- Scenes can follow individual parts: kick, bass, vocals, snare and hi-hats.
- Live mode listens only to your music player, not to Discord or games.
- New beat debug scene (`/`) shows what the visualizer hears.
- New instrument lab (`~`): play drums, bass, voices and instruments and watch
  how each one moves the visuals.

## 2.9.0 - 2026-12-13
- `./run.sh live` and `./show.sh live` react to whatever your computer plays,
  without changing your system's sound settings.
- Ctrl+C quits cleanly and quickly.

## 2.8.0 - 2026-12-13
- Live mode shows the artist and song title from Spotify, VLC or your browser.
- A stuck sound system can no longer freeze startup.

## 2.7.0 - 2026-12-12
- Quitting in any way (Q, closing the window, Ctrl+C) now frees the sound
  device, so the next start works.
- Downloads are mirrored on GitLab and Codeberg.

## 2.6.1 - 2026-12-12
- Windows download is back.

## 2.6.0 - 2026-12-12
Underwater reefs and a live-show mode.
- New scenes: New Zealand and Canada reefs, a 3D reef you can swim through,
  Kart Race, Coast Globe, Sprite Lab and Shader Tunnel.
- `./show.sh` runs the visualizer for a live show: it restarts itself after a
  crash and picks up where it left off. `./preflight.sh` checks the venue
  setup first.
- Smooth on 144 Hz screens; choose the window size with `--resolution`.
- When the live input goes silent, scenes keep gently moving.

## 2.5.14 - 2026-07-31
- Automatic check that scenes have not become slower.

## 2.5.13 - 2026-07-31
- Text and documentation tidy-up.

## 2.5.12 - 2026-07-31
- Clearer README and new guides for casual users, VJs and venue admins.
- macOS download dropped (a Processing export bug).

## 2.5.11 - 2026-07-31
- Volume control works (arrow keys, on-screen icon).
- Several heavy scenes run faster; streaming and recording no longer crash.
- Three new scenes, bring-your-own skyboxes, and sound that circles the room
  can move the visuals.

## 2.5.10 - 2026-06-02
- New scenes: Hyperspace Bloom, Silhouette Painting and Sim Cube.
- The crowd can queue and vote for scenes from their phones.
- Streaming adapts to slow venue networks.

## 2.5.4 to 2.5.9 - 2026-05-27
- Faster Hourglass, Chladni, Mandala and strobe effects.
- Frame-time display (F8) for finding slow scenes.
- Low-power mode no longer breaks scene layouts.

## 2.5.1 to 2.5.3 - 2026-05-15
Live-show toolkit.
- Stream the visuals to phones on the local network (F6).
- Live code and shader editors, setlists, tap tempo, MIDI scene switching,
  strobe safety, text ticker and MP4 recording.
- Operator dashboard and admin controls (lockdown, PINs, kick).
- Phone streams reconnect by themselves.

## 2.5.0 - 2026-05-05
- Headache-free mode: calmer colours and no glitch effects.
- Post-processing effects, controller button combos and a new meme scene.

## 2.4.0 to 2.4.2 - 2026-04-29
- Control the visualizer from your phone, with admin login and lockdown.
- Linux .deb package.

## 2.3.0 - 2026-04-26
- Sacred Fractals scene.
- `<` and `>` step through scenes; scenes can switch automatically on big drops.

## 2.2.0 to 2.2.2 - 2026-04-26
- Ready for the stage: a crashing scene is skipped automatically, Esc fades to
  black, F11 fills the screen and the chosen display is remembered.
- 3D Kaleidoscope, Gravity Strings and Lissajous knots improved.
- Web scene picker.

## 2.1.0 - 2026-04-15
- Alex Grey inspired and sacred geometry scenes; crossfades follow the beat.

## 2.0.0 - 2026-04-12
- Hourglass scene with sand and skyboxes; drop prediction; new scene switcher;
  circuit and maze scenes.

## 1.5 to 1.9 - 2026-03-29 to 2026-04-11
- On-screen controller guide; controllers can be unplugged and replugged.
- Web version of the visualizer.
- New scenes: Gravity Strings, Neural Weave, Shoal Lumina, Void Bloom, 3D Table
  Tennis, Aurora, Radial FFT and Spirograph.

## 1.0 to 1.4 - 2026-03-22 to 2026-04-04
- Many new scenes, smooth crossfades between them and full Xbox controller
  support.
- Pick a new song while running; songs advance automatically.
- Runs on Processing 4 and Debian 13.

## 0.1.0 and 0.1.1 - 2020-12-27 to 2021-01-17
- First releases: the original Halo-inspired mandala with diamonds and fins,
  hand-drawn style, Xbox 360 controller, and Windows and Linux downloads.
