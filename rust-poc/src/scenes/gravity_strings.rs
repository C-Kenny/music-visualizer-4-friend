//! GravityStringsScene.pde: strings stretched between anchors on a ring
//! (or a shape), sagging under a gravity that follows the loudness and
//! plucked by the kick, snare and hats. Left alone, it runs its own show:
//! every four beats it changes something (spread, shape, strings, wells,
//! magnetic curl). Gravity wells orbit and bend the sag; beats send
//! ripples out that make strings under them sag more.

use super::skybox::{AUTO_NAMES, Skybox};
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Kind, Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::rng::Rng;

const MAX_SKIP: usize = 10;
const SUBDIVISIONS: usize = 32;
const SPRING_K: f32 = 0.03;
const DAMPING: f32 = 0.93;
const SAG_SCALE: f32 = 0.14;
const STEP_ROUNDING_SLACK: f32 = 0.001;
const MAX_SAG_CATCH_UP_TICKS: i32 = 4;
const SHAPE_NAMES: [&str; 8] = [
    "Ring",
    "Tetra",
    "Cube",
    "Octa",
    "Dodeca",
    "Icosa",
    "Hexagram",
    "JacobsLadder",
];
const PRESET_NAMES: [&str; 6] = [
    "AllSkips",
    "Adjacent",
    "Star",
    "Hexagram",
    "JacobsLadder",
    "AllPairs",
];
const BEATS_PER_PHRASE: i32 = 4;
const PHRASES_PER_SECTION: i32 = 2;
const STICK_DEADZONE: f32 = 0.08;
const HANDS_OFF_SECONDS: f32 = 4.0;
const SPREAD_NARROWEST: f32 = 0.62;
const SPREAD_WIDEST: f32 = 1.22;
const SPREAD_GLIDE: f32 = 0.025;
const QUIET_GRAVITY: f32 = 0.35;
const LOUD_GRAVITY: f32 = 2.6;
const LOUDNESS_FOLLOW: f32 = 0.03;
const LOUDNESS_FULL: f32 = 0.55;
const KICK_PLUCK: f32 = 2.4;
const SNARE_PLUCK: f32 = 1.6;
const HATS_PLUCK: f32 = 0.7;
const BEAT_PLUCK_HANDS_OFF: f32 = 0.9;
const MAX_RIPPLES: usize = 8;
const CHANGE_KINDS: i32 = 6;

pub struct GravityStringsScene {
    num_anchors: i32,
    phase: f32,
    pulse: f32,
    rotation: f32,
    gravity: f32,
    sag: [f32; MAX_SKIP],
    sag_vel: [f32; MAX_SKIP],
    steps_done: i32,
    shape_idx: usize,
    preset_idx: usize,
    well_count: usize,
    magnetic: bool,
    tethered: bool,
    skybox_on: bool,
    skybox_idx: i32,
    skybox: Option<Skybox>,
    cam_y: f32,
    beats_this_phrase: i32,
    phrases_done: i32,
    since_stick: f32,
    steering: bool,
    spread: f32,
    spread_target: f32,
    loudness: f32,
    last_change: String,
    last_kind: i32,
    well_phase: f32,
    well_spin: f32,
    polarity: f32,
    ripple_r: [f32; MAX_RIPPLES],
    ripple_age: [f32; MAX_RIPPLES],
    ripple_head: usize,
    sin_t_pi: Vec<f32>,
    sin_t_pi_h: Vec<[f32; MAX_SKIP + 1]>,
    rng: Rng,
}

impl GravityStringsScene {
    pub fn new(rng: &mut Rng) -> Self {
        let sin_t_pi = (0..=SUBDIVISIONS)
            .map(|s| (s as f32 / SUBDIVISIONS as f32 * PI).sin())
            .collect();
        let sin_t_pi_h = (0..=SUBDIVISIONS)
            .map(|s| {
                let t = s as f32 / SUBDIVISIONS as f32;
                let mut row = [0.0; MAX_SKIP + 1];
                for (h, v) in row.iter_mut().enumerate().skip(1) {
                    *v = (t * PI * h as f32).sin();
                }
                row
            })
            .collect();
        GravityStringsScene {
            num_anchors: 8,
            phase: 0.0,
            pulse: 0.0,
            rotation: 0.0,
            gravity: 1.0,
            sag: [0.0; MAX_SKIP],
            sag_vel: [0.0; MAX_SKIP],
            steps_done: 0,
            shape_idx: 0,
            preset_idx: 0,
            well_count: 0,
            magnetic: false,
            tethered: false,
            skybox_on: false,
            skybox_idx: 0,
            skybox: None,
            cam_y: 0.0,
            beats_this_phrase: 0,
            phrases_done: 0,
            since_stick: HANDS_OFF_SECONDS,
            steering: false,
            spread: 1.0,
            spread_target: 1.0,
            loudness: 0.0,
            last_change: String::new(),
            last_kind: -1,
            well_phase: 0.0,
            well_spin: 0.012,
            polarity: 1.0,
            ripple_r: [0.0; MAX_RIPPLES],
            ripple_age: [0.0; MAX_RIPPLES],
            ripple_head: 0,
            sin_t_pi,
            sin_t_pi_h,
            rng: Rng::new(rng.next_u64()),
        }
    }

