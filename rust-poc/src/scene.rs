//! OriginalScene.pde (the "Mandala"): the first scene in the rotation and
//! the tribute to the Halo 3 emblem. Ported line by line; comments note
//! where the Rust differs and why.

use crate::analysis::Analysis;
use crate::canvas::{Canvas, Rgba, put_argb};
use crate::clock::FrameClock;
use crate::config::{BLEND_MODE_NAMES, Config};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;
use std::f32::consts::PI;
use tiny_skia::{Pixmap, Transform};

/// Everything the scene reads from the frame loop.
pub struct Frame<'a> {
    pub audio: &'a Analysis,
    pub clock: &'a FrameClock,
    pub millis: u64,
    /// uiScale(): max(1, min(width, height) / 1080)
    pub ui_scale: f32,
    /// (position, length) in ms when a song file plays.
    pub position: Option<(f64, f64)>,
    pub show_hud: bool,
}

// ── TriggerEngine.pde ──────────────────────────────────────────────────────
pub struct TriggerEngine {
    threshold: f32,
    rise: f32,
    decay: f32,
    value: f32,
}

impl TriggerEngine {
    pub fn new(threshold: f32, rise: f32, decay: f32) -> Self {
        TriggerEngine {
            threshold,
            rise,
            decay,
            value: 0.0,
        }
    }
    pub fn update(&mut self, input: f32) {
        let target = if input >= self.threshold { 1.0 } else { 0.0 };
        let rate = if target > self.value {
            self.rise
        } else {
            self.decay
        };
        self.value += (target - self.value) * rate;
    }
    pub fn value(&self) -> f32 {
        self.value
    }
}

// ── Tunnel.pde ─────────────────────────────────────────────────────────────
struct Tunnel {
    texture: Vec<u32>,
    lookup: Vec<u32>,
    buffer: Option<Pixmap>,
}

const TUNNEL_RENDER_SCALE: u32 = 3;

impl Tunnel {
    fn new() -> Self {
        let size = 128;
        let mut texture = vec![0u32; size * size];
        for y in 0..size {
            for x in 0..size {
                let red = (x ^ y) as u32;
                let mut green = ((((x >> 6) & 1) ^ ((y >> 6) & 1)) * 255) as u32;
                green = (green * 5 + 3 * red) >> 3;
                texture[size * y + x] = 0xff00_0000 | (green << 16) | (green << 8) | green;
            }
        }
        Tunnel {
            texture,
            lookup: Vec::new(),
            buffer: None,
        }
    }

    fn init(&mut self, w: u32, h: u32) {
        let rw = (w / TUNNEL_RENDER_SCALE).max(1);
        let rh = (h / TUNNEL_RENDER_SCALE).max(1);
        self.lookup = vec![0; (rw * rh) as usize];
        self.buffer = Pixmap::new(rw, rh);
        // Java walks rows/cols from the far end down to 1 (row and column 0
        // keep 0 in the table); kept as is.
        for row in (1..rh).rev() {
            for col in (1..rw).rev() {
                let xn = -1.0 + col as f32 * (2.0 / rw as f32);
                let yn = 1.0 - row as f32 * (2.0 / rh as f32);
                let radius = (xn * xn + yn * yn).sqrt();
                let angle = xn.atan2(yn);
                let distance = 1.0 / radius;
                #[allow(clippy::approx_constant)] // Java's literal, kept
                let tex_angle = angle * (1.0 / 3.14159);
                let light = (radius * radius).min(1.0);
                let fd = (distance * 255.0) as i32;
                let fa = (tex_angle * 255.0) as i32;
                let fi = (light * 255.0) as i32;
                self.lookup[(rw * row + col) as usize] =
                    (((fi & 255) << 16) | ((fa & 255) << 8) | (fd & 255)) as u32;
            }
        }
    }

    /// Draws onto `target` (a square buffer) without clearing it, as Java
    /// does: each frame lands over the last one, alpha blended.
    fn draw(&mut self, target: &mut Pixmap, zoom: i32, twist: i32, logical_frame_count: i32) {
        let rw = target.width() / TUNNEL_RENDER_SCALE;
        let rh = target.height() / TUNNEL_RENDER_SCALE;
        let needs_init = match &self.buffer {
            Some(b) => b.width() != rw.max(1) || b.height() != rh.max(1),
            None => true,
        };
        if needs_init {
            self.init(target.width(), target.height());
        }
        let buffer = self.buffer.as_mut().unwrap();
        let (rw, rh) = (buffer.width() as usize, buffer.height() as usize);
        let shift = (logical_frame_count.wrapping_add(zoom)) << 1;
        let data = buffer.data_mut();
        for row in 0..rh {
            for col in 0..rw {
                let i = row * rw + col;
                let lv = self.lookup[i] as i32;
                let idx = ((lv & 0xffff) - shift + (twist << 8)) & (128 * 128 - 1);
                let texel = self.texture[idx as usize];
                let alpha = ((lv >> 16) & 0xff) as u32;
                put_argb(data, i, (alpha << 24) | (texel & 0x00ff_ffff));
            }
        }
        let th = target.height() as f32;
        crate::canvas::blit_bilinear(
            target,
            buffer,
            0.0,
            0.0,
            (rw as u32 * TUNNEL_RENDER_SCALE) as f32,
            th,
        );
    }
}

