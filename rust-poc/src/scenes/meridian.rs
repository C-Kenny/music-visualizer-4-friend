//! MeridianScene.pde: a silver (or gold) hourglass from Blender meshes
//! (data/meridian) under a starfield shader, ringed by a mirrored 42-band
//! spectrum dial. Sand pours with the bass; when the glass is full a kick
//! (or A / Space) flips it. Sand is a unit cylinder deformed in metal.vert.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Kind, Mesh, Painter, Rgba};
use crate::input::Pad;
use crate::shader::Shader;

macro_rules! data {
    ($f:literal) => {
        include_str!(concat!("../../../Music_Visualizer_CK/data/meridian/", $f))
    };
}

/// The hourglass bulb's radius at height y.
fn radius(y: f32) -> f32 {
    0.048 + 0.785 * (0.5 - 0.5 * (PI * (y / 1.22).min(1.0)).cos())
        - 0.087 * ((y - 1.22) / 0.45).max(0.0).powi(2)
}

/// Invert the volume of a solid of revolution.
fn height_for(fraction: f32) -> f32 {
    let area = |i: i32| (radius(i as f32 * 0.01) - 0.028).powi(2);
    let total: f32 = (1..=165).map(area).sum();
    let mut remaining = total * fraction;
    for i in 1..=165 {
        let a = area(i);
        if remaining <= a {
            return ((i - 1) as f32 + remaining / a) * 0.01;
        }
        remaining -= a;
    }
    1.65
}

struct Meshes {
    crown: Mesh,
    studs: Mesh,
    posts: Mesh,
    glass: Mesh,
    sand: Mesh,
}

pub struct MeridianScene {
    meshes: Option<Meshes>,
    mat: Shader,
    starfield: Shader,
    sky: i32,
    since: f32,
    turn: f32,
    fill: f32,
    orbit: f32,
    baseline: f32,
    low: f32,
    mid: f32,
    treble: f32,
    kick: f32,
    phase: f32,
    pitch: f32,
    pulse_age: f32,
    roll: f32,
    roll_start: f32,
    bins: [f32; 42],
    // warmth, zoom, strength (getParams order)
    params: [Param; 3],
    grains: JavaRandom,
}

impl MeridianScene {
    pub fn new() -> Self {
        MeridianScene {
            meshes: None,
            mat: Shader::with_vertex("meridian/metal", data!("metal.frag"), data!("metal.vert")),
            starfield: Shader::new("meridian/starfield.glsl", data!("starfield.glsl")),
            sky: 0,
            since: 0.0,
            turn: -1.0,
            fill: 0.0,
            orbit: 0.0,
            baseline: 0.0,
            low: 0.0,
            mid: 0.0,
            treble: 0.0,
            kick: 0.0,
            phase: 0.0,
            pitch: 0.0,
            pulse_age: 5.0,
            roll: 0.0,
            roll_start: 0.0,
            bins: [0.0; 42],
            params: [
                Param::new("Silver to gold", 0.0, 1.0, 0.0),
                Param::new("Scale", 0.6, 1.12, 1.0),
                Param::new("Response", 0.25, 1.6, 1.0),
            ],
            grains: JavaRandom::new(34),
        }
    }

    fn strength(&self) -> f32 {
        self.params[2].value
    }

    fn drop(&mut self) {
        if self.fill >= 1.0 {
            self.turn = 0.0;
            self.fill = 0.0;
            self.pulse_age = 0.0;
            self.roll_start = self.roll;
        }
    }

    fn accent(&mut self) {
        self.pulse_age = 0.0;
        self.kick = 1.0;
        self.drop();
    }

    /// A mirrored 42-band spectrum, with one fine tick between bands.
    fn dial(&self, pg: &mut Painter, radius: f32, spin: f32) {
        pg.push_style();
        pg.push_matrix();
        pg.rotate_z(spin);
        pg.no_fill();
        pg.stroke_weight(1.8);
        pg.stroke(Rgba::rgba(120.0, 196.0, 245.0, 155.0));
        pg.ellipse(0.0, 0.0, radius * 2.0, radius * 2.0);
        pg.ellipse(0.0, 0.0, radius * 1.95, radius * 1.95);
        pg.begin_shape(Kind::Lines);
        for i in 0..168usize {
            let band = i / 2;
            let v =
                (self.bins[if band < 42 { band } else { 83 - band }] * self.strength()).min(1.0);
            let a = TWO_PI * i as f32 / 168.0;
            let (x, y) = (a.cos(), a.sin());
            let fine = if i % 2 == 0 { 1.0 } else { 0.45 };
            let len = radius
                * ((if i % 2 == 0 { 0.022 } else { 0.009 })
                    + (0.15 * v + 0.026 * self.kick) * fine);
            if i % 14 == 0 {
                pg.stroke(Rgba::rgba(255.0, 202.0, 118.0, 235.0));
            } else {
                pg.stroke(Rgba::rgba(
                    138.0 + 117.0 * v,
                    195.0 + 55.0 * v,
                    255.0,
                    95.0 + 150.0 * v,
                ));
            }
            pg.vertex(x * radius, y * radius);
            pg.vertex(x * (radius + len), y * (radius + len));
        }
        pg.end_shape(false);
        pg.pop_matrix();
        pg.pop_style();
    }