    fn hands_on(&self) -> bool {
        self.since_stick < HANDS_OFF_SECONDS
    }

    fn anchor_count_for_shape(idx: usize, fallback: i32) -> i32 {
        match idx {
            1 => 4,
            2 => 8,
            3 => 6,
            4 | 5 => 12,
            6 => 6,
            7 => 8,
            _ => fallback.clamp(4, 14),
        }
    }

    fn cycle_shape(&mut self, d: i32) {
        let n = SHAPE_NAMES.len() as i32;
        self.shape_idx = (self.shape_idx as i32 + d + n).rem_euclid(n) as usize;
        if self.shape_idx != 0 {
            self.preset_idx = 0;
        }
        self.num_anchors = Self::anchor_count_for_shape(self.shape_idx, self.num_anchors);
    }

    fn pluck(&mut self, strength: f32) {
        for (i, v) in self.sag_vel.iter_mut().enumerate() {
            *v -= strength + i as f32 * 0.2;
        }
    }

    fn pluck_range(&mut self, strength: f32, from: f32, to: f32) {
        let longest = (self.num_anchors / 2).max(1);
        let first = ((from * (longest - 1) as f32).round() as i32).clamp(0, MAX_SKIP as i32 - 1);
        let last = ((to * (longest - 1) as f32).round() as i32).clamp(first, MAX_SKIP as i32 - 1);
        for i in first..=last {
            self.sag_vel[i as usize] -= strength;
        }
    }

    fn direct_phrase(&mut self) {
        self.beats_this_phrase += 1;
        if self.beats_this_phrase < BEATS_PER_PHRASE {
            return;
        }
        self.beats_this_phrase = 0;
        self.phrases_done += 1;
        let section = self.phrases_done % PHRASES_PER_SECTION == 0;
        self.last_change = self.make_change(-1);
        if section {
            let more = self.make_change(self.last_kind);
            self.last_change += &format!(" + {more}");
        }
    }

    fn make_change(&mut self, avoid: i32) -> String {
        let mut kind;
        loop {
            kind = self.rng.random(CHANGE_KINDS as f32) as i32;
            if !(kind == avoid || kind == self.last_kind && self.rng.next_f32() < 0.7) {
                break;
            }
        }
        self.last_kind = kind;
        match kind {
            0 => {
                self.spread_target = self.rng.range(SPREAD_NARROWEST, SPREAD_WIDEST);
                format!("spread {}", nf(self.spread_target, 2))
            }
            1 => {
                if self.shape_idx == 0 {
                    let d = if self.rng.next_f32() < 0.5 { -2 } else { 2 };
                    self.num_anchors = (self.num_anchors + d).clamp(4, 14);
                    return format!("anchors {}", self.num_anchors);
                }
                self.cycle_shape(1);
                format!("shape {}", SHAPE_NAMES[self.shape_idx])
            }
            2 => {
                let d = if self.rng.next_f32() < 0.5 { -1 } else { 1 };
                self.cycle_shape(d);
                format!("shape {}", SHAPE_NAMES[self.shape_idx])
            }
            3 => {
                let n = PRESET_NAMES.len();
                self.preset_idx =
                    (self.preset_idx + 1 + self.rng.random((n - 1) as f32) as usize) % n;
                format!("strings {}", PRESET_NAMES[self.preset_idx])
            }
            4 => {
                self.well_count = (self.well_count + 1 + self.rng.random(3.0) as usize) % 5;
                format!("wells {}", self.well_count)
            }
            _ => {
                self.magnetic = !self.magnetic;
                format!("magnetic {}", if self.magnetic { "on" } else { "off" })
            }
        }
    }