/// Plasma and PolarPlasma keep their per-pixel loops in a buffer capped at
/// 640x360, stretched to the picture (Java does the same for speed).
fn capped_size(w: f32, h: f32) -> (u32, u32) {
    let (bmax_w, bmax_h) = (640.0, 360.0);
    let aspect = w / h;
    if aspect >= bmax_w / bmax_h {
        (bmax_w as u32, ((bmax_w / aspect) as u32).max(1))
    } else {
        (((bmax_h * aspect) as u32).max(1), bmax_h as u32)
    }
}

// ── Plasma.pde ─────────────────────────────────────────────────────────────
struct Plasma {
    pal: Vec<u32>,
    bubble: f32,
    t: f32,
    buffer: Option<Pixmap>,
}

impl Plasma {
    fn new(plasma_size: i32, rng: &mut Rng) -> Self {
        let pal = (0..plasma_size)
            .map(|i| {
                let s1 = (i as f32 * PI / 25.0).sin();
                let r = 128.0 + s1 * 128.0;
                let g = rng.range(0.0, 255.0);
                let b = rng.range(0.0, 255.0);
                Rgba::rgb(r, g, b).packed()
            })
            .collect();
        Plasma {
            pal,
            bubble: rng.range(24.0, 128.0),
            t: 0.0,
            buffer: None,
        }
    }

    fn draw(&mut self, pg: &mut Canvas, seed: i32, plasma_size: i32, clock: &FrameClock) {
        let (bw, bh) = capped_size(pg.width(), pg.height());
        if self
            .buffer
            .as_ref()
            .map(|b| b.width() != bw || b.height() != bh)
            .unwrap_or(true)
        {
            self.buffer = Pixmap::new(bw, bh);
        }
        self.t += clock.step_at60(0.5);
        let bs = self.bubble / 2.0;
        let t = self.t;
        let (fw, fh) = (bw as f32, bh as f32);
        let cx1 = fw * (0.5 + 0.38 * (t * 0.007).sin());
        let cy1 = fh * (0.5 + 0.38 * (t * 0.005).cos());
        let cx2 = fw * (0.5 + 0.38 * (t * 0.009 + 1.3).cos());
        let cy2 = fh * (0.5 + 0.38 * (t * 0.006 + 2.1).sin());
        // Same sums as Java; the x term is cached per column and the rows
        // run in parallel (Java got away with one thread at 640x360).
        let col_sin: Vec<f32> = (0..bw)
            .map(|x| 127.5 + 127.5 * (x as f32 / bs).sin())
            .collect();
        let pal = &self.pal;
        let mask = plasma_size - 1;
        let buffer = self.buffer.as_mut().unwrap();
        let row_bytes = bw as usize * 4;
        use rayon::prelude::*;
        buffer
            .data_mut()
            .par_chunks_mut(row_bytes)
            .enumerate()
            .for_each(|(y, row)| {
                let yf = y as f32;
                let cy = 127.5 + 127.5 * (yf / bs).cos();
                for x in 0..bw as usize {
                    let xf = x as f32;
                    let (dx1, dy1) = (xf - cx1, yf - cy1);
                    let (dx2, dy2) = (xf - cx2, yf - cy2);
                    let d1 = (dx1 * dx1 + dy1 * dy1).sqrt();
                    let d2 = (dx2 * dx2 + dy2 * dy2).sqrt();
                    let v = (col_sin[x]
                        + cy
                        + (127.5 + 127.5 * (d1 / bs).sin())
                        + (127.5 + 127.5 * (d2 / bs).cos())) as i32
                        >> 2;
                    let c = pal[((v + seed) & mask) as usize];
                    put_argb(row, x, 0xff00_0000 | (c & 0xff_ffff));
                }
            });
        let (w, h) = (pg.width(), pg.height());
        pg.image(self.buffer.as_ref().unwrap(), 0.0, 0.0, w, h);
    }
}

// ── PolarPlasma.pde ────────────────────────────────────────────────────────
struct PolarPlasma {
    radius: Vec<i32>,
    angle: Vec<i32>,
    palette: Vec<u32>,
    fsin1: Vec<i32>,
    fsin2: Vec<i32>,
    d2b: f32,
    buffer: Option<Pixmap>,
}

