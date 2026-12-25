//! ParalyzedScene.pde (after NF's "Paralyzed"): a pane of glass under
//! pressure. Hairline cracks spread, live and fade around a body-shaped
//! space they never cross; a glow drifts behind the glass with the song,
//! and you fly a spark with a Tesla-coil discharge.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;

const ENERGY_FOLLOW: f32 = 0.003;
const TREND_FOLLOW: f32 = 0.0006;
const RANGE_ADAPT: f32 = 0.0006;
const PRESSURE_RISE: f32 = 0.02;
const FADE_ONLY_ON_COLLAPSE: f32 = 0.006;
const COLLAPSE_DROP: f32 = 0.16;
const MAX_CRACKS: usize = 22;
const CRACK_DEPTH: i32 = 6;
const GRAIN_COUNT: usize = 260;
const TRAIL_LEN: usize = 36;
const BOLT_MAX_LEN: f32 = 0.26;
const SNAP_RADIUS: f32 = 0.15;
const IDLE_SECONDS: f32 = 10.0;
const BOLT_STEPS: usize = 7;

fn dist_to_seg(px: f32, py: f32, x1: f32, y1: f32, x2: f32, y2: f32) -> (f32, f32, f32) {
    let (dx, dy) = (x2 - x1, y2 - y1);
    let l2 = dx * dx + dy * dy;
    let t = if l2 > 0.0 {
        constrain(((px - x1) * dx + (py - y1) * dy) / l2, 0.0, 1.0)
    } else {
        0.0
    };
    let (cx, cy) = (x1 + t * dx, y1 + t * dy);
    (cx, cy, dist(px, py, cx, cy))
}

/// The fallen figure: never drawn, but cracks won't grow through it.
fn in_silhouette(x: f32, y: f32, w: f32, h: f32) -> bool {
    let (cx, cy) = (w * 0.5, h * 0.56);
    let s = w.min(h) * 0.62;
    let seg = |x1: f32, y1: f32, x2: f32, y2: f32, r: f32| {
        dist_to_seg(x, y, cx + x1 * s, cy + y1 * s, cx + x2 * s, cy + y2 * s).2 < r * s
    };
    dist(x, y, cx + 0.12 * s, cy - 0.40 * s) < 0.085 * s
        || seg(0.04, -0.30, -0.16, 0.16, 0.085)
        || seg(0.08, -0.28, 0.34, -0.52, 0.050)
        || seg(0.34, -0.52, 0.28, -0.74, 0.045)
        || seg(0.02, -0.30, -0.24, -0.54, 0.050)
        || seg(-0.24, -0.54, -0.16, -0.76, 0.045)
        || seg(-0.16, 0.16, -0.36, 0.44, 0.060)
        || seg(-0.36, 0.44, -0.56, 0.54, 0.055)
        || seg(-0.06, 0.18, 0.34, 0.60, 0.060)
}

struct Crack {
    id: u64,
    /// x1, y1, x2, y2, depth
    segs: Vec<[f32; 5]>,
    age: f32,
    life: f32,
    flash: f32,
    spark_pos: f32,
    shimmer: f32,
    live: bool,
}

impl Crack {
    fn new(id: u64, x: f32, y: f32, w: f32, h: f32, ui: f32, rng: &mut Rng) -> Crack {
        let mut c = Crack {
            id,
            segs: Vec::new(),
            age: 0.0,
            life: rng.range(500.0, 1400.0).floor(),
            flash: 0.0,
            spark_pos: -1.0,
            shimmer: rng.random(1000.0),
            live: false,
        };
        let a = rng.random(TWO_PI);
        let len = rng.range(70.0, 150.0) * ui;
        c.grow(x, y, a, len, 0, w, h, ui, rng);
        c
    }