    fn pairs(idx: usize, n: i32) -> Vec<(i32, i32)> {
        let mut out = Vec::new();
        let max_skip = n / 2;
        match idx {
            1 => (0..n).for_each(|i| out.push((i, (i + 1) % n))),
            2 => (0..n).for_each(|i| out.push((i, (i + 2) % n))),
            3 => (0..n).for_each(|i| out.push((i, (i + (n / 3).max(1)) % n))),
            4 => {
                for i in 0..n - 1 {
                    out.push((i, i + 1));
                }
                for i in (0..(n - 2).max(0)).step_by(2) {
                    out.push((i, i + 2));
                }
            }
            5 => {
                for i in 0..n {
                    for j in i + 1..n {
                        out.push((i, j));
                    }
                }
            }
            _ => {
                for skip in 1..=max_skip {
                    for i in 0..n {
                        out.push((i, (i + skip) % n));
                    }
                }
            }
        }
        out
    }

    fn layout(&self, w: f32, h: f32, r: f32) -> Vec<(f32, f32)> {
        let (cx, cy) = (w / 2.0, h / 2.0);
        let n = self.num_anchors;
        (0..n)
            .map(|i| {
                let fi = i as f32;
                let nf = n as f32;
                match self.shape_idx {
                    6 => {
                        let a = TWO_PI * fi / nf + self.rotation + (i % 2) as f32 * PI / nf;
                        (cx + a.cos() * r, cy + a.sin() * r)
                    }
                    7 => {
                        let t = fi / (n - 1).max(1) as f32;
                        (
                            cx + if i % 2 == 0 { -r * 0.6 } else { r * 0.6 },
                            cy - r + t * r * 2.0,
                        )
                    }
                    _ => {
                        let tilt = self.shape_idx as f32 * 0.18;
                        let a = TWO_PI * fi / nf + self.rotation;
                        (
                            cx + a.cos() * r,
                            cy + a.sin() * r * tilt.cos() + a.sin() * tilt.sin() * r * 0.3,
                        )
                    }
                }
            })
            .collect()
    }

    /// The string's points (and where a tethered solid hangs).
    #[allow(clippy::too_many_arguments)]
    fn path(
        &self,
        w: f32,
        h: f32,
        (x1, y1): (f32, f32),
        (x2, y2): (f32, f32),
        amp: f32,
        skip: usize,
        index: i32,
        sag: f32,
        wells: &[(f32, f32)],
        pts: &mut Vec<(f32, f32)>,
    ) -> Option<(f32, f32)> {
        let (dx, dy) = (x2 - x1, y2 - y1);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 0.001 {
            return None;
        }
        let (nx, ny) = (-dy / len, dx / len);
        let (mx, my) = ((x1 + x2) * 0.5, (y1 + y2) * 0.5);
        let (mut pull_x, mut pull_y) = (0.0, 1.0);
        if !wells.is_empty() {
            let (mut sx, mut sy) = (0.0, 0.0);
            for (k, &(wx, wy)) in wells.iter().enumerate() {
                let pol = if k % 2 == 0 {
                    self.polarity
                } else {
                    -self.polarity
                };
                let (vx, vy) = (wx - mx, wy - my);
                let d = (vx * vx + vy * vy).sqrt().max(20.0);
                sx += pol * vx / d;
                sy += pol * vy / d;
            }
            let pl = (sx * sx + sy * sy).sqrt().max(0.001);
            pull_x = sx / pl;
            pull_y = sy / pl;
        }
        let mut ripple = 0.0;
        let from_centre = ((mx - w / 2.0).powi(2) + (my - h / 2.0).powi(2)).sqrt();
        for i in 0..MAX_RIPPLES {
            if self.ripple_age[i] > 0.0 {
                let d = (from_centre - self.ripple_r[i]).abs();
                if d < 80.0 {
                    ripple += (1.0 - d / 80.0) * (self.ripple_age[i] / 60.0) * 1.5;
                }
            }
        }
        let phase_off = self.phase * (1.0 + skip as f32 * 0.3) + index as f32 * 0.5;
        pts.clear();
        for s in 0..=SUBDIVISIONS {
            let t = s as f32 / SUBDIVISIONS as f32;
            let (bx, by) = (lerp(x1, x2, t), lerp(y1, y2, t));
            let mut vib = 0.0;
            for hh in 1..=skip {
                vib += self.sin_t_pi_h[s][hh] * (phase_off * hh as f32).sin() * amp / hh as f32;
            }
            let sag_mag = self.sin_t_pi[s] * sag * len * SAG_SCALE * (1.0 + ripple);
            let (ox, oy) = if self.magnetic {
                let curl = (t * TWO_PI + self.phase * 2.0).sin() * sag * len * SAG_SCALE * 0.6;
                (nx * (vib + curl), ny * (vib + curl))
            } else {
                (nx * vib + pull_x * sag_mag, ny * vib + pull_y * sag_mag)
            };
            pts.push((bx + ox, by + oy));
        }
        let sag_mid = sag * len * SAG_SCALE * (1.0 + ripple);
        Some((mx + pull_x * sag_mid, my + pull_y * sag_mid))
    }