impl PolarPlasma {
    fn new() -> Self {
        let rang = 512.0;
        let d2r = 180.0 / PI;
        let d2b = (rang * d2r) / 360.0;
        let palette = (0..256)
            .map(|i| {
                let fi = i as f32;
                let r = (((fi * 2.0 * PI / 256.0).cos() + 1.0) * 32.0) as i32;
                let g =
                    ((fi * 2.0 * PI / 512.0).sin() * 255.0 * (fi * 2.0 * PI / 1024.0).cos()) as i32;
                let b = ((fi * 2.0 * PI / 512.0).sin() * 255.0) as i32;
                Rgba::rgb(r as f32, g as f32, b as f32).packed()
            })
            .collect();
        PolarPlasma {
            radius: Vec::new(),
            angle: Vec::new(),
            palette,
            fsin1: Vec::new(),
            fsin2: Vec::new(),
            d2b,
            buffer: None,
        }
    }

    fn init(&mut self, w: u32, h: u32) {
        let (xc, yc) = ((w / 2) as i32, (h / 2) as i32);
        self.radius = Vec::with_capacity((w * h) as usize);
        self.angle = Vec::with_capacity((w * h) as usize);
        for y in 0..h as i32 {
            for x in 0..w as i32 {
                let (xs, ys) = ((x - xc) as f32, (y - yc) as f32);
                self.radius.push((xs * xs + ys * ys).sqrt() as i32);
                self.angle.push((xs.atan2(ys) * self.d2b) as i32);
            }
        }
        let l = 0.25;
        let n = (w * 4) as usize;
        self.fsin1 = (0..n)
            .map(|x| ((x as f32 / (l * self.d2b)).cos() * 48.0 + 64.0) as i32)
            .collect();
        self.fsin2 = (0..n)
            .map(|x| ((x as f32 / (l * self.d2b / 2.0)).sin() * 40.0 + 48.0) as i32)
            .collect();
        self.buffer = Pixmap::new(w, h);
    }

    fn draw(&mut self, pg: &mut Canvas, logical_frame_count: i32) {
        let (bw, bh) = capped_size(pg.width(), pg.height());
        if self
            .buffer
            .as_ref()
            .map(|b| b.width() != bw || b.height() != bh)
            .unwrap_or(true)
        {
            self.init(bw, bh);
        }
        let k = logical_frame_count & 0xff;
        let buffer = self.buffer.as_mut().unwrap();
        let data = buffer.data_mut();
        for i in 0..self.radius.len() {
            let r = self.radius[i] as usize;
            let inner = (r as i32 + self.fsin2[r] + k) as usize;
            let c = self.palette
                [((self.angle[i] + self.fsin1[inner.min(self.fsin1.len() - 1)]) & 0xff) as usize];
            put_argb(data, i, 0xff00_0000 | (c & 0xff_ffff));
        }
        let (w, h) = (pg.width(), pg.height());
        pg.image(self.buffer.as_ref().unwrap(), 0.0, 0.0, w, h);
    }
}

// ── OriginalScene.pde ──────────────────────────────────────────────────────
pub struct OriginalScene {
    pub cfg: Config,
    rng: Rng,
    noise: Noise,
    dash_distance: f32,
    s1_size: f32,
    tunnel: Tunnel,
    plasma: Plasma,
    polar: PolarPlasma,
    bass_trigger: TriggerEngine,
    tunnel_twist: i32,
    background_mode: i32,
    tunnel_buf: Option<Pixmap>,
}

impl OriginalScene {
    pub fn new(mut rng: Rng, width: f32, height: f32) -> Self {
        let noise = Noise::new(&mut rng);
        let mut cfg = Config::default();
        let plasma = Plasma::new(cfg.plasma_size, &mut rng);
        let s1 = width.min(height);
        cfg.diamond_distance_from_center = s1 * 0.07;
        cfg.diamond_right_edge_x = s1 * 0.92;
        cfg.diamond_left_edge_x = s1 * 0.74;
        cfg.diamond_right_edge_y = s1 * 0.71;
        cfg.diamond_left_edge_y = s1 * 0.92;
        cfg.max_diamond_distance = s1 * 0.3;
        cfg.min_diamond_distance = s1 * 0.1;
        OriginalScene {
            cfg,
            rng,
            noise,
            dash_distance: 0.0,
            s1_size: s1,
            tunnel: Tunnel::new(),
            plasma,
            polar: PolarPlasma::new(),
            bass_trigger: TriggerEngine::new(0.7, 0.06, 0.03),
            tunnel_twist: 0,
            background_mode: 4,
            tunnel_buf: None,
        }
    }