    #[allow(clippy::too_many_arguments)]
    fn grow(
        &mut self,
        x: f32,
        y: f32,
        angle: f32,
        len: f32,
        depth: i32,
        w: f32,
        h: f32,
        ui: f32,
        rng: &mut Rng,
    ) {
        let (nx, ny) = (x + angle.cos() * len, y + angle.sin() * len);
        let (mx, my) = ((x + nx) * 0.5, (y + ny) * 0.5);
        if in_silhouette(nx, ny, w, h) || in_silhouette(mx, my, w, h) {
            return;
        }
        self.segs.push([x, y, nx, ny, depth as f32]);
        if depth >= CRACK_DEPTH {
            return;
        }
        let subs = if depth == 0 || rng.next_f32() >= 0.6 {
            2
        } else {
            1
        };
        for _ in 0..subs {
            let na = angle + rng.range(-0.9, 0.9);
            let nl = len * rng.range(0.55, 0.75);
            if nl > 4.0 * ui {
                self.grow(nx, ny, na, nl, depth + 1, w, h, ui, rng);
            }
        }
    }
}

pub struct ParalyzedScene {
    rng: Rng,
    bolt_rng: Rng,
    noise: Noise,
    pressure_pull: Param,
    hue: Param,
    glow: Param,
    grain: Param,
    crack: Param,
    selected: usize,
    long_e: f32,
    trend_e: f32,
    run_min: f32,
    run_max: f32,
    seeded: bool,
    pressure: f32,
    ever_deep: bool,
    manual_collapse: bool,
    light: f32,
    tension: f32,
    cracks: Vec<Crack>,
    grains: Vec<(f32, f32, f32)>,
    breath: f32,
    beat_pulse: f32,
    bass: f32,
    mid: f32,
    high: f32,
    /// The crack the spark grounded on last frame (by id: the list shifts).
    last_attached: Option<u64>,
    next_id: u64,
    last_input_ms: u64,
    now_ms: u64,
    move_x: f32,
    move_y: f32,
    aim_angle: f32,
    aim_mag: f32,
    frozen: bool,
    recenter: bool,
    spark: Option<(f32, f32)>,
    svx: f32,
    svy: f32,
    burst: f32,
    trail: [(f32, f32); TRAIL_LEN],
    trail_idx: usize,
    trail_filled: usize,
    /// x1, y1, x2, y2, is_branch
    bolt: Vec<[f32; 5]>,
    recharge_wait: f32,
}

impl ParalyzedScene {
    pub fn new(mut rng: Rng) -> Self {
        let noise = Noise::new(&mut rng);
        ParalyzedScene {
            rng,
            bolt_rng: Rng::new(7),
            noise,
            pressure_pull: Param::new("Pressure Pull", -0.3, 0.3, 0.0),
            hue: Param::new("Color Tone", 0.0, 1.0, 0.5),
            glow: Param::new("Glow", 0.3, 2.0, 1.0),
            grain: Param::new("Static Grain", 0.0, 2.0, 1.0),
            crack: Param::new("Crack Flash", 0.0, 2.0, 1.0),
            selected: 0,
            long_e: 0.0,
            trend_e: 0.0,
            run_min: 1.0,
            run_max: 0.0,
            seeded: false,
            pressure: 0.0,
            ever_deep: false,
            manual_collapse: false,
            light: 1.0,
            tension: 0.0,
            cracks: Vec::new(),
            grains: Vec::new(),
            breath: 0.0,
            beat_pulse: 0.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            last_attached: None,
            next_id: 0,
            last_input_ms: 0,
            now_ms: 0,
            move_x: 0.0,
            move_y: 0.0,
            aim_angle: 0.0,
            aim_mag: 0.0,
            frozen: false,
            recenter: false,
            spark: None,
            svx: 0.0,
            svy: 0.0,
            burst: 0.0,
            trail: [(0.0, 0.0); TRAIL_LEN],
            trail_idx: 0,
            trail_filled: 0,
            bolt: Vec::new(),
            recharge_wait: 0.0,
        }
    }

    fn params(&mut self) -> [&mut Param; 5] {
        [
            &mut self.pressure_pull,
            &mut self.hue,
            &mut self.glow,
            &mut self.grain,
            &mut self.crack,
        ]
    }

    fn flash_some(&mut self, n: usize) {
        for _ in 0..n {
            let i = self.rng.below(self.cracks.len());
            self.cracks[i].flash = 1.0;
            self.cracks[i].spark_pos = 0.0;
        }
    }

