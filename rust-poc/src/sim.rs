//! The frame loop from Music_Visualizer_CK.pde drawFrame(): a fixed 60 Hz
//! logic tick (audio analysis, controller, scene reactions, beat-timed scene
//! switches) and a draw on every display frame, then the crossfade and
//! overlays. Shared by the window and the headless renderer.

use crate::analysis::Analysis;
use crate::audio_io::{FilePlayer, LiveInput, OfflinePlayer, Source, song_title};
use crate::autopilot::AutoPilot;
use crate::clock::{FrameClock, LOGIC_TICK_MS};
use crate::gfx::{Painter, Rgba};
use crate::hud::code_overlay;
use crate::input::{Controller, Pad};
use crate::rng::Rng;
use crate::scenes::{self, Frame, Scene};
use anyhow::Result;
use std::path::PathBuf;

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    Window,
    Headless,
}

pub struct Options {
    pub songs: Vec<PathBuf>,
    pub live: bool,
    pub device: Option<String>,
    pub mode: Mode,
    pub seed: Option<u64>,
    /// Start on this scene (class name), not the first in the rotation.
    pub scene: Option<String>,
}

/// Keys the app handles: a typed character or a named key.
#[derive(Clone, Copy, Debug)]
pub enum Key {
    Char(char),
    Escape,
    Left,
    Right,
    Up,
    Down,
}

pub struct Sim {
    scenes: Vec<Box<dyn Scene>>,
    current: usize,
    /// Indexes into `scenes` in rotation order.
    rotation: Vec<usize>,
    /// switchScene(): the switch waits for the next beat, up to MAX_BEAT_WAIT ticks.
    pending: Option<usize>,
    pending_ticks: u32,
    /// Seconds into the crossfade from the outgoing scene, when one runs.
    crossfade: Option<f32>,
    analysis: Analysis,
    source: Source,
    controller: Option<Controller>,
    clock: FrameClock,
    accumulator: f64,
    last_frame: Option<f64>,
    songs: Vec<PathBuf>,
    song_index: usize,
    song_playing: bool,
    song_name: String,
    song_path: String,
    show_code: bool,
    using_controller: bool,
    logical_frame_count: i32,
    rng: Rng,
    autopilot: AutoPilot,
    opts_device: Option<String>,
    mode: Mode,
    kill_active: bool,
    kill_alpha: f32,
    pub quit: bool,
    pub ticks: u64,
    pub beats: u64,
}

/// Music_Visualizer_CK.pde: CROSSFADE_SECONDS and MAX_BEAT_WAIT.
const CROSSFADE_SECONDS: f32 = 0.75;
const MAX_BEAT_WAIT: u32 = 60;

impl Sim {
    pub fn new(opts: Options, width: u32, height: u32) -> Result<Sim> {
        let mut rng = match opts.seed {
            Some(s) => Rng::new(s),
            None => Rng::from_time(),
        };
        let mut songs = opts.songs.clone();
        let mut song_index = 0;
        if !songs.is_empty() && opts.mode == Mode::Window && songs.len() > 1 {
            song_index = rng.below(songs.len());
        }
        let source = if opts.live {
            Source::Live(LiveInput::open(opts.device.as_deref())?)
        } else {
            if songs.is_empty() {
                songs = crate::library::find_songs();
                if songs.is_empty() {
                    anyhow::bail!(
                        "no song given and none found in ~/Music; pass a file or folder, or use --live"
                    );
                }
                song_index = rng.below(songs.len());
            }
            open_song(&songs[song_index], opts.mode, opts.device.as_deref())?
        };
        let analysis = Analysis::new(source.sample_rate(), source.block_size(), source.is_live());
        let scenes = scenes::registry(&mut rng, width as f32, height as f32);
        let mut autopilot = AutoPilot::new(&mut rng);
        // Like Java's speed test mode: headless runs are measurements, so
        // no knob drifts on its own.
        autopilot.enabled = opts.mode == Mode::Window;
        let rotation: Vec<usize> = (0..scenes.len())
            .filter(|&i| scenes[i].in_rotation())
            .collect();
        let mut current = 0;
        if let Some(name) = &opts.scene {
            match scenes.iter().position(|s| scene_matches(s.name(), name)) {
                Some(i) => current = i,
                None => {
                    let names: Vec<&str> = scenes.iter().map(|s| s.name()).collect();
                    anyhow::bail!(
                        "no scene called {name}; ported so far: {}",
                        names.join(", ")
                    );
                }
            }
        }
        let controller = if opts.mode == Mode::Window {
            Some(Controller::new())
        } else {
            None
        };
        let mut sim = Sim {
            scenes,
            current,
            rotation,
            pending: None,
            pending_ticks: 0,
            crossfade: None,
            analysis,
            source,
            controller,
            clock: FrameClock::new(),
            accumulator: 0.0,
            last_frame: None,
            songs,
            song_index,
            song_playing: true,
            song_name: String::new(),
            song_path: String::new(),
            show_code: false,
            using_controller: false,
            logical_frame_count: 0,
            rng,
            autopilot,
            opts_device: opts.device,
            mode: opts.mode,
            kill_active: false,
            kill_alpha: 0.0,
            quit: false,
            ticks: 0,
            beats: 0,
        };
        sim.set_song_text(opts.live);
        sim.scenes[current].on_enter();
        println!("[Scene] {}", sim.scenes[current].name());
        Ok(sim)
    }

