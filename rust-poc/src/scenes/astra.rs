//! AstraScene.pde: the first scene's heart, fins, diamonds and stereo
//! signal, seen from inside the tunnel. A faceted ruby heart
//! (models/heart_crown.obj, drawn by the sketch's own astra_gem vertex and
//! fragment shaders) floats in a vault (astra_stage.glsl), with the left
//! and right channels as waveform wings. A strike parts the facets and a
//! second heart is drawn in starlight; one light remains.

use super::shader_canvas::ShaderCanvas;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Mesh, Painter, Rgba};
use crate::input::Pad;
use crate::shader::Shader;

const HALO_SAMPLES: usize = 192;
const KEYS: &str = "jkyudferJKER";

/// java.util.Random, so each facet keeps the seed it has in Java.
struct JavaRandom(u64);
impl JavaRandom {
    fn new(seed: u64) -> Self {
        JavaRandom((seed ^ 0x5DEECE66D) & ((1 << 48) - 1))
    }
    fn next_float(&mut self) -> f32 {
        self.0 = (self.0.wrapping_mul(0x5DEECE66D).wrapping_add(0xB)) & ((1 << 48) - 1);
        (self.0 >> 24) as f32 / (1u64 << 24) as f32
    }
}

/// The generated OBJ is a closed v/f triangle list. A pivot, seed and edge
/// coordinates are baked into its corners once, not per frame.
fn load_crown() -> Mesh {
    let src = include_str!("../../../Music_Visualizer_CK/data/models/heart_crown.obj");
    let mut points: Vec<[f32; 3]> = vec![[0.0; 3]]; // OBJ numbering starts at 1
    let mut mesh = Mesh::new(&[("position", 4), ("normal", 3), ("facet", 4), ("corner", 3)]);
    let mut seeds = JavaRandom::new(117);
    for row in src.lines() {
        let f: Vec<&str> = row.split_whitespace().collect();
        if row.starts_with("v ") && f.len() >= 4 {
            let p = |i: usize| f[i].parse::<f32>().unwrap_or(0.0);
            points.push([p(1), p(2), p(3)]);
        } else if row.starts_with("f ") && f.len() >= 4 {
            let v: Vec<[f32; 3]> = (1..=3)
                .map(|i| {
                    let k = f[i]
                        .split('/')
                        .next()
                        .unwrap_or("0")
                        .parse::<usize>()
                        .unwrap_or(0);
                    points.get(k).copied().unwrap_or([0.0; 3])
                })
                .collect();
            let sub = |a: [f32; 3], b: [f32; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
            let (e1, e2) = (sub(v[1], v[0]), sub(v[2], v[0]));
            let mut n = [
                e1[1] * e2[2] - e1[2] * e2[1],
                e1[2] * e2[0] - e1[0] * e2[2],
                e1[0] * e2[1] - e1[1] * e2[0],
            ];
            let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-12);
            n = [n[0] / len, n[1] / len, n[2] / len];
            let pivot = [
                (v[0][0] + v[1][0] + v[2][0]) / 3.0,
                (v[0][1] + v[1][1] + v[2][1]) / 3.0,
                (v[0][2] + v[1][2] + v[2][2]) / 3.0,
            ];
            let seed = seeds.next_float();
            for (i, p) in v.iter().enumerate() {
                let c = |k: usize| if i == k { 1.0 } else { 0.0 };
                mesh.push(&[
                    p[0],
                    p[1],
                    p[2],
                    1.0,
                    n[0],
                    n[1],
                    n[2],
                    pivot[0],
                    pivot[1],
                    pivot[2],
                    seed,
                    c(0),
                    c(1),
                    c(2),
                ]);
            }
        }
    }
    mesh
}

