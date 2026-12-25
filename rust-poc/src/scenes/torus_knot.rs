//! TorusKnotScene.pde: a (p, q) torus knot in 3D, glowing with the bass
//! and orbiting faster with the mids.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::input::Pad;

const P_MIN: i32 = 2;
const P_MAX: i32 = 9;
const SEGMENTS: usize = 900;
const BASE_SCALE: f32 = 120.0;
const BEAT_SWELL_FRAMES: f32 = 6.0;
const BEAT_RISE: f32 = 0.25;
const BEAT_FADE: f32 = 0.06;
const BEAT_SCALE: f32 = 0.07;
const BEAT_GLOW: f32 = 0.25;
const BEAT_WASH: f32 = 0.35;
const BASS_SCALE: f32 = 0.14;

pub struct TorusKnotScene {
    p: i32,
    q: i32,
    azim: f32,
    elev: f32,
    dist: f32,
    target_dist: f32,
    rot_speed: f32,
    target_rot: f32,
    color_mode: usize,
    hue: f32,
    target_hue: f32,
    bass: f32,
    mid: f32,
    high: f32,
    beat: f32,
    swell_left: f32,
    curve: Vec<[f32; 3]>,
}

impl TorusKnotScene {
    pub fn new() -> Self {
        let mut s = TorusKnotScene {
            p: 2,
            q: 3,
            azim: 0.5,
            elev: 0.35,
            dist: 680.0,
            target_dist: 680.0,
            rot_speed: 0.004,
            target_rot: 0.004,
            color_mode: 0,
            hue: 0.0,
            target_hue: 0.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            beat: 0.0,
            swell_left: 0.0,
            curve: Vec::new(),
        };
        s.rebuild();
        s
    }

    fn rebuild(&mut self) {
        let (p, q) = (self.p as f32, self.q as f32);
        self.curve = (0..=SEGMENTS)
            .map(|i| {
                let phi = TWO_PI * i as f32 / SEGMENTS as f32;
                let r = (q * phi).cos() + 2.0;
                [
                    r * (p * phi).cos() * BASE_SCALE,
                    r * (p * phi).sin() * BASE_SCALE,
                    -(q * phi).sin() * BASE_SCALE,
                ]
            })
            .collect();
    }

    /// Winding numbers stay in 2..9 and never equal each other.
    fn change(&mut self, which_p: bool, new: i32) {
        let (cur, other) = if which_p {
            (self.p, self.q)
        } else {
            (self.q, self.p)
        };
        let mut n = new.clamp(P_MIN, P_MAX);
        if n == other {
            n = if n < cur {
                (n - 1).max(P_MIN)
            } else {
                (n + 1).min(P_MAX)
            };
        }
        if n != other && (P_MIN..=P_MAX).contains(&n) {
            if which_p {
                self.p = n;
            } else {
                self.q = n;
            }
            self.rebuild();
        }
    }

    fn seg_hue(&self, i: usize) -> f32 {
        let t = i as f32 / SEGMENTS as f32;
        match self.color_mode {
            0 => (self.hue + t * 300.0) % 360.0,
            1 => (self.hue + t * 60.0) % 360.0,
            2 => [180.0, 300.0, 60.0, 120.0][(t * 4.0) as usize % 4],
            _ => self.hue,
        }
    }

    fn reset_camera(&mut self) {
        self.azim = 0.5;
        self.elev = 0.35;
        self.target_dist = 680.0;
    }
}

impl Scene for TorusKnotScene {
    fn name(&self) -> &'static str {
        "TorusKnotScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        let a = f.audio;
        self.bass = lerp(self.bass, a.bass, c.ease(0.08));
        self.mid = lerp(self.mid, a.mid, c.ease(0.08));
        self.high = lerp(self.high, a.high, c.ease(0.08));
        if a.is_beat && c.new_tick() {
            self.swell_left = BEAT_SWELL_FRAMES / 60.0;
        }
        if self.swell_left > 0.0 {
            self.beat = lerp(self.beat, 1.0, c.ease(BEAT_RISE));
            self.swell_left -= c.frame_seconds;
        } else {
            self.beat = lerp(self.beat, 0.0, c.ease(BEAT_FADE));
        }
        self.dist = lerp(self.dist, self.target_dist, c.ease(0.06));
        self.hue = lerp(self.hue, self.target_hue, c.ease(0.04));
        self.rot_speed = lerp(self.rot_speed, self.target_rot, c.ease(0.05));
        self.azim += c.step_at60(self.rot_speed * (1.0 + self.mid * 2.5));
        let sm = 1.0 + self.bass * BASS_SCALE + self.beat * BEAT_SCALE;

