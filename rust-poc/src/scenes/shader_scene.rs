//! ShaderScene.pde + ShaderConsole.pde: a live GLSL playground. The shader
//! is live_shader.glsl in the user data folder (seeded from the bundled
//! milkdrop_lesson.glsl the first time); saving it reloads it on the next
//! frame. A shader that doesn't compile shows a red banner with the error
//! while the last good one keeps drawing, so the screen never goes black.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::hud::draw_song_name;
use crate::input::Pad;
use crate::shader::Shader;
use std::path::PathBuf;
use std::time::SystemTime;

const USER_FILE: &str = "live_shader.glsl";
const SEED: &str = include_str!("../../../Music_Visualizer_CK/data/milkdrop_lesson.glsl");

struct Console {
    path: PathBuf,
    last_good: Option<Shader>,
    error: String,
    mtime: Option<SystemTime>,
    reload_ms: u64,
    reloads: u32,
    pending: bool,
}

impl Console {
    fn new() -> Self {
        let path = crate::user_paths::user_data_path(USER_FILE);
        if !path.exists() {
            match std::fs::write(&path, SEED) {
                Ok(()) => println!(
                    "[ShaderConsole] seeded {} from milkdrop_lesson.glsl",
                    path.display()
                ),
                Err(e) => println!("[ShaderConsole] seed failed: {e}"),
            }
        }
        Console {
            path,
            last_good: None,
            error: String::new(),
            mtime: None,
            reload_ms: 0,
            reloads: 0,
            pending: true,
        }
    }

    fn reload_if_changed(&mut self) {
        match std::fs::metadata(&self.path).and_then(|m| m.modified()) {
            Ok(m) if Some(m) != self.mtime => {
                self.mtime = Some(m);
                self.pending = true;
            }
            Ok(_) => {}
            Err(_) if self.last_good.is_none() => {
                // no user file (read-only folder): run the bundled lesson
                self.pending = self.reloads == 0 && self.error.is_empty();
            }
            Err(_) => self.error = format!("missing: {}", self.path.display()),
        }
    }

    fn compile(&mut self, pg: &mut Painter, millis: u64) {
        if !self.pending {
            return;
        }
        self.pending = false;
        if let Ok(m) = std::fs::metadata(&self.path).and_then(|m| m.modified()) {
            self.mtime = Some(m);
        }
        let src = std::fs::read_to_string(&self.path).unwrap_or_else(|_| SEED.to_string());
        let mut sh = Shader::new(USER_FILE, &src);
        if pg.prepare_shader(&mut sh) {
            self.last_good = Some(sh);
            self.error.clear();
            self.reloads += 1;
            self.reload_ms = millis;
            println!("[ShaderConsole] reloaded {USER_FILE} (#{})", self.reloads);
        } else {
            self.error = sh.error.unwrap_or_else(|| "compile error".into());
            println!("[ShaderConsole] compile error:\n{}", self.error);
        }
    }
}

pub struct ShaderScene {
    console: Console,
    pan: (f32, f32),
    twist: f32,
}

impl ShaderScene {
    pub fn new() -> Self {
        ShaderScene {
            console: Console::new(),
            pan: (0.0, 0.0),
            twist: 0.0,
        }
    }

    fn banner(&self, pg: &mut Painter, f: &Frame) {
        let s = f.ui_scale;
        let since = f.millis.saturating_sub(self.console.reload_ms);
        let has_err = !self.console.error.is_empty();
        let just = self.console.reloads > 0 && since < 1500 && !has_err;
        let ts = 14.0 * s;
        let pill = if has_err {
            format!("GLSL ERR  #{}", self.console.reloads)
        } else {
            format!("GLSL OK  #{}", self.console.reloads)
        };
        let (pad_x, pad_y) = (10.0 * s, 6.0 * s);
        let pw = pg.text_width(&pill, ts) + pad_x * 2.0;
        let ph = ts + pad_y * 2.0;
        let px = pg.width() - pw - 12.0 * s;
        let py = 12.0 * s;
        let (bg, border, fg) = if has_err {
            (
                Rgba::rgba(80.0, 0.0, 0.0, 230.0),
                Rgba::rgb(255.0, 80.0, 80.0),
                Rgba::rgb(255.0, 220.0, 220.0),
            )
        } else if just {
            let t = 1.0 - since as f32 / 1500.0;
            (
                Rgba::rgba(0.0, lerp(60.0, 200.0, t), 0.0, 230.0),
                Rgba::rgb(120.0, 255.0, 120.0),
                Rgba::gray(255.0),
            )
        } else {
            (
                Rgba::rgba(0.0, 60.0, 0.0, 200.0),
                Rgba::rgba(80.0, 200.0, 80.0, 180.0),
                Rgba::rgb(220.0, 255.0, 220.0),
            )
        };
        pg.push_style();
        pg.no_stroke();
        pg.fill(bg);
        pg.round_rect(px, py, pw, ph, 6.0);
        pg.stroke(border);
        pg.stroke_weight(2.0);
        pg.no_fill();
        pg.round_rect(px, py, pw, ph, 6.0);
        pg.text_v(&pill, px + pad_x, py + pad_y - 1.0, ts, 0, 1, fg);
        if has_err {
            let lines: Vec<&str> = self.console.error.lines().take(14).collect();
            let ets = 13.0 * s;
            let lh = ets * 1.3;
            let h = lh * (lines.len() + 1) as f32 + 16.0;
            let y = py + ph + 8.0 * s;
            pg.no_stroke();
            pg.fill(Rgba::rgba(80.0, 0.0, 0.0, 235.0));
            pg.rect(0.0, y, pg.width(), h);
            let col = Rgba::rgb(255.0, 200.0, 200.0);
            pg.text_v(
                &format!("GLSL ERROR - {}", self.console.path.display()),
                12.0,
                y + 6.0,
                ets,
                0,
                1,
                col,
            );
            for (i, l) in lines.iter().enumerate() {
                pg.text_v(l, 12.0, y + 6.0 + lh * (i + 1) as f32, ets, 0, 1, col);
            }
        }
        pg.pop_style();
    }

