//! VoidBloomScene.pde: a cosmic bloom of spectrum-driven petals around a
//! glowing core, with orbiting rings, particles and a star field.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::input::Pad;
use crate::rng::Rng;

const NUM_STARS: usize = 140;
const MAX_PARTICLES: usize = 300;

#[derive(Clone, Copy, Default)]
struct Particle {
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    a: f32,
    size: f32,
    hue: f32,
}

pub struct VoidBloomScene {
    rng: Rng,
    petals: i32,
    palette: usize,
    zoom: f32,
    pan_x: f32,
    pan_y: f32,
    rotation: f32,
    hue_shift: f32,
    bass: f32,
    mid: f32,
    high: f32,
    flash: f32,
    ripple_r: f32,
    ripple_a: f32,
    stars: Vec<(f32, f32, f32, f32)>,
    show_stars: bool,
    particles: [Particle; MAX_PARTICLES],
    head: usize,
    emit_wait: f32,
    size: (f32, f32),
}

fn hsb(h: f32, s: f32, b: f32, a: f32) -> Rgba {
    Rgba::hsb100(h, s, b, a)
}

impl VoidBloomScene {
    pub fn new(rng: Rng) -> Self {
        VoidBloomScene {
            rng,
            petals: 8,
            palette: 0,
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            rotation: 0.0,
            hue_shift: 0.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            flash: 0.0,
            ripple_r: 0.0,
            ripple_a: 0.0,
            stars: Vec::new(),
            show_stars: true,
            particles: [Particle::default(); MAX_PARTICLES],
            head: 0,
            emit_wait: 0.0,
            size: (1280.0, 720.0),
        }
    }

    fn hue(&self, t: f32) -> f32 {
        match self.palette {
            0 => (self.hue_shift + 195.0 + t * 130.0) % 360.0,
            1 => (25.0 + t * 35.0) % 360.0,
            2 => (175.0 + t * 50.0) % 360.0,
            _ => (315.0 + t * 70.0) % 360.0,
        }
    }

    fn spawn(&mut self, cx: f32, cy: f32) {
        let r = &mut self.rng;
        let a = r.random(TWO_PI);
        let speed = r.range(1.5, 5.5) * (0.7 + self.bass);
        let size = r.range(1.2, 4.5);
        let t = r.random(1.0);
        let hue = self.hue(t);
        self.particles[self.head] = Particle {
            x: cx,
            y: cy,
            vx: a.cos() * speed,
            vy: a.sin() * speed,
            a: 100.0,
            size,
            hue,
        };
        self.head = (self.head + 1) % MAX_PARTICLES;
    }

    fn burst(&mut self, cx: f32, cy: f32, n: i32) {
        for _ in 0..n {
            self.spawn(cx, cy);
        }
    }

    fn band_amp(spectrum: &[f32], p: i32, petals: i32) -> f32 {
        let i = (map(p as f32, 0.0, petals as f32, 0.0, 22.0) as i32)
            .clamp(0, spectrum.len() as i32 - 1);
        lerp(0.25, 1.0, spectrum[i as usize])
    }

    fn petal(pg: &mut Painter, len: f32, hue: f32, amp: f32) {
        let w = len * 0.22 * (0.4 + amp * 0.6);
        pg.no_stroke();
        for g in (1..=4).rev() {
            let sc = 1.0 + g as f32 * 0.10;
            pg.fill(hsb(
                hue,
                72.0 - g as f32 * 8.0,
                90.0,
                (5 - g) as f32 * 9.0 * amp,
            ));
            pg.bezier_shape(
                (0.0, 0.0),
                &[
                    [
                        len * 0.28,
                        -w * sc,
                        len * 0.68,
                        -w * sc * 0.55,
                        len * sc * 0.88,
                        0.0,
                    ],
                    [len * 0.68, w * sc * 0.55, len * 0.28, w * sc, 0.0, 0.0],
                ],
            );
        }
        pg.fill(hsb(hue, 55.0, 100.0, 52.0 * amp));
        pg.bezier_shape(
            (0.0, 0.0),
            &[
                [
                    len * 0.28,
                    -w * 0.85,
                    len * 0.68,
                    -w * 0.50,
                    len * 0.88,
                    0.0,
                ],
                [len * 0.68, w * 0.50, len * 0.28, w * 0.85, 0.0, 0.0],
            ],
        );
        pg.stroke(hsb(hue, 35.0, 100.0, 65.0 * amp));
        pg.stroke_weight(1.5);
        pg.no_fill();
        pg.line(0.0, 0.0, len * 0.85, 0.0);
    }
}