    pub fn apply_controller(&mut self, c: &Pad, width: f32, height: f32) {
        let map = |v: f32, a: f32, b: f32, c2: f32, d: f32| c2 + (d - c2) * ((v - a) / (b - a));
        let cfg = &mut self.cfg;
        cfg.bezier_y_offset = map(
            c.ly,
            0.0,
            height,
            cfg.min_bezier_y_offset,
            cfg.max_bezier_y_offset,
        );
        cfg.wave_multiplier = map(c.ry, 0.0, height, 10.0, 300.0);
        cfg.diamond_width_offset = map(c.rx, 0.0, width, -120.0, 120.0);
        cfg.diamond_height_offset = map(c.ry, 0.0, height, -120.0, 120.0);
        // LT = zoom in. Baseline -2 keeps the tunnel drifting.
        cfg.tunnel_zoom_increment += (-2.0 - c.lt * 8.0) as i32;

        if c.a.pressed {
            cfg.rainbow_fins = !cfg.rainbow_fins;
        }
        if c.b.pressed {
            cfg.change_blend_mode();
        }
        if c.x.pressed || c.left_stick.pressed {
            cfg.background_enabled = !cfg.background_enabled;
        }
        if c.y.pressed {
            cfg.fin_rotation_clockwise = !cfg.fin_rotation_clockwise;
        }
        if c.right_stick.pressed {
            cfg.draw_inner_diamonds = !cfg.draw_inner_diamonds;
        }
        if c.dpad_right.pressed {
            self.cycle_background_mode(1);
        }
        if c.dpad_left.pressed {
            self.cycle_background_mode(-1);
        }
    }

    fn cycle_background_mode(&mut self, dir: i32) {
        self.background_mode = ((self.background_mode - 1 + dir + 5) % 5) + 1;
        let m = self.background_mode;
        self.cfg.background_enabled = m != 0;
        self.cfg.draw_tunnel = m == 2 || m == 5;
        self.cfg.draw_plasma = m == 3 || m == 5;
        self.cfg.draw_polar_plasma = m == 4 || m == 5;
    }

    pub fn handle_key(&mut self, k: char, width: f32) {
        let cfg = &mut self.cfg;
        match k {
            'd' => Self::modify_diamond_center(cfg, false, width),
            'D' => Self::modify_diamond_center(cfg, true, width),
            'r' => {
                cfg.diamond_right_edge_x += 20.0;
                cfg.diamond_left_edge_x -= 20.0;
            }
            'R' => {
                cfg.diamond_right_edge_x -= 20.0;
                cfg.diamond_left_edge_x += 20.0;
            }
            'f' => cfg.draw_fins = !cfg.draw_fins,
            'F' => cfg.rainbow_fins = !cfg.rainbow_fins,
            'w' | 'W' => cfg.draw_waveform = !cfg.draw_waveform,
            'x' | 'X' => cfg.background_enabled = !cfg.background_enabled,
            'z' | 'Z' => cfg.draw_inner_diamonds = !cfg.draw_inner_diamonds,
            'y' | 'Y' => cfg.fin_rotation_clockwise = !cfg.fin_rotation_clockwise,
            'b' | 'B' => cfg.change_blend_mode(),
            _ => {}
        }
    }

    fn modify_diamond_center(cfg: &mut Config, closer: bool, width: f32) {
        if closer {
            cfg.diamond_distance_from_center += width * 0.02;
        } else {
            cfg.diamond_distance_from_center -= width * 0.02;
        }
    }

