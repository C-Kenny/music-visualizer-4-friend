//! RecursiveMandalaScene.pde: a mandala of arms that branch into three at
//! every tip (bezier petals, lines and dots), drawn into an offscreen
//! picture and composited through mandala_glow.glsl, an 8-tap halo.
//! Bass grows the arms, mids open them and drift the centre, highs light
//! them, and a beat adds one level of depth for its tick and a flash.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Layer, Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;
use crate::shader::Shader;

const HARD_MAX_DEPTH: usize = 5;
const PALETTE_NAMES: [&str; 4] = ["Aurora", "Crimson", "Ocean", "Solar"];
const PALETTE_HUES: [f32; 4] = [160.0, 0.0, 200.0, 45.0];

pub struct RecursiveMandalaScene {
    symmetry: usize,
    max_depth: usize,
    shrink: f32,
    spread: f32,
    rot_speed: f32,
    palette: usize,
    drift_amp: f32,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    global_rot: f32,
    zoom: f32,
    manual_rot: f32,
    flash: f32,
    lt: f32,
    rt: f32,
    drift_phase: f32,
    breathe_phase: f32,
    drift: (f32, f32),
    level: [(f32, f32, f32, f32); HARD_MAX_DEPTH + 1],
    petal_w: f32,
    glow: Shader,
    buf: Option<Layer>,
    noise: Noise,
    rng: Rng,
}

impl RecursiveMandalaScene {
    pub fn new(rng: &mut Rng) -> Self {
        RecursiveMandalaScene {
            symmetry: 8,
            max_depth: 4,
            shrink: 0.48,
            spread: PI / 3.0,
            rot_speed: 0.005,
            palette: 0,
            drift_amp: 0.08,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            global_rot: 0.0,
            zoom: 1.0,
            manual_rot: 0.0,
            flash: 0.0,
            lt: 0.0,
            rt: 0.0,
            drift_phase: 0.0,
            breathe_phase: 0.0,
            drift: (0.0, 0.0),
            level: [(0.0, 0.0, 0.0, 0.0); HARD_MAX_DEPTH + 1],
            petal_w: 0.3,
            glow: Shader::new(
                "mandala_glow.glsl",
                include_str!("../../../Music_Visualizer_CK/data/mandala_glow.glsl"),
            ),
            buf: None,
            noise: Noise::new(rng),
            rng: Rng::new(rng.next_u64()),
        }
    }

    fn reset(&mut self) {
        self.zoom = 1.0;
        self.manual_rot = 0.0;
        self.rot_speed = 0.005;
    }

    fn level_tables(&mut self) {
        self.petal_w = 0.30 * (1.0 + self.s_mid * 0.40);
        for lvl in 0..=HARD_MAX_DEPTH {
            let t = lvl as f32 / (self.max_depth as f32 - 1.0).max(1.0);
            self.level[lvl] = (
                (PALETTE_HUES[self.palette] + lvl as f32 * 34.0 + self.s_high * 75.0) % 360.0,
                lerp(235.0, 140.0, t),
                lerp(220.0, 85.0, t),
                lerp(3.2, 0.5, t),
            );
        }
    }

    fn arm(&self, pg: &mut Painter, len: f32, depth: usize, level: usize) {
        if depth == 0 || len < 2.5 {
            return;
        }
        let (hue, sat, alpha, sw) = self.level[level.min(HARD_MAX_DEPTH)];
        let pw = len * self.petal_w;
        pg.no_stroke();
        pg.fill(Rgba::hsb(hue, sat, 255.0 * 0.65, alpha * 0.35));
        pg.push_matrix();
        pg.scale(pw, len);
        pg.bezier_shape(
            (0.0, 0.0),
            &[
                [1.0, -0.38, 1.0, -0.78, 0.0, -1.0],
                [-1.0, -0.78, -1.0, -0.38, 0.0, 0.0],
            ],
        );
        pg.pop_matrix();
        pg.no_fill();
        pg.stroke(Rgba::hsb(hue, sat * 0.65, 255.0, (alpha * 1.3).min(255.0)));
        pg.stroke_weight(sw);
        pg.line(0.0, 0.0, 0.0, -len);
        let dot = sw * 3.0 + self.s_high * sw * 2.0;
        pg.no_stroke();
        pg.fill(Rgba::hsb(hue, sat * 0.5, 255.0, alpha));
        pg.ellipse(0.0, -len, dot, dot);
        pg.push_matrix();
        pg.translate(0.0, -len);
        let nl = len * self.shrink;
        let dyn_a = self.spread * (0.75 + self.s_mid * 0.45);
        self.arm(pg, nl, depth - 1, level + 1);
        pg.push_matrix();
        pg.rotate(-dyn_a);
        self.arm(pg, nl * 0.78, depth - 1, level + 1);
        pg.pop_matrix();
        pg.push_matrix();
        pg.rotate(dyn_a);
        self.arm(pg, nl * 0.78, depth - 1, level + 1);
        pg.pop_matrix();
        pg.pop_matrix();
    }
}

