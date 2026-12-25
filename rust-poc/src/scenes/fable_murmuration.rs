//! FableMurmurationScene.pde: 2,400 points flying spring-flock physics
//! between four formations (a golden-angle sphere, a three-arm galaxy, a
//! (3,2) torus knot and a live FFT ring). Each point owns a slot in every
//! formation, so the swarm flies from shape to shape; the morph knob can
//! hold it in between. Bass tightens the spring, mids swirl it, highs
//! spark the fastest points, beats send a shockwave and drops scatter it.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Painter, Rgba};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;

const FLOCK: usize = 2400;
const R: f32 = 330.0;
const DAMPING: f32 = 0.90;
const BASE_SPRING: f32 = 0.012;
const SHOCK_KICK: f32 = 11.0;
const SHOCK_DECAY: f32 = 0.86;
const HUE_DRIFT_PER_SEC: f32 = 0.012;
const BURST_TRIGGER_RATIO: f32 = 1.55;
const BURST_MIN_BASS: f32 = 0.45;
const BURST_KICK: f32 = 26.0;
const BURST_DECAY: f32 = 0.94;
const BURST_COOLDOWN_FRAMES: f32 = 240.0;
const BURST_HUE_JUMP: f32 = 0.09;
const BREATHE_MIN: f32 = 0.74;
const BREATHE_GAIN: f32 = 0.34;
const SHAPES: usize = 4;
const SHAPE_NAMES: [&str; SHAPES] = ["BLOOM", "GALAXY", "KNOT", "SPECTRA"];

pub struct FableMurmurationScene {
    p: Vec<[f32; 3]>,
    v: Vec<[f32; 3]>,
    shock: f32,
    burst: f32,
    cooldown: f32,
    orbit: f32,
    hue_base: f32,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    s_loud: f32,
    slow_bass: f32,
    spectrum: [f32; 48],
    morph: Param,
    swirl: Param,
    pull: Param,
    glow: Param,
    trail: Param,
    selected: usize,
    noise: Noise,
    rng: Rng,
}

impl FableMurmurationScene {
    pub fn new(rng: &mut Rng) -> Self {
        let mut s = FableMurmurationScene {
            p: vec![[0.0; 3]; FLOCK],
            v: vec![[0.0; 3]; FLOCK],
            shock: 0.0,
            burst: 0.0,
            cooldown: 0.0,
            orbit: 0.0,
            hue_base: 0.62,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            s_loud: 0.0,
            slow_bass: 0.2,
            spectrum: [0.0; 48],
            morph: Param::new("Shape Morph", 0.0, (SHAPES - 1) as f32, 0.0),
            swirl: Param::new("Swirl Energy", 0.0, 2.5, 1.0),
            pull: Param::new("Formation Pull", 0.2, 3.0, 1.0),
            glow: Param::new("Star Glow", 0.5, 3.0, 1.4),
            trail: Param::new("Streak Length", 0.0, 2.5, 1.0),
            selected: 0,
            noise: Noise::new(rng),
            rng: Rng::new(rng.next_u64()),
        };
        s.scatter();
        s
    }

    fn scatter(&mut self) {
        for i in 0..FLOCK {
            let r = &mut self.rng;
            self.p[i] = [
                r.range(-R, R) * 1.6,
                r.range(-R, R) * 1.6,
                r.range(-R, R) * 1.6,
            ];
            self.v[i] = [0.0; 3];
        }
    }

    fn slot(&self, shape: usize, i: usize, t: f32) -> [f32; 3] {
        let n = i as f32 / FLOCK as f32;
        match shape {
            0 => {
                let golden = PI * (3.0 - 5f32.sqrt());
                let y = 1.0 - 2.0 * n;
                let ring = (1.0 - y * y).max(0.0).sqrt();
                let a = golden * i as f32;
                [a.cos() * ring * R, y * R, a.sin() * ring * R]
            }
            1 => {
                let arm = (i % 3) as f32;
                let a = n * 4.2 + arm * TWO_PI / 3.0 + t * 0.05;
                let sr = R * 0.15 * (1.9 * n).exp();
                let thick = (self.noise.noise2(i as f32 * 0.37, t * 0.2) - 0.5)
                    * R
                    * 0.22
                    * (1.0 - n * 0.6);
                [a.cos() * sr, thick, a.sin() * sr]
            }
            2 => {
                let a = n * TWO_PI;
                let tube = R * 0.10;
                let wob = i as f32 * 2.39996;
                let cx = R * 0.62 + R * 0.28 * (2.0 * a).cos();
                [
                    cx * (3.0 * a).cos() + tube * wob.cos(),
                    R * 0.28 * (2.0 * a).sin() + tube * wob.sin(),
                    cx * (3.0 * a).sin() + tube * (wob * 1.7).cos(),
                ]
            }
            _ => {
                let bands = self.spectrum.len();
                let band = (n * bands as f32) as usize % bands;
                let a = n * TWO_PI;
                let e = self.spectrum[band];
                let ring = R * (0.75 + 0.1 * (a * 3.0 + t * 0.4).sin());
                [a.cos() * ring, -e * R * 0.9 + R * 0.25, a.sin() * ring]
            }
        }
    }

