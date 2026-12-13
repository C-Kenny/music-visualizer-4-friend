# Changelog

All notable changes to this project, newest first. Generated from git tags
and commit messages by `scripts/gen_changelog.py` - edit commit messages, not
this file. Versions are git tags (bare `X.Y.Z` since 2.3, `vX.Y.Z` before).

## 2.10.1 - 2026-12-13

### Documentation
- **help:** own help lines for the / beat debug and ~ instrument lab scenes; README generator keeps a lone / as a key
- **scenes:** regenerate scene list with Beat Debug and Instrument Lab

## 2.10.0 - 2026-12-13

_BeatClock beat detection, analyzer instrument lanes, live mode hears only the music player, beat debug and instrument lab scenes_

### Features
- **lab:** pitch per pad (note/octave via Sampler.rate) and loop melodies (scales, octave jumps, low-to-high sweep); pads show note name and Hz
- **lab:** 10 instruments (adds guitar, piano, violin, flute, synth); every control is a labelled on-screen button showing its key and controller button; lane labels above shapes, clear of HUD
- **lab,debug:** on-screen keyboard and controller shortcuts (ShortcutStrip.pde key chips) in the instrument lab and beat debug scenes
- **lab:** solo one instrument (1-5) or build a mix (Shift+1-5/right-click); several synthesised sounds per instrument (, .): 808/punchy/acoustic kicks, aah/ooh/eee vowels, clap, shaker
- **lab:** lanes drawn as familiar shapes (LaneShapes.pde: kick mandala, bass rose, vocal Lissajous, snare star, hat sparkles); lab moves to the apostrophe key, backslash is tap tempo
- **lab:** instrument lab scene (backslash) - synthesised kick/bass/aah/snare/hat pads and a steady loop, analysed exactly as heard via audio.analysisOverride; meters show each analyzer lane
- **audio:** analyzer.kick/bassLine/vocals/snare/hats (level, hit, sinceHit) and analyzer.beatPhase/bpm for every scene; master follows the player in live mode; debug scene draws these
- **beat-debug:** / opens the beat debug scene (help overlay lists it)
- **beat-debug:** banner when the idle pulse is showing, so a silent player is not mistaken for detected drums
- **audio:** live mode hears only the playing music player (pw-record on its own PipeWire stream), not Discord or games; sticky through pauses; MV_FOLLOW_PLAYER=0 for the full mix
- **beat-debug:** lanes per instrument range (kick, bass, vocals, snare, hats) with loudness lines and hit dots under a beat lane; beat lines run through all lanes
- **beat:** BeatClock - kick-weighted onsets, comb tempo, predicted beat grid behind audio.beat; bench F 0.28 -> 0.64; MV_BEAT=classic for the old one

### Fixes
- **lab:** open the instrument lab with ~; apostrophe is the audio source switcher
- **beat:** never skip a beat that falls due on a tempo check; cap phase corrections at 20% of a beat; bench reports wobble. Worst-case wobble 26.5% -> 15.5%
- **audio:** find the player's stream via pactl JSON; pw-dump repeats keys and the JSON parser threw, so the player was never followed
- **audio:** with nothing playing, live mode waits on a paused player in silence instead of hearing Discord and games; full mix only when no player exists
- **beat:** tempo search never goes above FASTEST_BPM (rounding allowed 215)

### Documentation
- **changelog:** 2.10.0

### Maintenance
- **beat:** beat bench scores the live beat detector against reference beats; song list and folder stay in gitignored .beatbench/

## 2.9.0 - 2026-12-13

_run.sh live and show.sh live listen to what the computer plays; source picker leaves the system default input alone; clean Ctrl+C exit; local release build_

### Features
- **audio:** ./run.sh live and ./show.sh live listen to what the computer plays; source picker moves only our own capture stream, never the system default input

### Fixes
- **exit:** SIGTERM/Ctrl+C quit like Q so JOGL's hook never kills a live animation thread; under run.sh the debugger froze that exit every time, now 1s clean

### Documentation
- **changelog:** 2.9.0

### Maintenance
- **mirror:** manual accept_rewrite run forces mirrors to match a deliberate history rewrite; normal runs still never force
- **hooks:** tracked pre-push hook runs compile, smoke and (on tags) the release export headless in Docker; install-git-hooks.sh sets core.hooksPath
- scripts/docker.sh export makes the CI Linux release (tar.gz + .deb) locally from HEAD; staging shared via stage-release.sh; Codeberg mirror names disabled Releases

