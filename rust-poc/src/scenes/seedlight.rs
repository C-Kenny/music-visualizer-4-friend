//! SeedlightScene.pde, "Mathematics of Existence II": a sunflower model,
//! then a deliberate distortion. At 135 degrees the ninth seed repeats the
//! first bearing; near the golden angle, links 21 and 34 seeds apart wind
//! opposite ways. Over each cycle the seeds unfold, a flower opens, the
//! seeds change shape (round, square, triangle, the Original scene's fin,
//! a line) and a dream tints it all violet.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Kind, Painter, Rgba};
use crate::input::Pad;

const COUNT: usize = 720;
const STEPS: usize = 24;

pub struct SeedlightScene {
    sx: Vec<f32>,
    sy: Vec<f32>,
    knobs: [Param; 6],
    gx: [[f32; STEPS]; 5],
    gy: [[f32; STEPS]; 5],
    phase: f64,
    pulse: f32,
    glint: f32,
    mids: f32,
    rotation: f32,
    zoom: f32,
    twist: f32,
    beat_age: f32,
}

impl SeedlightScene {
    pub fn new() -> Self {
        // OriginalScene.drawBezierFins control points, recentred and traced
        // clockwise. The final segment runs the inner edge in reverse.
        let px = [
            -36.0, -36.0, 32.0, 68.0, 68.0, 20.0, -22.0, -22.0, -22.0, -10.0, -36.0, -36.0,
        ];
        let py = [
            -126.0, -126.0, -118.0, -52.0, -52.0, -74.0, -52.0, -52.0, -52.0, -88.0, -126.0, -126.0,
        ];
        let (mut gx, mut gy) = ([[0.0; STEPS]; 5], [[0.0; STEPS]; 5]);
        for j in 0..STEPS {
            let a = TWO_PI * j as f32 / STEPS as f32 - 2.15;
            gx[0][j] = 0.5 * a.cos();
            gy[0][j] = 0.5 * a.sin();
            for ty in 1..=2 {
                let sides = if ty == 1 { 4.0 } else { 3.0 };
                let pos = j as f32 * sides / STEPS as f32;
                let start = pos.floor() * TWO_PI / sides - 2.15;
                let end = start + TWO_PI / sides;
                let f = pos - pos.floor();
                gx[ty][j] = 0.69 * lerp(start.cos(), end.cos(), f);
                gy[ty][j] = 0.69 * lerp(start.sin(), end.sin(), f);
            }
            let k = j / 8 * 4;
            let u = (j % 8) as f32 / 8.0;
            gx[3][j] = (bezier_point(px[k], px[k + 1], px[k + 2], px[k + 3], u) - 3.0) / 74.0;
            gy[3][j] = (bezier_point(py[k], py[k + 1], py[k + 2], py[k + 3], u) + 78.0) / 74.0;
            gx[4][j] = 1.12 * a.cos();
            gy[4][j] = 0.078 * a.sin();
        }
        SeedlightScene {
            sx: vec![0.0; COUNT],
            sy: vec![0.0; COUNT],
            knobs: [
                Param::new("Cycle seconds", 20.0, 80.0, 32.0),
                Param::new("Angle offset (degrees)", -0.5, 0.5, 0.0),
                Param::new("Spiral distortion", 0.0, 2.0, 1.0),
                Param::new("Shape (0 auto, 1 round, 5 line)", 0.0, 5.0, 0.0),
                Param::new("Zoom", 0.55, 2.2, 1.0),
                Param::new("Rotation", -PI, PI, 0.0),
            ],
            gx,
            gy,
            phase: 0.0,
            pulse: 0.0,
            glint: 0.0,
            mids: 0.0,
            rotation: 0.0,
            zoom: 1.0,
            twist: 1.0,
            beat_age: 2.0,
        }
    }

    fn draw_seed(&self, pg: &mut Painter, i: usize, d: f32, ink: Rgba, shape_mix: f32, turn: f32) {
        let (x, y) = (self.sx[i], self.sy[i]);
        pg.fill(ink.with_alpha(38.0 * (1.0 - shape_mix.min(1.0))));
        if shape_mix < 1.0 {
            pg.ellipse(x, y, d * 1.7, d * 1.7);
        }
        pg.fill(ink);
        if shape_mix <= 0.0 {
            pg.ellipse(x, y, d, d);
        } else {
            let from = (shape_mix.floor() as usize).min(3);
            let blend = shape_mix - from as f32;
            let (c, s) = (d * turn.cos(), d * turn.sin());
            // The round, square and triangle outlines wind around the
            // centre in order; the fin can fold inward, so it is a polygon.
            let fan = shape_mix <= 2.0;
            if fan {
                pg.begin_shape(Kind::TriangleFan);
                pg.vertex(x, y);
            } else {
                pg.begin_shape(Kind::Polygon);
            }
            let vertices = if fan { STEPS + 1 } else { STEPS };
            for k in 0..vertices {
                let j = if k == STEPS { 0 } else { k };
                let u = lerp(self.gx[from][j], self.gx[from + 1][j], blend);
                let v = lerp(self.gy[from][j], self.gy[from + 1][j], blend);
                pg.vertex(x + c * u - s * v, y + s * u + c * v);
            }
            pg.end_shape(!fan);
        }
        if shape_mix < 1.0 {
            pg.fill(hex(0xFFFBDD).with_alpha(180.0 * (1.0 - shape_mix)));
            pg.ellipse(x - d * 0.14, y - d * 0.19, d * 0.3, d * 0.3);
        }
    }
}