pub struct AstraScene {
    stage: ShaderCanvas,
    vault: Shader,
    gem: Shader,
    heart: Option<Mesh>,
    trace: [[f32; HALO_SAMPLES + 1]; 2],
    knobs: [Param; 7],
    diamond: f32,
    idle_pose_seconds: f32,
    last_turn: f32,
    last_tilt: f32,
    vocals: f32,
    shimmer: f32,
    flight: f32,
    clock_time: f32,
    heat: f32,
    kick: f32,
    yaw: f32,
    pitch: f32,
    hue: f32,
    light: f32,
    mode: f32,
    wings: f32,
    direction: f32,
    age: f32,
    alternate: bool,
    folded: bool,
    reverse: bool,
    drop_direction: f32,
    beat_envelope: f32,
}

impl AstraScene {
    pub fn new() -> Self {
        AstraScene {
            stage: ShaderCanvas::new(),
            vault: Shader::new(
                "astra_stage.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/astra_stage.glsl"),
            ),
            gem: Shader::with_vertex(
                "astra_gem",
                include_str!("../../../Music_Visualizer_CK/data/shaders/astra_gem.frag"),
                include_str!("../../../Music_Visualizer_CK/data/shaders/astra_gem.vert"),
            ),
            heart: None,
            trace: [[0.0; HALO_SAMPLES + 1]; 2],
            knobs: [
                Param::new("Turn", -1.32, 1.32, 0.0),
                Param::new("Tilt", -0.95, 0.95, 0.0),
                Param::new("Vault twist", -1.0, 1.0, 0.0),
                Param::new("Flight", 0.0, 2.6, 1.0),
                Param::new("Heart size", 0.55, 1.55, 1.0),
                Param::new("Stage lights", 0.08, 1.0, 0.75),
                Param::new("Diamond size", 0.42, 1.4, 1.0),
            ],
            diamond: 1.0,
            idle_pose_seconds: 0.0,
            last_turn: 0.0,
            last_tilt: 0.0,
            vocals: 0.0,
            shimmer: 0.0,
            flight: 0.0,
            clock_time: 0.0,
            heat: 0.0,
            kick: 0.0,
            yaw: 0.0,
            pitch: 0.0,
            hue: 0.0,
            light: 0.75,
            mode: 0.0,
            wings: 1.0,
            direction: 1.0,
            age: 2.0,
            alternate: false,
            folded: false,
            reverse: false,
            drop_direction: 1.0,
            beat_envelope: 0.0,
        }
    }

    fn strike(&mut self) {
        if self.age >= 2.0 {
            self.age = 0.0;
        }
    }

    /// onAudioTick(): the analysis clock's part, once per 60 Hz tick.
    fn audio_tick(&mut self, f: &Frame) {
        let a = f.audio;
        let dt: f32 = 1.0 / 60.0;
        let energy = (0.7 * a.bass + 0.3 * a.mid).clamp(0.0, 1.0);
        let rate: f32 = if energy > self.heat { 12.0 } else { 4.0 };
        self.heat = lerp(self.heat, energy, 1.0 - (-dt * rate).exp());
        self.kick = lerp(self.kick, self.beat_envelope, 1.0 - (-dt * 17.0f32).exp());
        self.beat_envelope = if a.is_beat {
            1.0
        } else {
            self.beat_envelope * 0.88
        };
        let target = if self.reverse { -1.0 } else { 1.0 };
        self.direction = lerp(self.direction, target, 1.0 - (-6.0 * dt).exp());
    }

    /// AstraHalo: one channel on each side as a glowing wing.
    #[allow(clippy::too_many_arguments)]
    fn halo(&mut self, pg: &mut Painter, f: &Frame, cx: f32, cy: f32, radius: f32) {
        let a = f.audio;
        if self.wings <= 0.001 || a.buffer_size() == 0 {
            return;
        }
        pg.push_style();
        pg.push_matrix();
        pg.translate(cx, cy);
        pg.no_stroke();
        pg.blend_mode(Blend::Add);
        let warm = (self.hue + 0.39).rem_euclid(TWO_PI);
        let ice = (warm + 3.02) % TWO_PI;
        let hsb = |h: f32, s: f32, b: f32, al: f32| {
            Rgba::hsb(h / TWO_PI * 360.0, s * 255.0, b * 255.0, al * 255.0)
        };
        let w = pg.width();
        let ease = f.clock.ease(0.39);
        pg.begin_shape(Kind::Quads);
        for side in 0..2 {
            let reach = if side == 0 {
                (1.8 * radius).max(cx)
            } else {
                (1.8 * radius).max(w - cx)
            };
            let dir = if side == 0 { -1.0 } else { 1.0 };
            let n = a.buffer_size();
            let (mut px, mut py, mut pa) = (0.0, 0.0, 0.0);
            for i in 0..=HALO_SAMPLES {
                let u = i as f32 / HALO_SAMPLES as f32;
                let k = (u * (n - 1) as f32) as usize;
                let raw = if side == 0 {
                    a.left_sample(k)
                } else {
                    a.right_sample(k)
                }
                .clamp(-1.0, 1.0);
                let ch = &mut self.trace[side][i];
                *ch = lerp(*ch, raw, ease);
                let x = dir * lerp(radius * 0.87, reach, u);
                let env = (PI * u).sin();
                let alpha = env * self.wings;
                let y = radius * env * (0.065 * (9.0 * u - 1.8 * self.flight).sin() + 0.57 * *ch);
                if i > 0 {
                    for pass in 0..3 {
                        let wpx = (radius * [0.029, 0.009, 0.0025][pass]).max(0.7);
                        let power = [0.08, 0.31, 0.87][pass];
                        let tint = if pass == 0 { warm } else { ice };
                        let sat = if pass == 2 { 0.15 } else { 0.77 };
                        pg.fill(hsb(tint, sat, 1.0, power * pa));
                        pg.vertex(px, py - wpx);
                        pg.vertex(px, py + wpx);
                        pg.fill(hsb(tint, sat, 1.0, power * alpha));
                        pg.vertex(x, y + wpx);
                        pg.vertex(x, y - wpx);
                    }
                }
                px = x;
                py = y;
                pa = alpha;
            }
        }
        pg.end_shape(false);
        pg.blend_mode(Blend::Blend);
        pg.pop_matrix();
        pg.pop_style();
    }

    fn star(&self, pg: &mut Painter, x: f32, y: f32, radius: f32, unfold: f32) {
        pg.push_matrix();
        pg.translate(x, y);
        pg.no_stroke();
        pg.blend_mode(Blend::Add);
        // While the solid is apart, a second heart is drawn in starlight:
        // the classic parametric curve as a chain of unequal stars.
        let reveal = ((unfold - 0.55) / 0.39).clamp(0.0, 1.0);
        if reveal > 0.0 {
            let size = radius * (0.48 + 0.05 * self.kick);
            let (mut prev_x, mut prev_y) = (0.0, 0.0);
            pg.begin_shape(Kind::Triangles);
            for i in 0..=32 {
                let a = TWO_PI * i as f32 / 32.0;
                let sx = size * a.sin().abs().powi(3) * a.sin().signum();
                let sy = -size
                    * (13.0 * a.cos()
                        - 5.0 * (2.0 * a).cos()
                        - 2.0 * (3.0 * a).cos()
                        - (4.0 * a).cos()
                        + 2.0)
                    / 16.0;
                if i > 0 {
                    let (dx, dy) = (sx - prev_x, sy - prev_y);
                    let width = (radius * 0.002).max(0.5) / (dx * dx + dy * dy).sqrt().max(1.0);
                    let (nx, ny) = (-dy * width, dx * width);
                    pg.fill(Rgba::rgba(255.0, 193.0, 138.0, 130.0 * reveal));
                    pg.vertex(prev_x + nx, prev_y + ny);
                    pg.vertex(prev_x - nx, prev_y - ny);
                    pg.vertex(sx + nx, sy + ny);
                    pg.vertex(prev_x - nx, prev_y - ny);
                    pg.vertex(sx - nx, sy - ny);
                    pg.vertex(sx + nx, sy + ny);
                    let flare = 0.65 + 0.35 * (self.clock_time * 4.0 + 13.0 * a).sin();
                    let point = radius * if i % 4 == 0 { 0.052 } else { 0.023 } * flare;
                    for j in 0..8 {
                        pg.fill(Rgba::rgba(255.0, 249.0, 202.0, 255.0 * reveal));
                        pg.vertex(sx, sy);
                        pg.fill(Rgba::rgba(255.0, 142.0, 84.0, 0.0));
                        for k in j..=j + 1 {
                            let len = point * if k % 2 == 0 { 1.0 } else { 0.4 };
                            let ang = k as f32 * PI / 4.0;
                            pg.vertex(sx + len * ang.cos(), sy + len * ang.sin());
                        }
                    }
                }
                prev_x = sx;
                prev_y = sy;
            }
            pg.end_shape(false);
        }
        let r = radius * (0.47 + 0.31 * self.kick) * unfold;
        pg.begin_shape(Kind::Triangles);
        for i in 0..96 {
            pg.fill(Rgba::rgba(255.0, 211.0, 134.0, 245.0));
            pg.vertex(0.0, 0.0);
            pg.fill(Rgba::rgba(255.0, 57.0, 16.0, 0.0));
            for j in 0..2 {
                let a = (i + j) as f32 * TWO_PI / 96.0;
                let spike = (2.0 * a).cos().abs().powi(30);
                let len = r * (0.13 + spike * (0.58 + 0.29 * a.cos().abs()));
                pg.vertex(len * a.cos(), len * a.sin());
            }
        }
        pg.end_shape(false);
        pg.blend_mode(Blend::Blend);
        pg.pop_matrix();
    }
}