    fn hud(&self, pg: &mut Painter, f: &Frame, low: f32, mid: f32, high: f32) {
        let ts = 11.0 * f.ui_scale;
        let lh = ts * 1.3;
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::rgba(0.0, 0.0, 0.0, 125.0));
        pg.rect(8.0, 8.0, 420.0 * f.ui_scale, 8.0 + lh * 6.0);
        let lines = [
            "Scene: Live Shader Console".to_string(),
            format!("file: {USER_FILE}  reloads: {}", self.console.reloads),
            format!(
                "low / mid / high: {} / {} / {}",
                nf(low, 2),
                nf(mid, 2),
                nf(high, 2)
            ),
            format!(
                "twist: {}  pan: {} / {}",
                nf(self.twist, 2),
                nf(self.pan.0, 2),
                nf(self.pan.1, 2)
            ),
            "A center  Y force-reload  edit .glsl in any editor \u{2192} autoreloads".into(),
            "` for code overlay".into(),
        ];
        for (i, l) in lines.iter().enumerate() {
            pg.text_v(l, 12.0, 12.0 + lh * i as f32, ts, 0, 1, Rgba::gray(255.0));
        }
        pg.pop_style();
    }

    fn no_shader(pg: &mut Painter, f: &Frame) {
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::rgb(40.0, 0.0, 0.0));
        pg.rect(0.0, 0.0, pg.width(), pg.height());
        pg.text_v(
            "shader compile failed - see banner",
            pg.width() / 2.0,
            pg.height() / 2.0,
            28.0 * f.ui_scale,
            1,
            2,
            Rgba::rgb(255.0, 90.0, 90.0),
        );
        pg.pop_style();
    }
}

impl Scene for ShaderScene {
    fn name(&self) -> &'static str {
        "ShaderScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::gray(0.0));
        self.console.reload_if_changed();
        self.console.compile(pg, f.millis);
        let a = f.audio;
        let (bass, mid, high) = (a.bass, a.mid, a.high);
        let (pw, ph) = pg.pixel_size();
        let (w, h) = (pg.width(), pg.height());
        match self.console.last_good.as_mut() {
            Some(sh) => {
                sh.set("u_resolution", &[pw, ph]);
                sh.set1("u_time", f.millis as f32 / 1000.0);
                sh.set1("audio_bass", bass);
                sh.set1("audio_mid", mid);
                sh.set1("audio_high", high);
                sh.set("controller_pan", &[self.pan.0, self.pan.1]);
                sh.set1("controller_twist", self.twist);
                pg.push_style();
                pg.no_stroke();
                pg.fill(Rgba::gray(255.0));
                pg.shader_rect(sh, 0.0, 0.0, w, h);
                pg.pop_style();
            }
            None => {
                Self::no_shader(pg, f);
                if f.show_hud {
                    self.hud(pg, f, 0.0, 0.0, 0.0);
                    self.banner(pg, f);
                }
                return;
            }
        }
        if !f.show_hud {
            return;
        }
        draw_song_name(pg, f.song_name, f.song_path, w / 2.0, h - 5.0, f.ui_scale);
        self.hud(pg, f, bass, mid, high);
        self.banner(pg, f);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let lx = map(c.lx, 0.0, w, -1.0, 1.0);
        let ly = map(c.ly, 0.0, h, -1.0, 1.0);
        let rx = map(c.rx, 0.0, w, -1.0, 1.0);
        if lx.abs() > 0.1 {
            self.pan.0 -= lx * 0.02;
        }
        if ly.abs() > 0.1 {
            self.pan.1 += ly * 0.02;
        }
        if rx.abs() > 0.1 {
            self.twist += rx * 0.05;
        }
        if c.a.pressed {
            self.pan = (0.0, 0.0);
            self.twist = 0.0;
        }
        if c.y.pressed {
            self.console.pending = true;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if k == 'y' || k == 'Y' {
            self.console.pending = true;
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "// LIVE SHADER CONSOLE".into(),
            format!("// Edit: {}", self.console.path.display()),
            "// Save \u{2192} next frame recompiles. Fail \u{2192} red banner, last-good keeps drawing.".into(),
            "//".into(),
            "// Uniforms available:".into(),
            "//   uniform vec2  u_resolution;".into(),
            "//   uniform float u_time;".into(),
            "//   uniform float audio_bass, audio_mid, audio_high;".into(),
            "//   uniform vec2  controller_pan;".into(),
            "//   uniform float controller_twist;".into(),
            "//".into(),
            "// Y = force reload   A = recenter pan/twist".into(),
        ]
    }
}