    pub fn analysis(&self) -> &Analysis {
        &self.analysis
    }

    pub fn scene(&self) -> &dyn Scene {
        self.scenes[self.current].as_ref()
    }

    fn set_song_text(&mut self, live: bool) {
        self.song_path = self.source.path();
        self.song_name = if live {
            "Live input".to_string()
        } else {
            song_title(&PathBuf::from(self.source.path()))
        };
    }

    fn load_song(&mut self, index: usize) {
        if self.songs.is_empty() {
            return;
        }
        self.song_index = index % self.songs.len();
        let path = self.songs[self.song_index].clone();
        match open_song(&path, self.mode, self.opts_device.as_deref()) {
            Ok(s) => {
                // The old stream stops when it is dropped here.
                self.source = s;
                self.analysis =
                    Analysis::new(self.source.sample_rate(), self.source.block_size(), false);
                self.set_song_text(false);
                if !self.song_playing {
                    self.song_playing = true;
                }
                println!("[Song] {}", path.display());
            }
            Err(e) => eprintln!("[Song] cannot play {}: {e:#}", path.display()),
        }
    }

    fn next_song(&mut self) {
        self.load_song(self.song_index + 1);
    }
    fn shuffle_song(&mut self) {
        let n = self.songs.len();
        if n > 1 {
            let mut i = self.rng.below(n);
            if i == self.song_index {
                i = (i + 1) % n;
            }
            self.load_song(i);
        } else {
            self.load_song(self.song_index);
        }
    }

    // ── scene switching ────────────────────────────────────────────────────

    fn rotation_step(&self, dir: isize) -> usize {
        let n = self.rotation.len() as isize;
        if n == 0 {
            return self.current;
        }
        let at = self
            .rotation
            .iter()
            .position(|&i| i == self.current)
            .map(|p| p as isize)
            .unwrap_or(if dir > 0 { -1 } else { 0 });
        self.rotation[(at + dir).rem_euclid(n) as usize]
    }

    /// switchScene(): queue a switch for the next beat.
    fn switch_scene(&mut self, index: usize) {
        if index >= self.scenes.len() || index == self.current {
            return;
        }
        self.pending = Some(index);
        self.pending_ticks = 0;
    }

    /// commitPendingScene() + applySceneChange(): crossfade from the old
    /// scene, onExit()/onEnter(), and a clean black scene picture.
    fn commit_switch(&mut self, index: usize, pg: &mut Painter) {
        self.pending = None;
        self.pending_ticks = 0;
        pg.capture_snapshot();
        self.crossfade = Some(0.0);
        self.scenes[self.current].on_exit();
        self.current = index;
        self.scenes[index].on_enter();
        pg.background(Rgba::gray(0.0));
        println!("[Scene] {}", self.scenes[index].name());
    }

