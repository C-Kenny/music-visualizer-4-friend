//! FractalScene.pde: a recursive branching fractal with an endless zoom.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;

const PALETTE_NAMES: [&str; 4] = ["Cosmic Bloom", "Neon Synth", "Vaporwave", "Golden Ratio"];
const PALETTE_HUES: [f32; 4] = [280.0, 180.0, 320.0, 40.0];

pub struct FractalScene {
    global_zoom: f32,
    global_rotation: f32,
    rotation_speed: f32,
    symmetries: i32,
    shrink_factor: f32,
    max_depth: i32,
    base_angle: f32,
    palette: usize,
}

impl FractalScene {
    pub fn new() -> Self {
        FractalScene {
            global_zoom: 0.0,
            global_rotation: 0.0,
            rotation_speed: 0.005,
            symmetries: 6,
            shrink_factor: 0.65,
            max_depth: 6,
            base_angle: PI / 4.0,
            palette: 0,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn branch(
        &self,
        pg: &mut Painter,
        len: f32,
        angle: f32,
        left: i32,
        depth: i32,
        b: f32,
        m: f32,
        h: f32,
    ) {
        if left <= 0 {
            return;
        }
        let hue = (PALETTE_HUES[self.palette] + depth as f32 * 20.0 + h * 40.0) % 360.0;
        let sat = 200.0 - depth as f32 * 15.0;
        let mut bri = 255.0 - depth as f32 * 10.0 + m * 50.0;
        // High frequency jitter makes thin ends shine.
        if left == 1 && h > 0.5 {
            bri = 255.0;
            pg.stroke_weight(8.0 * h);
        } else {
            pg.stroke_weight(map(left as f32, 0.0, self.max_depth as f32, 0.5, 5.0));
        }
        // Deeper branches fade in, so the endless zoom hides the seam.
        let depth_alpha = constrain(map(left as f32, 1.0, 3.0, 0.0, 255.0), 0.0, 255.0);
        let alpha = constrain(depth_alpha + b * 50.0, 0.0, 255.0);
        pg.stroke(Rgba::hsb(hue, sat, bri, alpha));
        pg.line(0.0, 0.0, 0.0, -len);
        pg.translate(0.0, -len);
        let new_len = len * self.shrink_factor;
        for dir in [1.0, -1.0] {
            pg.push_matrix();
            pg.rotate(dir * angle);
            self.branch(pg, new_len, angle, left - 1, depth + 1, b, m, h);
            pg.pop_matrix();
        }
    }

    fn reset(&mut self) {
        self.global_zoom = 0.0;
        self.rotation_speed = 0.005;
    }
}

impl Scene for FractalScene {
    fn name(&self) -> &'static str {
        "FractalScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::rgb(5.0, 5.0, 10.0));
        let (b, m, h) = (f.audio.bass, f.audio.mid, f.audio.high);
        self.global_rotation += f.clock.step_at60(
            f.audio.rot_dir * (self.rotation_speed + h * 0.01 * self.rotation_speed.signum0()),
        );
        let len = pg.height() * 0.15 + b * pg.height() * 0.05;
        let angle = self.base_angle + m * PI / 8.0;

        pg.push_style();
        pg.push_matrix();
        pg.translate(pg.width() / 2.0, pg.height() / 2.0);
        // The zoom loops when it crosses the shrink factor.
        let mut z = self.global_zoom % 1.0;
        if z < 0.0 {
            z += 1.0;
        }
        let sf = (1.0 / self.shrink_factor).powf(z);
        pg.scale(sf, sf);
        pg.rotate(self.global_rotation);
        pg.blend_mode(Blend::Add);
        pg.stroke_cap_round();
        for i in 0..self.symmetries {
            pg.push_matrix();
            pg.rotate(TWO_PI * i as f32 / self.symmetries as f32);
            self.branch(pg, len, angle, self.max_depth, 0, b, m, h);
            pg.pop_matrix();
        }
        pg.pop_matrix();
        pg.pop_style();

        draw_song_name(
            pg,
            f.song_name,
            f.song_path,
            pg.width() / 2.0,
            pg.height() - 5.0,
            f.ui_scale,
        );
        scene_hud(
            pg,
            "Recursive Fractal",
            &[
                format!("low / mid / high: {b:.2} / {m:.2} / {h:.2}"),
                format!(
                    "zoom: {:.2}  rotate: {:.3}  angle: {:.1}\u{b0}",
                    self.global_zoom,
                    self.rotation_speed,
                    self.base_angle.to_degrees()
                ),
                format!(
                    "symmetries: {}  palette: {}",
                    self.symmetries, PALETTE_NAMES[self.palette]
                ),
                "A sym  Y palette  X reset  [ ] zoom  -/= rotate".into(),
            ],
            f.ui_scale,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let ry = map(c.ry, 0.0, h, -1.0, 1.0);
        if ry.abs() > 0.1 {
            self.global_zoom -= ry * 0.05;
        }
        let rx = map(c.rx, 0.0, w, -1.0, 1.0);
        if rx.abs() > 0.1 {
            self.rotation_speed = rx * 0.05;
        }
        let lx = map(c.lx, 0.0, w, -1.0, 1.0);
        if lx.abs() > 0.1 {
            self.base_angle = map(lx, -1.0, 1.0, PI / 12.0, PI / 2.0);
        }
        if c.a.pressed {
            self.symmetries = (self.symmetries % 8) + 3;
        }
        if c.y.pressed {
            self.palette = (self.palette + 1) % PALETTE_NAMES.len();
        }
        if c.x.pressed {
            self.reset();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            '[' => self.global_zoom -= 0.1,
            ']' => self.global_zoom += 0.1,
            '-' | '_' => self.rotation_speed -= 0.01,
            '=' | '+' => self.rotation_speed += 0.01,
            'y' | 'Y' => self.palette = (self.palette + 1) % PALETTE_NAMES.len(),
            'x' | 'X' => self.reset(),
            'a' | 'A' => self.symmetries = (self.symmetries % 8) + 3,
            _ => {}
        }
    }

    fn on_enter(&mut self) {
        self.global_zoom = 0.0;
        self.global_rotation = 0.0;
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Recursive Fractal ===",
            "// Infinite zoom illusion via modulo and log-scaling",
            "actual_zoom = global_zoom % 1.0",
            "scale_factor = pow(1.0 / shrink_factor, actual_zoom)",
            "draw_branch(len * shrink_factor, angle + mid * offset)",
        ]
        .map(String::from)
        .to_vec()
    }
}
