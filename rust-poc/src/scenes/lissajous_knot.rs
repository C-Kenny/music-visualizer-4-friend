//! LissajousKnotScene.pde: a 3D Lissajous curve (x = sin(A t + delta),
//! y = sin(B t), z = cos(C t)) twined with a (p, q) torus knot, inside a
//! skybox. The bass swells and shakes them, the mids spin them.
//!
//! The Java scene picks its colours with the sketch's color(), which is in
//! RGB mode, so the "hue" lands in the red channel (capped at 255): pale
//! lavender to pink, not a rainbow. Kept as it looks.

use super::skybox::{AUTO_NAMES, Skybox};
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Kind, Painter, Rgba};
use crate::input::Pad;
use crate::rng::Rng;

const RES: usize = 600;
const FLIP_COOLDOWN: f32 = 20.0;
const SHUFFLE_EVERY_TICKS: i32 = 60;

pub struct LissajousKnotScene {
    kx: Vec<[f32; 3]>,
    tk: Vec<[f32; 3]>,
    radius: f32,
    a: f32,
    b: f32,
    c: f32,
    target: [f32; 3],
    delta: f32,
    hue_shift: f32,
    user_hue: f32,
    user_scale: f32,
    skybox: Skybox,
    skybox_index: usize,
    cam_x: f32,
    cam_y: f32,
    rot_dir: f32,
    last_flip: f32,
    display_mode: usize,
    auto_pan: bool,
    rng: Rng,
    song: String,
}

impl LissajousKnotScene {
    pub fn new(rng: &mut Rng) -> Self {
        LissajousKnotScene {
            kx: vec![[0.0; 3]; RES + 1],
            tk: vec![[0.0; 3]; RES + 1],
            radius: 300.0,
            a: 2.0,
            b: 3.0,
            c: 5.0,
            target: [2.0, 3.0, 5.0],
            delta: 0.0,
            hue_shift: 0.0,
            user_hue: 0.0,
            user_scale: 1.0,
            skybox: Skybox::new(),
            skybox_index: 0,
            cam_x: 0.0,
            cam_y: 0.0,
            rot_dir: 1.0,
            last_flip: 0.0,
            display_mode: 3,
            auto_pan: true,
            rng: Rng::new(rng.next_u64()),
            song: String::new(),
        }
    }

    fn shuffle(&mut self) {
        self.target = [
            self.rng.range(1.0, 6.0).floor(),
            self.rng.range(1.0, 8.0).floor(),
            self.rng.range(1.0, 5.0).floor(),
        ];
    }

    fn load_skybox(&mut self, idx: i32) {
        self.skybox_index = self.skybox.load(idx, &self.song);
    }

    /// Two passes, as in Java: a dark wide shadow that doesn't hide
    /// anything, then the coloured line.
    fn strand(pg: &mut Painter, pts: &[[f32; 3]], shadow_w: f32, w: f32, hue0: f32) {
        pg.stroke_weight(shadow_w);
        pg.depth_mask(false);
        pg.begin_shape(Kind::Polygon);
        pg.stroke(Rgba::rgba(0.0, 0.0, 0.0, 150.0));
        for p in pts {
            pg.vertex3(p[0], p[1], p[2]);
        }
        pg.end_shape(false);
        pg.depth_mask(true);
        pg.stroke_weight(w);
        pg.begin_shape(Kind::Polygon);
        for (i, p) in pts.iter().enumerate() {
            pg.stroke(Rgba::rgb(
                ((hue0 + i as f32 * 0.2) % 360.0).min(255.0),
                200.0,
                255.0,
            ));
            pg.vertex3(p[0], p[1], p[2]);
        }
        pg.end_shape(false);
    }
}