impl Scene for VoidBloomScene {
    fn name(&self) -> &'static str {
        "VoidBloomScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        let a = f.audio;
        let (w, h) = (pg.width(), pg.height());
        if self.stars.is_empty() || self.size != (w, h) {
            self.size = (w, h);
            self.on_enter();
        }
        self.bass = lerp(self.bass, a.bass, c.ease(0.15));
        self.mid = lerp(self.mid, a.mid, c.ease(0.12));
        self.high = lerp(self.high, a.high, c.ease(0.10));
        let (cx, cy) = (w / 2.0 + self.pan_x, h / 2.0 + self.pan_y);
        if f.beat_once() {
            self.flash = 0.55;
            self.hue_shift = (self.hue_shift + 35.0) % 360.0;
            self.ripple_r = 0.0;
            self.ripple_a = 1.0;
            self.burst(cx, cy, 25 + (self.bass * 20.0) as i32);
        }
        self.flash *= c.decay(0.86);
        self.ripple_r += c.step_at60(10.0 + self.bass * 18.0);
        self.ripple_a *= c.decay(0.93);
        self.rotation += c.step_at60(0.004 * (1.0 + self.mid * 1.8));

        // Every(2 / 60 s): one particle from a random petal tip.
        self.emit_wait += c.frame_seconds;
        let base = w.min(h) * 0.30 * self.zoom;
        if self.emit_wait >= 2.0 / 60.0 {
            self.emit_wait %= 2.0 / 60.0;
            let p = self.rng.random(self.petals as f32) as i32;
            let ang = p as f32 * TWO_PI / self.petals as f32 + self.rotation;
            let tip = base * Self::band_amp(&a.spectrum, p, self.petals) * 0.85;
            self.spawn(cx + ang.cos() * tip, cy + ang.sin() * tip);
        }

