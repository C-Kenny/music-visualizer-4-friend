//! WormScene.pde: a colony of neon worms wandering on Perlin noise, fatter
//! with the bass, faster with the mids, glowing with the highs.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;

const N: usize = 42;
const SEP: f32 = 14.0;
const MAX_WORMS: usize = 12;
const START_WORMS: usize = 6;

struct Worm {
    sx: [f32; N],
    sy: [f32; N],
    vx: f32,
    vy: f32,
    base_hue: f32,
    hue: f32,
    noise_off: f32,
    speed_mult: f32,
}

struct Steer {
    lure: Option<(f32, f32)>,
    repel: Option<(f32, f32)>,
    speed_scale: f32,
}

impl Worm {
    fn new(x: f32, y: f32, hue: f32, rng: &mut Rng) -> Self {
        Worm {
            sx: [x; N],
            sy: [y; N],
            vx: rng.range(-2.0, 2.0),
            vy: rng.range(-2.0, 2.0),
            base_hue: hue,
            hue,
            noise_off: rng.random(10000.0),
            speed_mult: rng.range(0.75, 1.35),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn update(
        &mut self,
        w: f32,
        h: f32,
        f: &Frame,
        noise: &Noise,
        rng: &mut Rng,
        bass: f32,
        mid: f32,
        beat: bool,
        s: &Steer,
    ) {
        let c = f.clock;
        let top = (2.2 + mid * 0.2) * self.speed_mult * s.speed_scale;
        let t = c.animation_frames() * 0.003 + self.noise_off;
        let wander = noise.noise3(
            self.sx[0] * 0.004 + self.noise_off,
            self.sy[0] * 0.004 + self.noise_off * 1.7,
            t,
        ) * TWO_PI
            * 2.5;
        if let Some((lx, ly)) = s.lure {
            let d = dist(self.sx[0], self.sy[0], lx, ly).max(1.0);
            self.vx += c.step_at60((lx - self.sx[0]) / d * 1.4);
            self.vy += c.step_at60((ly - self.sy[0]) / d * 1.4);
        } else if let Some((rx, ry)) = s.repel {
            let d = dist(self.sx[0], self.sy[0], rx, ry).max(1.0);
            self.vx += c.step_at60((self.sx[0] - rx) / d * 1.8);
            self.vy += c.step_at60((self.sy[0] - ry) / d * 1.8);
        } else {
            self.vx += c.step_at60(wander.cos() * 0.22 * (1.0 + mid * 0.04));
            self.vy += c.step_at60(wander.sin() * 0.22 * (1.0 + mid * 0.04));
        }
        let spd = dist(0.0, 0.0, self.vx, self.vy);
        if spd > top {
            self.vx = self.vx / spd * top;
            self.vy = self.vy / spd * top;
        }
        let mg = 90.0;
        let push = c.step_at60(0.55);
        if self.sx[0] < mg {
            self.vx += push;
        }
        if self.sx[0] > w - mg {
            self.vx -= push;
        }
        if self.sy[0] < mg {
            self.vy += push;
        }
        if self.sy[0] > h - mg {
            self.vy -= push;
        }
        self.sx[0] = constrain(self.sx[0] + c.step_at60(self.vx), 0.0, w);
        self.sy[0] = constrain(self.sy[0] + c.step_at60(self.vy), 0.0, h);
        for i in 1..N {
            let (dx, dy) = (self.sx[i - 1] - self.sx[i], self.sy[i - 1] - self.sy[i]);
            let d = (dx * dx + dy * dy).sqrt();
            if d > SEP {
                let pull = (d - SEP) / d;
                self.sx[i] += dx * pull;
                self.sy[i] += dy * pull;
            }
        }
        if beat {
            let a = rng.random(TWO_PI);
            self.vx += a.cos() * bass * 0.55;
            self.vy += a.sin() * bass * 0.55;
            self.hue = (self.base_hue + c.animation_frames() * 0.8 + rng.random(40.0)) % 360.0;
        }
    }

    fn draw(&self, pg: &mut Painter, anim: f32, bass: f32, high: f32, mode: usize) {
        let pulse = 1.0 + bass * 0.13;
        pg.no_stroke();
        for i in (0..N).rev() {
            let t = i as f32 / (N - 1) as f32;
            let r = lerp(17.0, 4.0, t) * pulse;
            let hue = match mode {
                1 => (self.hue + i as f32 * 10.0 + anim * 0.6) % 360.0,
                2 => map(
                    i as f32,
                    0.0,
                    (N - 1) as f32,
                    self.hue,
                    (self.hue + 120.0) % 360.0,
                ),
                _ => self.hue,
            };
            let glow = r * 1.7 + high * 0.4;
            if glow > r * 2.0 {
                pg.fill(Rgba::hsb(
                    hue,
                    195.0,
                    255.0,
                    lerp(20.0, 5.0, t) + high * 0.6,
                ));
                pg.ellipse(self.sx[i], self.sy[i], glow, glow);
            }
            pg.fill(Rgba::hsb(hue, 200.0, 235.0, 255.0));
            pg.ellipse(self.sx[i], self.sy[i], r * 2.0, r * 2.0);
            if r > 6.0 {
                pg.fill(Rgba::hsb(hue, 70.0, 255.0, 170.0));
                pg.ellipse(
                    self.sx[i] - r * 0.27,
                    self.sy[i] - r * 0.27,
                    r * 0.65,
                    r * 0.65,
                );
            }
        }
        let head = 17.0 * pulse;
        let face = self.vy.atan2(self.vx);
        let (px, py) = ((face + HALF_PI).cos(), (face + HALF_PI).sin());
        let (eye_off, eye_r) = (head * 0.38, head * 0.34);
        let pupil = eye_r * 0.52;
        let (lx, ly) = (face.cos() * pupil * 0.28, face.sin() * pupil * 0.28);
        let (x, y) = (self.sx[0], self.sy[0]);
        pg.fill(Rgba::gray(255.0));
        pg.ellipse(x + px * eye_off, y + py * eye_off, eye_r * 2.0, eye_r * 2.0);
        pg.ellipse(x - px * eye_off, y - py * eye_off, eye_r * 2.0, eye_r * 2.0);
        pg.fill(Rgba::gray(0.0));
        pg.ellipse(x + px * eye_off + lx, y + py * eye_off + ly, pupil, pupil);
        pg.ellipse(x - px * eye_off + lx, y - py * eye_off + ly, pupil, pupil);
    }

    fn scatter(&mut self, rng: &mut Rng) {
        let a = rng.random(TWO_PI);
        self.vx += a.cos() * 14.0;
        self.vy += a.sin() * 14.0;
    }
}

struct Dirt {
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    life: f32,
    max_life: f32,
    hue: f32,
}

pub struct WormScene {
    rng: Rng,
    noise: Noise,
    worms: Vec<Worm>,
    dirt: Vec<Dirt>,
    color_mode: usize,
    speed: f32,
    lure: Option<(f32, f32)>,
    repel: Option<(f32, f32)>,
}

impl WormScene {
    pub fn new(mut rng: Rng) -> Self {
        let noise = Noise::new(&mut rng);
        let mut s = WormScene {
            rng,
            noise,
            worms: Vec::new(),
            dirt: Vec::new(),
            color_mode: 1,
            speed: 1.0,
            lure: None,
            repel: None,
        };
        for _ in 0..START_WORMS {
            s.add_worm();
        }
        s
    }

    /// Java spawns in a 1280x720 area whatever the window size; kept.
    fn add_worm(&mut self) {
        if self.worms.len() >= MAX_WORMS {
            return;
        }
        let r = &mut self.rng;
        let hue = (self.worms.len() as f32 * 53.0 + r.random(20.0)) % 360.0;
        let (x, y) = (
            r.range(1280.0 * 0.2, 1280.0 * 0.8),
            r.range(720.0 * 0.2, 720.0 * 0.8),
        );
        self.worms.push(Worm::new(x, y, hue, r));
    }

    fn remove_worm(&mut self) {
        if self.worms.len() > 1 {
            self.worms.pop();
        }
    }

    fn spawn_dirt(&mut self, x: f32, y: f32, count: usize, hue: f32) {
        for _ in 0..count {
            let r = &mut self.rng;
            let a = r.range(-PI, 0.0);
            let spd = r.range(3.0, 12.0);
            let life = r.range(20.0, 50.0);
            self.dirt.push(Dirt {
                x: x + r.range(-80.0, 80.0),
                y: y + r.range(-20.0, 20.0),
                vx: a.cos() * spd,
                vy: a.sin() * spd,
                life,
                max_life: life,
                hue: (hue + r.range(-30.0, 30.0) + 360.0) % 360.0,
            });
        }
    }

    fn scatter(&mut self) {
        for w in &mut self.worms {
            w.scatter(&mut self.rng);
        }
        self.spawn_dirt(640.0, 360.0, 30, 280.0);
    }
}

impl Scene for WormScene {
    fn name(&self) -> &'static str {
        "WormScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let beat = f.beat_once();
        // Raw FFT bands, split 18% / 52%, as the Java does.
        let a = f.audio;
        let n = a.fft_avg_size();
        let bass_end = ((n as f32 * 0.18) as usize).max(1);
        let mid_end = ((n as f32 * 0.52) as usize).max(bass_end + 1);
        let sum = |r: std::ops::Range<usize>| r.map(|i| a.fft_avg(i)).sum::<f32>();
        let bass = sum(0..bass_end) / bass_end as f32;
        let mid = sum(bass_end..mid_end) / (mid_end - bass_end).max(1) as f32;
        let high = sum(mid_end..n) / n.saturating_sub(mid_end).max(1) as f32;

        pg.background(Rgba::rgb(8.0, 18.0, 8.0));
        let (w, h) = (pg.width(), pg.height());
        if beat {
            let heads: Vec<(f32, f32, f32)> = self
                .worms
                .iter()
                .map(|w| (w.sx[0], w.sy[0], w.hue))
                .collect();
            for (x, y, hue) in heads {
                self.spawn_dirt(x, y, 3, hue);
            }
        }
        let c = f.clock;
        pg.no_stroke();
        self.dirt.retain_mut(|p| {
            p.vy += c.step_at60(0.4);
            p.x += c.step_at60(p.vx);
            p.y += c.step_at60(p.vy);
            p.life -= c.step_at60(1.0);
            p.life > 0.0
        });
        for p in &self.dirt {
            let t = p.life / p.max_life;
            pg.fill(Rgba::hsb(p.hue, 180.0, 255.0, t * 180.0));
            pg.ellipse(p.x, p.y, t * 6.0, t * 6.0);
        }
        let steer = Steer {
            lure: self.lure,
            repel: self.repel,
            speed_scale: self.speed,
        };
        let anim = c.animation_frames();
        for worm in &mut self.worms {
            worm.update(w, h, f, &self.noise, &mut self.rng, bass, mid, beat, &steer);
            worm.draw(pg, anim, bass, high, self.color_mode);
        }
        pg.push_style();
        pg.stroke_weight(2.0);
        pg.no_fill();
        if let Some((x, y)) = self.lure {
            pg.stroke(Rgba::hsb(90.0, 220.0, 255.0, 180.0));
            pg.ellipse(x, y, 28.0, 28.0);
            pg.line(x - 18.0, y, x + 18.0, y);
            pg.line(x, y - 18.0, x, y + 18.0);
        }
        if let Some((x, y)) = self.repel {
            pg.stroke(Rgba::hsb(0.0, 220.0, 255.0, 180.0));
            pg.ellipse(x, y, 28.0, 28.0);
            pg.line(x - 14.0, y - 14.0, x + 14.0, y + 14.0);
            pg.line(x - 14.0, y + 14.0, x + 14.0, y - 14.0);
        }
        pg.pop_style();

        let names = ["Mono", "Rainbow", "Gradient"];
        scene_hud(
            pg,
            "Worm Colony",
            &[
                format!(
                    "Worms: {}/{}  (A add / B remove)",
                    self.worms.len(),
                    MAX_WORMS
                ),
                format!(
                    "Color: {}  (Y)   Speed: {:.2}  (LT/RT)",
                    names[self.color_mode], self.speed
                ),
                format!("bass:{bass:.1}  mid:{mid:.1}  high:{high:.1}"),
            ],
            f.ui_scale,
        );
        draw_song_name(pg, f.song_name, f.song_path, w / 2.0, h - 5.0, f.ui_scale);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let (lx, ly) = (map(c.lx, 0.0, w, -1.0, 1.0), map(c.ly, 0.0, h, -1.0, 1.0));
        self.lure = ((lx * lx + ly * ly).sqrt() > 0.18).then_some((c.lx, c.ly));
        let (rx, ry) = (map(c.rx, 0.0, w, -1.0, 1.0), map(c.ry, 0.0, h, -1.0, 1.0));
        self.repel = ((rx * rx + ry * ry).sqrt() > 0.18).then_some((c.rx, c.ry));
        // Java reads the combined trigger axis ("z"): LT slows, RT speeds up.
        self.speed = map(c.rt - c.lt, -1.0, 1.0, 0.3, 2.2);
        if c.a.pressed {
            self.add_worm();
        }
        if c.b.pressed {
            self.remove_worm();
        }
        if c.x.pressed {
            self.scatter();
        }
        if c.y.pressed {
            self.color_mode = (self.color_mode + 1) % 3;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'a' => self.add_worm(),
            'b' => self.remove_worm(),
            'x' => self.scatter(),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Worm Colony ===".into(),
            "// Neon worms via Perlin-noise wandering".into(),
            "Bass drives thickness; Mid drives speed; High drives aura".into(),
        ]
    }
}