impl Scene for LissajousKnotScene {
    fn name(&self) -> &'static str {
        "LissajousKnotScene"
    }

    fn on_enter(&mut self) {
        self.cam_x = 0.0;
        self.cam_y = 0.0;
        self.last_flip = 0.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (cl, au) = (f.clock, f.audio);
        if !self.skybox.loaded() {
            self.song = f.song_name.to_string();
            self.load_skybox(0);
        }
        pg.background(Rgba::gray(0.0));
        let (bass, mid) = (au.bass, au.mid);
        pg.push_style();
        pg.begin_3d();
        pg.translate3(pg.width() / 2.0, pg.height() / 2.0, 0.0);
        if self.auto_pan {
            self.cam_y += cl.step_at60(0.002);
        }
        pg.rotate_x(self.cam_x);
        pg.rotate_y(self.cam_y);
        self.skybox.draw(pg);

        let e = cl.ease(0.05);
        self.a = lerp(self.a, self.target[0], e);
        self.b = lerp(self.b, self.target[1], e);
        self.c = lerp(self.c, self.target[2], e);
        let af = cl.animation_frames();
        pg.rotate_x((af * 0.005 + mid * 0.1) * self.rot_dir);
        pg.rotate_y((af * 0.007 + mid * 0.1) * self.rot_dir);

        let secs = cl.scene_seconds;
        if bass > 0.8 && f.beat_once() && secs - self.last_flip > FLIP_COOLDOWN {
            self.rot_dir = -self.rot_dir;
            self.last_flip = secs;
        }
        if !f.using_controller && f.beat_once() && f.logical_frame_count % SHUFFLE_EVERY_TICKS == 0
        {
            self.shuffle();
            self.delta += PI / 4.0;
        }
        let mut shake_rng = Rng::new(f.logical_frame_count as u64);
        let scale = (1.0 + bass * 0.5) * self.user_scale;
        self.hue_shift = (self.hue_shift + cl.step_at60(mid * 2.0 + self.user_hue)) % 360.0;

        let p = (self.a.round() as i32).max(2);
        let mut q = (self.b.round() as i32).max(2);
        if p == q {
            q += 1;
        }
        let (pf, qf) = (p as f32, q as f32);
        let torus = 120.0 * scale;
        let r = self.radius * scale;
        for i in 0..=RES {
            let t = i as f32 / RES as f32 * TWO_PI * 3.0;
            let mut k = [
                (self.a * t + self.delta).sin() * r,
                (self.b * t).sin() * r,
                (self.c * t).cos() * r,
            ];
            let phi = i as f32 / RES as f32 * TWO_PI;
            let rt = (qf * phi).cos() + 2.0;
            let mut tp = [
                rt * (pf * phi).cos() * torus,
                rt * (pf * phi).sin() * torus,
                -(qf * phi).sin() * torus,
            ];
            if bass > 0.3 {
                let j = (bass - 0.3).powf(1.5) * 45.0;
                for d in 0..3 {
                    let s = (shake_rng.next_f32() * 2.0 - 1.0) * j;
                    k[d] += s;
                    tp[d] += s;
                }
            }
            self.kx[i] = k;
            self.tk[i] = tp;
        }

        pg.no_fill();
        if self.display_mode == 0 || self.display_mode >= 2 {
            Self::strand(
                pg,
                &self.kx,
                10.0 + bass * 12.0,
                6.0 + bass * 12.0,
                self.hue_shift,
            );
        }
        if self.display_mode == 1 || self.display_mode >= 2 {
            Self::strand(
                pg,
                &self.tk,
                8.0 + bass * 8.0,
                4.0 + bass * 8.0,
                self.hue_shift + 180.0,
            );
        }
        if self.display_mode == 3 && au.high > 0.5 {
            pg.stroke_weight(2.0);
            pg.begin_shape(Kind::Lines);
            for i in (0..RES).step_by(5) {
                pg.stroke(Rgba::rgba(
                    ((self.hue_shift + 90.0 + i as f32 * 0.2) % 360.0).min(255.0),
                    180.0,
                    255.0,
                    120.0,
                ));
                let (k, t) = (self.kx[i], self.tk[i]);
                pg.vertex3(k[0], k[1], k[2]);
                pg.vertex3(t[0], t[1], t[2]);
            }
            pg.end_shape(false);
        }
        if au.high > 0.6 {
            // stroke stays the last colour used, as in Java
            pg.stroke_weight(4.0);
            for i in (0..RES).step_by(20) {
                let (k, t) = (self.kx[i], self.tk[i]);
                pg.point3(k[0], k[1], k[2]);
                pg.point3(t[0], t[1], t[2]);
            }
        }
        pg.end_3d();
        pg.pop_style();
        self.user_hue *= cl.decay(0.95);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if (c.lx - w / 2.0).abs() > 20.0 || (c.ly - h / 2.0).abs() > 20.0 {
            self.target[0] = map(c.lx, 0.0, w, 1.0, 8.0);
            self.target[1] = map(c.ly, 0.0, h, 1.0, 8.0);
        }
        self.user_scale = map(c.ry, h, 0.0, 0.5, 2.0);
        let nx = c.rx / w - 0.5;
        if nx.abs() > 0.12 {
            self.cam_y += nx * 0.04;
        }
        self.delta += (c.rt - c.lt) * 0.1;
        if c.a.pressed {
            self.shuffle();
        }
        if c.b.pressed {
            self.display_mode = (self.display_mode + 1) % 4;
        }
        if c.y.pressed {
            self.auto_pan = !self.auto_pan;
        }
        if c.x.held {
            self.user_hue += 5.0;
        }
        if c.dpad_right.pressed {
            self.load_skybox(self.skybox_index as i32 + 1);
        }
        if c.dpad_left.pressed {
            self.load_skybox(self.skybox_index as i32 - 1);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            ' ' => self.shuffle(),
            'm' | 'M' => self.display_mode = (self.display_mode + 1) % 4,
            'y' | 'Y' => self.auto_pan = !self.auto_pan,
            ']' => self.load_skybox(self.skybox_index as i32 + 1),
            '[' => self.load_skybox(self.skybox_index as i32 - 1),
            'd' | 'D' => self.cam_y += 0.05,
            'a' | 'A' => self.cam_y -= 0.05,
            'w' | 'W' => self.cam_x -= 0.05,
            's' | 'S' => self.cam_x += 0.05,
            'u' | 'U' => self.target[0] = (self.target[0] + 1.0).max(1.0),
            'j' | 'J' => self.target[0] = (self.target[0] - 1.0).max(1.0),
            'r' | 'R' => self.target[1] = (self.target[1] + 1.0).max(1.0),
            'f' | 'F' => self.target[1] = (self.target[1] - 1.0).max(1.0),
            _ => {}
        }
        self.cam_x = constrain(self.cam_x, -HALF_PI, HALF_PI);
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "// Lissajous Knot (3D Parametric)".into(),
            "x = sin(A * t + delta) * rx;".into(),
            "y = sin(B * t) * ry;".into(),
            "z = cos(C * t) * rz;".into(),
            "Torus: r = cos(B * phi) + 2;".into(),
            format!(
                "A:{} B:{} C:{} Skybox:{}",
                nf(self.a, 1),
                nf(self.b, 1),
                nf(self.c, 1),
                AUTO_NAMES[self.skybox_index]
            ),
        ]
    }
}
