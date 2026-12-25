//! StrangeAttractorScene.pde: 25,000 particles flowing through one of six
//! strange attractors (Lorenz, Aizawa, Thomas, Halvorsen, Rossler, Chen).
//! Beats morph the vector field into the next system; the FFT bands bend
//! each system's signature parameter. Each particle is a short streak.
//!
//! As in Java, the streak colours come from the sketch's color() in RGB
//! mode, so the "hue" is the red channel (capped at 255) and the streaks
//! are faint and add up where they crowd.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Painter, Rgba};
use crate::input::Pad;
use crate::rng::Rng;

const N: usize = 25_000;
const N_SYS: usize = 6;
const SYS_NAMES: [&str; N_SYS] = ["Lorenz", "Aizawa", "Thomas", "Halvorsen", "Rossler", "Chen"];
const SYS_DT: [f32; N_SYS] = [0.0045, 0.007, 0.012, 0.0055, 0.022, 0.0025];
const SYS_SCALE: [f32; N_SYS] = [18.0, 220.0, 55.0, 38.0, 38.0, 14.0];
const COLOR_MODES: [&str; 4] = ["Speed", "Depth", "Angle", "Phase"];
const STREAK: f32 = 28.0;

pub struct StrangeAttractorScene {
    p: Vec<[f32; 3]>,
    d: Vec<[f32; 3]>,
    phase: Vec<f32>,
    active: usize,
    next: Option<usize>,
    morph: f32,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    s_beat: f32,
    cooldown: f32,
    azim: f32,
    pitch: f32,
    target_azim: f32,
    target_pitch: f32,
    dist: f32,
    target_dist: f32,
    centre: [f32; 3],
    orbit: f32,
    auto_orbit: bool,
    bias: f32,
    target_bias: f32,
    time_scale: f32,
    target_time: f32,
    color_mode: usize,
    explode: f32,
    rng: Rng,
}

/// One explicit step of a system: the change in (x, y, z) over dt.
#[allow(clippy::too_many_arguments)]
fn step(
    sys: usize,
    x: f32,
    y: f32,
    z: f32,
    dt: f32,
    bias: f32,
    bm: f32,
    mm: f32,
    hm: f32,
) -> [f32; 3] {
    let (vx, vy, vz) = match sys {
        0 => {
            let sigma = 10.0 + bm * 6.0;
            let rho = 28.0 + mm * 18.0 + bias * 10.0;
            let beta = 8.0 / 3.0 + hm * 0.6;
            (sigma * (y - x), x * (rho - z) - y, x * y - beta * z)
        }
        1 => {
            let a = 0.95 + bm * 0.3;
            let b = 0.70 + bias * 0.2;
            let c = 0.60 + mm * 0.2;
            let d = 3.50 + hm * 0.6;
            let (e, f) = (0.25, 0.10);
            let zb = z - b;
            (
                zb * x - d * y,
                d * x + zb * y,
                c + a * z - (z * z * z) / 3.0 - (x * x + y * y) * (1.0 + e * z) + f * z * x * x * x,
            )
        }
        2 => {
            let bp = (0.208 + bias * 0.12 - bm * 0.06).max(0.02);
            (y.sin() - bp * x, z.sin() - bp * y, x.sin() - bp * z)
        }
        3 => {
            let a = 1.4 + bias * 0.3 + mm * 0.4;
            (
                -a * x - 4.0 * y - 4.0 * z - y * y,
                -a * y - 4.0 * z - 4.0 * x - z * z,
                -a * z - 4.0 * x - 4.0 * y - x * x,
            )
        }
        4 => {
            let a = 0.20 + bm * 0.10;
            let b = 0.20;
            let c = 5.70 + bias * 1.5 + mm * 1.0;
            (-y - z, x + a * y, b + z * (x - c))
        }
        _ => {
            let a = 35.0 + bm * 6.0;
            let b = 3.0 + bias * 1.0;
            let cc = 28.0 + mm * 6.0;
            (a * (y - x), (cc - a) * x - x * z + cc * y, x * y - b * z)
        }
    };
    [vx * dt, vy * dt, vz * dt]
}