    pub fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Original Scene (Mandala) ===".into(),
            "// Logic: logarithmic FFT bands -> diamond depth & fin rotation".into(),
            "dist = sin(t) * amplitude".into(),
            "rotation = config.logicalFrameCount * speed + bass_energy".into(),
        ]
    }

    fn draw_diamond(&self, pg: &mut Canvas) {
        let cfg = &self.cfg;
        let s = self.s1_size;
        let inner = s / 2.0 + cfg.diamond_distance_from_center;
        pg.stroke_weight(5.0);
        pg.stroke_cap_square();
        pg.quad(
            inner,
            inner,
            cfg.diamond_right_edge_x + cfg.diamond_width_offset,
            cfg.diamond_right_edge_y + cfg.diamond_height_offset,
            s,
            s,
            cfg.diamond_left_edge_x - cfg.diamond_width_offset,
            cfg.diamond_left_edge_y - cfg.diamond_height_offset,
        );
    }

    fn draw_inner_diamonds(&self, pg: &mut Canvas) {
        let s = self.s1_size;
        let cases: [(f32, f32, f32, f32); 4] = [
            (0.5, 0.5, 0.0, 0.0),
            (-0.5, 0.5, -s, 0.0),
            (-0.5, -0.5, -s, -s),
            (0.5, -0.5, 0.0, -s),
        ];
        for (sx, sy, tx, ty) in cases {
            pg.push_matrix();
            pg.fill(Rgba::rgb(0.0, 0.0, 0.0));
            pg.scale(sx, sy);
            pg.translate(tx, ty);
            self.draw_diamond(pg);
            pg.pop_matrix();
        }
    }

    fn draw_diamonds(&self, pg: &mut Canvas) {
        let s = self.s1_size;
        let cases: [(f32, f32, f32, f32); 4] = [
            (-1.0, 1.0, -s, 0.0),
            (1.0, 1.0, 0.0, 0.0),
            (-1.0, -1.0, -s, -s),
            (1.0, -1.0, 0.0, -s),
        ];
        for (sx, sy, tx, ty) in cases {
            pg.push_matrix();
            pg.fill(Rgba::rgb(255.0, 76.0, 52.0));
            pg.scale(sx, sy);
            pg.translate(tx, ty);
            self.draw_diamond(pg);
            pg.pop_matrix();
        }
    }

    fn draw_bezier_fins(
        &self,
        pg: &mut Canvas,
        fins: f32,
        clockwise: bool,
        clock: &FrameClock,
        ui_scale: f32,
    ) {
        let cfg = &self.cfg;
        let s = self.s1_size;
        pg.stroke_weight(5.0);
        let xo = -20.0;
        let yo = cfg.bezier_y_offset;
        let af = clock.animation_frames();
        let count = fins.ceil().max(0.0) as i32; // for (int i = 0; i < fins; i++)
        for i in 0..count {
            if cfg.rainbow_fins {
                let hue =
                    ((i as f32 / fins) * 360.0 + af * 0.4 + cfg.global_redness * 60.0) % 360.0;
                pg.stroke(Rgba::hsb(hue, 220.0, 255.0, 255.0));
                if cfg.appear_hand_drawn {
                    pg.fill(Rgba::hsb(hue, 200.0, 200.0, 100.0));
                } else {
                    pg.fill(Rgba::rgba(0.0, 0.0, 0.0, 0.0));
                }
            } else {
                pg.stroke(Rgba::gray(7.0));
                if cfg.appear_hand_drawn {
                    pg.fill(Rgba::rgba(247.0, 9.0, 143.0, 100.0));
                } else {
                    pg.no_fill();
                }
            }
            pg.push_matrix();
            let mut rotation = 2.0 * (i as f32 / fins) * PI;
            if clockwise {
                rotation = -rotation;
            }
            pg.translate(s / 2.0, s / 2.0);
            let sc = 1.75 * ui_scale;
            pg.scale(sc, sc);
            let spin = self.noise.noise2(i as f32 * 0.3, af * 0.01);
            pg.rotate((af + spin).to_radians() / 2.0);
            pg.rotate(rotation);
            pg.bezier(
                -36.0 + xo,
                -126.0 + yo,
                -36.0 + xo,
                -126.0 + yo,
                32.0 + xo,
                -118.0 + yo,
                68.0 + xo,
                -52.0 + yo,
            );
            pg.bezier(
                -36.0 + xo,
                -126.0 + yo,
                -36.0 + xo,
                -126.0 + yo,
                -10.0 + xo,
                -88.0 + yo,
                -22.0 + xo,
                -52.0 + yo,
            );
            pg.bezier(
                -22.0 + xo,
                -52.0 + yo,
                -22.0 + xo,
                -52.0 + yo,
                20.0 + xo,
                -74.0 + yo,
                68.0 + xo,
                -52.0 + yo,
            );
            pg.pop_matrix();
        }
    }

    fn change_dashed_line_speed(&mut self, amount: f32) {
        let cfg = &mut self.cfg;
        if cfg.dash_line_speed > cfg.dash_line_speed_limit {
            cfg.dash_line_speed_increasing = false;
        } else if cfg.dash_line_speed < -cfg.dash_line_speed_limit {
            cfg.dash_line_speed_increasing = true;
        }
        cfg.dash_line_speed = if cfg.dash_line_speed_increasing {
            cfg.dash_line_speed + amount
        } else {
            cfg.dash_line_speed - amount
        };
    }

    fn change_plasma_flow(&mut self, amount: i32) {
        if self.rng.range(0.0, 10.0) > 6.0 && self.cfg.can_change_plasma_flow {
            let m = self.cfg.plasma_size / 2 - 1;
            // Java's % keeps the sign, like Rust's %.
            if self.cfg.plasma_incrementing {
                self.cfg.plasma_seed = (self.cfg.plasma_seed + amount.abs()) % m;
            } else {
                self.cfg.plasma_seed = (self.cfg.plasma_seed - amount) % m;
            }
        }
    }

    fn split_frequency_into_log_bands(&mut self, a: &Analysis, width: f32) {
        if a.bass > 0.9 {
            // applyBlendModeOnDrop(3)
            self.cfg.fin_redness_angry = true;
            if 3.0 > self.rng.range(1.0, 10.0) {
                self.cfg.change_blend_mode();
            }
            self.change_dashed_line_speed(0.2);
        }
        if a.mid > 0.8 {
            let inc = self.cfg.increment_diamond_distance;
            Self::modify_diamond_center(&mut self.cfg, inc, width);
        }
        if self.cfg.can_change_fin_direction && a.high > 0.1 {
            self.cfg.change_fin_rotation();
        }
        if a.master > 0.05 {
            self.change_plasma_flow(1);
            self.change_dashed_line_speed(0.1);
            if self.rng.random(1.0) < 0.05 {
                self.cfg.plasma_incrementing = !self.cfg.plasma_incrementing;
            }
        }
        if self.cfg.draw_tunnel {
            self.bass_trigger.update(a.bass);
            self.cfg.tunnel_zoom_increment += (self.bass_trigger.value() * 6.0) as i32;
        }
        self.tunnel_twist = 0;
    }

    pub fn draw(&mut self, pg: &mut Canvas, f: &Frame) {
        let width = pg.width();
        let height = pg.height();
        let s = width.min(height);
        self.s1_size = s;
        let ox = (width - s) / 2.0;
        let oy = (height - s) / 2.0;
        {
            let cfg = &mut self.cfg;
            cfg.diamond_right_edge_x = s * 0.92;
            cfg.diamond_left_edge_x = s * 0.74;
            cfg.diamond_right_edge_y = s * 0.71;
            cfg.diamond_left_edge_y = s * 0.92;
            cfg.max_diamond_distance = s * 0.3;
            cfg.min_diamond_distance = s * 0.1;
        }
        pg.stroke(Rgba::gray(0.0));
        pg.no_stroke();

        // Stacking ("x"): without a background the previous frame stays.
        if self.cfg.background_enabled {
            pg.background(Rgba::gray(0.0));
            pg.push_style();
            pg.no_stroke();
            pg.fill(Rgba::gray(200.0));
            pg.rect(ox, oy, s, s);
            pg.pop_style();
        }

        if self.cfg.draw_tunnel {
            let sq = s as u32;
            if self
                .tunnel_buf
                .as_ref()
                .map(|b| b.width() != sq)
                .unwrap_or(true)
            {
                self.tunnel_buf = Pixmap::new(sq.max(1), sq.max(1));
            }
            let buf = self.tunnel_buf.as_mut().unwrap();
            self.tunnel.draw(
                buf,
                self.cfg.tunnel_zoom_increment,
                self.tunnel_twist,
                self.cfg.logical_frame_count,
            );
            let tb = self.tunnel_buf.take().unwrap();
            pg.image(&tb, ox, oy, sq as f32, sq as f32);
            self.tunnel_buf = Some(tb);
        }

        pg.push_matrix();
        pg.translate(ox, oy);

        pg.stroke(Rgba::rgba(216.0, 16.0, 246.0, 128.0));
        pg.stroke_weight(8.0);

        let ms = f.millis;
        if ms > self.cfg.last_fin_check + 10_000 {
            self.cfg.can_change_fin_direction = true;
            self.cfg.last_fin_check = ms;
        }
        if ms > self.cfg.last_plasma_check + 10_000 {
            self.cfg.can_change_plasma_flow = true;
            self.cfg.plasma_incrementing = !self.cfg.plasma_incrementing;
            self.cfg.last_plasma_check = ms;
        }

        // Threshold reactions run once per 60 Hz logic tick, as tuned.
        if f.clock.new_tick() {
            self.split_frequency_into_log_bands(f.audio, width);
        }

        pg.stroke_weight(2.0);
        pg.stroke(Rgba::gray(255.0));

        if f.audio.is_beat && f.clock.new_tick() {
            self.cfg.tunnel_zoom_increment = (self.cfg.tunnel_zoom_increment + 3) % 10000;
        }
        pg.stroke(Rgba::gray(255.0));

        if self.cfg.diamond_distance_from_center >= self.cfg.max_diamond_distance {
            self.cfg.increment_diamond_distance = false;
        } else if self.cfg.diamond_distance_from_center <= self.cfg.min_diamond_distance {
            self.cfg.increment_diamond_distance = true;
        }

        if self.cfg.appear_hand_drawn {
            pg.fill(Rgba::rgb(255.0, 76.0, 52.0));
        } else {
            pg.fill(Rgba::gray(255.0));
        }

        if self.cfg.draw_plasma {
            pg.push_matrix();
            pg.translate(-ox, -oy);
            let (seed, size) = (self.cfg.plasma_seed, self.cfg.plasma_size);
            self.plasma.draw(pg, seed, size, f.clock);
            pg.pop_matrix();
        }
        if self.cfg.draw_polar_plasma {
            pg.push_matrix();
            pg.translate(-ox, -oy);
            self.polar.draw(pg, self.cfg.logical_frame_count);
            pg.pop_matrix();
        }

        if self.cfg.draw_waveform {
            let af = f.clock.animation_frames();
            let r = (af % 255.0) / 10.0;
            let g = (af % 255.0) - 75.0;
            let b = af % 255.0;
            let n = f.audio.buffer_size();
            pg.push_style();
            pg.stroke_weight(4.0);
            pg.stroke_cap_round();
            pg.stroke(Rgba::rgb(r, g, b));
            if n > 1 {
                // Java: LINES pairs (i, i+1) for every i, which chain into
                // one line through all samples; drawn here as that line.
                let pts: Vec<(f32, f32)> = (0..n)
                    .map(|i| {
                        (
                            i as f32 / n as f32 * s,
                            s / 2.0 + f.audio.right_sample(i) * self.cfg.wave_multiplier,
                        )
                    })
                    .collect();
                pg.polyline(&pts);
            }
            pg.pop_style();
        }

        if self.cfg.draw_diamonds {
            pg.push_matrix();
            self.draw_diamonds(pg);
            if self.cfg.draw_inner_diamonds {
                for (tx, ty) in [
                    (0.0, 0.0),
                    (0.0, s / 2.0),
                    (s / 2.0, 0.0),
                    (s / 2.0, s / 2.0),
                ] {
                    pg.push_matrix();
                    pg.translate(tx, ty);
                    self.draw_inner_diamonds(pg);
                    pg.pop_matrix();
                }
            }
            pg.pop_matrix();
        }

        if self.cfg.fin_redness >= 255 {
            self.cfg.fin_redness_angry = false;
        } else if self.cfg.fin_redness <= 0 {
            self.cfg.fin_redness_angry = true;
        }

        if self.cfg.animated {
            if self.cfg.fin_redness_angry {
                if f.clock.new_tick() {
                    self.cfg.fin_redness += 1;
                }
                self.cfg.fins += f.clock.step_at60(0.02);
            } else {
                if f.clock.new_tick() {
                    self.cfg.fin_redness -= 1;
                }
                self.cfg.fins -= f.clock.step_at60(0.02);
            }
        }

        if self.cfg.draw_fins {
            let (fins, cw) = (self.cfg.fins, self.cfg.fin_rotation_clockwise);
            self.draw_bezier_fins(pg, fins, cw, f.clock, f.ui_scale);
        }

        // DashedLines: the Java scene moves the dash offset but never draws a
        // dashed line, so only the number is kept.
        self.dash_distance += f.clock.step_at60(0.2 * self.cfg.dash_line_speed);
        if self.dash_distance.abs() >= 10000.0 {
            self.dash_distance = 0.0;
        }

        if f.show_hud {
            draw_song_name(
                pg,
                &self.cfg.song_name,
                &self.cfg.song_path,
                s / 2.0,
                s - 5.0,
                f.ui_scale,
            );
        }

        if let Some((pos, len)) = f.position {
            if len > 0.0 {
                let posx = (pos / len) as f32 * s;
                pg.push_style();
                pg.stroke(Rgba::rgb(252.0, 4.0, 243.0));
                pg.line(posx, s, posx, s * 0.975);
                pg.pop_style();
            }
        }

        pg.pop_matrix();

        // Pillarbox: black over anything plasma drew outside the square.
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::gray(0.0));
        if ox > 0.0 {
            pg.rect(0.0, 0.0, ox, height);
            pg.rect(ox + s, 0.0, width - ox - s, height);
        }
        if oy > 0.0 {
            pg.rect(0.0, 0.0, width, oy);
            pg.rect(0.0, oy + s, width, height - oy - s);
        }
        pg.pop_style();

        if f.show_hud {
            let lines = vec![
                format!(
                    "fins: {:.1}  blend: {}",
                    self.cfg.fins, BLEND_MODE_NAMES[self.cfg.current_blend_mode_index]
                ),
                "w waveform  x stacking  f fins  b blend  A rainbow  Y flip".to_string(),
            ];
            scene_hud(pg, "Mandala", &lines, f.ui_scale);
        }
    }
}

