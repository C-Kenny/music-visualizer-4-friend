//! The frame loop from Music_Visualizer_CK.pde drawFrame(), cut down to one
//! scene: a fixed 60 Hz logic tick (audio analysis, controller, scene
//! reactions) and a draw on every display frame. Shared by the window and
//! the headless renderer.

use crate::analysis::Analysis;
use crate::audio_io::{FilePlayer, LiveInput, OfflinePlayer, Source, song_title};
use crate::canvas::{Canvas, Rgba};
use crate::clock::{FrameClock, LOGIC_TICK_MS};
use crate::config::HANDY_RENDERERS_COUNT;
use crate::input::{Controller, Pad};
use crate::rng::Rng;
use crate::scene::{Frame, OriginalScene, code_overlay};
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
    pub canvas: Canvas,
    pub scene: OriginalScene,
    analysis: Analysis,
    source: Source,
    controller: Option<Controller>,
    clock: FrameClock,
    accumulator: f64,
    last_frame: Option<f64>,
    songs: Vec<PathBuf>,
    song_index: usize,
    song_playing: bool,
    rng: Rng,
    opts_device: Option<String>,
    mode: Mode,
    kill_active: bool,
    kill_alpha: f32,
    pub quit: bool,
    pub ticks: u64,
    pub beats: u64,
}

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
        let scene_rng = Rng::new(rng.next_u64());
        let mut scene = OriginalScene::new(scene_rng, width as f32, height as f32);
        set_song_text(&mut scene, &source, opts.live);
        let controller = if opts.mode == Mode::Window {
            Some(Controller::new())
        } else {
            None
        };
        Ok(Sim {
            canvas: Canvas::new(width, height),
            scene,
            analysis,
            source,
            controller,
            clock: FrameClock::new(),
            accumulator: 0.0,
            last_frame: None,
            songs,
            song_index,
            song_playing: true,
            rng,
            opts_device: opts.device,
            mode: opts.mode,
            kill_active: false,
            kill_alpha: 0.0,
            quit: false,
            ticks: 0,
            beats: 0,
        })
    }

    pub fn analysis(&self) -> &Analysis {
        &self.analysis
    }

    fn ui_scale(&self) -> f32 {
        (self.canvas.width().min(self.canvas.height()) / 1080.0).max(1.0)
    }

    pub fn resize(&mut self, w: u32, h: u32) {
        self.canvas.resize(w, h);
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
                set_song_text(&mut self.scene, &self.source, false);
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

    /// keyPressed(): the scene first, then the global shortcuts it uses.
    pub fn key(&mut self, k: Key) {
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
                let w = self.canvas.width();
                self.scene.handle_key(c, w);
                let cfg = &mut self.scene.cfg;
                match c {
                    'h' => {
                        cfg.handy_renderer_position =
                            (cfg.handy_renderer_position + 1) % HANDY_RENDERERS_COUNT
                    }
                    'H' => cfg.appear_hand_drawn = !cfg.appear_hand_drawn,
                    's' | 'S' => {
                        self.song_playing = !self.song_playing;
                        self.source.toggle_pause();
                    }
                    'n' => self.next_song(),
                    'N' => self.shuffle_song(),
                    '`' => cfg.show_code = !cfg.show_code,
                    'q' | 'Q' => self.quit = true,
                    't' | 'T' => {
                        cfg.draw_tunnel = !cfg.draw_tunnel;
                        if cfg.draw_tunnel {
                            cfg.only_background("tunnel");
                        }
                    }
                    'p' => {
                        cfg.draw_plasma = !cfg.draw_plasma;
                        if cfg.draw_plasma {
                            cfg.only_background("plasma");
                        }
                    }
                    'P' => {
                        cfg.draw_polar_plasma = !cfg.draw_polar_plasma;
                        if cfg.draw_polar_plasma {
                            cfg.only_background("polar_plasma");
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    /// mouseClicked(): pauses / resumes the scene's animation.
    pub fn click(&mut self) {
        self.scene.cfg.animated = !self.scene.cfg.animated;
    }

    fn global_controller(&mut self, pad: &Pad) {
        // Back + Start = kill switch.
        if (pad.back.pressed && pad.start.held) || (pad.start.pressed && pad.back.held) {
            self.kill_active = !self.kill_active;
        }
        // D-pad backgrounds fire on release (the scene also cycles its own
        // background mode on press, as in Java: both happen).
        let cfg = &mut self.scene.cfg;
        if pad.dpad_up.released {
            cfg.draw_tunnel = !cfg.draw_tunnel;
            if cfg.draw_tunnel {
                cfg.only_background("tunnel");
            }
        }
        if pad.dpad_left.released {
            cfg.draw_plasma = !cfg.draw_plasma;
            if cfg.draw_plasma {
                cfg.only_background("plasma");
            }
        }
        if pad.dpad_right.released {
            cfg.draw_polar_plasma = !cfg.draw_polar_plasma;
            if cfg.draw_polar_plasma {
                cfg.only_background("polar_plasma");
            }
        }
        if pad.dpad_down.released {
            cfg.draw_tunnel = false;
            cfg.draw_plasma = false;
            cfg.draw_polar_plasma = false;
        }
        if pad.lb.released || pad.rb.released {
            println!("[Scenes] only the Original scene is ported so far; LB/RB do nothing yet");
        }
    }

    /// One display frame. `now` = seconds on a steady clock (real or pretend).
    pub fn frame(&mut self, now: f64) {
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

        let (w, h) = (self.canvas.width(), self.canvas.height());
        while self.accumulator >= LOGIC_TICK_MS {
            self.accumulator -= LOGIC_TICK_MS;
            self.scene.cfg.logical_frame_count += 1;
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
                self.scene.cfg.using_controller = pad.connected;
                if pad.connected {
                    self.scene.apply_controller(&pad, w, h);
                    self.global_controller(&pad);
                }
            }
        }

        self.clock
            .begin_scene_frame(self.scene.cfg.logical_frame_count, now);
        self.canvas.begin();
        let ui = self.ui_scale();
        let frame = Frame {
            audio: &self.analysis,
            clock: &self.clock,
            millis: (now * 1000.0) as u64,
            ui_scale: ui,
            position: self.source.position_ms(),
            show_hud: true,
        };
        self.scene.draw(&mut self.canvas, &frame);

        if self.scene.cfg.show_code {
            let lines = self.scene.code_lines();
            code_overlay(&mut self.canvas, &lines, ui);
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
            self.canvas.push_style();
            self.canvas.no_stroke();
            self.canvas
                .fill(Rgba::rgba(0.0, 0.0, 0.0, self.kill_alpha * 255.0));
            let (cw, ch) = (self.canvas.width(), self.canvas.height());
            self.canvas.rect(0.0, 0.0, cw, ch);
            self.canvas.pop_style();
        }
    }
}

fn open_song(path: &PathBuf, mode: Mode, device: Option<&str>) -> Result<Source> {
    Ok(match mode {
        Mode::Window => Source::File(FilePlayer::open(path, device)?),
        Mode::Headless => Source::Offline(OfflinePlayer::open(path)?),
    })
}

fn set_song_text(scene: &mut OriginalScene, source: &Source, live: bool) {
    if live {
        scene.cfg.song_name = "Live input".to_string();
        scene.cfg.song_path = source.path();
    } else {
        let p = PathBuf::from(source.path());
        scene.cfg.song_name = song_title(&p);
        scene.cfg.song_path = source.path();
    }
}
