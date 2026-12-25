//! PsychedelicEyeScene.pde: an eye after Alex Grey, drawn by
//! data/shaders/psychedelic_eye.glsl. Bass stretches the iris, mids spin
//! the geometry, highs light the fibres, beats send a wave out from the
//! pupil. Always drawn at half size (the shader is heavy), stretched up.

use super::shader_canvas::ShaderCanvas;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::Painter;
use crate::input::Pad;
use crate::shader::Shader;

const SCHEMES: [[f32; 3]; 5] = [
    [200.0, 280.0, 50.0],
    [25.0, 350.0, 170.0],
    [300.0, 200.0, 60.0],
    [120.0, 60.0, 300.0],
    [0.0, 180.0, 270.0],
];

pub struct PsychedelicEyeScene {
    shader: Shader,
    canvas: ShaderCanvas,
    geo_mode: usize,
    scheme: usize,
    hue: f32,
    target_hue: f32,
    detail: f32,
    target_detail: f32,
    spin: f32,
}

fn lerp_angle(a: f32, b: f32, t: f32) -> f32 {
    let diff = (b - a + 540.0).rem_euclid(360.0) - 180.0;
    (a + diff * t + 360.0).rem_euclid(360.0)
}

impl PsychedelicEyeScene {
    pub fn new() -> Self {
        let mut canvas = ShaderCanvas::new();
        canvas.pinned = Some(2);
        PsychedelicEyeScene {
            shader: Shader::new(
                "psychedelic_eye.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/psychedelic_eye.glsl"),
            ),
            canvas,
            geo_mode: 0,
            scheme: 0,
            hue: 0.0,
            target_hue: 0.0,
            detail: 1.0,
            target_detail: 1.0,
            spin: 0.0,
        }
    }
}

impl Scene for PsychedelicEyeScene {
    fn name(&self) -> &'static str {
        "PsychedelicEyeScene"
    }

    fn on_enter(&mut self) {
        self.canvas.pinned = Some(2);
        self.canvas.restart_clock();
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        self.hue = lerp_angle(self.hue, self.target_hue, c.ease(0.03));
        self.detail = lerp(self.detail, self.target_detail, c.ease(0.08));
        self.spin = (self.spin + c.frame_seconds * (0.12 + 0.55 * self.canvas.smooth_mid)) % TWO_PI;
        let p = SCHEMES[self.scheme];
        self.shader.set(
            "u_hues",
            &[
                (p[0] + self.hue) / 360.0,
                (p[1] + self.hue) / 360.0,
                (p[2] + self.hue) / 360.0,
            ],
        );
        self.shader.set(
            "u_style",
            &[self.spin, self.detail, self.geo_mode as f32, 1.0],
        );
        self.canvas.draw(pg, f, &mut self.shader, &[]);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let ly = 1.0 - c.ly / h;
        self.target_detail = lerp(0.4, 2.0, ly);
        let rx = stick(c.rx, w);
        if rx.abs() > 0.08 {
            self.target_hue = (self.target_hue + rx * 150.0 / 60.0 + 360.0) % 360.0;
        }
        let n = SCHEMES.len();
        if c.lb.pressed {
            self.scheme = (self.scheme + n - 1) % n;
        }
        if c.rb.pressed {
            self.scheme = (self.scheme + 1) % n;
        }
        if c.b.pressed {
            self.geo_mode = (self.geo_mode + 1) % 3;
        }
        if c.a.pressed {
            self.scheme = 0;
            self.target_hue = 0.0;
            self.target_detail = 1.0;
            self.geo_mode = 0;
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let n = SCHEMES.len();
        match k {
            '[' => self.scheme = (self.scheme + n - 1) % n,
            ']' => self.scheme = (self.scheme + 1) % n,
            'g' | 'G' => self.geo_mode = (self.geo_mode + 1) % 3,
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Psychedelic Eye ===",
            "  (after Alex Grey)",
            "",
            "Bass stretches the iris.",
            "Mids spin the geometry.",
            "Highs illuminate the fibres.",
            "Beats send a wave",
            "from pupil to rim.",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}