fn draw_song_name(pg: &mut Canvas, name: &str, sub: &str, x: f32, y: f32, ui: f32) {
    let size = 24.0 * ui;
    pg.text(name, x + 2.0, y + 2.0, size, 1, Rgba::gray(0.0));
    pg.text(name, x, y, size, 1, Rgba::gray(255.0));
    let small = 11.0 * ui;
    pg.text(sub, x + 1.0, y + 18.0 * ui + 1.0, small, 1, Rgba::gray(0.0));
    pg.text(
        sub,
        x,
        y + 18.0 * ui,
        small,
        1,
        Rgba::rgba(180.0, 180.0, 180.0, 180.0),
    );
}

const HUD_TEXT_W: f32 = 460.0;
const HUD_TEXT_SIZE: f32 = 15.0;
const HUD_SCENE_MIN_ROWS: usize = 6;

pub fn wrap_lines(pg: &mut Canvas, lines: &[String], max_w: f32, size: f32) -> Vec<String> {
    let mut out = Vec::new();
    for raw in lines {
        if pg.text_width(raw, size) <= max_w {
            out.push(raw.clone());
            continue;
        }
        let mut cur = String::new();
        for w in raw.split(' ') {
            let candidate = if cur.is_empty() {
                w.to_string()
            } else {
                format!("{cur} {w}")
            };
            if pg.text_width(&candidate, size) <= max_w {
                cur = candidate;
            } else if cur.is_empty() {
                out.push(w.to_string());
            } else {
                out.push(cur);
                cur = w.to_string();
            }
        }
        if !cur.is_empty() {
            out.push(cur);
        }
    }
    out
}

