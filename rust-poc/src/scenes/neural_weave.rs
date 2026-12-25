//! NeuralWeaveScene.pde: a woven mesh of spectrum-driven edges, with
//! metabolic haze (LT), tech injection (RT), synapse bridges, vesicle
//! halos and a lab overlay.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::rng::Rng;

const MAX_BRIDGES: usize = 40;

pub struct NeuralWeaveScene {
    rng: Rng,
    cols: i32,
    rows: i32,
    edge_gain: f32,
    rot: f32,
    rot_speed: f32,
    pan_x: f32,
    pan_y: f32,
    zoom: f32,
    ripple: f32,
    global_hue: f32,
    palette: usize,
    growth: usize,
    lab: bool,
    vesicles: bool,
    metabolism: f32,
    tech: f32,
    organic: f32,
    bridges: Vec<[i32; 4]>,
    reshuffle_wait: f32,
    generation: i32,
    smooth_amp: Vec<f32>,
    blob_ang: [f32; 7],
    blob_rad: [f32; 7],
    flight: f32,
    anim: f32,
    size: (f32, f32),
}

impl NeuralWeaveScene {
    pub fn new(rng: Rng) -> Self {
        let mut blob_ang = [0.0; 7];
        let mut blob_rad = [0.0; 7];
        for i in 0..7 {
            blob_ang[i] = TWO_PI * i as f32 / 7.0 + 0.3;
            blob_rad[i] = 0.12 + i as f32 * 0.04;
        }
        NeuralWeaveScene {
            rng,
            cols: 12,
            rows: 9,
            edge_gain: 1.15,
            rot: 0.0,
            rot_speed: 0.00035,
            pan_x: 0.0,
            pan_y: 0.0,
            zoom: 1.0,
            ripple: 0.0,
            global_hue: 210.0,
            palette: 0,
            growth: 0,
            lab: false,
            vesicles: true,
            metabolism: 0.0,
            tech: 0.0,
            organic: 0.0,
            bridges: Vec::new(),
            reshuffle_wait: 0.0,
            generation: 0,
            smooth_amp: Vec::new(),
            blob_ang,
            blob_rad,
            flight: 0.0,
            anim: 0.0,
            size: (1280.0, 720.0),
        }
    }

    fn jm(&self) -> f32 {
        (0.12 + self.metabolism * 0.88) * (1.0 + self.growth as f32 * 0.07)
    }
    fn jx(&self, i: i32, j: i32) -> f32 {
        let (i, j) = (i as f32, j as f32);
        (i * 1.31 + j * 0.77 + self.organic * 1.2).sin() * (5.5 + self.tech * 5.0) * self.jm()
            + (self.anim * 0.019 + i * 0.4).cos() * 2.2 * self.jm()
    }
    fn jy(&self, i: i32, j: i32) -> f32 {
        let (i, j) = (i as f32, j as f32);
        (j * 1.21 + i * 0.63 + self.organic).cos() * (5.5 + self.tech * 5.0) * self.jm()
            + (self.anim * 0.017 + j * 0.35).sin() * 2.2 * self.jm()
    }

    fn regen_bridges(&mut self) {
        self.bridges.clear();
        if self.growth == 0 {
            return;
        }
        let target = if self.growth == 1 { 20 } else { 36 };
        let mut r = Rng::new((self.generation + self.cols * 1000 + self.rows * 17) as u64);
        for _ in 0..target.min(MAX_BRIDGES) {
            let i0 = r.random((self.cols + 1) as f32) as i32;
            let j0 = r.random((self.rows + 1) as f32) as i32;
            let di = r.range(-3.0, 4.0) as i32;
            let mut dj = r.range(-3.0, 4.0) as i32;
            if di == 0 && dj == 0 {
                dj = 1;
            }
            let i1 = (i0 + di).clamp(0, self.cols);
            let mut j1 = (j0 + dj).clamp(0, self.rows);
            if i0 == i1 && j0 == j1 {
                j1 = (j0 + 1).clamp(0, self.rows);
            }
            self.bridges.push([i0, j0, i1, j1]);
        }
    }