    fn gasp(&mut self) {
        self.beat_pulse = 1.0;
        self.burst = 1.0;
        let n = self.cracks.len().min(5);
        if !self.cracks.is_empty() {
            self.flash_some(n);
        }
    }

    fn reset_pane(&mut self) {
        self.cracks.clear();
        self.pressure = 0.0;
        self.ever_deep = false;
        self.manual_collapse = false;
        self.light = 1.0;
        self.tension = 0.0;
        self.spark = None;
        self.svx = 0.0;
        self.svy = 0.0;
        self.move_x = 0.0;
        self.move_y = 0.0;
        self.aim_angle = 0.0;
        self.aim_mag = 0.0;
        self.frozen = false;
        self.recenter = false;
        self.trail_filled = 0;
        self.trail_idx = 0;
        self.last_attached = None;
    }

    fn build_bolt(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, w: f32, h: f32) {
        self.bolt.clear();
        let jitter = w.min(h) * 0.018 * (0.4 + self.tension);
        let r = &mut self.bolt_rng;
        let (mut px, mut py) = (x1, y1);
        for i in 1..=BOLT_STEPS {
            let t = i as f32 / BOLT_STEPS as f32;
            let (mut bx, mut by) = (
                lerp(x1, x2, t) + r.range(-jitter, jitter),
                lerp(y1, y2, t) + r.range(-jitter, jitter),
            );
            if i == BOLT_STEPS {
                bx = x2;
                by = y2;
            }
            self.bolt.push([px, py, bx, by, 0.0]);
            if i > 2 && r.next_f32() < 0.16 + 0.25 * t {
                let fa = r.random(TWO_PI);
                let fl = jitter * r.range(1.5, 3.5);
                self.bolt
                    .push([bx, by, bx + fa.cos() * fl, by + fa.sin() * fl, 1.0]);
            }
            px = bx;
            py = by;
        }
    }
}

impl Scene for ParalyzedScene {
    fn name(&self) -> &'static str {
        "ParalyzedScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params().into_iter().collect()
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        let a = f.audio;
        let ui = f.ui_scale;
        let (w, h) = (pg.width(), pg.height());
        self.now_ms = f.millis;

        // The energy envelope, against its own running range.
        self.long_e = lerp(self.long_e, a.master, c.ease(ENERGY_FOLLOW));
        self.trend_e = lerp(self.trend_e, a.master, c.ease(TREND_FOLLOW));
        if !self.seeded && self.long_e > 0.0 {
            self.run_min = self.long_e;
            self.run_max = self.long_e;
            self.seeded = true;
        }
        if self.long_e > self.run_max {
            self.run_max = self.long_e;
        } else {
            self.run_max = lerp(self.run_max, self.long_e, c.ease(RANGE_ADAPT));
        }
        if self.long_e < self.run_min {
            self.run_min = self.long_e;
        } else {
            self.run_min = lerp(self.run_min, self.long_e, c.ease(RANGE_ADAPT));
        }
        let intensity = if self.run_max > self.run_min {
            constrain(
                (self.long_e - self.run_min) / (self.run_max - self.run_min),
                0.0,
                1.0,
            )
        } else {
            0.0
        };
        if self.pressure > 0.55 {
            self.ever_deep = true;
        }
        let collapsing = self.manual_collapse
            || (self.ever_deep
                && (self.trend_e - self.long_e) > COLLAPSE_DROP * (self.run_max - self.run_min));
        let target = constrain(intensity + self.pressure_pull.value, 0.0, 1.0);
        if target > self.pressure {
            self.pressure = lerp(self.pressure, target, c.ease(PRESSURE_RISE));
        }
        if collapsing {
            self.light = lerp(self.light, 0.15, c.ease(FADE_ONLY_ON_COLLAPSE));
        }