    fn pile(&mut self, pg: &mut Painter, start: f32, end: f32, peak: f32) {
        self.mat.set1("part", 1.0);
        self.mat.set1("startY", start);
        self.mat.set1("endY", end);
        self.mat.set1("peak", peak);
        let m = self.meshes.as_mut().unwrap();
        pg.shader_mesh(&mut self.mat, &mut m.sand);
    }

    fn render(&mut self, pg: &mut Painter) {
        let t = (self.turn / 0.85).clamp(0.0, 1.0);
        let angle = if t >= 1.0 {
            0.0
        } else {
            PI * t * t * (3.0 - 2.0 * t)
        };
        let flash = if self.turn < 0.0 {
            0.0
        } else {
            (-self.turn * 4.0).exp()
        };
        let yaw = self.orbit + 0.19 * (self.since * 0.65).sin();
        if self.turn >= 0.0 {
            self.roll = self.roll_start + PI * t * t * (3.0 - 2.0 * t);
        }
        let st = self.strength();
        pg.background(Rgba::gray(4.0));
        let (pw, ph) = pg.pixel_size();
        let (w, h) = (pg.width(), pg.height());
        pg.no_stroke();
        pg.fill(Rgba::gray(255.0));
        let s = &mut self.starfield;
        s.set("resolution", &[pw, ph]);
        s.set1("drift", yaw * 0.18);
        s.set1("ember", self.sky as f32);
        s.set("music", &[self.low * st, self.mid * st, self.treble * st]);
        s.set(
            "motion",
            &[self.roll, self.phase, self.pulse_age, self.kick * st],
        );
        pg.shader_rect(&mut self.starfield, 0.0, 0.0, w, h);

        pg.begin_3d();
        pg.push_matrix();
        pg.translate3(w / 2.0, h / 2.0, 0.0);
        pg.push_matrix();
        pg.rotate_x(0.2 + self.pitch * 0.3);
        pg.rotate_y(0.27 * self.phase.sin());
        self.dial(
            pg,
            w.min(h) * (0.397 + 0.021 * self.low * st),
            self.phase + self.roll,
        );
        pg.pop_matrix();
        pg.rotate_x(-0.15 + self.pitch);
        pg.rotate_y(yaw);
        pg.rotate_z(angle);
        pg.rotate_y(0.7854);
        let sc = h.min(w) * self.params[1].value * (1.0 + 0.036 * self.kick * st) / 6.5;
        pg.scale3(sc, sc, sc);
        pg.no_stroke();
        self.mat.set1("warmth", self.params[0].value);
        self.mat.set1("flash", flash);
        self.mat.set1("part", 0.0);
        {
            let m = self.meshes.as_mut().unwrap();
            pg.shader_mesh(&mut self.mat, &mut m.posts);
            pg.shader_mesh(&mut self.mat, &mut m.crown);
            pg.shader_mesh(&mut self.mat, &mut m.studs);
            pg.push_matrix();
            pg.rotate_x(PI);
            pg.shader_mesh(&mut self.mat, &mut m.crown);
            pg.shader_mesh(&mut self.mat, &mut m.studs);
            pg.pop_matrix();
        }
        let settle = if self.turn < 0.0 {
            1.0
        } else {
            ((self.turn - 0.55) / 0.45).clamp(0.0, 1.0)
        };
        let capacity = 0.64;
        if self.fill < 1.0 {
            pg.push_matrix();
            if self.turn < 0.0 || t >= 1.0 {
                pg.scale3(1.0, -1.0, 1.0);
            }
            let base = lerp(height_for(1.0 - capacity), 0.0, settle);
            if settle == 0.0 {
                self.pile(pg, 1.65, base, -0.22);
            } else {
                let top = lerp(1.65, height_for(capacity * (1.0 - self.fill)), settle);
                self.pile(pg, base, top, 0.0);
            }
            pg.pop_matrix();
        }
        let floor = height_for(1.0 - capacity * self.fill);
        let mound = (self.fill * 2.0).min(0.22);
        if self.fill > 0.0 {
            self.pile(pg, 1.65, floor, -mound);
        }
        if self.fill < 1.0 && settle == 1.0 {
            // the falling stream of grains
            pg.stroke_weight(0.014);
            pg.begin_shape(Kind::Points);
            self.grains.set_seed(34);
            for _ in 0..320 {
                let f = (self.grains.next_float() + self.since * 2.2) % 1.0;
                let y = f * f * (floor - mound);
                let g = 155.0 + 97.0 * self.grains.next_float();
                let b = 56.0 + 120.0 * self.grains.next_float();
                pg.stroke(Rgba::rgb(255.0, g, b));
                let x = self.grains.next_gaussian() as f32 * 0.009;
                let z = self.grains.next_gaussian() as f32 * 0.009;
                pg.vertex3(x, y, z);
            }
            pg.end_shape(false);
        }
        pg.no_stroke();
        self.mat.set1("part", 2.0);
        {
            let m = self.meshes.as_mut().unwrap();
            pg.shader_mesh(&mut self.mat, &mut m.glass);
        }
        pg.pop_matrix();
        pg.end_3d();
    }
}

