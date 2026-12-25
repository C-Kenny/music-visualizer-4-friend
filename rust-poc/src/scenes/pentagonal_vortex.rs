//! PentagonalVortexScene.pde: inside a tunnel of n-gons (3D, the default)
//! or phi-scaled nested n-gons from above (2D, B or 3). Bass breathes the
//! rings, mids spin the helix, highs add layers, beats lurch it; a prism
//! shader adds red and blue edge reflections on top.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Painter, Rgba};
use crate::input::Pad;
use crate::shader::Shader;

const N_TUNNEL: usize = 42;
const ZSTEP: f32 = 36.0;
const TOTAL_Z: f32 = N_TUNNEL as f32 * ZSTEP;
const PHI: f32 = 1.618_034;
const WAVE_SPD: f32 = 0.020;
const MAX_LAYERS: usize = 34;
const SYMMETRIES: [usize; 4] = [5, 6, 7, 8];
const COLOR_NAMES: [&str; 4] = ["Rainbow", "Fire", "Ice", "Deep Space"];

pub struct PentagonalVortexScene {
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    s_beat: f32,
    mode3d: bool,
    tunnel_offset: f32,
    tunnel_speed: f32,
    target_speed: f32,
    hue_offset: f32,
    cam_z: f32,
    target_cam_z: f32,
    cam_azim: f32,
    cam_elev: f32,
    global_rot: f32,
    rotation: f32,
    rot_speed: f32,
    target_rot: f32,
    target_scale: f32,
    user_scale: f32,
    phi_exp: f32,
    target_phi_exp: f32,
    wave_phase: f32,
    wave_alpha: f32,
    symmetry: usize,
    color_mode: usize,
    dispersion: Param,
    prism: Shader,
    anim: f32,
}