    fn params(&mut self) -> [&mut Param; 5] {
        [
            &mut self.morph,
            &mut self.swirl,
            &mut self.pull,
            &mut self.glow,
            &mut self.trail,
        ]
    }
}

/// colorMode(HSB, 1.0)
fn hsb1(h: f32, s: f32, b: f32, a: f32) -> Rgba {
    Rgba::hsb(h * 360.0, s * 255.0, b * 255.0, a * 255.0)
}

impl Scene for FableMurmurationScene {
    fn name(&self) -> &'static str {
        "FableMurmurationScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params().into_iter().collect()
    }

    fn on_enter(&mut self) {
        self.scatter();
        self.shock = 0.0;
        self.burst = 0.0;
        self.cooldown = 120.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        let t = f.millis as f32 * 0.001;
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.15));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.12));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.20));
        self.s_loud = lerp(self.s_loud, a.master, c.ease(0.08));
        self.slow_bass = lerp(self.slow_bass, a.bass, c.ease(0.01));
        let se = c.ease(0.25);
        for (b, v) in self.spectrum.iter_mut().enumerate() {
            *v = lerp(*v, a.spectrum.get(b).copied().unwrap_or(0.0), se);
        }
        if f.beat_once() {
            self.shock = self.shock.max(0.25 + self.s_bass * 0.75);
        }
        if self.cooldown > 0.0 {
            self.cooldown = (self.cooldown - c.step_at60(1.0)).max(0.0);
        }
        let drop = self.s_bass > self.slow_bass * BURST_TRIGGER_RATIO
            && self.s_bass > BURST_MIN_BASS
            && self.cooldown == 0.0;
        if drop {
            self.burst = 1.0;
            self.cooldown = BURST_COOLDOWN_FRAMES;
            self.hue_base = (self.hue_base + BURST_HUE_JUMP) % 1.0;
        }
        self.hue_base = (self.hue_base + c.step_at60(HUE_DRIFT_PER_SEC / 60.0)) % 1.0;
        let shape_a = (self.morph.value.floor() as usize).min(SHAPES - 1);
        let shape_b = (shape_a + 1).min(SHAPES - 1);
        let mix = self.morph.value - shape_a as f32;
        let breathe = BREATHE_MIN + BREATHE_GAIN * self.s_loud;
        let spring =
            BASE_SPRING * self.pull.value * (1.0 + self.s_bass * 1.6) * (1.0 - 0.85 * self.burst);
        let swirl = 0.05 * self.swirl.value * (0.20 + self.s_mid * 2.2);
        let shock_now = self.shock * SHOCK_KICK;
        let burst_now = if drop { BURST_KICK } else { 0.0 };
        let frames = c.step_at60(1.0);
        let damping = c.decay(DAMPING);
        for i in 0..FLOCK {
            let mut tg = self.slot(shape_a, i, t);
            if mix > 0.001 {
                let b = self.slot(shape_b, i, t);
                for k in 0..3 {
                    tg[k] = lerp(tg[k], b[k], mix);
                }
            }
            let [px, py, pz] = self.p[i];
            let v = &mut self.v[i];
            for k in 0..3 {
                v[k] += (tg[k] * breathe - self.p[i][k]) * spring * frames;
            }
            v[0] += -pz * swirl * 0.02 * frames;
            v[2] += px * swirl * 0.02 * frames;
            if shock_now > 0.01 || burst_now > 0.0 {
                let r = (px * px + py * py + pz * pz).sqrt() + 1.0;
                let kick = shock_now * frames
                    + burst_now * (0.7 + 0.6 * self.noise.noise2(i as f32 * 0.91, 0.0));
                v[0] += px / r * kick;
                v[1] += py / r * kick * 0.7;
                v[2] += pz / r * kick;
            }
            for k in 0..3 {
                v[k] *= damping;
                self.p[i][k] += v[k] * frames;
            }
        }
        self.shock *= c.decay(SHOCK_DECAY);
        self.burst *= c.decay(BURST_DECAY);

        let (w, h) = (pg.width(), pg.height());
        pg.background(Rgba::rgb(2.0, 2.0, 8.0));
        pg.push_style();
        pg.begin_3d();
        let own_spin = (0.0024 + self.s_bass * 0.004) * a.rot_dir;
        self.orbit += c.step_at60(own_spin);
        let fit = w.min(h) / 900.0;
        pg.translate3(
            w * 0.5,
            h * 0.5,
            (120.0 * self.shock + 200.0 * self.burst) * fit - 60.0,
        );
        pg.rotate_y(self.orbit);
        pg.rotate_x(0.35 * (self.orbit * 0.7).sin() + 0.15);
        pg.blend_mode(Blend::Add);
        let streak = self.trail.value * 2.2;
        if streak > 0.05 {
            pg.stroke_weight((1.2 * fit).max(1.0));
            pg.begin_shape(Kind::Lines);
            for i in 0..FLOCK {
                let hue = (self.hue_base + i as f32 / FLOCK as f32 * 0.22) % 1.0;
                pg.stroke(hsb1(hue, 0.85, 0.55, 0.35));
                let (p, v) = (self.p[i], self.v[i]);
                pg.vertex3(
                    (p[0] - v[0] * streak) * fit,
                    (p[1] - v[1] * streak) * fit,
                    (p[2] - v[2] * streak) * fit,
                );
                pg.vertex3(p[0] * fit, p[1] * fit, p[2] * fit);
            }
            pg.end_shape(false);
        }
        pg.stroke_weight(((2.2 + self.s_bass * 2.5) * self.glow.value * fit).max(1.5));
        pg.begin_shape(Kind::Points);
        for i in 0..FLOCK {
            let v = self.v[i];
            let speed2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
            let hue = (self.hue_base + i as f32 / FLOCK as f32 * 0.22) % 1.0;
            let spark = i % 7 == 0 && speed2 > 2.5 && self.s_high > 0.18;
            pg.stroke(if spark {
                hsb1(hue, 0.10, 1.0, 0.95)
            } else {
                hsb1(
                    hue,
                    0.80 - 0.5 * self.burst,
                    0.85,
                    0.55 + 0.25 * self.s_loud + 0.3 * self.shock.max(self.burst),
                )
            });
            let p = self.p[i];
            pg.vertex3(p[0] * fit, p[1] * fit, p[2] * fit);
        }
        pg.end_shape(false);
        pg.blend_mode(Blend::Blend);
        pg.end_3d();
        pg.pop_style();

        if !f.show_hud {
            return;
        }
        let ui = f.ui_scale;
        let (ts, lh, mg) = (11.0 * ui, 11.0 * ui * 1.3, 6.0 * ui);
        let form = if mix < 0.02 {
            SHAPE_NAMES[shape_a].to_string()
        } else {
            format!(
                "{}\u{2192}{} {}%",
                SHAPE_NAMES[shape_a],
                SHAPE_NAMES[shape_b],
                (mix * 100.0).round() as i32
            )
        };
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::rgba(0.0, 0.0, 0.0, 140.0));
        pg.rect(8.0, 8.0, 300.0 * ui, mg * 2.0 + lh * 2.0);
        pg.text_v(
            &format!("Fable Murmuration  [{form}]"),
            12.0,
            8.0 + mg,
            ts,
            0,
            1,
            Rgba::rgb(255.0, 220.0, 120.0),
        );
        pg.text_v(
            "2400 boids \u{b7} spring flock \u{b7} beat shockwave",
            12.0,
            8.0 + mg + lh,
            ts,
            0,
            1,
            Rgba::rgb(200.0, 200.0, 200.0),
        );
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        route_sticks(c, w, h, &mut self.params(), true);
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let mut sel = self.selected;
        param_key(&mut self.params(), &mut sel, k);
        self.selected = sel;
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Fable Murmuration ===",
            "// one flock, four formations - it flies between them",
            "slot[i] = lerp(shapeA(i), shapeB(i), morph)",
            "vel += (slot - pos) * spring(bass)",
            "vel += tangent(pos) * swirl(mid)      // orbit as one body",
            "on beat: vel += normalize(pos) * shock(kick energy)",
            "on drop: spring lets go -> full-scene scatter, reform",
            "radius breathes with loudness (quiet=tight, loud=bloom)",
            "BLOOM   = golden-angle sphere (sunflower packing)",
            "GALAXY  = r = 0.15R * e^(1.9n), 3 arms",
            "KNOT    = (3,2) torus knot ribbon",
            "SPECTRA = ring of 48 FFT bands, height = energy",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}