impl Scene for SeedlightScene {
    fn name(&self) -> &'static str {
        "SeedlightScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.knobs.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.phase = 0.0;
        self.pulse = 0.0;
        self.glint = 0.0;
        self.mids = 0.0;
        self.rotation = self.knobs[5].value;
        self.zoom = self.knobs[4].value;
        self.twist = self.knobs[2].value;
        self.beat_age = 2.0;
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let [k0, _, k2, k3, k4, k5] = &mut self.knobs;
        route_sticks(c, w, h, &mut [k5, k4, k2, k3, k0], false);
        if c.a.pressed {
            self.beat_age = 0.0;
        }
        if c.b.pressed {
            for k in self.knobs.iter_mut() {
                k.reset();
            }
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "Seedlight".into(),
            "radius = spacing * sqrt(n)".into(),
            "golden angle = 180 * (3 - sqrt(5))".into(),
        ]
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        let k = |i: usize, s: &Self| s.knobs[i].value;
        self.phase = (self.phase + (c.frame_seconds / k(0, self)) as f64) % 1.0;
        let t = self.phase as f32 * 32.0;
        self.pulse = lerp(self.pulse, a.bass.clamp(0.0, 1.0), c.ease(0.14));
        self.glint = lerp(self.glint, a.high.clamp(0.0, 1.0), c.ease(0.18));
        self.mids = lerp(self.mids, a.mid.clamp(0.0, 1.0), c.ease(0.11));
        self.rotation = lerp(self.rotation, k(5, self), c.ease(0.15));
        self.zoom = lerp(self.zoom, k(4, self), c.ease(0.15));
        self.twist = lerp(self.twist, k(2, self), c.ease(0.14));
        self.beat_age = if f.beat_once() {
            0.0
        } else {
            (self.beat_age + c.frame_seconds).min(2.0)
        };
        let unfold = ramp(2.0, 10.0, t) * (1.0 - ramp(28.0, 32.0, t));
        let flower = ramp(8.0, 13.0, t) * (1.0 - ramp(25.0, 30.0, t));
        let dream = ramp(17.0, 22.0, t) * (1.0 - ramp(24.0, 29.0, t));
        let spin = TWO_PI * t / 32.0;
        let step_angle = lerp(135.0, 180.0 * (3.0 - 5f32.sqrt()), unfold) + k(1, self);
        let size = (1.0 + 0.18 * self.pulse) * (1.0 + 0.37 * dream);
        let (w, h) = (pg.width(), pg.height());
        pg.push_matrix();
        pg.push_style();
        pg.background(hex(0x030916));
        pg.translate(w * 0.5, h * 0.5);
        pg.rotate(self.rotation);
        let zs = self.zoom * (h / 720.0).min(w / 760.0);
        pg.scale(zs, zs);
        pg.no_stroke();
        let haze = lerp_color(hex(0x0E7068), hex(0x7825CA), dream).with_alpha(5.0);
        for i in (1..=36).rev() {
            pg.fill(haze);
            let d = i as f32 * 25.0;
            pg.ellipse(0.0, 0.0, d, d);
        }
        for i in 1..=260 {
            let fi = i as f32;
            let a = fi * 2.39996 + spin;
            let r = 285.0 + 490.0 * (0.5 + 0.5 * (fi * 32.7 + spin).sin());
            let d = 1.2 + 1.1 * (fi + spin * 4.0).sin();
            pg.fill(hex(0x9EEBFF).with_alpha(90.0 + 80.0 * self.glint));
            pg.ellipse(r * a.cos(), r * a.sin(), d, d);
        }
        if flower > 0.001 {
            // Three overlapping whorls of tapered facets.
            for layer in (0..=2).rev() {
                let lf = layer as f32;
                for i in 0..34 {
                    let a = TWO_PI * (i as f32 + lf * 0.39) / 34.0
                        + spin
                        + 0.11 * (3.0 * spin + lf).sin() * dream;
                    let length = (60.0 + lf * 39.0 + 18.0 * (5.0 * a - 3.0 * spin).sin())
                        * flower
                        * (1.0 + 0.38 * self.mids);
                    let root = 196.0 * size;
                    let tip = root + length * size;
                    let bend = a + 0.12 * (3.0 * a + spin).sin() * dream;
                    let (mx, my) = (
                        (root + tip) * 0.5 * bend.cos(),
                        (root + tip) * 0.5 * bend.sin(),
                    );
                    let wd = 24.0 * size * flower;
                    for side in [-1.0f32, 1.0] {
                        let gold = hex(if side < 0.0 { 0xF47B21 } else { 0xFFCE48 });
                        let violet = hex(if side < 0.0 { 0x7028CF } else { 0xFA4DB0 });
                        pg.fill(
                            lerp_color(gold, violet, dream)
                                .with_alpha(flower * (224.0 - lf * 43.0)),
                        );
                        pg.triangle(
                            root * a.cos(),
                            root * a.sin(),
                            mx + side * wd * a.sin(),
                            my - side * wd * a.cos(),
                            tip * bend.cos(),
                            tip * bend.sin(),
                        );
                    }
                }
            }
        }
        for i in 0..COUNT {
            let fi = i as f32 / COUNT as f32;
            let mut r = fi.sqrt() * 219.0 * size;
            let mut a = spin + ((i as f32 * step_angle) % 360.0) * PI / 180.0;
            let ripple = (6.0 * a + fi * 9.0 - spin * 8.0).sin();
            let distortion = dream * self.twist + 0.65 * (self.twist - 1.0) + 0.32 * self.mids;
            a += distortion * (1.4 * fi + 0.06 * ripple);
            r *= 1.0 + 0.095 * distortion * ripple;
            self.sx[i] = r * a.cos();
            self.sy[i] = r * a.sin();
        }
        for stride in [21usize, 34] {
            let start = if stride == 21 { 10.0 } else { 13.0 };
            let strength = ramp(start, start + 1.0, t) * (1.0 - ramp(start + 3.0, start + 5.0, t));
            if strength <= 0.0 {
                continue;
            }
            pg.stroke_weight(1.5);
            let ink = hex(if stride == 21 { 0x64FFF0 } else { 0xFFD675 });
            for i in stride..COUNT {
                pg.stroke(ink.with_alpha(
                    strength * (110.0 + 90.0 * (i as f32 * 0.018 - spin * 15.0).cos()),
                ));
                pg.line(
                    self.sx[i - stride],
                    self.sy[i - stride],
                    self.sx[i],
                    self.sy[i],
                );
            }
        }
        pg.no_stroke();
        let shape_knob = k(3, self);
        for i in 0..COUNT {
            let fi = i as f32 / COUNT as f32;
            let light = 0.5 + 0.5 * (22.0 * fi.sqrt() - spin * 12.0).cos();
            // A soft crest crosses the disk in 360 ms, whatever the cycle speed.
            let to_wave = (fi.sqrt() + 0.24 - 2.8 * self.beat_age) * 4.0;
            let wave = (-to_wave * to_wave).exp();
            let d =
                size * (4.0 + 6.0 * unfold + 3.0 * light + 4.0 * self.glint) * (1.0 + 0.48 * wave);
            let amber = lerp_color(hex(0xFF9B39), hex(0xFFF6B7), light);
            let ocean = lerp_color(hex(0x11698B), hex(0x55FFE7), light);
            let mut ink = lerp_color(amber, ocean, ramp(0.04, 0.85, fi));
            ink = lerp_color(ink, lerp_color(hex(0xE835B7), hex(0x95FFFF), light), dream);
            // A wave of shapes travels from the heart to the tips.
            let local = t - 1.8 * fi;
            let mut morph = ramp(9.0, 11.0, local)
                + ramp(12.0, 14.0, local)
                + ramp(15.0, 17.0, local)
                + ramp(20.0, 22.0, local)
                - ramp(23.0, 25.0, local)
                - 3.0 * ramp(25.0, 29.0, local);
            // Ease out of the automatic cycle so small idle knob drift
            // cannot snap every seed to round.
            morph = lerp(
                morph,
                (shape_knob - 1.0).max(0.0),
                ramp(0.0, 1.0, shape_knob),
            );
            let bearing = self.sy[i].atan2(self.sx[i]);
            let turn = bearing + spin * 2.0 + fi * 3.0 + self.pulse * 0.75;
            let morph = morph.clamp(0.0, 4.0);
            // Selected seeds open into opposing leaves around a bright core.
            let bloom = ramp(0.12, 0.85, self.mids + 0.85 * wave);
            let leaves = i % 5 == 0 && bloom > 0.01;
            if leaves {
                pg.push_matrix();
                pg.translate(self.sx[i], self.sy[i]);
                pg.rotate(turn);
                pg.fill(lerp_color(ink, hex(0x8E6AFF), 0.5).with_alpha(190.0 * bloom));
                for _ in 0..2 {
                    pg.rotate(PI);
                    let span = d * bloom;
                    pg.triangle(
                        0.3 * d,
                        0.0,
                        0.7 * d,
                        -0.42 * span,
                        0.45 * d + 0.95 * span,
                        0.22 * span,
                    );
                }
                pg.pop_matrix();
            }
            self.draw_seed(
                pg,
                i,
                d,
                lerp_color(ink, hex(0xFFFDE2), 0.8 * wave),
                morph,
                turn,
            );
            if leaves {
                pg.fill(hex(0xFFFDE2).with_alpha(235.0 * bloom));
                pg.ellipse(self.sx[i], self.sy[i], 0.38 * d, 0.38 * d);
            }
        }
        pg.pop_style();
        pg.pop_matrix();
    }
}