impl Scene for AstraScene {
    fn name(&self) -> &'static str {
        "AstraScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.knobs.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.stage.restart_clock();
        self.idle_pose_seconds = 0.0;
        self.stage.beat = 0.0;
        self.beat_envelope = 0.0;
        self.heat = 0.0;
        self.kick = 0.0;
        self.age = 2.0;
        self.drop_direction = f32::NAN;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        if self.heart.is_none() {
            self.heart = Some(load_crown());
        }
        if c.new_tick() {
            self.audio_tick(f);
        }
        let dt = c.frame_seconds;
        let ease = 1.0 - (-6.0 * dt).exp();
        self.clock_time += dt;
        self.age = (self.age + dt).min(2.0);
        if self.drop_direction.is_nan() {
            self.drop_direction = a.rot_dir;
        } else if self.drop_direction != a.rot_dir {
            self.drop_direction = a.rot_dir;
            self.strike();
        }
        // Java adds the travel up on the analysis ticks and interpolates
        // between them; here it is added up per frame, which is as smooth.
        self.flight +=
            dt * self.direction * self.knobs[3].value * (0.67 + 1.4 * self.heat + 0.45 * self.kick);
        // Any change of the shared knobs interrupts the return to centre.
        if self.knobs[0].value != self.last_turn || self.knobs[1].value != self.last_tilt {
            self.idle_pose_seconds = 0.0;
        } else {
            self.idle_pose_seconds += dt;
        }
        if self.idle_pose_seconds >= 10.0 {
            let decay = (-1.35 * dt).exp();
            for axis in 0..2 {
                let angle = self.knobs[axis].value * decay;
                self.knobs[axis].set(if angle.abs() < 0.001 { 0.0 } else { angle });
            }
        }
        self.last_turn = self.knobs[0].value;
        self.last_tilt = self.knobs[1].value;
        self.yaw = lerp(self.yaw, self.knobs[0].value, ease);
        self.pitch = lerp(self.pitch, self.knobs[1].value, ease);
        self.light = lerp(self.light, self.knobs[5].value, ease);
        self.mode = lerp(self.mode, if self.alternate { 1.0 } else { 0.0 }, ease);
        self.wings = lerp(self.wings, if self.folded { 0.0 } else { 1.0 }, ease);
        let unfold = (PI * self.age * 0.5).sin().powi(2);
        let (w, h) = (pg.width(), pg.height());
        let radius = w.min(h) * 0.31 * self.knobs[4].value;
        let (cx, cy) = (w * 0.5, h * 0.5);
        self.vocals = lerp(self.vocals, a.lanes.vocals.level, ease);
        self.shimmer = lerp(self.shimmer, a.lanes.hats.level, ease);
        self.diamond = lerp(self.diamond, self.knobs[6].value, ease);
        let v = &mut self.vault;
        v.set("u_jewels", &[self.diamond, self.kick]);
        v.set(
            "u_choir",
            &[self.wings, self.vocals, self.shimmer, radius / h],
        );
        v.set("u_center", &[0.0, 0.0]);
        v.set1("u_phase", self.flight);
        v.set(
            "u_stage",
            &[self.knobs[2].value, self.hue, self.light, self.age],
        );
        v.set1("u_mode", self.mode);

