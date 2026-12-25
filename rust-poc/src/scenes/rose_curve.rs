//! RoseCurveScene.pde: spirograph hypotrochoids with a rainbow along the
//! path, three layers that breathe with the bass and spin with the mids.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::input::Pad;

const PRESETS: [[f32; 3]; 12] = [
    [5.0, 3.0, 3.0],
    [7.0, 4.0, 2.5],
    [10.0, 7.0, 5.0],
    [8.0, 5.0, 3.0],
    [6.0, 3.5, 2.0],
    [11.0, 7.0, 4.0],
    [9.0, 5.0, 4.0],
    [7.0, 2.0, 4.0],
    [12.0, 7.0, 6.0],
    [5.0, 2.0, 3.5],
    [8.0, 3.0, 5.0],
    [13.0, 8.0, 5.0],
];
const CURVE_PTS: usize = 1800;
/// [scale, hue shift, alpha fraction, rotation offset]
const LAYERS: [[f32; 4]; 3] = [
    [1.00, 0.0, 1.00, 0.0],
    [0.72, 120.0, 0.60, 0.4],
    [1.18, 240.0, 0.40, -0.25],
];

pub struct RoseCurveScene {
    big_r: f32,
    small_r: f32,
    pen: f32,
    preset: usize,
    rot: f32,
    scale: f32,
    target_scale: f32,
    hue: f32,
    target_hue: f32,
    speed: f32,
    target_speed: f32,
    bass: f32,
    mid: f32,
    high: f32,
    beat: f32,
    pts: Vec<(f32, f32)>,
    colors: Vec<Rgba>,
}

fn gcd(mut a: i32, mut b: i32) -> i32 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        let t = b;
        b = a % b;
        a = t;
    }
    a.max(1)
}

impl RoseCurveScene {
    pub fn new() -> Self {
        RoseCurveScene {
            big_r: 5.0,
            small_r: 3.0,
            pen: 3.0,
            preset: 0,
            rot: 0.0,
            scale: 1.0,
            target_scale: 1.0,
            hue: 0.0,
            target_hue: 0.0,
            speed: 1.0,
            target_speed: 1.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            beat: 0.0,
            pts: Vec::with_capacity(CURVE_PTS + 1),
            colors: Vec::with_capacity(CURVE_PTS),
        }
    }

    fn apply_preset(&mut self, i: usize) {
        self.preset = i % PRESETS.len();
        let p = PRESETS[self.preset];
        self.big_r = p[0];
        self.small_r = p[1];
        self.pen = p[2];
    }

    fn step_preset(&mut self, d: isize) {
        let n = PRESETS.len() as isize;
        self.apply_preset((self.preset as isize + d).rem_euclid(n) as usize);
    }

    /// The curve closes after r / gcd(R, r) turns (in half units).
    fn total_angle(&self) -> f32 {
        let (ir, isr) = (
            (self.big_r * 2.0).round() as i32,
            (self.small_r * 2.0).round() as i32,
        );
        TWO_PI * (isr / gcd(ir, isr)) as f32
    }

    #[allow(clippy::too_many_arguments)]
    fn spiro(
        &mut self,
        pg: &mut Painter,
        r: f32,
        total: f32,
        hue: f32,
        sat: f32,
        bri: f32,
        alpha: f32,
        weight: f32,
    ) {
        let max_ext = ((self.big_r - self.small_r).abs() + self.pen.abs()).max(0.001);
        let sc = r / max_ext;
        let diff = self.big_r - self.small_r;
        let ratio = diff / self.small_r;
        self.pts.clear();
        self.colors.clear();
        for i in 0..=CURVE_PTS {
            let t = total * i as f32 / CURVE_PTS as f32;
            self.pts.push((
                (diff * t.cos() + self.pen * (ratio * t).cos()) * sc,
                (diff * t.sin() - self.pen * (ratio * t).sin()) * sc,
            ));
            if i > 0 {
                let h = (hue + 360.0 * i as f32 / CURVE_PTS as f32).rem_euclid(360.0);
                self.colors.push(Rgba::hsb100(h, sat, bri, alpha));
            }
        }
        pg.gradient_polyline(&self.pts, &self.colors, weight);
    }
}

impl Scene for RoseCurveScene {
    fn name(&self) -> &'static str {
        "RoseCurveScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::rgb(4.0, 4.0, 12.0));
        let c = f.clock;
        let a = f.audio;
        self.bass = lerp(self.bass, a.bass, c.ease(0.08));
        self.mid = lerp(self.mid, a.mid, c.ease(0.08));
        self.high = lerp(self.high, a.high, c.ease(0.08));
        if a.is_beat && c.new_tick() {
            self.beat = 1.0;
        }
        self.beat = lerp(self.beat, 0.0, c.ease(0.08));
        self.scale = lerp(self.scale, self.target_scale, c.ease(0.05));
        self.hue = lerp(self.hue, self.target_hue, c.ease(0.04));
        self.speed = lerp(self.speed, self.target_speed, c.ease(0.05));
        self.rot += c.step_at60(0.003 * self.speed * (1.0 + self.mid * 2.5));

