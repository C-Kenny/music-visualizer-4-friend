//! OctaveEarthScene.pde: a finite fractal landscape. Each octave doubles
//! the frequency, scales the height by 0.6 and runs its own clock. Over a
//! journey the ridges gain detail, a striped sun rises, and the strip
//! bends into a ring, the same samples becoming orbits.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::Painter;

pub struct OctaveEarthScene {
    controls: [Param; 2],
    journey: f64,
    elapsed: f64,
    low: f32,
    shimmer: f32,
    points: Vec<(f32, f32)>,
}

impl OctaveEarthScene {
    pub fn new() -> Self {
        OctaveEarthScene {
            controls: [
                Param::new("Journey seconds", 18.0, 90.0, 40.0),
                Param::new("Time distortion", 0.0, 2.0, 1.0),
            ],
            journey: 0.0,
            elapsed: 0.0,
            low: 0.0,
            shimmer: 0.0,
            points: Vec::new(),
        }
    }
}

impl Scene for OctaveEarthScene {
    fn name(&self) -> &'static str {
        "OctaveEarthScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.controls.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.journey = 0.0;
        self.elapsed = 0.0;
        self.low = 0.0;
        self.shimmer = 0.0;
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "Octave Earth".into(),
            "frequency *= 2".into(),
            "amplitude *= 0.60".into(),
            "sum += amplitude * sin(phase)".into(),
        ]
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        let dt = c.frame_seconds;
        self.journey = (self.journey + (dt / self.controls[0].value) as f64) % 1.0;
        self.elapsed += dt as f64;
        let t = self.elapsed as f32;
        let stage = self.journey as f32 * 40.0;
        self.low = lerp(self.low, a.bass.clamp(0.0, 1.0), c.ease(0.12));
        self.shimmer = lerp(self.shimmer, a.high.clamp(0.0, 1.0), c.ease(0.16));
        let detail = ramp(2.0, 12.0, stage) * (1.0 - ramp(34.0, 40.0, stage));
        let land = ramp(6.0, 15.0, stage) * (1.0 - ramp(32.0, 38.0, stage));
        let bend = ramp(16.0, 24.0, stage) * (1.0 - ramp(31.0, 36.0, stage));
        let warp = bend * self.controls[1].value;
        let (w, h) = (pg.width(), pg.height());
        pg.push_style();
        pg.push_matrix();
        pg.background(hex(0x050920));
        pg.translate(w * 0.5, h * 0.5);
        pg.scale(h / 720.0, h / 720.0);
        let span = 360.0 * w / h;
        pg.no_stroke();
        let sun_y = -94.0 * (1.0 - bend);
        let glow = lerp_color(hex(0xC43E70), hex(0x5131D2), bend).with_alpha(land * 6.0);
        for i in (1..=50).rev() {
            let d = i as f32 * 19.0;
            pg.fill(glow);
            pg.ellipse(0.0, sun_y, d, d);
        }
        for i in 1..380 {
            let fi = i as f32;
            let d = 1.0 + if i % 9 == 0 { 2.0 } else { 0.0 };
            pg.fill(
                hex(0xC6F8FF)
                    .with_alpha(land * (105.0 + 70.0 * (fi + t * 2.0).sin() + 65.0 * self.shimmer)),
            );
            pg.ellipse(span * (fi * 74.31).sin(), 360.0 * (fi * 31.13).sin(), d, d);
        }
        let sun = 152.0 * land * (1.0 + 0.13 * self.low);
        if sun > 1.0 {
            for i in 0..60 {
                let a = i as f32 / 59.0 * 2.0 - 1.0;
                let wd = sun * (1.0 - a * a).max(0.0).sqrt();
                pg.fill(lerp_color(hex(0xFFF9B0), hex(0xFF4679), i as f32 / 59.0));
                pg.rect(-wd * 0.5, sun_y + a * sun * 0.5, wd, sun / 59.0 + 0.6);
            }
        }
        // Bend an open strip into a circle. The two endpoints share phase.
        let arc = PI * bend;
        let base_radius = lerp(span + 4.0, 190.0, bend) / arc.max(0.001);
        let samples = (pg.pixel_size().0 as usize).clamp(800, 2048);
        for row in 0..33 {
            let z = row as f32 / 32.0;
            if z > land + 0.001 {
                break;
            }
            let alpha = if row == 0 {
                1.0
            } else {
                ramp(z - 0.031, z, land)
            };
            let depth = lerp(0.0, -38.0 + z * 352.0, land);
            let mut ink = lerp_color(hex(0xFF956C), hex(0xE445A9), (z * 3.0).min(1.0));
            if z > 0.33 {
                ink = lerp_color(hex(0xE445A9), hex(0x36FFE9), (z - 0.33) / 0.67);
            }
            ink = lerp_color(hex(0x68FDF0), ink, land);
            pg.stroke_weight(if row == 0 { 2.6 } else { 1.45 });
            pg.no_fill();
            pg.stroke(ink.with_alpha(alpha * (235.0 - 60.0 * z)));
            let row_sway = bend * 0.13 * (t * 0.55 + z * 5.0).sin();
            let amp0 = (82.0 + self.low * 24.0) * (1.0 - 0.52 * land);
            let octaves = 8.0 * detail + 1.0;
            self.points.clear();
            for j in 0..=samples {
                let u = 2.0 * j as f32 / samples as f32 - 1.0;
                let mut phi = u * TWO_PI;
                let clock = t * 0.86 - z * 2.4 + warp * 0.65 * (3.0 * phi - t + z * 4.0).sin();
                let (mut v, mut amp) = (0.0, amp0);
                for k in 0..=8 {
                    let kf = k as f32;
                    if kf > octaves {
                        break;
                    }
                    v += amp
                        * (1.0 + 8.0 * detail - kf).clamp(0.0, 1.0)
                        * (phi + clock * (1.0 + 0.28 * kf) + kf * kf * 1.73).sin();
                    phi *= 2.0;
                    amp *= 0.60; // spatial octave ratio, reset for each point
                }
                let hh = depth + v;
                let (mut x, mut y) = (u * (span + 4.0), hh);
                if arc > 0.001 {
                    let angle = u * arc + row_sway;
                    let radius = base_radius + lerp(-hh, 110.0 + hh, bend);
                    x = radius * angle.sin();
                    y = base_radius * (1.0 - bend) - radius * angle.cos();
                }
                self.points.push((x, y));
            }
            pg.polyline(&self.points);
        }
        pg.pop_matrix();
        pg.pop_style();
    }
}