        pg.push_style();
        pg.push_matrix();
        pg.background(Rgba::gray(0.0));
        self.stage.draw(pg, f, &mut self.vault, &[]);
        self.halo(pg, f, cx, cy, radius);
        if unfold > 0.001 {
            self.star(pg, cx, cy, radius, unfold);
        }
        pg.begin_3d();
        let g = &mut self.gem;
        g.set(
            "u_pose",
            &[
                self.yaw + 0.24 * (0.71 * self.clock_time).sin(),
                self.pitch + 0.12 * (0.91 * self.clock_time).cos(),
                unfold,
                self.flight,
            ],
        );
        g.set(
            "u_light",
            &[self.clock_time, self.kick, self.stage.smooth_high, self.hue],
        );
        pg.translate3(cx, cy, 0.0);
        let size = radius * (0.63 + 0.067 * self.heat + 0.047 * self.kick);
        pg.scale3(size, -size, size);
        if let Some(heart) = self.heart.as_mut() {
            pg.shader_mesh(&mut self.gem, heart);
        }
        pg.end_3d();
        pg.pop_matrix();
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        // A held stick still counts when the angle has reached its limit.
        if (c.lx - w * 0.5).abs() > w * 0.06 || (c.ly - h * 0.5).abs() > h * 0.06 {
            self.idle_pose_seconds = 0.0;
        }
        {
            let mut ps: Vec<&mut Param> = self.knobs.iter_mut().collect();
            route_sticks(c, w, h, &mut ps, false);
        }
        if c.a.pressed {
            self.strike();
        }
        if c.b.pressed {
            self.folded = !self.folded;
        }
        if !c.lb.held && c.x.pressed {
            self.alternate = !self.alternate;
        }
        if !c.lb.held && c.y.pressed {
            self.reverse = !self.reverse;
        }
        if c.dpad_left.held {
            self.hue -= 0.038;
        }
        if c.dpad_right.held {
            self.hue += 0.038;
        }
        if c.dpad_down.held {
            self.knobs[5].nudge_norm(-0.02);
        }
        if c.dpad_up.held {
            self.knobs[5].nudge_norm(0.02);
        }
    }

    fn claims_key(&self, k: char) -> bool {
        KEYS.contains(k) || "ABDFYUxa".contains(k)
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if let Some(i) = KEYS.find(k) {
            self.knobs[i / 2].nudge_norm(if i % 2 == 0 { -0.05 } else { 0.05 });
        }
        match k {
            'A' => self.strike(),
            'a' => {
                let v = if self.knobs[6].value > 0.7 { 0.42 } else { 1.0 };
                self.knobs[6].set(v);
            }
            'B' => self.folded = !self.folded,
            'D' => self.alternate = !self.alternate,
            'F' => self.reverse = !self.reverse,
            'Y' => self.hue -= 0.2,
            'U' => self.hue += 0.2,
            'x' => {
                for k in self.knobs.iter_mut() {
                    k.reset();
                }
                self.folded = false;
                self.reverse = false;
                self.alternate = false;
                self.hue = 0.0;
            }
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "Astra".into(),
            "j/k Turn   y/u Tilt   d/f Twist   e/r Flight   J/K Scale".into(),
            "A Constellation   B Wings   D Vault   F Reverse".into(),
            "Y/U Hue   E/R Stage lights   a Diamond size   x Reset".into(),
        ]
    }
}