impl Scene for RecursiveMandalaScene {
    fn name(&self) -> &'static str {
        "RecursiveMandalaScene"
    }

    fn on_enter(&mut self) {
        self.global_rot = 0.0;
        self.zoom = 1.0;
        self.flash = 0.0;
        self.manual_rot = 0.0;
        self.drift_phase = self.rng.random(100.0);
        self.breathe_phase = 0.0;
        self.drift = (0.0, 0.0);
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        let (pw, ph) = pg.pixel_size();
        let (bw, bh) = ((pw as u32).max(2), (ph as u32).max(2));
        if self
            .buf
            .as_ref()
            .is_none_or(|b| b.width != bw || b.height != bh)
        {
            self.buf = Some(Layer::new(bw, bh));
        }
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.15));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.12));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.20));
        if f.beat_once() {
            self.flash = 1.0;
        }
        let boost = usize::from(a.is_beat);
        self.flash = (self.flash - c.step_at60(0.055)).max(0.0);
        let depth = (self.max_depth + boost).min(HARD_MAX_DEPTH);
        let speed = 1.0 + self.s_mid * 0.5 + (self.rt - self.lt) * 1.2;
        self.global_rot += c.step_at60(self.rot_speed * speed);
        self.drift_phase += c.step_at60(0.0012 + self.s_mid * 0.0010);
        self.breathe_phase += c.step_at60(0.014);
        let (bwf, bhf) = (bw as f32, bh as f32);
        let tx = (self.noise.noise2(self.drift_phase, 0.0) - 0.5) * 2.0 * self.drift_amp * bwf;
        let ty = (self.noise.noise2(self.drift_phase, 100.0) - 0.5) * 2.0 * self.drift_amp * bhf;
        self.drift.0 = lerp(self.drift.0, tx, c.ease(0.012));
        self.drift.1 = lerp(self.drift.1, ty, c.ease(0.012));
        let breathe = 1.0 + self.breathe_phase.sin() * 0.06;
        self.level_tables();

        let mut buf = self.buf.take().unwrap();
        pg.begin_layer(&mut buf);
        pg.background(Rgba::gray(0.0));
        pg.push_style();
        pg.blend_mode(Blend::Add);
        let base_len = bhf * 0.20 + self.s_bass * bhf * 0.045;
        let scl = self.zoom * (1.0 + self.s_bass * 0.06) * breathe;
        pg.push_matrix();
        pg.translate(bwf * 0.5 + self.drift.0, bhf * 0.5 + self.drift.1);
        pg.scale(scl, scl);
        pg.rotate(self.global_rot + self.manual_rot);
        for i in 0..self.symmetry {
            pg.push_matrix();
            pg.rotate(TWO_PI * i as f32 / self.symmetry as f32);
            self.arm(pg, base_len, depth, 0);
            pg.pop_matrix();
        }
        pg.pop_matrix();
        pg.pop_style();
        pg.end_layer();

        self.glow
            .set1("glowStrength", 0.55 + self.s_high * 1.5 + self.flash * 1.2);
        self.glow.set1("glowRadius", 2.2 + self.s_mid * 4.0);
        let (w, h) = (pg.width(), pg.height());
        pg.background(Rgba::gray(0.0));
        pg.shader_layer(&mut self.glow, &buf, 0.0, 0.0, w, h);
        self.buf = Some(buf);
        if self.flash > 0.05 {
            pg.push_style();
            pg.blend_mode(Blend::Add);
            pg.no_stroke();
            pg.fill(Rgba::rgba(255.0, 255.0, 255.0, self.flash * 35.0));
            pg.rect(0.0, 0.0, w, h);
            pg.pop_style();
        }
        if !f.show_hud {
            return;
        }
        scene_hud(
            pg,
            "Recursive Mandala",
            &[
                format!(
                    "Bass:{}  Mid:{}  High:{}",
                    nf(self.s_bass, 2),
                    nf(self.s_mid, 2),
                    nf(self.s_high, 2)
                ),
                format!(
                    "Arms:{}  Depth:{} (cap {HARD_MAX_DEPTH})  Shrink:{}",
                    self.symmetry,
                    self.max_depth,
                    nf(self.shrink, 2)
                ),
                format!(
                    "Spread:{}\u{b0}  RotSpd:{}  Zoom:{}  Drift:{}",
                    nf(self.spread.to_degrees(), 0),
                    nf(self.rot_speed, 3),
                    nf(self.zoom, 2),
                    nf(self.drift_amp, 2)
                ),
                format!("Palette: {}", PALETTE_NAMES[self.palette]),
                "A arms  B depth  Y palette  X reset".into(),
                "L-stick zoom/rot  R-stick spread/shrink  LT/RT speed".into(),
                "d/D depth  [/] shrink  -/= spd  z/Z zoom  m/M drift  c palette".into(),
            ],
            f.ui_scale,
        );
        draw_song_name(pg, f.song_name, f.song_path, w * 0.5, h - 8.0, f.ui_scale);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let lx = map(c.lx, 0.0, w, -1.0, 1.0);
        let ly = map(c.ly, 0.0, h, -1.0, 1.0);
        if lx.abs() > 0.12 {
            self.manual_rot += lx * 0.025;
        }
        if ly.abs() > 0.12 {
            self.zoom = constrain(self.zoom - ly * 0.018, 0.25, 3.5);
        }
        let rx = map(c.rx, 0.0, w, -1.0, 1.0);
        let ry = map(c.ry, 0.0, h, -1.0, 1.0);
        if rx.abs() > 0.12 {
            self.spread = constrain(self.spread + rx * 0.018, PI / 10.0, PI * 0.72);
        }
        if ry.abs() > 0.12 {
            self.shrink = constrain(self.shrink - ry * 0.007, 0.18, 0.78);
        }
        self.lt = c.lt;
        self.rt = c.rt;
        if c.a.pressed {
            self.symmetry = (self.symmetry % 12) + 3;
        }
        if c.b.pressed {
            self.max_depth = ((self.max_depth % HARD_MAX_DEPTH) + 2).clamp(2, HARD_MAX_DEPTH);
        }
        if c.y.pressed {
            self.palette = (self.palette + 1) % PALETTE_NAMES.len();
        }
        if c.x.pressed {
            self.reset();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'a' | 'A' => self.symmetry = (self.symmetry % 12) + 3,
            'd' => self.max_depth = (self.max_depth + 1).min(HARD_MAX_DEPTH),
            'D' => self.max_depth = self.max_depth.saturating_sub(1).max(2),
            '[' => self.shrink = constrain(self.shrink - 0.04, 0.18, 0.78),
            ']' => self.shrink = constrain(self.shrink + 0.04, 0.18, 0.78),
            '-' | '_' => self.rot_speed -= 0.002,
            '=' | '+' => self.rot_speed += 0.002,
            'c' | 'C' => self.palette = (self.palette + 1) % PALETTE_NAMES.len(),
            'r' | 'R' => self.reset(),
            'z' => self.zoom = constrain(self.zoom - 0.12, 0.25, 3.5),
            'Z' => self.zoom = constrain(self.zoom + 0.12, 0.25, 3.5),
            'm' => self.drift_amp = constrain(self.drift_amp - 0.03, 0.0, 0.45),
            'M' => self.drift_amp = constrain(self.drift_amp + 0.03, 0.0, 0.45),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Recursive Mandala ===".into(),
            format!(
                "// {}-fold, depth {} (cap {HARD_MAX_DEPTH}), shrink {}",
                self.symmetry,
                self.max_depth,
                nf(self.shrink, 2)
            ),
            "arm(len, depth) \u{2192} bezier petal + 3 sub-arms at tip".into(),
            "cost: symmetry \u{d7} 3^depth shapes per frame".into(),
            "drift: Perlin noise Lissajous on (driftPhase, 0/100)".into(),
            "bass  \u{2192} baseLen * (1 + bass * 0.22)".into(),
            "mid   \u{2192} driftSpeed + spreadAngle + rotSpeed".into(),
            "beat  \u{2192} depth+1 for 1 frame + flash".into(),
        ]
    }
}