impl Scene for MeridianScene {
    fn name(&self) -> &'static str {
        "MeridianScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        if self.meshes.is_none() {
            self.meshes = Some(Meshes {
                crown: load_obj_mesh(data!("Crown.obj")),
                studs: load_obj_mesh(data!("Studs.obj")),
                posts: load_obj_mesh(data!("Pillars.obj")),
                glass: load_obj_mesh(data!("Crystal.obj")),
                sand: load_obj_mesh(data!("Sand.obj")),
            });
        }
        self.roll = 0.0;
        self.roll_start = 0.0;
        self.pulse_age = 5.0;
        self.turn = -1.0;
        self.since = 0.0;
        self.fill = 0.0;
        self.baseline = 0.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        if self.meshes.is_none() {
            self.on_enter();
        }
        let (c, a) = (f.clock, f.audio);
        // Java follows the song's own position when it can; the frame
        // clock here (the same as Java's headless runs).
        let dt = c.frame_seconds;
        self.since += dt;
        self.pulse_age += dt;
        let attack = 1.0 - (-dt * 14.0).exp();
        self.low = lerp(self.low, a.bass.max(a.lanes.bass_line.level), attack);
        self.mid = lerp(self.mid, a.mid.max(a.lanes.vocals.level), attack);
        self.treble = lerp(self.treble, a.high.max(a.lanes.hats.level), attack);
        self.kick *= (-dt * 6.0).exp();
        if c.new_tick() && (a.lanes.kick.hit || a.is_beat) {
            self.kick = 1.0;
            if self.pulse_age > 0.38 {
                self.pulse_age = 0.0;
            }
        }
        self.phase += dt * (0.08 + 0.48 * self.mid);
        for i in 0..self.bins.len() {
            let v = a.spectrum.get(i).copied().unwrap_or(0.0).clamp(0.0, 1.0);
            let rate = if v > self.bins[i] { 24.0 } else { 5.0 };
            self.bins[i] = lerp(self.bins[i], v, 1.0 - (-dt * rate).exp());
        }
        if self.turn >= 0.0 {
            self.turn += dt;
        }
        if self.turn < 0.0 || self.turn >= 1.0 {
            let bass = a.bass.clamp(0.0, 1.0);
            self.fill = (self.fill + dt * (0.085 + 0.12 * bass)).min(1.0);
            // Java pours to the predicted drop when it has one; the drop
            // predictor isn't ported, so a strong kick turns it.
            if c.new_tick() && a.lanes.kick.hit && bass > 0.45f32.max(self.baseline * 1.5) {
                self.drop();
            }
            self.baseline = lerp(self.baseline, bass, 1.0 - (-dt * 1.5).exp());
        }
        pg.push_style();
        pg.push_matrix();
        self.render(pg);
        pg.pop_matrix();
        pg.pop_style();
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        self.orbit += (2.0 * c.lx / w - 1.0) * 0.042;
        self.pitch = (self.pitch + (2.0 * c.ly / h - 1.0) * 0.02).clamp(-0.65, 0.65);
        self.params[1].nudge_norm((1.0 - 2.0 * c.ry / h) * 0.016);
        self.params[2].nudge_norm((2.0 * c.rx / w - 1.0) * 0.016);
        if c.a.pressed {
            self.accent();
        }
        if !c.lb.held && c.x.pressed {
            self.sky = 1 - self.sky;
        }
    }

    fn mouse_clicked(&mut self) {
        self.pulse_age = 0.0;
        self.kick = 1.0;
    }

    fn claims_key(&self, k: char) -> bool {
        " []jkluyrx".contains(k)
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            ' ' => self.accent(),
            '[' | ']' => self.sky = 1 - self.sky,
            'j' => self.orbit -= 0.2,
            'l' => self.orbit += 0.2,
            'k' => self.params[1].nudge_norm(-0.08),
            'u' => self.params[1].nudge_norm(0.08),
            'y' => self.params[2].nudge_norm(-0.1),
            'r' => self.params[2].nudge_norm(0.1),
            'x' => {
                for p in self.params.iter_mut() {
                    p.reset();
                }
                self.pitch = 0.0;
                self.orbit = 0.0;
                self.sky = 0;
            }
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            format!(
                "Meridian   {}%   {}",
                (self.fill * 100.0).round() as i32,
                if self.sky == 0 { "Borealis" } else { "Ember" }
            ),
            "[ ] sky   Space pulse / flip when full".into(),
            "j/l orbit   k/u zoom   y/r response   x reset".into(),
        ]
    }
}