    fn hue_for(&self, t: f32, amp: f32) -> f32 {
        let mut h = match self.palette {
            1 => map(t, 0.0, 1.0, 8.0, 48.0),
            2 => map(t, 0.0, 1.0, 160.0, 230.0),
            3 => 195.0,
            _ => (self.global_hue + t * 260.0 + amp * 40.0) % 360.0,
        };
        if self.lab {
            h = (h * 0.65 + 200.0 * 0.35) % 360.0;
        }
        h
    }

    #[allow(clippy::too_many_arguments)]
    fn edge(
        &self,
        pg: &mut Painter,
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        amp: f32,
        band: usize,
        n: usize,
        bass: f32,
    ) {
        let t = band as f32 / (n.max(2) - 1) as f32;
        let alpha = (22.0 + amp * 220.0 * self.edge_gain) * (0.75 + bass * 0.35);
        pg.stroke(Rgba::hsb(
            self.hue_for(t, amp),
            175.0,
            255.0,
            constrain(alpha, 0.0, 255.0),
        ));
        pg.stroke_weight(0.6 + amp * 4.0 * self.edge_gain + bass * 0.8);
        let segs = ((dist(x1, y1, x2, y2) / 14.0) as i32).max(4);
        let ph = self.anim * 0.04 + band as f32 * 0.3;
        let org = self.metabolism * (1.2 + self.growth as f32 * 0.15);
        let (mut nx, mut ny) = (-(y2 - y1), x2 - x1);
        let l = (nx * nx + ny * ny).sqrt();
        if l > 0.001 {
            nx /= l;
            ny /= l;
        }
        let pts: Vec<(f32, f32)> = (0..=segs)
            .map(|s| {
                let u = s as f32 / segs as f32;
                let wob = (u * TWO_PI + ph).sin() * amp * 2.2 * self.edge_gain
                    + (u * TWO_PI * 3.0 + ph * 1.3).sin() * amp * org * 1.1;
                (lerp(x1, x2, u) + nx * wob, lerp(y1, y2, u) + ny * wob)
            })
            .collect();
        pg.polyline(&pts);
    }

    #[allow(clippy::too_many_arguments)]
    fn bridge(
        &self,
        pg: &mut Painter,
        x0: f32,
        y0: f32,
        x1: f32,
        y1: f32,
        amp: f32,
        band: usize,
        n: usize,
        bass: f32,
    ) {
        let (mx, my) = ((x0 + x1) * 0.5, (y0 + y1) * 0.5);
        let (dx, dy) = (x1 - x0, y1 - y0);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 0.001 {
            return;
        }
        let (nx, ny) = (-dy / len, dx / len);
        let bow =
            (14.0 + self.tech * 22.0) * (1.0 + (self.anim * 0.035 + band as f32).sin() * 0.35);
        let (cx, cy) = (mx + nx * bow, my + ny * bow);
        let t = band as f32 / (n.max(2) - 1) as f32;
        let alpha = (12.0 + amp * 160.0 * self.edge_gain + bass * 25.0) * (0.55 + self.tech * 0.45);
        pg.stroke(Rgba::hsb(
            self.hue_for(t, amp),
            170.0,
            255.0,
            constrain(alpha, 0.0, 200.0),
        ));
        pg.stroke_weight(0.5 + amp * 2.8 * self.edge_gain + self.tech * 1.2);
        let steps = ((len / 10.0) as i32).max(10);
        let pts: Vec<(f32, f32)> = (0..=steps)
            .map(|s| {
                let u = s as f32 / steps as f32;
                let o = 1.0 - u;
                (
                    o * o * x0 + 2.0 * o * u * cx + u * u * x1,
                    o * o * y0 + 2.0 * o * u * cy + u * u * y1,
                )
            })
            .collect();
        pg.polyline(&pts);
    }
}