/// Draws a rounded panel: fill + stroke.
pub fn panel(
    pg: &mut Canvas,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    r: f32,
    fill: Rgba,
    stroke: Option<Rgba>,
) {
    use tiny_skia::PathBuilder;
    let k = 0.5523 * r;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    if let Some(path) = pb.finish() {
        let mut paint = tiny_skia::Paint::default();
        paint.anti_alias = true;
        let c = |v: f32| v.clamp(0.0, 255.0) / 255.0;
        paint.set_color(
            tiny_skia::Color::from_rgba(c(fill.0), c(fill.1), c(fill.2), c(fill.3)).unwrap(),
        );
        pg.pix.fill_path(
            &path,
            &paint,
            tiny_skia::FillRule::Winding,
            Transform::identity(),
            None,
        );
        if let Some(s) = stroke {
            paint.set_color(tiny_skia::Color::from_rgba(c(s.0), c(s.1), c(s.2), c(s.3)).unwrap());
            let st = tiny_skia::Stroke {
                width: 2.0,
                ..Default::default()
            };
            pg.pix
                .stroke_path(&path, &paint, &st, Transform::identity(), None);
        }
    }
}

/// sceneHUD(): the top-left matrix-green panel every scene shows.
pub fn scene_hud(pg: &mut Canvas, title: &str, lines: &[String], ui: f32) {
    let mut composed = vec![format!("=== {} ===", title.to_uppercase())];
    composed.extend(lines.iter().cloned());
    let size = HUD_TEXT_SIZE * ui;
    let line_h = 18.0 * ui;
    let pad = 14.0 * ui;
    let text_w = HUD_TEXT_W * ui;
    let wrapped = wrap_lines(pg, &composed, text_w, size);
    let box_w = text_w + pad * 2.0;
    let box_h = pad * 2.0 + wrapped.len().max(HUD_SCENE_MIN_ROWS) as f32 * line_h;
    let (bx, by) = (12.0 * ui, 12.0 * ui);
    panel(
        pg,
        bx,
        by,
        box_w,
        box_h,
        8.0,
        Rgba::rgba(0.0, 0.0, 0.0, 200.0),
        Some(Rgba::rgb(0.0, 255.0, 0.0)),
    );
    let mut ty = by + pad + line_h * 0.8;
    for l in &wrapped {
        pg.text(l, bx + pad, ty, size, 0, Rgba::rgb(0.0, 255.0, 0.0));
        ty += line_h;
    }
}

/// drawCodeOverlay(): left panel, vertically centred, toggled with `.
pub fn code_overlay(pg: &mut Canvas, lines: &[String], ui: f32) {
    let size = HUD_TEXT_SIZE * ui;
    let line_h = 18.0 * ui;
    let pad = 14.0 * ui;
    let text_w = HUD_TEXT_W * ui;
    let wrapped = wrap_lines(pg, lines, text_w, size);
    let box_w = text_w + pad * 2.0;
    let box_h = pad * 2.0 + wrapped.len() as f32 * line_h;
    let bx = 12.0 * ui;
    let by = (pg.height() - box_h) / 2.0;
    panel(
        pg,
        bx,
        by,
        box_w,
        box_h,
        8.0,
        Rgba::rgba(0.0, 0.0, 0.0, 200.0),
        Some(Rgba::rgb(0.0, 255.0, 0.0)),
    );
    let mut ty = by + pad + line_h * 0.8;
    for l in &wrapped {
        pg.text(l, bx + pad, ty, size, 0, Rgba::rgb(0.0, 255.0, 0.0));
        ty += line_h;
    }
}
