//! HyperspaceBloomScene.pde: a 3D bloom from Gielis's superformula, the
//! spherical product of two of them, morphing with the music (bass makes
//! it spikier, mids add petals, highs sharpen the edges, beats burst it
//! and spray pollen). An additive wireframe round a glowing core.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Painter, Rgba};
use crate::hud::scene_hud;
use crate::input::Pad;
use crate::rng::Rng;

const LAT: usize = 40;
const LON: usize = 80;
const VERTS: usize = (LAT + 1) * (LON + 1);
const POLLEN: usize = 320;
/// hue A, hue B, hue speed
const PALETTES: [[f32; 3]; 5] = [
    [190.0, 320.0, 18.0],
    [35.0, 150.0, 12.0],
    [275.0, 200.0, 22.0],
    [350.0, 60.0, 16.0],
    [120.0, 285.0, 20.0],
];

#[derive(Clone, Copy, Default)]
struct Params {
    m: f32,
    n1: f32,
    n2: f32,
    n3: f32,
}

pub struct HyperspaceBloomScene {
    v: Vec<[f32; 3]>,
    lat: Params,
    lon: Params,
    user_m: f32,
    user_spike: f32,
    phase: f32,
    bloom: f32,
    flash: f32,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    azim: f32,
    pitch: f32,
    t_azim: f32,
    t_pitch: f32,
    auto_orbit: bool,
    orbit: f32,
    max_r: f32,
    face_fill: bool,
    palette: usize,
    pp: Vec<[f32; 3]>,
    pv: Vec<[f32; 3]>,
    life: Vec<f32>,
    cursor: usize,
    rng: Rng,
}

fn super_r(angle: f32, p: Params) -> f32 {
    let t = p.m * angle / 4.0;
    let sum = t.cos().abs().powf(p.n2) + t.sin().abs().powf(p.n3);
    if sum < 1e-6 {
        return 0.0;
    }
    let r = sum.powf(-1.0 / p.n1.max(0.05));
    if !r.is_finite() {
        return 0.0;
    }
    r.clamp(0.0, 4.0)
}

fn idx(la: usize, lo: usize) -> usize {
    la * (LON + 1) + lo
}

impl HyperspaceBloomScene {
    pub fn new(rng: &mut Rng) -> Self {
        let p = Params {
            m: 6.0,
            n1: 1.0,
            n2: 1.0,
            n3: 1.0,
        };
        HyperspaceBloomScene {
            v: vec![[0.0; 3]; VERTS],
            lat: p,
            lon: p,
            user_m: 6.0,
            user_spike: 1.0,
            phase: 0.0,
            bloom: 0.0,
            flash: 0.0,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            azim: 0.6,
            pitch: -0.3,
            t_azim: 0.6,
            t_pitch: -0.3,
            auto_orbit: true,
            orbit: 0.0,
            max_r: 1.0,
            face_fill: false,
            palette: 0,
            pp: vec![[0.0; 3]; POLLEN],
            pv: vec![[0.0; 3]; POLLEN],
            life: vec![0.0; POLLEN],
            cursor: 0,
            rng: Rng::new(rng.next_u64()),
        }
    }

    fn reset(&mut self) {
        self.user_m = 6.0;
        self.user_spike = 1.0;
        self.palette = 0;
        self.t_azim = 0.6;
        self.t_pitch = -0.3;
        self.auto_orbit = true;
    }

    fn trigger_bloom(&mut self, strength: f32) {
        self.bloom = self.bloom.max(strength);
        let count = (24.0 + 40.0 * strength) as usize;
        for _ in 0..count {
            let i = self.cursor;
            self.cursor = (self.cursor + 1) % POLLEN;
            let k = self.rng.random(VERTS as f32) as usize % VERTS;
            let [x, y, z] = self.v[k];
            let len = (x * x + y * y + z * z).sqrt() + 1e-4;
            let spd = 0.006 + self.rng.random(0.012);
            self.pp[i] = [x, y, z];
            let r = &mut self.rng;
            self.pv[i] = [
                x / len * spd + r.range(-0.003, 0.003),
                y / len * spd + r.range(-0.003, 0.003),
                z / len * spd + r.range(-0.003, 0.003),
            ];
            self.life[i] = 1.0;
        }
    }