impl PentagonalVortexScene {
    pub fn new() -> Self {
        PentagonalVortexScene {
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            s_beat: 0.0,
            mode3d: true,
            tunnel_offset: 0.0,
            tunnel_speed: 8.0,
            target_speed: 8.0,
            hue_offset: 0.0,
            cam_z: -380.0,
            target_cam_z: -380.0,
            cam_azim: 0.0,
            cam_elev: 0.0,
            global_rot: 0.0,
            rotation: 0.0,
            rot_speed: 0.005,
            target_rot: 0.005,
            target_scale: 1.0,
            user_scale: 1.0,
            phi_exp: 0.38,
            target_phi_exp: 0.38,
            wave_phase: 2.0,
            wave_alpha: 0.0,
            symmetry: 5,
            color_mode: 0,
            dispersion: Param::new("Prism Strength", 0.0, 2.0, 1.0),
            prism: Shader::new(
                "vortex_prism.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/vortex_prism.glsl"),
            ),
            anim: 0.0,
        }
    }

    fn burst(&mut self) {
        self.hue_offset += 55.0 + self.s_bass * 35.0;
        self.wave_phase = 0.0;
        self.wave_alpha = 1.0;
        self.s_beat = 1.0;
    }

    fn stroke_for(&self, idx: i32, bright: f32, alpha: f32) -> Rgba {
        let (b, a) = (bright.clamp(0.0, 1.0), alpha.clamp(0.0, 1.0));
        let ho = self.hue_offset;
        match self.color_mode {
            0 => {
                let h = (idx as f32 * 22.0 + self.anim * 0.7 + ho) % 360.0;
                hsba(h, 74.0, 52.0 + (b * 48.0).trunc(), (a * 200.0).trunc())
            }
            1 => hsba(
                ((idx as f32 * 5.0 + ho * 0.3) as i32 % 58) as f32,
                88.0,
                50.0 + (b * 50.0).trunc(),
                (a * 215.0).trunc(),
            ),
            2 => {
                let h = (185.0 + ((idx * 4) % 60) as f32 + ho * 0.4) % 360.0;
                hsba(
                    h,
                    55.0 - (b * 22.0).trunc(),
                    62.0 + (b * 38.0).trunc(),
                    (a * 200.0).trunc(),
                )
            }
            _ => hsba(
                (265.0 + idx as f32 * 6.0 + ho * 0.5) % 360.0,
                68.0,
                46.0 + (b * 54.0).trunc(),
                (a * 205.0).trunc(),
            ),
        }
    }

    fn ngon(pg: &mut Painter, r: f32, rot: f32, n: usize) {
        pg.begin_shape(Kind::Polygon);
        for i in 0..n {
            let a = TWO_PI * i as f32 / n as f32 - HALF_PI + rot;
            pg.vertex(a.cos() * r, a.sin() * r);
        }
        pg.end_shape(true);
    }

    fn prism_pass(&mut self, pg: &mut Painter) {
        if self.dispersion.value <= 0.0 {
            return;
        }
        self.prism.set1(
            "spread",
            self.dispersion.value * (0.002 + 0.006 * self.s_beat),
        );
        pg.filter(&mut self.prism);
    }

    fn step_symmetry(&mut self, d: i32) {
        let i = SYMMETRIES
            .iter()
            .position(|&s| s == self.symmetry)
            .unwrap_or(0) as i32;
        self.symmetry = SYMMETRIES[(i + d).rem_euclid(4) as usize];
    }

    fn tunnel(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        self.tunnel_speed = lerp(self.tunnel_speed, self.target_speed, c.ease(0.04));
        self.tunnel_offset = (self.tunnel_offset + c.step_at60(self.tunnel_speed)) % TOTAL_Z;
        self.global_rot += c.step_at60(0.005);
        self.cam_z = lerp(self.cam_z, self.target_cam_z, c.ease(0.05));
        pg.background(Rgba::rgb(3.0, 3.0, 11.0));
        pg.push_style();
        pg.begin_3d();
        pg.camera(0.0, 0.0, self.cam_z, 0.0, 0.0, 2500.0, 0.0, 1.0, 0.0);
        pg.perspective(PI / 2.2, pg.width() / pg.height(), 8.0, 9000.0);
        pg.rotate_z(self.cam_azim);
        pg.rotate_x(self.cam_elev * 0.38);
        pg.blend_mode(Blend::Add);
        pg.no_fill();
        let ts = f.ui_scale;
        let base_r = pg.width().min(pg.height()) * 0.44;
        let twist = TWO_PI / N_TUNNEL as f32;
        let spec = &f.audio.spectrum;
        for i in 0..N_TUNNEL {
            let z = ((i as f32 * ZSTEP - self.tunnel_offset) % TOTAL_Z + TOTAL_Z) % TOTAL_Z;
            let t = z / TOTAL_Z;
            let rot = self.global_rot + (z / ZSTEP) * twist;
            let bin = ((t * spec.len() as f32) as usize).min(spec.len() - 1);
            let audio_v = lerp(self.s_bass, self.s_high, t) * 0.55 + spec[bin] * 0.45;
            let r = base_r * (1.0 + audio_v * 0.10 + self.s_beat * 0.08 * (1.0 - t * t));
            let bright = (0.42 + audio_v * 0.58 + self.s_beat * 0.45 * (1.0 - t)).clamp(0.0, 1.0);
            let alpha = (1.08 - t * 0.88).clamp(0.04, 1.0) * (z / 55.0).clamp(0.0, 1.0);
            pg.stroke_weight(ts * (2.5 - t * 1.8).clamp(0.2, 2.5));
            pg.stroke(self.stroke_for((z / ZSTEP) as i32, bright, alpha));
            pg.push_matrix();
            pg.translate3(0.0, 0.0, z);
            Self::ngon(pg, r, rot, self.symmetry);
            pg.pop_matrix();
        }
        pg.blend_mode(Blend::Blend);
        pg.end_3d();
        pg.pop_style();
        self.prism_pass(pg);
        self.hud(
            pg,
            f,
            &format!(
                "Vortex Tunnel 3D  {}-fold  {}",
                self.symmetry, COLOR_NAMES[self.color_mode]
            ),
            "RStick twist/tilt  LStick zoom  LT/RT speed  X burst  B:2D",
        );
    }

    fn flat(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::rgb(4.0, 4.0, 11.0));
        pg.push_style();
        pg.push_matrix();
        pg.blend_mode(Blend::Add);
        pg.no_fill();
        pg.translate(pg.width() * 0.5, pg.height() * 0.5);
        let s = pg.width().min(pg.height()) * 0.46 * self.user_scale;
        let ts = f.ui_scale;
        let layers = (20 + (self.s_high * 8.0) as usize).min(MAX_LAYERS);
        let spec = &f.audio.spectrum;
        for i in 0..layers {
            let r = s * PHI.powf(-(i as f32) * self.phi_exp);
            if r < 4.0 {
                break;
            }
            let t = i as f32 / layers as f32;
            let dir = if i % 2 == 0 { 1.0 } else { -1.15 };
            let lay_rot = self.rotation * dir * (1.0 + i as f32 * 0.10);
            let bin = ((t * spec.len() as f32) as usize).min(spec.len() - 1);
            let audio_v = lerp(self.s_bass, self.s_high, t) * 0.6 + spec[bin] * 0.4;
            let wave_dist = ((1.0 - t) - self.wave_phase).abs();
            let pulse = self.wave_alpha * (1.0 - wave_dist / 0.14).max(0.0);
            let bright = (0.40 + audio_v * 0.60 + pulse * 0.55).clamp(0.0, 1.0);
            let alpha = ((1.0 - t * 0.38) * 0.90 + pulse * 0.45).clamp(0.0, 1.0);
            let rd = r * (1.0 + audio_v * 0.04 + pulse * 0.06);
            pg.stroke_weight(ts * (1.7 - t * 1.1).clamp(0.28, 1.7));
            pg.stroke(self.stroke_for(i as i32, bright, alpha));
            Self::ngon(pg, rd, lay_rot, self.symmetry);
        }
        pg.stroke_weight(ts * 0.42);
        for i in 0..self.symmetry {
            let ang = TWO_PI * i as f32 / self.symmetry as f32 - HALF_PI + self.rotation;
            let a = (0.18 + self.s_bass * 0.28 + self.wave_alpha * 0.20).clamp(0.0, 1.0);
            pg.stroke(self.stroke_for(i as i32 * 4, a * 0.5, a));
            pg.line(0.0, 0.0, ang.cos() * s, ang.sin() * s);
        }
        pg.no_stroke();
        let cr = s * 0.030 * (1.0 + self.s_beat * 1.6);
        pg.fill(match self.color_mode {
            0 => hsba((self.anim * 1.2) % 360.0, 60.0, 100.0, 220.0),
            1 => Rgba::rgba(255.0, 200.0, 80.0, 220.0),
            2 => Rgba::rgba(180.0, 240.0, 255.0, 220.0),
            _ => Rgba::rgba(120.0, 80.0, 255.0, 220.0),
        });
        pg.ellipse(0.0, 0.0, cr * 2.0, cr * 2.0);
        pg.blend_mode(Blend::Blend);
        pg.pop_matrix();
        pg.pop_style();
        self.prism_pass(pg);
        self.hud(
            pg,
            f,
            &format!(
                "Vortex 2D  {}-fold  \u{3c6}^(-i*{})  {}",
                self.symmetry,
                nf(self.phi_exp, 2),
                COLOR_NAMES[self.color_mode]
            ),
            "LT/RT spiral  LStick zoom  X burst  B:3D  [ ] sym",
        );
    }

    fn hud(&self, pg: &mut Painter, f: &Frame, right: &str, left: &str) {
        if !f.show_hud {
            return;
        }
        let ts = f.ui_scale;
        let col = Rgba::rgba(255.0, 255.0, 255.0, 70.0);
        let (w, h) = (pg.width(), pg.height());
        pg.text_v(right, w - 12.0 * ts, h - 10.0 * ts, 9.0 * ts, 2, 3, col);
        pg.text_v(left, 12.0 * ts, h - 10.0 * ts, 9.0 * ts, 0, 3, col);
    }
}