        let (w, h) = (pg.width(), pg.height());
        let base_r = w.min(h) * 0.30 * self.scale;
        let pulse = 1.0 + self.bass * 0.20;
        let core_w = 1.4 + self.bass * 0.5;
        let ts = f.ui_scale;
        let total = self.total_angle();

        pg.push_style();
        pg.push_matrix();
        pg.translate(w * 0.5, h * 0.5);
        for l in LAYERS.iter().rev() {
            let (scl, hue_shift, af, rot_off) = (l[0], l[1], l[2], l[3]);
            let r = base_r * scl * pulse;
            let sat = constrain(65.0 + self.high * 30.0, 0.0, 100.0);
            let bri = constrain(70.0 + self.bass * 15.0 + self.beat * 12.0, 0.0, 100.0);
            let core_a = constrain(
                af * (75.0 + self.bass * 15.0 + self.beat * 10.0),
                0.0,
                100.0,
            );
            let glow_a = constrain(af * (10.0 + self.bass * 8.0 + self.beat * 5.0), 0.0, 35.0);
            pg.push_matrix();
            pg.rotate(self.rot + rot_off);
            pg.blend_mode(Blend::Add);
            let hue = hue_shift + self.hue;
            self.spiro(
                pg,
                r,
                total,
                hue,
                sat * 0.5,
                bri * 0.6,
                glow_a,
                core_w * 3.0 * ts * scl,
            );
            pg.blend_mode(Blend::Blend);
            self.spiro(pg, r, total, hue, sat, bri, core_a, core_w * ts * scl);
            pg.pop_matrix();
        }
        pg.pop_matrix();
        pg.pop_style();

        // The scene's own corner readout (it has no sceneHUD panel).
        let white = |a: f32| Rgba::rgba(255.0, 255.0, 255.0, a);
        pg.text_v(
            &format!(
                "R={:.0}  r={:.1}  d={:.1}",
                self.big_r, self.small_r, self.pen
            ),
            18.0 * ts,
            14.0 * ts,
            18.0 * ts,
            0,
            1,
            white(170.0 + self.beat * 85.0),
        );
        pg.text_v(
            &format!("preset {}/{}", self.preset + 1, PRESETS.len()),
            18.0 * ts,
            38.0 * ts,
            11.0 * ts,
            0,
            1,
            white(80.0),
        );
        pg.text_v(
            "[ ] preset   -/= pen dist",
            w - 14.0 * ts,
            14.0 * ts,
            10.0 * ts,
            2,
            1,
            white(60.0),
        );
        pg.text_v(
            &format!("spd \u{d7}{:.1}", self.speed),
            w - 14.0 * ts,
            28.0 * ts,
            10.0 * ts,
            2,
            1,
            white(60.0),
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if c.lb.pressed {
            self.step_preset(-1);
        }
        if c.rb.pressed || c.b.pressed {
            self.step_preset(1);
        }
        if c.x.pressed {
            self.pen = (self.pen - 0.3).max(0.5);
        }
        if c.y.pressed {
            self.pen = (self.pen + 0.3).min(self.big_r);
        }
        if c.a.pressed {
            self.apply_preset(0);
        }
        self.target_scale = lerp(0.4, 1.6, 1.0 - c.ly / h);
        let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
        if rx.abs() > 0.08 {
            self.target_hue = (self.target_hue + rx * 3.0 + 360.0) % 360.0;
        }
        if ry.abs() > 0.08 {
            self.target_speed = constrain(self.target_speed - ry * 0.05, 0.1, 5.0);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            '[' => self.step_preset(-1),
            ']' | 'r' | 'R' => self.step_preset(1),
            '-' => self.pen = (self.pen - 0.3).max(0.5),
            '=' => self.pen = (self.pen + 0.3).min(self.big_r),
            _ => {}
        }
    }

    fn on_enter(&mut self) {
        self.apply_preset(self.preset);
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Spirograph Sacred Geometry ===",
            "",
            "Hypotrochoid curve:",
            "  x = (R-r)cos(t) + d\u{b7}cos((R-r)/r \u{b7} t)",
            "  y = (R-r)sin(t) - d\u{b7}sin((R-r)/r \u{b7} t)",
            "",
            "R = outer ring radius",
            "r = inner wheel radius",
            "d = pen distance from center",
            "",
            "k = R/r controls lobe count.",
            "Three layers at different scales",
            "and 120\u{b0} hue offsets create depth.",
            "",
            "Rainbow gradient along the path",
            "cycles hue once per full curve.",
            "",
            "Audio:",
            "  Bass \u{2192} breathing + weight",
            "  Mid  \u{2192} rotation speed",
            "  High \u{2192} saturation",
            "  Beat \u{2192} flash + snap",
        ]
        .map(String::from)
        .to_vec()
    }
}