        for cr in &mut self.cracks {
            cr.age += c.step_at60(1.0);
        }
        self.cracks.retain(|cr| cr.age <= cr.life);
        let want = 3 + (self.pressure * (MAX_CRACKS - 3) as f32) as usize;
        let mut tries = 0;
        while self.cracks.len() < want && tries < 40 {
            let (x, y) = (self.rng.random(w), self.rng.random(h));
            tries += 1;
            if in_silhouette(x, y, w, h) {
                continue;
            }
            self.next_id += 1;
            let cr = Crack::new(self.next_id, x, y, w, h, ui, &mut self.rng);
            self.cracks.push(cr);
        }
        // Java adds the drop predictor's anticipation here (not ported).
        self.tension = lerp(
            self.tension,
            constrain(self.pressure * 0.7, 0.0, 1.0),
            c.ease(0.05),
        );
        self.bass = lerp(self.bass, a.bass, c.ease(0.18));
        self.mid = lerp(self.mid, a.mid, c.ease(0.18));
        self.high = lerp(self.high, a.high, c.ease(0.22));

        let beat = f.beat_once();
        if beat && !self.cracks.is_empty() && self.pressure > 0.08 {
            let n = 1 + constrain(self.bass * 4.0, 0.0, (self.cracks.len() - 1) as f32) as usize;
            self.flash_some(n);
            self.beat_pulse = 1.0;
        }
        self.beat_pulse *= c.decay(0.88);
        let fl = c.decay(0.85);
        let sp = c.step_at60(1.6 + self.bass * 1.5);
        for cr in &mut self.cracks {
            cr.flash *= fl;
            if cr.spark_pos >= 0.0 {
                cr.spark_pos += sp;
                if cr.spark_pos > cr.segs.len() as f32 {
                    cr.spark_pos = -1.0;
                }
            }
        }
        self.breath += c.step_at60(0.006);

        // The spark you fly.
        let (mut sx, mut sy) = self.spark.unwrap_or((w * 0.5, h * 0.5));
        if self.recenter {
            sx = w * 0.5;
            sy = h * 0.5;
            self.svx = 0.0;
            self.svy = 0.0;
            self.burst = 1.0;
            self.recenter = false;
        }
        let auto = self.now_ms.saturating_sub(self.last_input_ms) as f32 > IDLE_SECONDS * 1000.0;
        if auto && !self.frozen {
            let t = self.now_ms as f32 * 0.00035;
            self.move_x = (self.noise.noise2(t, 11.3) * 2.0 - 1.0) * 1.4;
            self.move_y = (self.noise.noise2(t, 47.9) * 2.0 - 1.0) * 1.4;
        }
        let m = w.min(h);
        let (accel, max_speed, margin) = (m * 0.0022, m * 0.016, m * 0.04);
        if !self.frozen {
            self.svx = constrain(
                self.svx + c.step_at60(self.move_x * accel),
                -max_speed,
                max_speed,
            );
            self.svy = constrain(
                self.svy + c.step_at60(self.move_y * accel),
                -max_speed,
                max_speed,
            );
            let drag = c.decay(0.92);
            self.svx *= drag;
            self.svy *= drag;
            sx += c.step_at60(self.svx);
            sy += c.step_at60(self.svy);
            if sx < margin {
                sx = margin;
                self.svx = self.svx.abs() * 0.3;
            }
            if sx > w - margin {
                sx = w - margin;
                self.svx = -self.svx.abs() * 0.3;
            }
            if sy < margin {
                sy = margin;
                self.svy = self.svy.abs() * 0.3;
            }
            if sy > h - margin {
                sy = h - margin;
                self.svy = -self.svy.abs() * 0.3;
            }
        }
        if beat && self.bass > 0.32 && !self.frozen {
            let ja = self.rng.random(TWO_PI);
            let jm = max_speed * (0.6 + 0.8 * self.bass);
            self.svx += ja.cos() * jm;
            self.svy += ja.sin() * jm;
            self.burst = self.burst.max(0.7);
        }
        self.burst *= c.decay(0.88);
        if auto && (self.svx.abs() + self.svy.abs()) > 0.01 {
            self.aim_angle = self.svy.atan2(self.svx);
            self.aim_mag = 0.55 + 0.25 * self.noise.noise2(self.now_ms as f32 * 0.0006, 91.2);
        }
        if c.new_tick() {
            self.trail[self.trail_idx] = (sx, sy);
            self.trail_idx = (self.trail_idx + 1) % TRAIL_LEN;
            self.trail_filled = (self.trail_filled + 1).min(TRAIL_LEN);
        }
        self.spark = Some((sx, sy));