impl Scene for NeuralWeaveScene {
    fn name(&self) -> &'static str {
        "NeuralWeaveScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let a = f.audio;
        let c = f.clock;
        self.size = (pg.width(), pg.height());
        let n = a.spectrum.len();
        if self.smooth_amp.len() != n {
            self.smooth_amp = vec![0.0; n];
        }
        let e = c.ease(0.24);
        for i in 0..n {
            self.smooth_amp[i] = lerp(self.smooth_amp[i], a.spectrum[i], e);
        }
        let (bass, mid, high) = (a.bass, a.mid, a.high);
        self.anim = c.animation_frames();
        self.organic += c.step_at60(0.0016 + mid * 0.001 + bass * 0.0004);
        if f.beat_once() {
            self.ripple = 1.0;
            self.global_hue = (self.global_hue + self.rng.range(28.0, 72.0)) % 360.0;
        }
        self.flight += c.step_at60(0.009 + mid * 0.006 + self.ripple * 0.018);
        self.ripple *= c.decay(0.91);
        self.rot += c.step_at60(a.rot_dir * (self.rot_speed + mid * 0.00012 + high * 0.00004));
        self.reshuffle_wait += c.frame_seconds;
        if self.reshuffle_wait >= 1.5 {
            self.reshuffle_wait %= 1.5;
            self.generation += 1;
            if self.growth > 0 {
                self.regen_bridges();
            }
        }

        pg.background(Rgba::rgb(3.0, 5.0, 12.0));
        let (w, h) = (pg.width(), pg.height());
        let (cx, cy) = (w * 0.5 + self.pan_x, h * 0.5 + self.pan_y);
        let span = w.min(h) * 0.42 * self.zoom;
        let (cw, ch) = (span * 2.0 / self.cols as f32, span * 2.0 / self.rows as f32);
        pg.push_style();
        pg.blend_mode(Blend::Add);

        // Diffusion blobs
        let env = self.metabolism.max(self.ripple * 0.6);
        if env >= 0.03 {
            pg.no_stroke();
            let pulse = bass * 0.45 + self.ripple * 0.35;
            let max_r = w.min(h) * 0.52;
            for k in 0..7 {
                let ang = self.blob_ang[k] + self.flight * (0.72 + k as f32 * 0.09);
                let bx = cx + ang.sin() * w * (0.18 + self.blob_rad[k] * 0.58);
                let by = cy + (ang * 1.37 + self.blob_ang[k]).sin() * max_r * 0.67;
                let hu =
                    (self.global_hue + k as f32 * 26.0 + if self.lab { 15.0 } else { 0.0 }) % 360.0;
                let d = max_r * (0.18 + self.blob_rad[k]) * (0.88 + pulse * 0.5 + ang.cos() * 0.16);
                let al = (6.0 + self.metabolism * 62.0 + pulse * 35.0)
                    * if self.lab { 0.75 } else { 1.0 };
                for layer in (1..=5).rev() {
                    let size = d * layer as f32 / 5.0;
                    pg.fill(Rgba::hsb(
                        hu,
                        65.0 + layer as f32 * 28.0,
                        255.0,
                        al * (6 - layer) as f32 / 14.0,
                    ));
                    pg.ellipse(bx, by, size, size);
                }
            }
        }