    /// keyPressed(): app keys, then the scene, then the global shortcuts.
    pub fn key(&mut self, k: Key, width: f32) {
        // Any keystroke means a person is at the desk.
        self.autopilot.note_activity(self.logical_frame_count);
        let as_char = match k {
            Key::Char(c) => Some(c),
            Key::Escape => Some('\u{1b}'),
            _ => None,
        };
        if let Some(c) = as_char {
            if self.scenes[self.current].compose_key(c) {
                return;
            }
        }
        match k {
            Key::Escape => {
                self.kill_active = !self.kill_active;
                return;
            }
            Key::Left => {
                self.source.skip_ms(-10_000.0);
                return;
            }
            Key::Right => {
                self.source.skip_ms(10_000.0);
                return;
            }
            Key::Up => {
                self.source.nudge_volume(5.0);
                return;
            }
            Key::Down => {
                self.source.nudge_volume(-5.0);
                return;
            }
            Key::Char(c) => {
                match c {
                    '`' => self.show_code = !self.show_code,
                    ':' => {
                        self.autopilot.toggle(self.logical_frame_count);
                        println!(
                            "PILOT: {}",
                            if self.autopilot.enabled {
                                "ON (drifts after 30s idle)"
                            } else {
                                "OFF"
                            }
                        );
                        return;
                    }
                    'q' | 'Q' => {
                        self.quit = true;
                        return;
                    }
                    _ => {}
                }
                let scene = &mut self.scenes[self.current];
                scene.handle_key(c, width);
                if scene.claims_key(c) {
                    return;
                }
                match c {
                    's' | 'S' => {
                        self.song_playing = !self.song_playing;
                        self.source.toggle_pause();
                    }
                    'n' => self.next_song(),
                    'N' => self.shuffle_song(),
                    // 1-9 -> the first nine scenes, 0 -> the tenth
                    '0'..='9' => {
                        let pos = if c == '0' {
                            9
                        } else {
                            c as usize - '1' as usize
                        };
                        if let Some(&i) = self.rotation.get(pos) {
                            self.switch_scene(i);
                        }
                    }
                    '<' => self.switch_scene(self.rotation_step(-1)),
                    '>' => self.switch_scene(self.rotation_step(1)),
                    _ => {}
                }
            }
        }
    }

    /// mousePressed() passes a click on as Space; mouseClicked() toggles
    /// config.ANIMATED (only the Original scene reads it).
    pub fn click(&mut self, width: f32) {
        self.autopilot.note_activity(self.logical_frame_count);
        let scene = &mut self.scenes[self.current];
        scene.handle_key(' ', width);
        scene.mouse_clicked();
    }

    fn global_controller(&mut self, pad: &Pad) {
        // Back + Start = kill switch.
        if (pad.back.pressed && pad.start.held) || (pad.start.pressed && pad.back.held) {
            self.kill_active = !self.kill_active;
        }
        // LB / RB step through the scenes on release, unless held as a
        // modifier for another button.
        if !(pad.lb.held && pad.rb.held) {
            if pad.lb.released && !pad.lb.chorded {
                self.switch_scene(self.rotation_step(-1));
            }
            if pad.rb.released && !pad.rb.chorded {
                self.switch_scene(self.rotation_step(1));
            }
        }
    }