## 2.8.0 - 2026-12-13

_live mode shows the playing track artist and title from Spotify, VLC and browsers via MPRIS; readable window title; pactl calls time-limited_

### Features
- **now-playing:** live mode shows artist/title from the desktop music player (MPRIS via busctl); readable window title with scene name, song and artist

### Fixes
- **audio:** time-limit pactl calls (2s, TimedShell.pde) so a silent sound server cannot hang startup, the source picker or stream start

### Documentation
- **changelog:** 2.8.0
- **readiness:** run.sh freezes on exit/startup are the Processing CLI debugger suspending all threads (gdb-proven); show.sh build is unaffected

## 2.7.0 - 2026-12-12

_clean exit on every quit path (Q, window close, SIGTERM) frees the audio device and ports; Docker toolchain for repeatable headless builds; GitLab/Codeberg code mirrors; CHANGELOG_

### Fixes
- **exit:** move tidy-up from stop() (Processing 4 never calls it on quit) to dispose() plus a shutdown hook, run once on a 3s-deadline thread; also stops the web, WebSocket and flag servers so no copy keeps the audio device or ports
- **docker:** make the image a bind-mounted Processing 4.5.2 toolchain; allowlist .dockerignore keeps media/.git out; smoke exit code comes from the result file's PASS line (run.sh exits 0 on FAIL); watchdog saves a jcmd thread dump on hang

### Documentation
- **changelog:** 2.7.0
- **readiness:** record 2.7.0 clean-exit fix as the likely startup-hang trigger; mid-set stalled-input freeze stays an open venue blocker
- **docker:** document scripts/docker.sh build/compile/smoke, exit codes, .docker-out results and compose profiles so any OS can run the CI smoke test headless
- **changelog:** generate CHANGELOG.md from tags and commits; release steps in CLAUDE.md

### Maintenance
- **audio:** StallReporter writes a thread dump if the device probe passes 8s; smoke runs default to 1% volume when no .devvolume exists, so a fresh worktree never plays at full blast
- **mirror:** take the Codeberg login from the repo owner, not the API
- **mirror:** push code to GitLab/Codeberg from GitHub; fix release mirrors

## 2.6.1 - 2026-12-12

_Windows release build fixed (windows-latest dropped unzip; ci-unzip.sh falls back to 7z/PowerShell). Same app as 2.6.0, now with a Windows download and GitLab/Codeberg mirrors. Docs: stalled-audio freeze recorded as a go-live blocker._

### Fixes
- **release:** extract zips via ci-unzip.sh so the Windows build runs again

### Documentation
- **show:** record stalled-audio freeze as a go-live blocker

## 2.6.0 - 2026-12-12

_underwater reef scenes (NZ, Canada, 3D reef with swim/boat), Kart Race, Coast Globe, Sprite Lab, Shader Tunnel; supervised show mode (show.sh/preflight.sh); 144 Hz vsync; --resolution; FrameMetrics + JFR profiling; reserved-name lint_

### Features
- **display:** vsync to the display refresh, reef renders at 144 Hz
- **perf:** FrameMetrics session recorder, frame_report.py, MV_JFR option
- **reef:** independent beat motion, startup warm-up, fixed 3D world
- **display:** window size set by --resolution=WxH or .resolution, default whole display
- **reef:** per-pixel lit reef, WASD/mouse swim, boat with angler and ravers, spring lure
- **reef:** 3D reef with orbit/snorkel views, shader water, generated seabed, portal tunnels, beat dances
- **reef:** New Zealand and Canada underwater reef scenes (62, 63) with schooling fish, predators, a beat-driven lure, drop reactions and per-species frequency bands
- **sprites:** MathSprites draws fish, shells, jellyfish, starfish, urchins, anemones and kelp from equations; Sprite Lab gallery scene (61) with hideable names
- **coasts:** Coast Globe scene (60) draws two real coastlines on a spinning planet from JSON files; scripts/make_coast.py builds new coasts from Natural Earth data
- **shader:** ShaderCanvas with adaptive resolution and a heavily commented Shader Tunnel scene (59) as the template for fast shader scenes
- **scene:** add Kart Race as scene 58
- **drop:** drop predictor scores bass energy against its own recent average; global DropChoreographer wired in behind the z toggle, off by default
- **show:** supervised live-show mode with show.sh, preflight.sh, frame and scene guards, session resume and a restart watchdog, plus a show-day runbook
- **audio:** idle pulse keeps scenes moving when live input goes silent or no device opens, with a no-signal badge