    fn build_mesh(&mut self) {
        let r1: Vec<(f32, f32, f32)> = (0..=LAT)
            .map(|la| {
                let t = map(la as f32, 0.0, LAT as f32, -HALF_PI, HALF_PI);
                (super_r(t, self.lat), t.cos(), t.sin())
            })
            .collect();
        let r2: Vec<(f32, f32, f32)> = (0..=LON)
            .map(|lo| {
                let p = map(lo as f32, 0.0, LON as f32, -PI, PI);
                (super_r(p, self.lon), p.cos(), p.sin())
            })
            .collect();
        let mut max2 = 1e-4f32;
        for (la, &(rl, ct, st)) in r1.iter().enumerate() {
            for (lo, &(rr, cp, sp)) in r2.iter().enumerate() {
                let v = [rl * ct * rr * cp, rl * st, rl * ct * rr * sp];
                max2 = max2.max(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
                self.v[idx(la, lo)] = v;
            }
        }
        self.max_r = max2.sqrt();
    }
}

impl Scene for HyperspaceBloomScene {
    fn name(&self) -> &'static str {
        "HyperspaceBloomScene"
    }

    fn on_enter(&mut self) {
        self.phase = 0.0;
        self.bloom = 0.0;
        self.flash = 0.0;
        self.t_azim = self.azim;
        self.t_pitch = self.pitch;
        self.orbit = 0.0;
        self.life.iter_mut().for_each(|l| *l = 0.0);
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.12));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.12));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.12));
        if a.is_beat && c.new_tick() {
            self.flash = 1.0;
            self.trigger_bloom(0.7 + 0.6 * self.s_bass);
        }
        self.flash = lerp(self.flash, 0.0, c.ease(0.06));
        self.bloom = lerp(self.bloom, 0.0, c.ease(0.05));
        self.phase += c.step_at60(0.004 + self.s_mid * 0.012);
        if self.auto_orbit {
            self.orbit += c.step_at60(0.0035 + self.s_mid * 0.004);
            self.t_azim = self.orbit;
        }
        self.azim = lerp(self.azim, self.t_azim, c.ease(0.08));
        self.pitch = lerp(self.pitch, self.t_pitch, c.ease(0.08));
        let (sb, sm, sh) = (self.s_bass, self.s_mid, self.s_high);
        let t_lat = Params {
            m: self.user_m + sm * 6.0,
            n1: (self.user_spike - sb * 0.55).clamp(0.12, 3.0),
            n2: 1.0 + sh * 2.4,
            n3: 1.0 + sh * 2.4,
        };
        let t_lon = Params {
            m: self.user_m * 0.5 + 3.0 + sm * 4.0,
            n1: (self.user_spike * 1.1 - sb * 0.4).clamp(0.15, 3.0),
            n2: 1.0 + sh * 1.8 + (self.phase * 1.3).sin() * 0.4,
            n3: 1.0 + sh * 1.8,
        };
        let e = c.ease(0.10);
        let ease_p = |p: &mut Params, t: Params| {
            p.m = lerp(p.m, t.m, e);
            p.n1 = lerp(p.n1, t.n1, e);
            p.n2 = lerp(p.n2, t.n2, e);
            p.n3 = lerp(p.n3, t.n3, e);
        };
        ease_p(&mut self.lat, t_lat);
        ease_p(&mut self.lon, t_lon);
        self.build_mesh();
        for i in 0..POLLEN {
            if self.life[i] <= 0.0 {
                continue;
            }
            for k in 0..3 {
                self.pp[i][k] += c.step_at60(self.pv[i][k]);
            }
            self.pv[i][1] += c.step_at60(0.0002);
            self.life[i] -= c.step_at60(0.012);
        }

        let ts = f.ui_scale;
        let (w, h) = (pg.width(), pg.height());
        let world_r = w.min(h) * (0.34 + self.bloom * 0.05) / self.max_r;
        let s: Vec<[f32; 3]> = self
            .v
            .iter()
            .map(|v| [v[0] * world_r, v[1] * world_r, v[2] * world_r])
            .collect();

        pg.background(Rgba::rgb(2.0, 2.0, 7.0 + (self.flash * 6.0).trunc()));
        pg.push_style();
        pg.begin_3d();
        pg.depth_test(false);
        pg.translate3(w * 0.5, h * 0.5, 0.0);
        pg.rotate_y(self.azim);
        pg.rotate_x(self.pitch);
        let [hue_a, hue_b, hue_spd] = PALETTES[self.palette];
        let hue_rot = self.phase * hue_spd;
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        pg.sphere_detail(12, 12);
        let core_r = (0.18 + sb * 0.12 + self.bloom * 0.10) * self.max_r * world_r;
        for i in (1..=3).rev() {
            let fr = i as f32 / 3.0;
            pg.fill(Rgba::hsb100(
                (hue_a + hue_rot) % 360.0,
                60.0,
                80.0,
                8.0 * (1.0 - fr) + self.flash * 6.0,
            ));
            pg.sphere(core_r * (0.4 + fr * 1.4));
        }
        // the glass orb is a shader in Java; a soft sphere until shaders land
        pg.depth_test(true);
        pg.fill(Rgba::hsb100((hue_a + hue_rot) % 360.0, 65.0, 100.0, 48.0));
        pg.sphere(core_r * 0.85);
        pg.depth_test(false);
        if self.face_fill {
            pg.no_stroke();
            for la in 0..LAT {
                let fl = la as f32 / LAT as f32;
                let hue = (lerp(hue_a, hue_b, fl) + hue_rot) % 360.0;
                let alpha = 6.0 + sh * 10.0 + self.flash * 6.0;
                pg.fill(Rgba::hsb100(hue, 70.0, 55.0 + sh * 25.0, alpha));
                pg.begin_shape(Kind::TriangleStrip);
                for lo in 0..=LON {
                    let (p, q) = (s[idx(la, lo)], s[idx(la + 1, lo)]);
                    pg.vertex3(p[0], p[1], p[2]);
                    pg.vertex3(q[0], q[1], q[2]);
                }
                pg.end_shape(false);
            }
        }
        pg.blend_mode(Blend::Blend);
        pg.no_fill();
        pg.stroke_weight((1.1 + sh * 0.8 + self.bloom * 0.8) * ts);
        for la in 0..=LAT {
            let fl = la as f32 / LAT as f32;
            let hue = (lerp(hue_a, hue_b, fl) + hue_rot) % 360.0;
            pg.stroke(Rgba::hsb100(
                hue,
                85.0,
                70.0 + sh * 25.0 + self.flash * 5.0,
                78.0,
            ));
            pg.begin_shape(Kind::Polygon);
            for lo in 0..=LON {
                let p = s[idx(la, lo)];
                pg.vertex3(p[0], p[1], p[2]);
            }
            pg.end_shape(false);
        }
        pg.stroke_weight((0.9 + self.bloom * 0.6) * ts);
        for lo in (0..=LON).step_by(4) {
            let fl = lo as f32 / LON as f32;
            let hue = (lerp(hue_b, hue_a, fl) + hue_rot) % 360.0;
            pg.stroke(Rgba::hsb100(hue, 70.0, 60.0 + sm * 20.0, 55.0));
            pg.begin_shape(Kind::Polygon);
            for la in 0..=LAT {
                let p = s[idx(la, lo)];
                pg.vertex3(p[0], p[1], p[2]);
            }
            pg.end_shape(false);
        }
        pg.blend_mode(Blend::Add);
        pg.stroke_weight((3.0 + sb * 3.0) * ts);
        for la in (0..=LAT).step_by(3) {
            let fl = la as f32 / LAT as f32;
            let hue = (lerp(hue_a, hue_b, fl) + hue_rot + 40.0) % 360.0;
            pg.stroke(Rgba::hsb100(hue, 50.0, 95.0, 35.0 + self.flash * 40.0));
            pg.begin_shape(Kind::Points);
            for lo in (0..=LON).step_by(5) {
                let p = s[idx(la, lo)];
                pg.vertex3(p[0], p[1], p[2]);
            }
            pg.end_shape(false);
        }
        pg.stroke_weight(2.5 * ts);
        let p_hue = (hue_b + hue_rot + 20.0) % 360.0;
        let bands = [(0.66, 1.01, 75.0), (0.33, 0.66, 45.0), (0.0, 0.33, 20.0)];
        for (lo, hi, al) in bands {
            pg.stroke(Rgba::hsb100(p_hue, 55.0, 100.0, al));
            pg.begin_shape(Kind::Points);
            for i in 0..POLLEN {
                let l = self.life[i];
                if l > lo && l <= hi {
                    let p = self.pp[i];
                    pg.vertex3(p[0] * world_r, p[1] * world_r, p[2] * world_r);
                }
            }
            pg.end_shape(false);
        }
        pg.blend_mode(Blend::Blend);
        pg.end_3d();
        pg.pop_style();

        if !f.show_hud {
            return;
        }
        let bar =
            |v: f32| ["....", "|...", "||..", "|||.", "||||"][(v * 4.0).clamp(0.0, 4.0) as usize];
        let onoff = |b: bool| if b { "on" } else { "off" };
        scene_hud(
            pg,
            "Hyperspace Bloom",
            &[
                format!(
                    "m(sym): {} / {}   n1: {}",
                    nf(self.lat.m, 1),
                    nf(self.lon.m, 1),
                    nf(self.lat.n1, 2)
                ),
                format!(
                    "palette {}/{}   faces:{}   orbit:{}",
                    self.palette + 1,
                    PALETTES.len(),
                    onoff(self.face_fill),
                    if self.auto_orbit { "auto" } else { "manual" }
                ),
                format!("bass {} mid {} high {}", bar(sb), bar(sm), bar(sh)),
                "LStick spike/sym  RStick orbit  A burst  B faces  Y orbit  X reset".into(),
            ],
            ts,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let ly = stick(c.ly, h);
        if ly.abs() > 0.08 {
            self.user_spike = constrain(self.user_spike + ly * 0.04, 0.15, 3.0);
        }
        let lx = stick(c.lx, w);
        if lx.abs() > 0.10 {
            self.user_m = constrain(self.user_m + lx * 0.10, 2.0, 20.0);
        }
        let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
        if rx.abs() > 0.08 {
            self.t_azim += rx * 0.05;
            self.auto_orbit = false;
        }
        if ry.abs() > 0.08 {
            self.t_pitch = constrain(self.t_pitch + ry * 0.04, -1.45, 1.45);
            self.auto_orbit = false;
        }
        let n = PALETTES.len();
        if c.lb.pressed {
            self.palette = (self.palette + n - 1) % n;
        }
        if c.rb.pressed {
            self.palette = (self.palette + 1) % n;
        }
        if c.a.pressed {
            self.trigger_bloom(1.0);
        }
        if c.b.pressed {
            self.face_fill = !self.face_fill;
        }
        if c.y.pressed {
            self.auto_orbit = !self.auto_orbit;
        }
        if c.x.pressed {
            self.reset();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let n = PALETTES.len();
        match k {
            '[' => self.palette = (self.palette + n - 1) % n,
            ']' => self.palette = (self.palette + 1) % n,
            'm' => self.user_m = constrain(self.user_m - 1.0, 2.0, 20.0),
            'M' => self.user_m = constrain(self.user_m + 1.0, 2.0, 20.0),
            ' ' => self.trigger_bloom(1.0),
            'f' | 'F' => self.face_fill = !self.face_fill,
            'y' | 'Y' => self.auto_orbit = !self.auto_orbit,
            'r' | 'R' => self.reset(),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Hyperspace Bloom ===",
            "  Gielis superformula (2003)",
            "",
            "r(\u{3b8}) = ( |cos(m\u{3b8}/4)/a|^n2",
            "       + |sin(m\u{3b8}/4)/b|^n3 )^(-1/n1)",
            "",
            "3D surface = spherical product",
            "of two superformulas:",
            "  one sweeps latitude (\u{3b8}),",
            "  one sweeps longitude (\u{3c6}).",
            "",
            "Audio mapping:",
            "  Bass \u{2192} n1  (spikiness)",
            "  Mid  \u{2192} m   (petal symmetry)",
            "  High \u{2192} n2/n3 (edge filigree)",
            "  Beat \u{2192} bloom pulse + pollen",
            "",
            "One equation, endless flowers.",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}