        pg.background(hsb(0.0, 0.0, 4.0, 100.0));
        pg.push_style();
        pg.no_stroke();
        // Nebula glow
        let max_r = w.min(h) * 0.5;
        for i in (1..=14).rev() {
            let t = i as f32 / 14.0;
            pg.fill(hsb(
                self.hue(t * 0.7),
                self.bass * 35.0 * t,
                self.bass * 18.0 * t * t,
                85.0,
            ));
            pg.ellipse(cx, cy, max_r * t * 2.0, max_r * t * 2.0);
        }
        if self.show_stars {
            let af = c.animation_frames();
            for (i, s) in self.stars.iter().enumerate() {
                let tw = 0.6 + 0.4 * (af * 0.025 + i as f32 * 1.37).sin();
                pg.fill(hsb(210.0, 15.0, s.2 * tw * (0.5 + self.high * 0.6), 88.0));
                pg.ellipse(s.0, s.1, s.3, s.3);
            }
        }
        // Orbital rings
        for r in 1..=4 {
            let t = r as f32 / 4.0;
            let ring = base * (0.28 + t * 0.78) * (1.0 + self.bass * 0.08);
            let hu = self.hue(t);
            pg.stroke(hsb(hu, 50.0, 65.0, 13.0 - r as f32 * 2.0));
            pg.stroke_weight(1.0);
            pg.no_fill();
            pg.ellipse(cx, cy, ring * 2.0, ring * 2.0);
            let orbit =
                self.rotation * if r % 2 == 0 { -1.0 } else { 1.0 } * (5 - r) as f32 + r as f32;
            let (x, y) = (cx + orbit.cos() * ring, cy + orbit.sin() * ring);
            let size = base * (0.012 + self.flash * 0.02);
            pg.no_stroke();
            pg.fill(hsb(hu, 80.0, 100.0, 18.0));
            pg.ellipse(x, y, size * 3.0, size * 3.0);
            pg.fill(hsb(hu, 25.0, 100.0, 90.0));
            pg.ellipse(x, y, size, size);
        }
        // Petals
        pg.push_matrix();
        pg.translate(cx, cy);
        pg.rotate(self.rotation);
        for p in 0..self.petals {
            let amp = Self::band_amp(&a.spectrum, p, self.petals);
            Self::petal(pg, base * amp, self.hue(p as f32 / self.petals as f32), amp);
            pg.rotate(TWO_PI / self.petals as f32);
        }
        pg.pop_matrix();
        // Core
        let cr = base * 0.08 * (1.0 + self.bass * 1.1);
        let hu = self.hue(0.5 + 0.1 * (c.animation_frames() * 0.02).sin());
        pg.no_stroke();
        for g in (1..=6).rev() {
            let r = cr * (1.0 + g as f32 * 0.85);
            pg.fill(hsb(hu, 25.0 + g as f32 * 9.0, 100.0, (7 - g) as f32 * 5.0));
            pg.ellipse(cx, cy, r * 2.0, r * 2.0);
        }
        pg.fill(hsb(hu, 10.0, 100.0, 88.0));
        pg.ellipse(cx, cy, cr * 1.6, cr * 1.6);
        pg.fill(hsb(0.0, 0.0, 100.0, 95.0));
        pg.ellipse(cx, cy, cr * 0.65, cr * 0.65);
        // Ripple
        if self.ripple_a > 0.01 {
            let rh = self.hue(0.5);
            pg.no_fill();
            pg.stroke_weight(2.0);
            pg.stroke(hsb(rh, 65.0, 100.0, self.ripple_a * 45.0));
            pg.ellipse(cx, cy, self.ripple_r * 2.0, self.ripple_r * 2.0);
            pg.stroke(hsb(rh, 50.0, 100.0, self.ripple_a * 18.0));
            pg.ellipse(cx, cy, self.ripple_r * 1.7, self.ripple_r * 1.7);
        }
        // Particles
        pg.no_stroke();
        let (step, grav, drag, fade) = (
            c.frames_at_60(),
            c.step_at60(0.04),
            c.decay(0.982),
            c.decay(0.955),
        );
        for p in self.particles.iter_mut() {
            if p.a < 0.5 {
                continue;
            }
            p.x += p.vx * step;
            p.y += p.vy * step;
            p.vy += grav;
            p.vx *= drag;
            p.vy *= drag;
            p.a *= fade;
            pg.fill(hsb(p.hue, 65.0, 100.0, p.a));
            pg.ellipse(p.x, p.y, p.size, p.size);
        }
        if self.flash > 0.01 {
            pg.fill(hsb(self.hue(0.5), 35.0, 100.0, self.flash * 10.0));
            pg.rect(0.0, 0.0, w, h);
        }
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let (bw, bh) = self.size;
        self.pan_x = constrain(self.pan_x + (c.lx - w / 2.0) * 0.04, -bw * 0.4, bw * 0.4);
        self.pan_y = constrain(self.pan_y + (c.ly - h / 2.0) * 0.04, -bh * 0.4, bh * 0.4);
        self.zoom = constrain(self.zoom + map(c.ry, 0.0, h, -1.0, 1.0) * 0.025, 0.3, 3.5);
        if c.a.pressed {
            self.burst(bw / 2.0 + self.pan_x, bh / 2.0 + self.pan_y, 30);
        }
        if c.b.pressed {
            self.palette = (self.palette + 1) % 4;
        }
        if c.y.pressed {
            self.petals = if self.petals >= 16 {
                4
            } else {
                self.petals + 2
            };
        }
        if c.x.pressed {
            self.show_stars = !self.show_stars;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let (bw, bh) = self.size;
        match k {
            '[' => self.petals = (self.petals - 1).max(2),
            ']' => self.petals = (self.petals + 1).min(20),
            'c' | 'C' => self.palette = (self.palette + 1) % 4,
            'z' => self.zoom = constrain(self.zoom - 0.12, 0.3, 3.5),
            'Z' => self.zoom = constrain(self.zoom + 0.12, 0.3, 3.5),
            's' | 'S' => self.show_stars = !self.show_stars,
            ' ' => self.burst(bw / 2.0 + self.pan_x, bh / 2.0 + self.pan_y, 30),
            'r' | 'R' => {
                self.zoom = 1.0;
                self.pan_x = 0.0;
                self.pan_y = 0.0;
                self.petals = 8;
                self.palette = 0;
            }
            _ => {}
        }
    }

    fn on_enter(&mut self) {
        self.rotation = 0.0;
        self.bass = 0.0;
        self.mid = 0.0;
        self.high = 0.0;
        self.flash = 0.0;
        self.ripple_r = 0.0;
        self.ripple_a = 0.0;
        self.hue_shift = 0.0;
        let (w, h) = self.size;
        let r = &mut self.rng;
        self.stars = (0..NUM_STARS)
            .map(|_| {
                (
                    r.random(w),
                    r.random(h),
                    r.range(40.0, 95.0),
                    r.range(0.6, 2.8),
                )
            })
            .collect();
    }

    fn code_lines(&self) -> Vec<String> {
        let pal = ["Nebula", "Solar", "Ocean", "Crimson"];
        vec![
            "\u{2554}\u{2550}\u{2550} VOID BLOOM \u{2550}\u{2550}\u{2557}".into(),
            format!("[ / ]   petals: {}", self.petals),
            format!("C       palette: {}", pal[self.palette]),
            format!("Z / z   zoom: {:.2}", self.zoom),
            format!(
                "S       stars: {}",
                if self.show_stars { "on" } else { "off" }
            ),
            "R       reset".into(),
            "Space   burst".into(),
        ]
    }
}