impl StrangeAttractorScene {
    pub fn new(rng: &mut Rng) -> Self {
        let mut s = StrangeAttractorScene {
            p: vec![[0.0; 3]; N],
            d: vec![[0.0; 3]; N],
            phase: vec![0.0; N],
            active: 0,
            next: None,
            morph: 0.0,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            s_beat: 0.0,
            cooldown: 0.0,
            azim: 0.4,
            pitch: 0.25,
            target_azim: 0.4,
            target_pitch: 0.25,
            dist: 1200.0,
            target_dist: 1200.0,
            centre: [0.0; 3],
            orbit: 0.0,
            auto_orbit: true,
            bias: 0.0,
            target_bias: 0.0,
            time_scale: 1.0,
            target_time: 1.0,
            color_mode: 0,
            explode: 0.0,
            rng: Rng::new(rng.next_u64()),
        };
        s.scatter();
        s
    }

    fn scatter(&mut self) {
        let s = SYS_SCALE[self.active];
        for i in 0..N {
            let r = &mut self.rng;
            self.p[i] = [
                (r.next_f32() - 0.5) * s * 0.5,
                (r.next_f32() - 0.5) * s * 0.5,
                (r.next_f32() - 0.5) * s * 0.5 + s * 0.4,
            ];
            self.d[i] = [0.0; 3];
            self.phase[i] = r.next_f32();
        }
    }

    fn start_morph(&mut self, target: usize) {
        if self.next.is_some() || target == self.active {
            return;
        }
        self.next = Some(target);
        self.morph = 0.0;
    }

    fn step_particles(&mut self, frames: f32) {
        let (bias, bm, mm, hm) = (self.bias, self.s_bass, self.s_mid, self.s_high);
        let speed = self.time_scale * (1.0 + self.s_bass * 0.4);
        let (sys_a, scale_a, dt_a) = (
            self.active,
            SYS_SCALE[self.active],
            SYS_DT[self.active] * speed,
        );
        let (sys_b, scale_b, dt_b) = match self.next {
            Some(n) => (n, SYS_SCALE[n], SYS_DT[n] * speed),
            None => (sys_a, scale_a, dt_a),
        };
        let w = self.morph;
        let kick = if self.explode > 0.0 { 40.0 } else { 0.0 };
        if self.explode > 0.0 {
            self.explode -= frames;
        }
        let morphing = self.next.is_some();
        const MAX_STEP: f32 = 60.0;
        const MAX_R: f32 = 1600.0;
        for i in 0..N {
            let [x, y, z] = self.p[i];
            let da = step(
                sys_a,
                x / scale_a,
                y / scale_a,
                z / scale_a,
                dt_a,
                bias,
                bm,
                mm,
                hm,
            );
            let mut dw = if morphing {
                let db = step(
                    sys_b,
                    x / scale_b,
                    y / scale_b,
                    z / scale_b,
                    dt_b,
                    bias,
                    bm,
                    mm,
                    hm,
                );
                let aw = 1.0 - w;
                [
                    da[0] * scale_a * aw + db[0] * scale_b * w,
                    da[1] * scale_a * aw + db[1] * scale_b * w,
                    da[2] * scale_a * aw + db[2] * scale_b * w,
                ]
            } else {
                [da[0] * scale_a, da[1] * scale_a, da[2] * scale_a]
            };
            if kick > 0.0 {
                let rr = (x * x + y * y + z * z).sqrt() + 1e-3;
                dw[0] += kick * x / rr;
                dw[1] += kick * y / rr;
                dw[2] += kick * z / rr;
            }
            for v in dw.iter_mut() {
                // a NaN (blow-up) stays NaN and is respawned below
                *v = v.clamp(-MAX_STEP, MAX_STEP);
            }
            self.d[i] = dw;
            let np = [x + dw[0] * frames, y + dw[1] * frames, z + dw[2] * frames];
            let r2 = np[0] * np[0] + np[1] * np[1] + np[2] * np[2];
            if r2 > MAX_R * MAX_R || r2.is_nan() {
                let sn = lerp(scale_a, scale_b, w);
                let r = &mut self.rng;
                self.p[i] = [
                    (r.next_f32() - 0.5) * sn * 0.5,
                    (r.next_f32() - 0.5) * sn * 0.5,
                    (r.next_f32() - 0.5) * sn * 0.5 + sn * 0.3,
                ];
                self.d[i] = [0.0; 3];
            } else {
                self.p[i] = np;
            }
        }
    }
}