    fn polyline(pg: &mut Painter, pts: &[(f32, f32)]) {
        pg.begin_shape(Kind::Polygon);
        for &(x, y) in pts {
            pg.vertex(x, y);
        }
        pg.end_shape(false);
    }
}

impl Scene for GravityStringsScene {
    fn name(&self) -> &'static str {
        "GravityStringsScene"
    }

    fn on_enter(&mut self) {
        let k = 1 + self.rng.random((SHAPE_NAMES.len() - 1) as f32) as i32;
        self.cycle_shape(k);
        self.beats_this_phrase = BEATS_PER_PHRASE - 2;
        self.phrases_done = 0;
        self.last_change.clear();
        self.steering = false;
        self.since_stick = HANDS_OFF_SECONDS;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        let (w, h) = (pg.width(), pg.height());
        pg.background(Rgba::gray(0.0));
        if self.skybox_on {
            let sky = self.skybox.get_or_insert_with(|| {
                let mut s = Skybox::new();
                s.load(self.skybox_idx, f.song_name);
                s
            });
            self.cam_y += c.step_at60(0.0008 + a.bass * 0.002);
            pg.push_style();
            pg.begin_3d();
            pg.translate3(w / 2.0, h / 2.0, 0.0);
            pg.rotate_x(0.1);
            pg.rotate_y(self.cam_y);
            sky.draw(pg);
            pg.end_3d();
            pg.pop_style();
        }
        self.since_stick += c.frame_seconds;
        let hands_off = !self.hands_on();
        if f.beat_once() {
            self.pulse = 1.0;
            self.rotation += 0.08;
            self.pluck(if hands_off { BEAT_PLUCK_HANDS_OFF } else { 2.2 });
            self.ripple_r[self.ripple_head] = w.min(h) * 0.05;
            self.ripple_age[self.ripple_head] = 60.0;
            self.ripple_head = (self.ripple_head + 1) % MAX_RIPPLES;
            self.polarity = -self.polarity;
            if hands_off {
                self.direct_phrase();
            }
        }
        if hands_off {
            if c.new_tick() {
                let l = &a.lanes;
                let (k, s, hh) = (l.kick.hit, l.snare.hit, l.hats.hit);
                if k {
                    self.pluck_range(KICK_PLUCK, 0.6, 1.0);
                }
                if s {
                    self.pluck_range(SNARE_PLUCK, 0.3, 0.7);
                }
                if hh {
                    self.pluck_range(HATS_PLUCK, 0.0, 0.3);
                }
            }
            self.loudness = lerp(
                self.loudness,
                (a.master / LOUDNESS_FULL).clamp(0.0, 1.0),
                c.ease(LOUDNESS_FOLLOW),
            );
            self.gravity = lerp(QUIET_GRAVITY, LOUD_GRAVITY, self.loudness);
        }
        self.spread = lerp(
            self.spread,
            if hands_off { self.spread_target } else { 1.0 },
            c.ease(SPREAD_GLIDE),
        );
        let max_skip = (self.num_anchors / 2) as usize;
        // fixed 60 Hz sag physics
        let by_now = (c.scene_seconds * 60.0 + STEP_ROUNDING_SLACK).floor() as i32;
        if by_now < self.steps_done {
            self.steps_done = 0;
        }
        let due = (by_now - self.steps_done).min(MAX_SAG_CATCH_UP_TICKS);
        self.steps_done = by_now;
        for _ in 0..due.max(0) {
            for si in 0..max_skip.min(MAX_SKIP) {
                self.sag_vel[si] += self.gravity * 0.02;
                self.sag_vel[si] -= self.sag[si] * SPRING_K;
                self.sag_vel[si] *= DAMPING;
                self.sag[si] = (self.sag[si] + self.sag_vel[si]).clamp(-4.0, 4.0);
            }
        }
        self.pulse *= c.decay(0.88);
        self.phase += c.step_at60(0.04);
        self.rotation += c.step_at60(0.002);
        self.well_phase += c.step_at60(self.well_spin);
        for i in 0..MAX_RIPPLES {
            if self.ripple_age[i] > 0.0 {
                self.ripple_r[i] += c.step_at60(8.0 + a.bass * 4.0);
                self.ripple_age[i] -= c.step_at60(1.0);
            }
        }
        let base_r = w.min(h) * 0.38;
        let r = base_r * self.spread * (1.0 + self.pulse * 0.08);
        let anchors = self.layout(w, h, r);
        let wells: Vec<(f32, f32)> = (0..self.well_count)
            .map(|k| {
                let ang = self.well_phase + TWO_PI * k as f32 / self.well_count.max(1) as f32;
                (
                    w / 2.0 + ang.cos() * base_r * 0.45,
                    h / 2.0 + ang.sin() * base_r * 0.45,
                )
            })
            .collect();
        let pairs = Self::pairs(self.preset_idx, self.num_anchors);
        pg.push_style();
        pg.no_fill();
        let n = self.num_anchors;
        let ms = max_skip.max(1) as f32;
        let mut pts = Vec::with_capacity(SUBDIVISIONS + 1);
        for (p, &(i, j)) in pairs.iter().enumerate() {
            let skip = (((j - i) + n) % n).min(max_skip as i32).max(1) as usize;
            let band = (p * 7) % a.spectrum.len();
            let amp = a.spectrum[band] * 3.0;
            let sk = skip as f32;
            let hue = map(sk, 1.0, ms, 270.0, 180.0);
            let alpha = map(sk, 1.0, ms, 240.0, 160.0);
            let weight = map(sk, 1.0, ms, 4.0, 1.8);
            let sag = self.sag[(skip - 1).min(MAX_SKIP - 1)];
            let Some(tether) = self.path(
                w,
                h,
                anchors[i as usize],
                anchors[j as usize],
                amp,
                skip,
                i,
                sag,
                &wells,
                &mut pts,
            ) else {
                continue;
            };
            pg.stroke(Rgba::rgba(0.0, 0.0, 0.0, 180.0));
            pg.stroke_weight(weight + 2.5);
            Self::polyline(pg, &pts);
            pg.stroke(Rgba::hsb(hue.trunc(), 210.0, 255.0, alpha.trunc()));
            pg.stroke_weight(weight);
            Self::polyline(pg, &pts);
            if self.tethered {
                let rr = 8.0 + sk * 2.0;
                pg.stroke(Rgba::rgba(255.0, 255.0, 255.0, 160.0));
                pg.stroke_weight(1.0);
                let sides = (skip as i32 + 2).clamp(3, 8);
                let poly: Vec<(f32, f32)> = (0..sides)
                    .map(|k| {
                        let ang = TWO_PI * k as f32 / sides as f32 + self.phase * 0.5;
                        (tether.0 + ang.cos() * rr, tether.1 + ang.sin() * rr)
                    })
                    .collect();
                pg.shape(&poly, true);
            }
        }
        pg.no_stroke();
        let glow = 6.0 + self.pulse * 22.0;
        for &(x, y) in &anchors {
            pg.fill(Rgba::rgba(255.0, 220.0, 80.0, 70.0));
            pg.ellipse(x, y, glow * 2.0, glow * 2.0);
            pg.fill(Rgba::rgb(255.0, 240.0, 160.0));
            pg.ellipse(x, y, glow * 0.4, glow * 0.4);
        }
        for (k, &(x, y)) in wells.iter().enumerate() {
            let pol = if k % 2 == 0 {
                self.polarity
            } else {
                -self.polarity
            };
            pg.no_stroke();
            pg.fill(if pol > 0.0 {
                Rgba::rgba(120.0, 180.0, 255.0, 180.0)
            } else {
                Rgba::rgba(255.0, 110.0, 140.0, 180.0)
            });
            pg.ellipse(x, y, 14.0, 14.0);
            pg.no_fill();
            let g = if pol > 0.0 { 120.0 } else { 255.0 };
            pg.stroke(Rgba::rgba(g, g, g, 200.0));
            pg.stroke_weight(1.0);
            let d = 26.0 + self.pulse * 12.0;
            pg.ellipse(x, y, d, d);
        }
        pg.pop_style();

        if !f.show_hud {
            return;
        }
        draw_song_name(pg, f.song_name, f.song_path, w / 2.0, h - 5.0, f.ui_scale);
        let sky = if self.skybox_on {
            AUTO_NAMES[self.skybox_idx.rem_euclid(AUTO_NAMES.len() as i32) as usize]
        } else {
            "off"
        };
        let onoff = |b: bool| if b { "on" } else { "off" };
        let third = if self.hands_on() {
            format!(
                "controller: auto show resumes {} s after the sticks rest",
                (HANDS_OFF_SECONDS - self.since_stick).ceil() as i32
            )
        } else {
            format!(
                "auto show: beat {}/{}{}",
                self.beats_this_phrase + 1,
                BEATS_PER_PHRASE,
                if self.last_change.is_empty() {
                    String::new()
                } else {
                    format!(" | last: {}", self.last_change)
                }
            )
        };
        scene_hud(
            pg,
            "Gravity Strings",
            &[
                format!(
                    "{} | wells {} | mag {} | tether {}",
                    SHAPE_NAMES[self.shape_idx],
                    self.well_count,
                    onoff(self.magnetic),
                    onoff(self.tethered)
                ),
                format!(
                    "g {} | anchors {} | sky {}",
                    nf(self.gravity, 2),
                    self.num_anchors,
                    sky
                ),
                third,
            ],
            f.ui_scale,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let ly = map(c.ly, 0.0, h, -1.0, 1.0).clamp(-1.0, 1.0);
        let rx = map(c.rx, 0.0, w, -1.0, 1.0).clamp(-1.0, 1.0);
        let moving_right = rx.abs() >= STICK_DEADZONE;
        let touched = ly.abs() >= STICK_DEADZONE
            || moving_right
            || c.a.pressed
            || c.b.pressed
            || c.x.pressed
            || c.y.pressed
            || c.left_stick.pressed
            || c.right_stick.pressed;
        if touched {
            self.since_stick = 0.0;
        }
        if self.hands_on() {
            self.gravity = map(ly, -1.0, 1.0, 3.0, 0.1);
            if moving_right || self.steering {
                self.num_anchors =
                    map(if moving_right { rx } else { 0.0 }, -1.0, 1.0, 4.0, 14.0).round() as i32;
            }
        }
        self.steering = moving_right;
        self.well_spin = lerp(self.well_spin, if c.rt > 0.5 { 0.04 } else { 0.012 }, 0.05);
        if c.a.pressed {
            self.pluck(2.5);
        }
        if c.b.pressed {
            self.well_count = (self.well_count + 1) % 5;
        }
        if c.y.pressed {
            self.magnetic = !self.magnetic;
        }
        if c.x.pressed {
            self.tethered = !self.tethered;
        }
        if c.left_stick.pressed {
            self.cycle_shape(-1);
        }
        if c.right_stick.pressed {
            self.cycle_shape(1);
        }
        let n = AUTO_NAMES.len() as i32;
        if c.dpad_right.pressed {
            self.skybox_idx = (self.skybox_idx + 1) % n;
            self.skybox = None;
            self.skybox_on = true;
        }
        if c.dpad_left.pressed {
            self.skybox_idx = (self.skybox_idx - 1 + n) % n;
            self.skybox = None;
            self.skybox_on = true;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if "[]mMoOtTwW".contains(k) {
            self.since_stick = 0.0;
        }
        match k {
            '[' => self.cycle_shape(-1),
            ']' => self.cycle_shape(1),
            'm' | 'M' => self.magnetic = !self.magnetic,
            't' | 'T' => self.tethered = !self.tethered,
            'w' | 'W' => self.well_count = (self.well_count + 1) % 5,
            'k' | 'K' => self.skybox_on = !self.skybox_on,
            'n' | 'N' => {
                self.skybox_idx = (self.skybox_idx + 1) % AUTO_NAMES.len() as i32;
                self.skybox = None;
            }
            'o' | 'O' => self.preset_idx = (self.preset_idx + 1) % PRESET_NAMES.len(),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Gravity Strings (extended) ===".into(),
            String::new(),
            format!(
                "shape: {}   wells: {}",
                SHAPE_NAMES[self.shape_idx], self.well_count
            ),
            format!("magnetic: {}   tethered: {}", self.magnetic, self.tethered),
            format!(
                "skybox: {}",
                if self.skybox_on {
                    AUTO_NAMES[self.skybox_idx as usize]
                } else {
                    "off"
                }
            ),
            String::new(),
            "sag_vel += gravity*0.02 - sag*0.03;  sag_vel *= 0.93".into(),
            "ripple boosts sag where midpoint distance \u{2248} ripple radius".into(),
            "wells: orbit center; their net pull warps sag direction".into(),
        ]
    }
}