### Fixes
- **ci:** rename record/to/open identifiers that Processing 4.5.2 rejects
- **perf:** pass JFR flag via JDK_JAVA_OPTIONS so MV_JFR=1 starts
- **smoketest:** launch with the FORK process mechanism so the snap's missing jspawnhelper exec bit cannot stop OpenGL starting
- **audio-source:** panel scrolling reacts to key events instead of polling the held key, so it can no longer run away
- **torus:** calmer Torus Knot beat swell, eased over several frames, with named tuning constants
- **web:** phone LB/RB bumpers now switch scenes; buttons use named constants and press/release edges are derived in one place
- **run:** launch with the FORK process mechanism so the snap's missing jspawnhelper exec bit stops breaking OpenGL, and kill stale sketches on Processing 4.5

### Documentation
- regenerate the scene list for 64 scenes and end .gitignore with a newline
- **math:** LaTeX maths pages for the audio analysis and five scenes, with a generator for a website, per-page PDFs and a combined book

### Maintenance
- **lint:** add check_reserved_names.py, run it in docs-sync-check
- **run:** drop dead --vm-args=-Xmx1g flag
- **dev:** .devpreview saves frames inside the sketch folder, because the snap build's private /tmp hides them from other tools

## 2.5.14 - 2026-07-31

_perf-regression gate (smoke test now fails on scene slowdowns beyond tolerance), doc-sync generators for scene_list.md + README hotkey tables, em-dash sweep extended to scripts_

### Features
- **ci:** perf-regression gate + docs-sync generators, finish em-dash sweep

## 2.5.13 - 2026-07-31

_style pass: removed all em dashes repo-wide (docs, code comments, HUD/console strings) for a cleaner, more professional look_

### Maintenance
- strip em dashes repo-wide for a more professional look

## 2.5.12 - 2026-07-31

_README/docs accuracy pass: fixed stale hotkey table + false roadmap claims, added VJ/casual/venue-admin persona guides_

### Documentation
- fix stale/false README claims, add persona guides (casual, VJ, venue admin)

### Maintenance
- **release:** drop macOS build - Processing 4.5.2 CLI export bug, not ours

## 2.5.11 - 2026-07-31

_venue-hardening pass: streamer/recorder crash guard, GravityStrings/SacredFractals/Mandala perf fixes, working volume control (.devvolume, arrow keys, HUD icon)_

### Features
- **perf,audio:** venue-hardening pass - crash-guard streamer, cut scene frame cost, fix broken volume control
- **scenes:** param spine sweep + spatial audio + skybox BYO + 3 new scenes

## 2.5.10 - 2026-06-02

### Features
- **app:** wire new scenes, .devscene-by-name, stream/queue hotkeys
- **scenes:** Original tunnel-zoom feel + Strange Attractor centering
- **scenes:** add Hyperspace Bloom + Silhouette Painting scenes
- **scenes:** Sim Cube GA arena + headless TT sim lab
- **stream:** venue low-bandwidth profile + adaptive fps
- **web:** turn-based control queue, crowd voting + server endpoints
- **params:** scene parameter spine for controller/keyboard/web
- **audio:** EOF-complete detection, clean teardown, null-safe drop predictor

### Documentation
- venue feedback plan + beginner network/firewall setup guide

### Maintenance
- **gitignore:** exclude tools/ async-profiler install + transient flame.* profile outputs

## 2.5.9 - 2026-05-27

_Hourglass ring trig cache_

### Performance
- **hourglass:** precompute ring cos/sin tables for sizes 24/28/32 - eliminates ~10k trig calls per frame across sand fill / surface / bulb / cylinder loops

## 2.5.8 - 2026-05-27

_Chladni cos cache + profiling doc_

### Performance
- **chladni:** cache cos(u_time + phase*k) per face - ~100k cos/frame down to 24, frametime 17.91->15.89ms (-11%); add profiling methodology doc

## 2.5.7 - 2026-05-27

_profile-driven perf fixes_

### Performance
- strobe snapshot skip when disabled (~3% CPU), Mandala bezier detail 20->10 (halves CPU tessellation per fin) - profile data 2026-05-27

## 2.5.6 - 2026-05-27