        // Ground onto the nearest crack when close enough.
        let mut nearest: Option<(usize, f32, f32, f32)> = None;
        for (ci, cr) in self.cracks.iter_mut().enumerate() {
            cr.live = false;
            for s in &cr.segs {
                let (px, py, d) = dist_to_seg(sx, sy, s[0], s[1], s[2], s[3]);
                if nearest.map(|n| d < n.3).unwrap_or(true) {
                    nearest = Some((ci, px, py, d));
                }
            }
        }
        let attached = nearest.filter(|n| n.3 < m * SNAP_RADIUS);
        let (bx2, by2) = if let Some((ci, px, py, _)) = attached {
            self.cracks[ci].live = true;
            self.recharge_wait += c.frame_seconds;
            if Some(self.cracks[ci].id) != self.last_attached {
                self.cracks[ci].flash = 1.0;
                self.cracks[ci].spark_pos = 0.0;
                self.burst = self.burst.max(0.5);
            } else if self.recharge_wait >= 25.0 / 60.0 {
                self.recharge_wait %= 25.0 / 60.0;
                let cr = &mut self.cracks[ci];
                cr.flash = cr.flash.max(0.6);
                if cr.spark_pos < 0.0 {
                    cr.spark_pos = 0.0;
                }
            }
            (px, py)
        } else {
            let len = m * BOLT_MAX_LEN * self.aim_mag * (0.65 + 0.35 * self.bass);
            (
                sx + self.aim_angle.cos() * len,
                sy + self.aim_angle.sin() * len,
            )
        };
        self.last_attached = attached.map(|n| self.cracks[n.0].id);
        self.build_bolt(sx, sy, bx2, by2, w, h);

        // ── render ────────────────────────────────────────────────────────
        let ht = constrain(self.hue.value * 0.4 + self.pressure * 0.5, 0.0, 1.0);
        let (rc, gc, bc) = (
            lerp(20.0, 70.0, ht),
            lerp(24.0, 40.0, ht),
            lerp(32.0, 24.0, ht),
        );
        pg.background(Rgba::rgb(rc * 0.3, gc * 0.3, bc * 0.35));
        pg.push_style();
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        let glow = self.glow.value;
        if self.beat_pulse > 0.02 {
            pg.fill(Rgba::rgba(
                lerp(60.0, 120.0, ht),
                lerp(70.0, 60.0, ht),
                lerp(100.0, 50.0, ht),
                26.0 * self.beat_pulse * glow,
            ));
            pg.rect(0.0, 0.0, w, h);
        }
        // The glow behind the glass, drifting across with the song.
        let arc_t = match f.position {
            Some((pos, len)) if len > 0.0 => constrain((pos / len) as f32, 0.0, 1.0),
            _ => (c.animation_frames() % 5400.0) / 5400.0,
        };
        let gx = lerp(w * 0.10, w * 0.90, arc_t);
        let gy = lerp(h * 0.60, h * 0.14, (arc_t * PI).sin());
        let pulse = 0.8 + 0.12 * self.breath.sin() + 0.25 * self.bass + 0.3 * self.beat_pulse;
        let dim = self.light * (1.0 - self.pressure * 0.4);
        let max_r = m * 0.34 * pulse;
        let peak = 30.0 * dim * glow;
        for i in (1..=28).rev() {
            let t = i as f32 / 28.0;
            pg.fill(Rgba::rgba(
                lerp(110.0, 220.0, ht),
                lerp(130.0, 160.0, ht),
                lerp(190.0, 130.0, ht),
                peak * (-4.5 * t * t).exp(),
            ));
            pg.ellipse(gx, gy, max_r * t, max_r * t);
        }
        pg.fill(Rgba::rgba(255.0, 255.0, 250.0, 55.0 * dim * glow));
        pg.ellipse(gx, gy, max_r * 0.045, max_r * 0.045);