    /// One display frame. `now` = seconds on a steady clock (real or pretend).
    pub fn frame(&mut self, now: f64, pg: &mut Painter) {
        if let Source::Offline(p) = &mut self.source {
            p.set_time(now);
        }

        let dt_ms = match self.last_frame {
            None => 0.0,
            Some(prev) => {
                let ms = (now - prev) * 1000.0;
                if ms > 100.0 {
                    LOGIC_TICK_MS
                } else {
                    ms.min(2.0 * LOGIC_TICK_MS)
                }
            }
        };
        self.last_frame = Some(now);
        self.accumulator += dt_ms;
        if self.ticks == 0 && self.accumulator < LOGIC_TICK_MS {
            self.accumulator = LOGIC_TICK_MS;
        }

        let (w, h) = (pg.width(), pg.height());
        while self.accumulator >= LOGIC_TICK_MS {
            self.accumulator -= LOGIC_TICK_MS;
            self.logical_frame_count += 1;
            self.ticks += 1;

            // Auto-advance to the next song at the end (file mode only).
            if self.mode == Mode::Window
                && self.song_playing
                && !self.source.is_live()
                && self.source.finished()
            {
                if self.songs.len() == 1 {
                    self.load_song(self.song_index);
                } else {
                    self.shuffle_song();
                }
            }

            let block = self.source.block();
            self.analysis.tick(block, now);
            if self.analysis.is_beat {
                self.beats += 1;
            }

            if let Some(c) = self.controller.as_mut() {
                c.read(w, h);
                let pad = c.pad.clone();
                self.using_controller = pad.connected;
                if pad.connected {
                    self.scenes[self.current].apply_controller(&pad, w, h);
                    self.global_controller(&pad);
                }
            }

            if !self.analysis.live_quiet() {
                let pad = self.controller.as_ref().map(|c| c.pad.clone());
                let knobs = self.scenes[self.current].knobs();
                self.autopilot.tick(
                    pad.as_ref(),
                    self.logical_frame_count,
                    self.current,
                    knobs,
                    self.analysis.master,
                    self.analysis.is_beat,
                );
            }

            // A queued switch lands on the beat, or after a second without one.
            if let Some(next) = self.pending {
                self.pending_ticks += 1;
                if self.analysis.is_beat || self.pending_ticks >= MAX_BEAT_WAIT {
                    self.commit_switch(next, pg);
                }
            }
        }

        self.clock.begin_scene_frame(self.logical_frame_count, now);
        let ui = (w.min(h) / 1080.0).max(1.0);
        let frame = Frame {
            audio: &self.analysis,
            clock: &self.clock,
            millis: (now * 1000.0) as u64,
            ui_scale: ui,
            position: self.source.position_ms(),
            show_hud: true,
            song_name: &self.song_name,
            song_path: &self.song_path,
            logical_frame_count: self.logical_frame_count,
            using_controller: self.using_controller,
            headless: self.mode == Mode::Headless,
            autopilot_last_activity: self
                .autopilot
                .enabled
                .then_some(self.autopilot.last_activity),
        };
        self.scenes[self.current].draw(pg, &frame);

        // Everything from here goes on top of the scene, not into it.
        pg.begin_output();

        // Crossfade: the outgoing picture fades out over the new scene in
        // CROSSFADE_SECONDS, or ends on a beat once past halfway.
        if let Some(t) = self.crossfade.as_mut() {
            *t += self.clock.frame_seconds;
            let p = *t / CROSSFADE_SECONDS;
            if p >= 1.0 || (p > 0.5 && self.analysis.is_beat && self.clock.new_tick()) {
                self.crossfade = None;
            } else {
                pg.draw_snapshot(1.0 - p);
            }
        }

        if self.show_code {
            let lines = self.scenes[self.current].code_lines();
            code_overlay(pg, &lines, ui);
        }

        // Kill switch: time-based fade to black over 0.3 s.
        let rate = self.clock.frame_seconds.min(0.1) / 0.3;
        let target = if self.kill_active { 1.0 } else { 0.0 };
        if self.kill_alpha < target {
            self.kill_alpha = (self.kill_alpha + rate).min(1.0);
        }
        if self.kill_alpha > target {
            self.kill_alpha = (self.kill_alpha - rate).max(0.0);
        }
        if self.kill_alpha > 0.0 {
            pg.push_style();
            pg.no_stroke();
            pg.fill(Rgba::rgba(0.0, 0.0, 0.0, self.kill_alpha * 255.0));
            pg.rect(0.0, 0.0, w, h);
            pg.pop_style();
        }
    }
}

/// `--scene` takes the class name, with or without "Scene", any case.
fn scene_matches(name: &str, wanted: &str) -> bool {
    let norm = |s: &str| {
        s.to_lowercase()
            .trim_end_matches("scene")
            .replace(['-', '_'], "")
    };
    norm(name) == norm(wanted)
}

/// The song name that plays the built-in test signal (headless only).
pub const TEST_SIGNAL: &str = "test-signal";

fn open_song(path: &std::path::Path, mode: Mode, device: Option<&str>) -> Result<Source> {
    if mode == Mode::Headless && path.as_os_str() == TEST_SIGNAL {
        return Ok(Source::Offline(OfflinePlayer::test_signal(60.0)));
    }
    Ok(match mode {
        Mode::Window => Source::File(FilePlayer::open(path, device)?),
        Mode::Headless => Source::Offline(OfflinePlayer::open(path)?),
    })
}