        pg.background(Rgba::rgb(5.0, 5.0, 14.0));
        pg.push_style();
        pg.begin_3d();
        let (ex, ey, ez) = (
            self.dist * self.elev.cos() * self.azim.sin(),
            self.dist * self.elev.sin(),
            self.dist * self.elev.cos() * self.azim.cos(),
        );
        pg.camera(ex, ey, ez, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0);
        pg.perspective(PI / 3.5, pg.width() / pg.height(), 5.0, 6000.0);
        let glow = 0.55 + self.bass * 0.70 + self.beat * BEAT_GLOW + self.high * 0.35;
        let flash = self.beat * BEAT_WASH;
        pg.blend_mode(Blend::Add);
        pg.no_fill();
        let mono = self.color_mode == 3;
        let passes: [(f32, f32, f32, f32); 2] = [
            (
                10.0,
                if mono { 20.0 } else { 65.0 },
                (glow * 28.0 + flash * 25.0).min(100.0),
                12.0 + flash * 8.0,
            ),
            (
                2.2,
                if mono { 15.0 } else { 55.0 },
                (glow * 90.0 + self.high * 15.0 + flash * 40.0).min(100.0),
                80.0 + self.high * 15.0 + flash * 20.0,
            ),
        ];
        let k = &self.curve;
        for (weight, sat, bri, alpha) in passes {
            pg.stroke_weight(weight);
            for i in 0..SEGMENTS {
                pg.stroke(Rgba::hsb100(self.seg_hue(i), sat, bri, alpha));
                pg.line3(
                    k[i][0] * sm,
                    k[i][1] * sm,
                    k[i][2] * sm,
                    k[i + 1][0] * sm,
                    k[i + 1][1] * sm,
                    k[i + 1][2] * sm,
                );
            }
        }
        if self.high > 0.4 {
            pg.stroke_weight(0.8);
            for i in 0..SEGMENTS {
                pg.stroke(Rgba::hsb100(
                    (self.seg_hue(i) + 180.0) % 360.0,
                    30.0,
                    100.0,
                    self.high * 30.0,
                ));
                pg.line3(
                    k[i][0] * sm,
                    k[i][1] * sm,
                    k[i][2] * sm,
                    k[i + 1][0] * sm,
                    k[i + 1][1] * sm,
                    k[i + 1][2] * sm,
                );
            }
        }
        pg.end_3d();
        pg.blend_mode(Blend::Blend);

