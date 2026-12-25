//! MuseumScene.pde, the "M Plus One Museum": five optical-illusion
//! exhibits (Ames room, endless stairs, peripheral drift, a bead sculpture
//! that only resolves into an eye from the front, a Droste zoom) behind a
//! brass proscenium. A closing pair of doors hides each change of room.
//! Hidden from the rotation in Java; reachable with --scene Museum.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Kind, Painter, Rgba};

const DRIFT_INK: [u32; 4] = [0x10142A, 0x3558AC, 0xFFFAE5, 0xEDB14A];

/// rectMode(CENTER)
fn rc(pg: &mut Painter, x: f32, y: f32, w: f32, h: f32) {
    pg.rect(x - w / 2.0, y - h / 2.0, w, h);
}

fn marble(pg: &mut Painter, x: f32, y: f32, r: f32, ink: Rgba) {
    pg.fill(ink.with_alpha(45.0));
    pg.circle(x, y, r * 2.4);
    pg.fill(ink);
    pg.circle(x, y, r * 2.0);
    pg.fill(Rgba::rgba(255.0, 255.0, 255.0, 190.0));
    pg.circle(x - r * 0.32, y - r * 0.37, r * 0.48);
}

pub struct MuseumScene {
    knobs: [Param; 2],
    tour: f32,
    motion: f32,
    pulse: f32,
    high: f32,
    mid: f32,
}

impl MuseumScene {
    pub fn new() -> Self {
        MuseumScene {
            knobs: [
                Param::new("Gallery (0 tour)", 0.0, 5.0, 0.0),
                Param::new("Seconds per room", 6.0, 36.0, 14.0),
            ],
            tour: 0.0,
            motion: 0.0,
            pulse: 0.0,
            high: 0.0,
            mid: 0.0,
        }
    }

    /// Interpolate from forced perspective to a plan view with equal radii.
    fn ames(&self, pg: &mut Painter) {
        let reveal = (1.8 * (self.motion * TWO_PI / 14.0 - 2.0).sin()).clamp(0.0, 1.0);
        pg.fill(hex(0x426076));
        pg.quad(
            -310.0,
            -160.0,
            310.0,
            -160.0,
            310.0,
            75.0 - 190.0 * reveal,
            -310.0,
            75.0,
        );
        for j in 0..6 {
            for i in 0..12 {
                pg.fill(hex(if (i + j) % 2 == 0 { 0xADC5BD } else { 0x294051 }));
                pg.begin_shape(Kind::Polygon);
                for k in 0..4 {
                    let u = (i + if k == 1 || k == 2 { 1 } else { 0 }) as f32 / 12.0;
                    let v = (j + if k >= 2 { 1 } else { 0 }) as f32 / 6.0;
                    pg.vertex(
                        (u - 0.5) * (620.0 + 120.0 * v),
                        75.0 + 118.0 * v - 190.0 * reveal * u * (1.0 - v),
                    );
                }
                pg.end_shape(true);
            }
        }
        for i in [-1.0f32, 1.0] {
            let x = i * 241.0 * (self.motion * TWO_PI / 7.0).cos();
            let r = 47.0 + x * 0.12 * (1.0 - reveal);
            let y = 99.0 - 150.0 * reveal * (0.5 + x / 620.0) - r - 24.0 * self.pulse;
            marble(
                pg,
                x,
                y + i * 22.0,
                r,
                hex(if i < 0.0 { 0xFF9669 } else { 0x6EE5DE }),
            );
        }
    }

    /// Each slab has a visible riser; the bead hops onto each next tread.
    fn stairs(&self, pg: &mut Painter) {
        let step = (self.motion * 4.0) % 32.0;
        let place = |a: f32| {
            (
                260.0 * ((a - 2.0).abs() - 1.0),
                114.0 * (1.0 - ((a + 1.0) % 4.0 - 2.0).abs()),
            )
        };
        for i in 0..32 {
            let (x, y) = place(i as f32 / 8.0);
            pg.fill(hex(0x39536A));
            rc(pg, x, y + 25.0, 65.0, 51.0);
            pg.fill(hex(0xEDBD79));
            rc(pg, x, y + 5.0, 65.0, 9.0);
            pg.fill(hex(0xEDE3C6));
            rc(pg, x, y, 65.0, 15.0);
        }
        let (x, y) = place(step / 8.0);
        marble(
            pg,
            x,
            y - 24.0 - 18.0 * (PI * (step % 1.0)).sin(),
            15.0 + 4.0 * self.pulse,
            hex(0xFF795A),
        );
    }

    /// Deliberately stationary. Alternating luminance order reverses drift.
    fn drift(&self, pg: &mut Painter) {
        for i in -2i32..=2 {
            for j in -1i32..=1 {
                let (x, y) = (i as f32 * 145.0, j as f32 * 133.0);
                for ring in (1..=3i32).rev() {
                    let r = ring as f32 * 21.0;
                    for k in 0..48i32 {
                        let (a, b) = (k as f32 * TWO_PI / 48.0, (k + 1) as f32 * TWO_PI / 48.0);
                        let idx = if (i + j + ring).rem_euclid(2) == 0 {
                            k
                        } else {
                            48 - k
                        };
                        pg.fill(hex(DRIFT_INK[(idx % 4) as usize]));
                        pg.quad(
                            x + r * a.cos(),
                            y + r * a.sin(),
                            x + r * b.cos(),
                            y + r * b.sin(),
                            x + (r - 21.0) * b.cos(),
                            y + (r - 21.0) * b.sin(),
                            x + (r - 21.0) * a.cos(),
                            y + (r - 21.0) * a.sin(),
                        );
                    }
                }
            }
        }
    }