_lowpower geometry fix + hotkey-only scenes_

### Fixes
- **lowpower:** disable buffer-resize - scenes use display coords so smaller buffer broke geometry; remove MathWave+Explainer from rotation, hotkey-only via w/v

## 2.5.5 - 2026-05-27

_FrameBudget HUD + profiler helper_

### Features
- **perf:** FrameBudget HUD (F8) + profile.sh async-profiler wrapper - per-phase frametime probe + flame-graph helper

## 2.5.4 - 2026-05-27

_lowpower MSAA tweak_

### Performance
- **buffer:** sceneBuffer MSAA 4x->2x in LOW_POWER_MODE - cut fragment work on integrated GPUs for old laptops

## 2.5.3 - 2026-05-16

### Fixes
- **ci/smoke:** newer handy.jar (OpenGL safe), correct result path, AudioModeTest stub player contract
- **ci/release:** macOS PROCESSING_BIN - portable zip extracts Processing.app flat at $HOME

## 2.5.2 - 2026-05-15

### Fixes
- **scene/theydontknow:** drop setBowing call - missing on bundled handy 2012 jar, CI export blocked

### Maintenance
- **release:** mirror release assets to GitLab + Codeberg, fix tag-prefix gate

## 2.5.1 - 2026-05-15

### Features
- **loopback:** run-with-loopback.sh wrapper, trap EXIT/INT/TERM guarantees restore
- **scene/theydontknow:** sketchy Handy outlines, dancer move cycle, sip anim, more thoughts
- **operator:** surface lockdown state + countdown on dashboard
- **tt:** R/r resets the scoreboard
- **admin:** kick cooldown countdown + master PIN rotation
- **admin:** lockdown auto-release timer (ttlMs)
- **stage/stream:** auto-reconnect on WebRTC/HLS drop, exp backoff (800ms→5s), foreground-tab kick
- **stage/stream:** always-visible UNMUTE + FULLSCREEN buttons, dbl-tap to fullscreen
- **stage/stream:** admin-gated /admin/stream/toggle (cookie auth + localhost bypass), operator dashboard start/stop button, F6 println diagnostic
- **stage/stream:** big stream-URL HUD badge when F6 on, QR + URL on stream.html overlay
- **stage/stream:** LAN streaming via MediaMTX (WebRTC + HLS, audio included), F6 toggle, stream.html with auto-fallback, install-stream.sh
- **stage/code-console:** live Java snippet engine via Janino - hot-reload, error banner, last-good fallback (scene 50)
- **stage/audio:** /operator exposes mode/source/RMS, FILE-fallback on device init fail, audio-probe.sh diagnoses inputs
- **stage/operator:** /operator JSON endpoint + operator.html dashboard (FPS/BPM/scene/recorder/setlist/blacklist/clients, 2Hz poll)
- **stage/shader-console:** live GLSL editor - mtime hot-reload, error banner, last-good fallback
- **stage/text-overlay:** scrolling ticker as 3rd layout (Shift+F3 cycles)
- **stage/watchdog:** log render thread stack to crash_log on stall
- **stage:** Ctrl+Enter showtime macro - fullscreen + strobe-safe in one shot
- **stage/tempo:** metronome pulse dot in HUD when locked
- **stage/guard:** persistent badge listing blacklisted scenes
- **stage/setlist:** drop commented template on first run if missing
- **stage:** ? help overlay listing all stage hotkeys
- **stage:** MIDI bridge (note->scene) + strobe pref persistence
- **stage:** watchdog, strobe-safety, tap-tempo, setlist, text-overlay, mp4 recorder for live shows

### Fixes
- **ci/release:** macOS portable-zip URLs, OS-aware sketchbook libs, drop EOL macOS Intel matrix
- **scene/circuit:** brighter electricity - comet sparks, batteries every 8 cols, letters always lit, drop column dots
- **scene/circuit:** drop blocky letter underlays, thin letter gates 5x→1.8x - letters form from wires
- **loopback:** cache state to ~/.cache survives reboot, verify saved source exists, add status cmd
- **stream:** HLS gates on first frame (8s timeout), falls through to WebRTC if no media
- **smoketest:** write result via userDataPath, pin MV_USER_DATA_DIR in wrapper
- **tt:** R reset also clears 3D out-of-bounds tracking
- **stream:** WebRTC negotiation gates on first ontrack, not just SDP
- **controller:** WS reconnect uses exp backoff (800ms→5s cap)
- **stage/stream:** use libopus (WebRTC compat, AAC was being dropped); detect dead ffmpeg and surface error
- **stage/stream:** MediaMTX path + cwd resolution - fall back to XDG dir when MV_USER_DATA_DIR overrides, run from binary's dir so it finds mediamtx.yml
- **stage:** rename /operator JSON → /operator.json (was hijacking /operator.html); F7 fallback hotkey instead of conflicting ~
- **stage/stream:** correct QR API in stream.html, add ~ as fallback hotkey (GNOME eats F6)
- **stage/operator:** scene-name fallback handles null/empty SCENE_NAMES at boot
- **stage/shader-console:** move status pill top-right + error banner top so song/ticker doesn't cover them