        pg.push_matrix();
        pg.translate(cx, cy);
        pg.rotate(self.rot);
        pg.translate(-self.cols as f32 * cw * 0.5, -self.rows as f32 * ch * 0.5);
        pg.no_fill();
        let amp = |b: usize| self.smooth_amp[b];
        for j in 0..=self.rows {
            for i in 0..self.cols {
                let b = ((i + j * 5) as usize) % n;
                let (x0, y0) = (i as f32 * cw + self.jx(i, j), j as f32 * ch + self.jy(i, j));
                let (x1, y1) = (
                    (i + 1) as f32 * cw + self.jx(i + 1, j),
                    j as f32 * ch + self.jy(i + 1, j),
                );
                self.edge(pg, x0, y0, x1, y1, amp(b), b, n, bass);
            }
        }
        for j in 0..self.rows {
            for i in 0..=self.cols {
                let b = ((i * 3 + j * 7) as usize) % n;
                let (x0, y0) = (i as f32 * cw + self.jx(i, j), j as f32 * ch + self.jy(i, j));
                let (x1, y1) = (
                    i as f32 * cw + self.jx(i, j + 1),
                    (j + 1) as f32 * ch + self.jy(i, j + 1),
                );
                self.edge(pg, x0, y0, x1, y1, amp(b), b, n, bass);
            }
        }
        for j in 0..self.rows {
            for i in 0..self.cols {
                if (i + j) & 1 == 0 {
                    let b = ((i * 11 + j) as usize) % n;
                    let (x0, y0) = (i as f32 * cw + self.jx(i, j), j as f32 * ch + self.jy(i, j));
                    let (x1, y1) = (
                        (i + 1) as f32 * cw + self.jx(i + 1, j + 1),
                        (j + 1) as f32 * ch + self.jy(i + 1, j + 1),
                    );
                    self.edge(pg, x0, y0, x1, y1, amp(b) * 0.85, b, n, bass);
                }
            }
        }
        if self.growth > 0 {
            for (k, br) in self.bridges.iter().enumerate() {
                let [i0, j0, i1, j1] = *br;
                let b = (((i0 + j0 + i1 + j1) * 3) as usize + k) % n;
                self.bridge(
                    pg,
                    i0 as f32 * cw + self.jx(i0, j0),
                    j0 as f32 * ch + self.jy(i0, j0),
                    i1 as f32 * cw + self.jx(i1, j1),
                    j1 as f32 * ch + self.jy(i1, j1),
                    amp(b),
                    b,
                    n,
                    bass,
                );
            }
        }
        let (mx, my) = (self.cols as f32 * cw * 0.5, self.rows as f32 * ch * 0.5);
        pg.no_stroke();
        for j in 0..=self.rows {
            for i in 0..=self.cols {
                let (x, y) = (i as f32 * cw + self.jx(i, j), j as f32 * ch + self.jy(i, j));
                let d = dist(x, y, mx, my);
                let rip = self.ripple * (0.4 + 0.6 * (d * 0.08 + self.anim * 0.12).sin());
                let b = ((i * 13 + j * 17) as usize) % n;
                let am = amp(b);
                let hu = self.hue_for(b as f32 / (n.max(2) - 1) as f32, am);
                let br = 120.0 + am * 130.0 + bass * 40.0 + rip * 70.0;
                let al = 35.0 + am * 160.0 + self.ripple * 90.0;
                if self.vesicles {
                    let ves =
                        if self.growth >= 2 { 1.35 } else { 1.0 } * (1.0 + self.metabolism * 0.4);
                    pg.fill(Rgba::hsb(
                        hu,
                        120.0,
                        255.0,
                        constrain(12.0 + bass * 40.0 + self.metabolism * 35.0, 0.0, 90.0),
                    ));
                    let s = (14.0 + am * 22.0) * ves;
                    pg.ellipse(x, y, s, s);
                }
                pg.fill(Rgba::hsb(
                    hu,
                    200.0,
                    constrain(br, 0.0, 255.0),
                    constrain(al, 0.0, 255.0),
                ));
                let sz = 2.2 + am * 9.0 + bass * 5.0 + rip * 6.0 + self.tech * 2.0;
                pg.ellipse(x, y, sz, sz);
            }
        }
        pg.pop_matrix();
        pg.blend_mode(Blend::Blend);

        let tech = if self.lab { 1.0f32 } else { 0.0 }.max(self.tech);
        if tech > 0.08 {
            let k = if self.lab { 1.0 } else { tech };
            pg.stroke(Rgba::rgba(130.0, 210.0, 255.0, (28.0 + tech * 55.0) * k));
            pg.stroke_weight(1.0);
            let mut y = 0.0;
            while y < h {
                pg.line(0.0, y, w, y);
                y += 4.0;
            }
            pg.stroke(Rgba::rgba(0.0, 220.0, 255.0, (35.0 + tech * 70.0) * k));
            pg.line(w * 0.5 - 22.0, h * 0.5, w * 0.5 + 22.0, h * 0.5);
            pg.line(w * 0.5, h * 0.5 - 22.0, w * 0.5, h * 0.5 + 22.0);
        }
        pg.pop_style();