        let ts = f.ui_scale;
        let white = |a: f32| Rgba::rgba(255.0, 255.0, 255.0, a);
        pg.text_v(
            &format!("({}, {}) Torus Knot", self.p, self.q),
            18.0 * ts,
            14.0 * ts,
            20.0 * ts,
            0,
            1,
            white(180.0 + self.beat * 75.0 * BEAT_WASH),
        );
        let (p, q) = (self.p, self.q);
        pg.text_v(
            &format!(
                "r(\u{3c6}) = cos({q}\u{3c6})+2   x=r\u{b7}cos({p}\u{3c6})   y=r\u{b7}sin({p}\u{3c6})   z=-sin({q}\u{3c6})"
            ),
            18.0 * ts,
            40.0 * ts,
            10.0 * ts,
            0,
            1,
            white(75.0),
        );
        let names = ["Rainbow", "Heat", "Neon", "Mono"];
        let w = pg.width();
        pg.text_v(
            &format!("B \u{2192} {}", names[self.color_mode]),
            w - 14.0 * ts,
            14.0 * ts,
            10.0 * ts,
            2,
            1,
            white(110.0),
        );
        pg.text_v(
            &format!("[ ] p={p}   -= q={q}"),
            w - 14.0 * ts,
            28.0 * ts,
            10.0 * ts,
            2,
            1,
            white(110.0),
        );
        // the B / M / H audio bars
        let (bx, by, bw, bh, gap) = (
            18.0 * ts,
            pg.height() - 28.0 * ts,
            6.0 * ts,
            20.0 * ts,
            10.0 * ts,
        );
        let levels = [self.bass, self.mid, self.high];
        let cols = [
            Rgba::rgb(0.0, 180.0, 255.0),
            Rgba::rgb(0.0, 255.0, 120.0),
            Rgba::rgb(255.0, 80.0, 255.0),
        ];
        pg.no_stroke();
        for i in 0..3 {
            let x = bx + i as f32 * gap;
            let fh = bh * levels[i].clamp(0.0, 1.0);
            pg.fill(Rgba::rgba(40.0, 40.0, 40.0, 160.0));
            pg.round_rect(x, by, bw, bh, 2.0);
            pg.fill(cols[i]);
            if fh > 0.5 {
                pg.round_rect(x, by + bh - fh, bw, fh, 2.0);
            }
            pg.text_v(
                ["B", "M", "H"][i],
                x + bw * 0.5,
                by + bh + 2.0 * ts,
                7.0 * ts,
                1,
                1,
                white(80.0),
            );
        }
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if c.lb.pressed {
            self.change(true, self.p - 1);
        }
        if c.rb.pressed {
            self.change(true, self.p + 1);
        }
        if c.x.pressed {
            self.change(false, self.q - 1);
        }
        if c.y.pressed {
            self.change(false, self.q + 1);
        }
        if c.a.pressed {
            self.reset_camera();
            self.target_rot = 0.004;
        }
        if c.b.pressed {
            self.color_mode = (self.color_mode + 1) % 4;
        }
        let (lx, ly) = (stick(c.lx, w), stick(c.ly, h));
        if ly.abs() > 0.08 {
            self.target_dist = constrain(self.target_dist + ly * 12.0, 250.0, 1400.0);
        }
        if lx.abs() > 0.08 {
            self.target_hue = (self.target_hue + lx * 2.5 + 360.0) % 360.0;
        }
        let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
        if rx.abs() > 0.08 {
            self.azim += rx * 0.03;
        }
        if ry.abs() > 0.08 {
            self.elev = constrain(self.elev + ry * 0.025, -PI * 0.45, PI * 0.45);
        }
        if c.lt > 0.15 {
            self.target_rot = lerp(self.target_rot, 0.0005, 0.08);
        }
        if c.rt > 0.15 {
            self.target_rot = lerp(self.target_rot, 0.022, 0.08);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            '[' => self.change(true, self.p - 1),
            ']' => self.change(true, self.p + 1),
            '-' => self.change(false, self.q - 1),
            '=' => self.change(false, self.q + 1),
            'c' | 'C' => self.color_mode = (self.color_mode + 1) % 4,
            'r' | 'R' => self.reset_camera(),
            _ => {}
        }
    }

    fn on_enter(&mut self) {
        self.rebuild();
    }

    fn code_lines(&self) -> Vec<String> {
        let mut v = vec![format!("=== Torus Knot ({}, {}) ===", self.p, self.q)];
        v.extend(
            [
                "",
                "r(\u{3c6}) = cos(q\u{3c6}) + 2",
                "x = r\u{b7}cos(p\u{3c6})",
                "y = r\u{b7}sin(p\u{3c6})",
                "z = -sin(q\u{3c6})",
                "",
                "p \u{2260} q, gcd(p,q)=1 for knot.",
                "Shared factors \u{2192} link.",
                "p = q \u{2192} circle.",
                "",
                "Colour modes:",
                "  Rainbow / Heat / Neon / Mono",
                "",
                "Audio:",
                "  Bass  \u{2192} scale + glow",
                "  Mid   \u{2192} rotation speed",
                "  High  \u{2192} shimmer + brightness",
                "  Beat  \u{2192} gentle swell + soft glow",
                "",
                "[ ] p   -= q   C colour",
                "R  reset camera",
            ]
            .map(String::from),
        );
        v
    }
}