    /// Beads scattered along sight lines; only the frontal view shows an eye.
    fn sculpture(&self, pg: &mut Painter) {
        let angle = 1.15 * (self.motion * PI / 7.0).sin().powi(3);
        for i in 0..288 {
            let a = i as f32 * TWO_PI / 96.0;
            let (x, y) = if i < 192 {
                (
                    276.0 * a.cos(),
                    (128.0 - (i / 96) as f32 * 15.0) * a.sin() * a.sin().abs(),
                )
            } else {
                (85.0 * a.cos(), 85.0 * a.sin())
            };
            let z = 175.0 * (i as f32 * 93.7).sin();
            pg.fill(hex(if i < 192 { 0xF4C285 } else { 0x66DFDC }));
            pg.circle(
                x * angle.cos() + z * angle.sin(),
                y + z * 0.3 * angle.sin(),
                7.0 + 3.0 * self.mid,
            );
        }
        marble(pg, 0.0, 0.0, 26.0 + 7.0 * self.pulse, hex(0x66DFDC));
    }

    fn droste(&self, pg: &mut Painter) {
        let zoom = 2f32.powf((self.motion / 3.0) % 1.0);
        for i in 0..9 {
            let w = 370.0 * zoom / 2f32.powi(i);
            if w > 370.0 {
                continue;
            }
            pg.fill(hex(0xE5B878));
            rc(pg, 0.0, 0.0, 2.0 * w, w);
            pg.fill(hex(0x22394B));
            rc(pg, 0.0, 0.0, 1.95 * w, 0.95 * w);
            pg.fill(hex(0x101B2A));
            pg.quad(
                -w * 0.96,
                w * 0.47,
                w * 0.96,
                w * 0.47,
                w * 0.5,
                w * 0.25,
                -w * 0.5,
                w * 0.25,
            );
            marble(pg, -w * 0.72, w * 0.16, w * 0.09, hex(0xFB9668));
            marble(
                pg,
                w * 0.72,
                w * (0.16 - 0.08 * self.pulse),
                w * 0.09,
                hex(0x62E3D7),
            );
        }
    }
}

impl Scene for MuseumScene {
    fn name(&self) -> &'static str {
        "MuseumScene"
    }

    // Hidden 2026-12-19 in Java: the user judged this proof of concept no
    // longer relevant. Kept, and reachable with --scene.
    fn in_rotation(&self) -> bool {
        false
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.knobs.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.tour = 0.0;
        self.motion = 0.0;
        self.pulse = 0.0;
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "M + 1 Museum".into(),
            "Ames / Steps / Drift / Eye / Droste".into(),
        ]
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let dt = f.clock.frame_seconds;
        let visit = self.knobs[1].value;
        self.tour = (self.tour + dt / visit) % 5.0;
        self.motion = (self.motion + dt) % 840.0;
        self.pulse = if f.beat_once() {
            1.0
        } else {
            self.pulse * (-6.0 * dt).exp()
        };
        self.high = f.audio.high;
        self.mid = f.audio.mid;
        let selected = self.knobs[0].value.round() as i32;
        let room = if selected == 0 {
            self.tour.floor() as i32
        } else {
            selected - 1
        };
        let (w, h) = (pg.width(), pg.height());
        pg.push_style();
        pg.push_matrix();
        pg.no_stroke();
        pg.background(hex(0x0C1422));
        pg.translate(w / 2.0, h / 2.0);
        let unit = (w / 960.0).min(h / 540.0);
        pg.scale(unit, unit);
        let edge = w / (2.0 * unit);
        // Receding ribs and lit floor strips.
        for i in (0..=12).rev() {
            let wd = 396.0 + (i * i * 3) as f32;
            pg.fill(hex(if i % 2 == 0 { 0x17293A } else { 0x233749 }));
            rc(pg, 0.0, 0.0, 2.0 * wd, wd * 1.1);
            pg.fill(hex(0xECC688).with_alpha(110.0 + 90.0 * self.high));
            rc(pg, 0.0, wd * 0.55, wd * 1.6, 2.0);
        }
        pg.fill(hex(0xD5AE70));
        rc(pg, 0.0, 0.0, 766.0, 414.0);
        pg.fill(hex(0x0F192B));
        rc(pg, 0.0, 0.0, 760.0, 408.0);
        match room {
            0 => self.ames(pg),
            1 => self.stairs(pg),
            2 => self.drift(pg),
            3 => self.sculpture(pg),
            _ => self.droste(pg),
        }
        let phase = self.tour % 1.0;
        let gate = if selected == 0 {
            (1.0 - phase.min(1.0 - phase) * visit * 2.0).max(0.0)
        } else {
            0.0
        };
        if gate > 0.0 {
            let span = edge * gate * gate;
            for side in [-1.0f32, 1.0] {
                pg.fill(hex(0x142134));
                rc(pg, side * (edge - span / 2.0), 0.0, span + 2.0, h / unit);
                pg.fill(hex(0xD5AE70));
                rc(pg, side * (edge - span), 0.0, 3.0, h / unit);
            }
        }
        for i in 0..5 {
            pg.fill(hex(if i == room { 0xFFD390 } else { 0x536579 }));
            rc(pg, (i - 2) as f32 * 21.0, -236.0, 14.0, 4.0);
        }
        pg.pop_matrix();
        pg.pop_style();
    }
}