        draw_song_name(pg, f.song_name, f.song_path, w * 0.5, h - 5.0, f.ui_scale);
        let pal = ["Nebula", "Solar", "Glacier", "Mono"];
        let growth = ["Mesh", "Synapse web", "Tissue bloom"];
        let onoff = |b: bool| if b { "on" } else { "off" };
        scene_hud(
            pg,
            &format!("Neural Weave ({}\u{d7}{})", self.cols, self.rows),
            &[
                format!(
                    "Growth: {}  (B/G)   Palette: {}  (K)",
                    growth[self.growth], pal[self.palette]
                ),
                format!(
                    "Vesicles: {}  (V)   Lab: {}  (E)",
                    onoff(self.vesicles),
                    onoff(self.lab)
                ),
                format!(
                    "LT metabolism {:.2}   RT tech {:.2}",
                    self.metabolism, self.tech
                ),
                format!(
                    "Edge: {:.2}  (-/=)   Ripple: {:.2}   [ ] grid",
                    self.edge_gain, self.ripple
                ),
                "L3 reset view   R3 reshuffle bridges".into(),
            ],
            f.ui_scale,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let (lx, ly) = (map(c.lx, 0.0, w, -1.0, 1.0), map(c.ly, 0.0, h, -1.0, 1.0));
        let (rx, ry) = (map(c.rx, 0.0, w, -1.0, 1.0), map(c.ry, 0.0, h, -1.0, 1.0));
        self.metabolism = lerp(self.metabolism, c.lt, 0.14);
        self.tech = lerp(self.tech, c.rt, 0.14);
        let m = self.size.0.min(self.size.1);
        self.pan_x = lerp(self.pan_x, lx * m * 0.22, 0.08);
        self.pan_y = lerp(self.pan_y, ly * m * 0.18, 0.08);
        if ry.abs() < 0.14 {
            self.rot_speed = lerp(self.rot_speed, 0.0, 0.06);
        } else {
            self.rot_speed = lerp(self.rot_speed, map(ry, -1.0, 1.0, -0.0028, 0.0028), 0.12);
        }
        self.zoom = constrain(
            lerp(self.zoom, map(rx, -1.0, 1.0, 0.55, 1.75), 0.1),
            0.45,
            2.0,
        );
        if c.a.pressed {
            self.ripple = 1.0;
        }
        if c.y.pressed {
            self.palette = (self.palette + 1) % 4;
        }
        if c.b.pressed {
            self.growth = (self.growth + 1) % 3;
            self.regen_bridges();
        }
        if c.x.pressed {
            self.lab = !self.lab;
        }
        if c.left_stick.pressed {
            self.pan_x = 0.0;
            self.pan_y = 0.0;
            self.zoom = 1.0;
            self.rot_speed = 0.00035;
        }
        if c.right_stick.pressed {
            self.regen_bridges();
            self.ripple = self.ripple.max(0.45);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            '[' | ']' => {
                let d = if k == '[' { -1 } else { 1 };
                self.cols = (self.cols + d).clamp(6, 22);
                self.rows = (self.rows + d).clamp(5, 18);
                self.regen_bridges();
            }
            '-' | '_' => self.edge_gain = constrain(self.edge_gain - 0.1, 0.35, 2.4),
            '=' | '+' => self.edge_gain = constrain(self.edge_gain + 0.1, 0.35, 2.4),
            'v' | 'V' => self.vesicles = !self.vesicles,
            'e' | 'E' => self.lab = !self.lab,
            'g' | 'G' => {
                self.growth = (self.growth + 1) % 3;
                self.regen_bridges();
            }
            'k' | 'K' => self.palette = (self.palette + 1) % 4,
            ' ' => self.ripple = 1.0,
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Neural Weave (bio + tech) ===",
            "",
            "// LT / RT   metabolic haze vs tech overlay (smooth)",
            "// Growth    Mesh \u{2192} Synapse bridges \u{2192} Tissue bloom",
            "// X / E     lab crosshair + scanlines",
            "// V         vesicle halos under nodes",
            "",
            "L Stick     pan",
            "R Stick     zoom / spin",
            "A / Space   ripple",
            "B / G       cycle growth stage",
            "Y / K       palette",
            "L3          reset pan, zoom, spin",
            "R3          reshuffle bridges + pulse",
            "",
            "[ ]  grid   - =  edge   `  overlay",
        ]
        .map(String::from)
        .to_vec()
    }
}