        // Static grain.
        if self.grains.len() != GRAIN_COUNT {
            let r = &mut self.rng;
            self.grains = (0..GRAIN_COUNT)
                .map(|_| (r.random(w), r.random(h), r.random(TWO_PI)))
                .collect();
        }
        let grain_a = (26.0 + 60.0 * self.high + 30.0 * self.mid) * self.grain.value;
        let af = c.animation_frames();
        let gsz = ((1.3 + self.beat_pulse * 1.5) * ui).max(1.0);
        let speed = 0.4 + self.mid * 1.6;
        for (i, g) in self.grains.iter().enumerate() {
            let flick = 0.3 + 0.7 * self.noise.noise2(i as f32 * 0.7, af * 0.025);
            pg.fill(Rgba::rgba(190.0, 205.0, 220.0, grain_a * flick));
            pg.ellipse(g.0, g.1 - (af * speed + g.2 * 40.0) % h, gsz, gsz);
        }
        pg.blend_mode(Blend::Blend);

        // The cracks.
        let glow_amt = glow * self.light;
        for cr in &self.cracks {
            let age =
                constrain(cr.age / 30.0, 0.0, 1.0) * constrain((cr.life - cr.age) / 90.0, 0.0, 1.0);
            let shimmer = 0.82 + 0.18 * (af * 0.04 + cr.shimmer).sin();
            for s in &cr.segs {
                let depth = s[4];
                let fall = 1.0 / (1.0 + depth * 0.6);
                let live = if cr.live { 1.6 } else { 1.0 };
                let base = (55.0 + 150.0 * self.pressure) * fall * age * glow_amt * shimmer * live;
                pg.stroke(Rgba::rgba(
                    lerp(190.0, 255.0, ht),
                    lerp(205.0, 210.0, ht),
                    lerp(255.0, 185.0, ht),
                    constrain(base + cr.flash * 220.0 * fall, 0.0, 255.0) * self.crack.value,
                ));
                pg.stroke_weight(
                    ((2.4 - depth * 0.3 + self.beat_pulse * 1.6 + cr.flash * 1.2) * ui).max(1.0),
                );
                pg.line(s[0], s[1], s[2], s[3]);
            }
        }
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        for cr in &self.cracks {
            if cr.spark_pos < 0.0 || cr.segs.is_empty() {
                continue;
            }
            let idx = (cr.spark_pos as usize).min(cr.segs.len() - 1);
            let s = cr.segs[idx];
            let fade = 1.0 - cr.spark_pos / (cr.segs.len().max(1)) as f32;
            pg.fill(Rgba::rgba(
                255.0,
                250.0,
                235.0,
                230.0 * fade * self.crack.value,
            ));
            let sz = (5.0 * ui * fade).max(2.0);
            pg.ellipse(s[2], s[3], sz, sz);
        }
        pg.blend_mode(Blend::Blend);

        // Vignette, tightening with the tension.
        for i in 0..5 {
            let t = i as f32 / 5.0;
            pg.fill(Rgba::rgba(
                0.0,
                0.0,
                0.0,
                self.tension * 90.0 * (1.0 - t) / glow,
            ));
            let inset = t * m * 0.5;
            pg.rect(-inset * 0.2, -inset * 0.2, w + inset * 0.4, h + inset * 0.4);
        }