### Performance
- **stage/stream:** smoother playback - 2Mbps CBR, 0.5s GOP, CFR, wallclock PTS, opus lowdelay 20ms frames, aresample async

### Documentation
- **audio:** survey of capture approaches - PIPEWIRE_NODE, remap-source, portal, JNI vs current loopback.sh
- **help:** list F6/F7 stream toggle, scene-local Y/R hotkeys
- strike shipped 2.4.0 backlog items, list still-open
- **stage:** mark #1-6, #8, #9, #11 done; #7/10 deferred

### Maintenance
- **pin:** expose rotateMaster() - used by /admin/pins/rotate-master
- **log:** silence per-second SCENE/FPS heartbeat + controller print spam by default; .devverbose flag re-enables
- **stage/rec:** write ffmpeg stderr next to mp4 for diagnosis

### Other changes
- secure(admin): brute-force lockout on /admin/auth - 5 wrong tokens → 60s per-IP
- secure(api): admin auth required for /featureflags POST and /scene POST; admin-login supports ?next= redirect

## 2.5.0 - 2026-05-05

### Features
- **capture:** synthetic demo input driver + preview gif pipeline (capture.sh)
- **scenes/tabletennis:** ITTF-compliant serve toss behind end line
- **config:** HEADACHE_FREE_MODE - calm wash, suppress glitch/VHS/chromAb, scene calmFactor
- **scenes/games:** TableTennis3D updates
- **audio:** live device input scaffolding (deferred - no mixer yet)
- **scenes:** TheyDontKnowScene meme scene (#49)
- **postfx:** pluggable post-processing stack
- **controller:** chord detection + just-released edges

### Fixes
- **phone-admin:** role dropdown flicker, dangling stick poll on auth loss, lockdown HUD pill

### Documentation
- **readme:** per-scene preview gif grid + capture pipeline notes
- **roadmap:** phone controller + admin follow-ups (post-2.4.0)

### Maintenance
- **gitignore:** ignore JVM crash dumps + hs_err logs
- **scenes:** use audio.bufferSize() / audio.left() helpers
- **gitignore:** untrack runtime byproducts (crash_log, scores)
- **release:** use GITHUB_REF_TYPE to detect tag, not v-prefix equality

### Other changes
- wire(main): postfx + chord routing + scene 49 + audio device select

## 2.4.2 - 2026-04-29

_packaging pipeline (.deb + Docker + UserPaths refactor)_

### Features
- **packaging:** jpackage→.deb pipeline + Docker smoketest harness + UserPaths refactor

### Maintenance
- **smoke:** compile gsettings schemas to fix CI

## 2.4.1 - 2026-04-29

_fix CI smoke test_

### Maintenance
- **smoke:** compile gsettings schemas to fix CI

### Other changes
- Update processing-java link in README

## 2.4.0 - 2026-04-27

_phone control + admin hardening_

### Other changes
- ui: responsive phone controller, admin login + lockdown + dropdown fix
- server: port walk, lockdown, kick cooldown, cookie auth, persistent admin token
- scenes: organise tt+maze under games/, fix scoring (must land opp side), dynamic serve

## 2.3.0 - 2026-04-26

_Sacred Fractals scene + reusable FractalRenderer library_

### Features
- **fractals:** SacredFractalsScene + reusable FractalRenderer library (10 renderers + Flower-of-Life halo); ignore .claude/ + media/inspiration/
- **keyboard:** '<' / '>' cycle prev/next scene (mirrors controller LB/RB); PageUp/PageDown also bound but may be intercepted by some WMs
- **table-tennis:** legal toss-up serve, 2.5s post-point pause, net collision fix, MSAA on all P3D buffers
- **auto-switch:** beat-synced auto scene switcher on major drops

### Maintenance
- add gsettings-desktop-schemas + GSETTINGS_BACKEND=memory (Processing crashed on missing gnome.system.proxy schema)
- fix pulseaudio start - drop conflicting --daemonize=false/& flags, poll until daemon accepts connections
- apt cache + tighter QUICK smoke loop (1+2+2 frames/scene) - targeting sub-60s CI
- SMOKETEST_QUICK env trims smoke test ~10x (1+4+5 frames/scene vs 5+32+60); local pre-push still runs full
- standard 44.1kHz PCM smoke wav + pulseaudio null sink (Minim throws without audio device)
- bundle silent test wav for smoke mode - JOptionPane dialog was blocking headless CI when ~/Music empty
- only use snap path when processing snap is actually installed (CI runner has snap but no processing)
- bundle Processing libs in repo (upstream URLs all 404'd) - adds Minim/GameControlPlus/peasycam/dashedlines + license attributions
- split combined local declarations in dl() - bash strict-mode unbound var error on GH runner
- fix Processing 4.5.2 launcher path - portable zip extracts to ~/Processing/, binary is Processing/bin/Processing
- fix Processing 4.5.2 download - switch to portable .zip (.tgz no longer published)

## v2.2.2 - 2026-04-26

### Documentation
- add CI build badge + future apt-install roadmap

### Maintenance
- standard 44.1kHz PCM smoke wav + pulseaudio null sink (Minim throws without audio device)
- bundle silent test wav for smoke mode - JOptionPane dialog was blocking headless CI when ~/Music empty
- only use snap path when processing snap is actually installed (CI runner has snap but no processing)
- bundle Processing libs in repo (upstream URLs all 404'd) - adds Minim/GameControlPlus/peasycam/dashedlines + license attributions
- split combined local declarations in dl() - bash strict-mode unbound var error on GH runner
- fix Processing 4.5.2 launcher path - portable zip extracts to ~/Processing/, binary is Processing/bin/Processing
- fix Processing 4.5.2 download - switch to portable .zip (.tgz no longer published)

## v2.2.1 - 2026-04-25

### Features
- feature-flag server + web controller + scene picker

## 2.2.0 - 2026-04-23

_3D Kaleidoscope and Lissajous Improvements_

### Features
- rewrite kaleidoscope scene with raymarching and enhance lissajous knots

## v2.2.0 - 2026-04-22

_stage-ready: reversed tunnel, dynamic prism orbit, gravity strings expansion (sacred shapes, wells, ripples, magnetic, tethered, skybox)_

### Features
- **gravity-strings:** sacred-geometry shapes, orbiting wells, ripples, magnetic mode, tethered solids, skybox
- **scenes:** reverse tunnel zoom direction + make prism orbit dynamic on beat/controller
- DisplayManager - F11 fills current display, Ctrl+1..9 moves window to display N, cursor hidden when fullscreen, persists choice in .display so projector setup survives restart
- wire KillSwitch - Esc toggles fade-to-black, Back+Start chord on controller, Q now sole quit key, fade composites last over all overlays for stage emergencies
- SceneGuard catches per-scene crashes, blacklists after 3 failures, plus KillSwitch scaffold and Chladni/StrangeAttractor scenes for v1.0.0 stage readiness

### Fixes
- **cats-cradle:** disable glow shader and default trails to off

### Maintenance
- untrack runtime logs and maven test artifacts; gitignore them so future runs don't dirty the tree
- processing CLI snap/native fallback in shell scripts so non-snap installs work, plus production-readiness doc enumerating live-show gaps for v1.0.0
- ignore .codex tooling marker

### Other changes
- polish: cosmic lattice mandala+layers+shockwave rebuild, maze puzzle improvements, tunnel drop-twist on bass-buildup beats, original tunnel spans full width to fix widescreen black bars
- feature: fix skybox path symlink and add missing block rendering constants

## 2.1.0 - 2026-04-15

_Alex Grey scenes, sacred geometry, beat-sync crossfades, new geometry scenes_

### Features
- beat-sync crossfades, tunnel twist, table tennis 2-bounce, recursive flower, matrix HUD sweep
- add Alex Grey-inspired scenes and new geometry scenes
- MathWaveScene, SceneIds constants, README overhaul, OBS capture script

### Maintenance
- ignore all media/skyboxes/ pending copyright review

### Other changes
- Add DotMandala, MerkabaStar, PentagonalVortex

## 2.0.0 - 2026-04-12

_HourglassScene, Skybox system, DropPredictor, navigation overhaul_

### Features
- HourglassScene with skybox, sand physics, adaptive beat flip, and EXR conversion pipeline
- implemented block graffiti underlays for improved circuit legibility
- added Force ON debug hotkey to circuit maze
- circuit maze now spells CK in golden neon
- electric pulses for circuit maze and fixed wall detection in maze puzzle
- overhaul maze puzzle camera/movement and global scene stabilizer
- trippy audio-reactivity for maze and hi-dpi shader fix
- matrix scene switcher, dual-stick maze puzzle, and interactive knots

### Maintenance
- organized source structure and refined maze mechanics

## v1.9.0 - 2026-04-11

### Features
- Decouple physical rendering & optimize visual architectures

## 1.9 - 2026-04-09

_controller guide + hot-plug recovery_

### Features
- **controller:** robust hot-plug recovery with JInput singleton reset
- **controller-guide:** add curved pointers, back button indicators (LT/RT), always available on all scenes
- **processing:** add dynamic visual controller guide with shape-based rendering

### Fixes
- **controller-guide:** avoid float comparison in distributeLabels, improve label positioning logic
- **controller-guide:** add noFill() to prevent bezier curves from filling

### Maintenance
- **controller-guide:** switch to pointer-line annotation style with centered controller
- **processing:** simplify heart scene naming
- **processing:** improve PDE readability with descriptive camelCase input naming
- **processing:** add PDE coding standards and style audit script

### Other changes
- hotfix(style): add standards tooling and readability refactor baseline

## 1.8 - 2026-04-06

### Features
- TT3D psychedelic shaders, player control, physics fixes
- **web:** Firefox system audio support + device picker
- **web:** add mic & system audio source selection
- add web visualizer (Scene 1 + Lobster scene)

### Fixes
- **web:** restore Mandala baseline + harden scene switching
- **web:** restore Mandala baseline + harden scene switching
- **web:** wire lobster keyboard+gamepad controls, fix fin visibility on dark bg, fix diamond delta scale
- **web:** remove duplicate song name render from scene canvas
- **web:** dark background for better contrast, fix nav bar layout
- **web:** clear frame buffer each draw cycle, fix nav bar bug

### Maintenance
- **web:** rename scenes to descriptive names

## 1.7 - 2026-04-06

### Features
- add VoidBloomScene (scene 26) - cosmic nebula bloom with audio-reactive petals, particles, and star field

### Fixes
- tone down beat flash, ripple ring, orbital rings and core glow intensity

## 1.6 - 2026-04-05

### Features
- TableTennis3DScene (scene 25) + TableTennisScene QoL fixes

## v1.0.0 - 2026-04-04

### Features
- demo prep - song picker, auto-advance, stick fix, table tennis rules
- implement modular IScene registry and fix OriginalScene regressions
- add new scenes + refactor legacy scenes into OOP classes

### Fixes
- controller/keyboard input bugs + pre-push cleanup

## 1.5 - 2026-03-29

_GravityStrings, NeuralWeave, ShoalLumina; oscilloscope vignette; radial FFT polish; normalisedAvg; LT/RT triggers_

### Features
- **main:** wire up scenes 13-15, scene-specific key routing, B/G exclusions for NeuralWeave
- **scenes:** add GravityStrings (13), NeuralWeave (14), ShoalLumina (15)
- **scenes:** oscilloscope vignette+cycle, radial FFT glow/spin polish, minor aurora/spirograph tweaks
- **audio/controller:** add normalisedAvg(), LT/RT triggers, remove debug logging

## 1.4 - 2026-03-26

### Features
- **scene:** polish aurora with adaptive gain, palettes, and beat split

### Other changes
- Fix drawCodeOverlay box width: compute dynamically from text content
- Restyle drawCodeOverlay to match right HUD: left-anchored dark terminal panel
- Add Aurora Ribbons, Radial FFT, and Spirograph scenes (states 10-12)

## 1.3 - 2026-03-25

_Worm scenes, full controller support, performance optimizations_

### Other changes
- Add Worm Colony + FFT Worm scenes, controller support for all scenes, perf optimizations
- Resolve merge: add PrismCodex (state 7) alongside TableTennis (state 6)

## 1.2 - 2026-03-22

### Other changes
- Add Prism Orbit visualizer scene

## 1.1 - 2026-03-22

### Other changes
- Fix size() in settings(), scene crossfades, watch.sh hot reload
- Add unit tests and compile smoke test
- Add 5 new scenes, fullscreen refactor, song navigation, bug fixes
- Refactor global variables into an OOP approach
- Updated to run on Debian 13. Looking to add full Processing 4 support soon
- Added reference photo for Xbox 1 controller
- Add joystick configuration backups for 360 controller
- Add joystick_windows for Windows Xbox 360 support
- Add BezierHeart class
- Removed todo that is now done.
- WIP Bezier heart
- Add ability to pick new song with 'o' to reset, while it's running
- Update vscode tasks for build task for Linux + Windows
- Added ability to control background with 'dpad' on controller
- Reset plasma seed everytime that background loads
- Add ability to adjust volume with UP/DOWN arrows on keyboar
- Add example file to launch Visualizer from Windows command line
- Add ability to launch from Visual Studio Code
- Updated visualizer: dynamic backgrounds, zoom, triggers
- Add keybindings to seek forward/back in song using keyCode
- Added ability to draw inner diamonds and more controller inputs!
- Update Xbox 360 mapping with more controls

## v0.1.1 - 2021-01-17

### Other changes
- Add 64 bit Windows .exe of Music Visualizer
- Add 32 bit Windows .exe release of Music Visualizer
- Mild refactoring of globals + song name functions
- Update Music Visualizer preview, controller layout schmee
- Update sound preview to be hosted out of Vimeo
- Refactor global state inits to be in initialze func
- Add Xbox 360 controller scheme to README
- Updated 'x' on controller to change re-draw
- Update titlebar to have shortcuts for toggles
- Updated Viz bezier fins to look better on larger screens
- Enforce a framerate higher than most monitors >144hz
- Update song title on viz to respect Unix + Windows file paths
- Add ability to toggle visibility of elements
- Refactor and tidy diamond modifying code
- Add ability to adjust diamonds width with right stick
- Reverted exit handler back to default and removed excess logging
- Update README with visualizer app launch instructions
- Updated README to move helper scripts into new file
- Add 64 bit Linux runtime of visualizer from build
- Update README.md
- Updated README with preview + controller overlay

## v0.1.0 - 2020-12-27

### Other changes
- Updated README to point to GitHub repo
- Updated vis to be 'snap-able' by OS, increase canvas size
- Add example video of visualizer + controller input
- Show FPS on screen
- Updated input handler to be ok with no-controller
- Refactor and tidy up commented out code
- Added ability to record screenshots from visualizer
- Added pause, song title, logging
- Updated README with dependency list
- Added Xbox 360 controller support:
- Add Xbox 360 controller support for Visualizer
- Updated video preview with sound
- Added HandDrawn styles and Epilepsy toggle
- Make Bezier Y-Offset adjustable using 'y'/'Y'
- Updated Readme with instructions for mp4/gif
- Updated Readme with section of creating .gifs #5
- Update Music Visualizer previews
- Set frame-rate to 75, changed to P3D (performance)
- Fixed diamond center only going outwards (#2)
- Added run.sh to run viz without the IDE
- Added Vim + Processing section to README
- Added option to make it look hand drawn (h)
- Added local copy of Handy
- GPL-3.0
- Playing with pencil like fill for Bezier Curves
- Remove unneeded files from repo
- Use smaller .gif preview size
- Add animated .gif to README. Remove build files
- Added Linux32 runtime (warning comes with Java)
- Tidy directory. Remove song. Users provide their own
- Removed Processing playground/sandpit tests from repo
- Added fins changing direction on beat:
- Added music file selection before viz starts
- Added WIP for diamonds moving in/out from center
- Music now split into frequency/DB
- Added different fin rotation dir (clockwise)
- Simplified output visuals
- Added demo music. Please buy song from Pitch Black.
- Changed animated preview from .webm to .gif
- Added animated .webm to README
- Added new output preview
- ttaM got the fins working!
- Updated output preview. 1 fin showing!
- 1 RED FIN SHOWING
- Updated README with pictures of emblems
- Rename picture to be .png not .pde ... :)
- Added current output of the halo_3_emblem.pde
- Added 2D WIP of H3 emblem
- Adding processing learning stages
- first commit