impl Scene for StrangeAttractorScene {
    fn name(&self) -> &'static str {
        "StrangeAttractorScene"
    }

    fn on_enter(&mut self) {
        self.scatter();
        self.s_beat = 0.0;
        self.orbit = 0.0;
        self.next = None;
        self.morph = 0.0;
        self.explode = 0.0;
        self.target_azim = self.azim;
        self.target_pitch = self.pitch;
        self.target_dist = self.dist;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.10));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.10));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.10));
        if a.is_beat && c.new_tick() {
            self.s_beat = 1.0;
            if self.cooldown <= 0.0 && self.next.is_none() {
                self.start_morph((self.active + 1) % N_SYS);
                self.cooldown = 180.0;
            }
        }
        self.s_beat = lerp(self.s_beat, 0.0, c.ease(0.08));
        if self.cooldown > 0.0 {
            self.cooldown -= c.step_at60(1.0);
        }
        self.bias = lerp(self.bias, self.target_bias, c.ease(0.06));
        self.time_scale = lerp(self.time_scale, self.target_time, c.ease(0.08));
        self.azim = lerp(self.azim, self.target_azim, c.ease(0.08));
        self.pitch = lerp(self.pitch, self.target_pitch, c.ease(0.08));
        self.dist = lerp(self.dist, self.target_dist, c.ease(0.06));
        if self.auto_orbit {
            self.orbit += c.step_at60(0.0025);
            self.target_azim = self.orbit;
        }
        if let Some(n) = self.next {
            self.morph += c.step_at60(0.006 * self.time_scale);
            if self.morph >= 1.0 {
                self.active = n;
                self.next = None;
                self.morph = 0.0;
            }
        }
        self.step_particles(c.step_at60(1.0));

        pg.background(Rgba::rgb(3.0, 3.0, 8.0));
        let mut sum = [0.0f64; 3];
        for p in &self.p {
            for k in 0..3 {
                sum[k] += p[k] as f64;
            }
        }
        let e = c.ease(0.06);
        for k in 0..3 {
            self.centre[k] = lerp(self.centre[k], (sum[k] / N as f64) as f32, e);
        }
        pg.push_style();
        pg.begin_3d();
        pg.translate3(pg.width() * 0.5, pg.height() * 0.5, -self.dist);
        pg.rotate_x(self.pitch);
        pg.rotate_y(self.azim);
        pg.translate3(-self.centre[0], -self.centre[1], -self.centre[2]);
        pg.blend_mode(Blend::Add);
        pg.stroke_weight(1.25 + self.s_bass * 1.2 + self.s_beat * 0.6);
        pg.no_fill();
        let boost = 1.0 + self.s_beat * 0.8;
        let anim = c.animation_frames();
        pg.begin_shape(Kind::Lines);
        for i in 0..N {
            let [vx, vy, vz] = self.d[i];
            let [x, y, z] = self.p[i];
            let spd = (vx * vx + vy * vy + vz * vz).sqrt();
            let (hue, sat, bri, alp) = match self.color_mode {
                0 => {
                    let t = (spd * 0.025).clamp(0.0, 1.0);
                    (
                        (200.0 + t * 180.0) % 360.0,
                        95.0,
                        50.0 + t * 50.0,
                        65.0 + t * 30.0,
                    )
                }
                1 => {
                    let t = ((z + 600.0) / 1200.0).clamp(0.0, 1.0);
                    ((40.0 + t * 300.0) % 360.0, 90.0, 65.0 + t * 30.0, 70.0)
                }
                2 => {
                    let t = z.atan2(x) / TWO_PI + 0.5;
                    (
                        (t * 360.0 + self.s_beat * 60.0) % 360.0,
                        95.0,
                        70.0 + self.s_bass * 20.0,
                        75.0,
                    )
                }
                _ => (
                    (self.phase[i] * 360.0 + anim * 0.6) % 360.0,
                    90.0,
                    70.0 + self.s_high * 25.0,
                    70.0,
                ),
            };
            let alp = (alp * boost).min(100.0);
            pg.stroke(Rgba::rgba(hue.min(255.0), sat, bri * 0.55, alp * 0.45));
            pg.vertex3(x - vx * STREAK, y - vy * STREAK, z - vz * STREAK);
            pg.stroke(Rgba::rgba(hue.min(255.0), sat, bri, alp));
            pg.vertex3(x, y, z);
        }
        pg.end_shape(false);
        pg.blend_mode(Blend::Blend);
        pg.end_3d();
        pg.pop_style();

        if !f.show_hud {
            return;
        }
        let ts = f.ui_scale;
        let white = |a: f32| Rgba::rgba(255.0, 255.0, 255.0, a);
        let mut label = SYS_NAMES[self.active].to_string();
        if let Some(n) = self.next {
            label += &format!(" \u{2192} {}  ({})", SYS_NAMES[n], nf(self.morph, 2));
        }
        pg.text_v(
            &format!("Strange Attractor: {label}"),
            18.0 * ts,
            16.0 * ts,
            17.0 * ts,
            0,
            1,
            white(220.0),
        );
        pg.text_v(
            &format!(
                "color: {}   bias: {}   dt\u{d7}: {}   orbit: {}",
                COLOR_MODES[self.color_mode],
                nf(self.bias, 2),
                nf(self.time_scale, 2),
                if self.auto_orbit { "auto" } else { "manual" }
            ),
            18.0 * ts,
            44.0 * ts,
            11.0 * ts,
            0,
            1,
            white(140.0),
        );
        let w = pg.width();
        pg.text_v(
            "RStick look  LStick zoom/bias  LT/RT time  A color  B next system  X explode  Y orbit",
            w - 18.0 * ts,
            16.0 * ts,
            11.0 * ts,
            2,
            1,
            white(80.0),
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let (lx, ly, rx, ry) = (
            stick(c.lx, w),
            stick(c.ly, h),
            stick(c.rx, w),
            stick(c.ry, h),
        );
        if rx.abs() > 0.08 {
            self.target_azim += rx * 0.06;
            self.auto_orbit = false;
        }
        if ry.abs() > 0.08 {
            self.target_pitch = constrain(self.target_pitch - ry * 0.05, -1.45, 1.45);
            self.auto_orbit = false;
        }
        if ly.abs() > 0.08 {
            self.target_dist = constrain(self.target_dist + ly * 40.0, 400.0, 5000.0);
        }
        if lx.abs() > 0.08 {
            self.target_bias = constrain(self.target_bias + lx * 0.02, -1.5, 1.5);
        }
        self.target_time = 1.0 + (c.rt - c.lt) * 2.2;
        if c.a.pressed {
            self.color_mode = (self.color_mode + 1) % COLOR_MODES.len();
        }
        if c.b.pressed {
            self.start_morph((self.active + 1) % N_SYS);
        }
        if c.x.pressed {
            self.explode = 18.0;
        }
        if c.y.pressed {
            self.auto_orbit = !self.auto_orbit;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'a' | 'A' => self.color_mode = (self.color_mode + 1) % COLOR_MODES.len(),
            'b' | 'B' => self.start_morph((self.active + 1) % N_SYS),
            'x' | 'X' => self.explode = 18.0,
            'y' | 'Y' => self.auto_orbit = !self.auto_orbit,
            'r' | 'R' => self.scatter(),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        let active = format!("Active: {}", SYS_NAMES[self.active]);
        [
            "=== Strange Attractor ===",
            "",
            active.as_str(),
            "",
            "Each particle integrates a 3D ODE",
            "  dx/dt = f(x, y, z; \u{3b8})",
            "",
            "with the active system's vector field.",
            "Morph between systems on beat by",
            "blending deltas in world coords:",
            "  \u{394} = (1-t)\u{394}_old + t\u{394}_new",
            "",
            "FFT live-modulates signature params:",
            "  bass \u{2192} \u{3c3} / a",
            "  mid  \u{2192} \u{3c1} / c",
            "  high \u{2192} \u{3b2} / d",
            "",
            "Colour maps from speed / depth /",
            "angle / phase \u{2014} 'A' cycles them.",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}