impl Scene for PentagonalVortexScene {
    fn name(&self) -> &'static str {
        "PentagonalVortexScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        vec![&mut self.dispersion]
    }

    fn on_enter(&mut self) {
        self.tunnel_offset = 0.0;
        self.hue_offset = 0.0;
        self.rotation = 0.0;
        self.wave_phase = 2.0;
        self.wave_alpha = 0.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.anim = c.animation_frames();
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.08));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.08));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.08));
        if a.is_beat && c.new_tick() {
            self.burst();
        }
        self.s_beat = lerp(self.s_beat, 0.0, c.ease(0.07));
        self.wave_phase += c.step_at60(WAVE_SPD);
        self.wave_alpha = lerp(self.wave_alpha, 0.0, c.ease(0.075));
        self.phi_exp = lerp(self.phi_exp, self.target_phi_exp, c.ease(0.04));
        self.rot_speed = lerp(
            self.rot_speed,
            self.target_rot + self.s_mid * 0.018 + self.s_bass * 0.006,
            c.ease(0.04),
        );
        self.rotation += c.step_at60(self.rot_speed);
        self.user_scale = lerp(self.user_scale, self.target_scale, c.ease(0.05));
        if self.mode3d {
            self.tunnel(pg, f);
        } else {
            self.flat(pg, f);
        }
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if c.a.pressed {
            self.color_mode = (self.color_mode + 1) % 4;
        }
        if c.b.pressed {
            self.mode3d = !self.mode3d;
        }
        if c.x.pressed {
            self.burst();
        }
        if c.lb.pressed {
            self.step_symmetry(-1);
        }
        if c.rb.pressed {
            self.step_symmetry(1);
        }
        let ly = stick(c.ly, h);
        if self.mode3d {
            if ly.abs() > 0.08 {
                self.target_cam_z = constrain(self.target_cam_z + ly * 10.0, -900.0, -40.0);
            }
            let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
            if rx.abs() > 0.08 {
                self.cam_azim += rx * 0.040;
            }
            if ry.abs() > 0.08 {
                self.cam_elev = constrain(self.cam_elev + ry * 0.028, -1.3, 1.3);
            }
            if c.lt > 0.15 {
                self.target_speed = lerp(self.target_speed, 0.4, 0.08);
            }
            if c.rt > 0.15 {
                self.target_speed = lerp(self.target_speed, 90.0, 0.08);
            }
        } else {
            if ly.abs() > 0.08 {
                self.target_scale = constrain(self.target_scale - ly * 0.02, 0.3, 2.2);
            }
            if c.lt > 0.15 {
                self.target_phi_exp = constrain(self.target_phi_exp - 0.001, 0.10, 0.85);
            }
            if c.rt > 0.15 {
                self.target_phi_exp = constrain(self.target_phi_exp + 0.001, 0.10, 0.85);
            }
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'c' | 'C' => self.color_mode = (self.color_mode + 1) % 4,
            '3' => self.mode3d = !self.mode3d,
            ' ' => self.burst(),
            '[' => {
                self.symmetry = if self.symmetry > 5 {
                    self.symmetry - 1
                } else {
                    8
                }
            }
            ']' => {
                self.symmetry = if self.symmetry < 8 {
                    self.symmetry + 1
                } else {
                    5
                }
            }
            '-' if !self.mode3d => {
                self.target_phi_exp = constrain(self.target_phi_exp - 0.02, 0.10, 0.85)
            }
            '=' if !self.mode3d => {
                self.target_phi_exp = constrain(self.target_phi_exp + 0.02, 0.10, 0.85)
            }
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Pentagonal Vortex ===".into(),
            String::new(),
            "3D: camera inside, looking forward".into(),
            "  42 rings, z-step 36, wraps".into(),
            "  twist/ring = 2\u{3c0}/42 (seamless)".into(),
            "  Near\u{2192}bass  Far\u{2192}treble".into(),
            String::new(),
            format!(
                "2D: r(i)=S\u{d7}\u{3c6}^(-i\u{d7}{})  {}-fold",
                nf(self.phi_exp, 2),
                self.symmetry
            ),
            String::new(),
            "Beat \u{2192} speed lurch + shake".into(),
            "Bass \u{2192} ring size + speed".into(),
            "Mid  \u{2192} helix twist speed".into(),
            "High \u{2192} treble bands + layers".into(),
            String::new(),
            "RStick twist/tilt  LStick zoom".into(),
            "LT/RT speed   X burst   B mode".into(),
        ]
    }
}