        // The spark, its coil and its discharge.
        pg.blend_mode(Blend::Add);
        let charge = if attached.is_some() {
            1.0
        } else {
            constrain(0.18 + 0.82 * self.aim_mag, 0.0, 1.0)
        };
        pg.no_fill();
        for turn in 0..5 {
            let r = ui * (8.0 + turn as f32 * 3.0 + 4.0 * self.burst);
            let energy = 0.65 + 0.35 * (af * 0.18 - turn as f32).sin();
            pg.stroke(Rgba::rgba(
                120.0,
                185.0,
                255.0,
                155.0 * charge * energy * glow,
            ));
            pg.stroke_weight(ui);
            pg.ellipse(sx, sy + turn as f32 * 4.0 * ui, r * 2.0, r * 0.72);
        }
        for b in &self.bolt {
            let flicker = 0.6 + 0.4 * self.noise.noise2(b[0] * 0.01, af * 0.3);
            let ba = if b[4] > 0.0 { 90.0 } else { 180.0 }
                * charge
                * (0.5 + 0.5 * self.tension)
                * flicker
                * self.crack.value;
            pg.stroke(Rgba::rgba(200.0, 220.0, 255.0, ba * 0.4));
            pg.stroke_weight((4.0 * ui).max(1.0));
            pg.line(b[0], b[1], b[2], b[3]);
            pg.stroke(Rgba::rgba(255.0, 255.0, 250.0, ba));
            pg.stroke_weight((1.4 * ui).max(1.0));
            pg.line(b[0], b[1], b[2], b[3]);
        }
        let n = self.trail_filled;
        if n > 2 {
            pg.stroke_weight((2.0 * ui).max(1.0));
            for s in 1..n {
                let ia = (self.trail_idx + TRAIL_LEN * 2 - s) % TRAIL_LEN;
                let ib = (self.trail_idx + TRAIL_LEN * 2 - s - 1) % TRAIL_LEN;
                let fade = 1.0 - s as f32 / n as f32;
                pg.stroke(Rgba::rgba(
                    220.0,
                    230.0,
                    255.0,
                    140.0 * fade * fade * self.crack.value,
                ));
                pg.line(
                    self.trail[ia].0,
                    self.trail[ia].1,
                    self.trail[ib].0,
                    self.trail[ib].1,
                );
            }
        }
        pg.no_stroke();
        let sg = 1.0 + self.burst * 1.8;
        for layer in (1..=4).rev() {
            let rr = (3.0 + layer as f32 * 3.5) * ui * sg;
            pg.fill(Rgba::rgba(
                220.0,
                235.0,
                255.0,
                (18.0 + 12.0 * self.burst) * glow,
            ));
            pg.ellipse(sx, sy, rr, rr);
        }
        pg.fill(Rgba::rgba(255.0, 255.0, 255.0, 230.0));
        pg.ellipse(sx, sy, 4.0 * ui * sg, 4.0 * ui * sg);
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let dz = 0.12;
        let (lx, ly) = (stick(c.lx, w), stick(c.ly, h));
        self.move_x = if lx.abs() > dz { lx } else { 0.0 };
        self.move_y = if ly.abs() > dz { ly } else { 0.0 };
        let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
        let rmag = constrain((rx * rx + ry * ry).sqrt(), 0.0, 1.0);
        if rmag > dz {
            self.aim_angle = ry.atan2(rx);
            self.aim_mag = rmag;
        } else {
            self.aim_mag = lerp(self.aim_mag, 0.0, 0.08);
        }
        let any =
            c.a.held || c.b.held || c.x.held || c.y.held || c.left_stick.held || c.right_stick.held;
        if lx.abs() > dz || ly.abs() > dz || rmag > dz || any {
            self.last_input_ms = self.now_ms;
        }
        if c.a.pressed {
            for p in self.params() {
                p.reset();
            }
        }
        if c.left_stick.pressed {
            self.frozen = !self.frozen;
        }
        if c.right_stick.pressed {
            self.recenter = true;
        }
        if c.x.pressed {
            self.gasp();
        }
        if c.y.pressed {
            self.manual_collapse = !self.manual_collapse;
        }
        if c.b.pressed {
            self.reset_pane();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let mut sel = self.selected;
        param_key(&mut self.params(), &mut sel, k);
        self.selected = sel;
    }

    /// Carried damage persists, like the feeling: only the idle timer resets.
    fn on_enter(&mut self) {
        self.last_input_ms = self.now_ms;
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Paralyzed ===",
            "// the pane cracks under pressure, but never shatters",
            "intensity = normalize(longFollow(RMS), runningMin, runningMax)",
            "pressure  = rise fast toward intensity, holds - never un-cracks",
            "cracks    = live ~10-20s, fade, retire; pressure sets how many at once",
            "silhouette= body-shaped void, never drawn - cracks refuse to cross it",
            "collapse  = everDeep && (trend - long) > threshold * range",
            "lightFade = drains only on real collapse  // network stays, light leaves",
            "beat      = several cracks flicker + a glint races along  // a gasp",
            "spark     = LStick flies it, RStick aims a tesla-arc discharge",
            "          = hard bass hits jolt it off course mid-flight",
            "ground    = fly near a crack and the discharge snaps to it, sends a glint",
            "autopilot = 10s no input -> Perlin-drift flight, hands back the instant you touch a stick",
        ]
        .map(String::from)
        .to_vec()
    }
}
