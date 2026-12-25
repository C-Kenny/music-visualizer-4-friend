//! PerformanceShaderScene.pde: the shared base of the performance shader
//! scenes (Glass Choir, Mirror Tide, Afterglow). One full-screen shader
//! with five knobs (the fourth is Speed, added up here as `phase` because
//! a shader has no memory), a pulse on A, reverse on B, two layer toggles
//! on X and Y, and hue and glow on the D-pad.

use super::Frame;
use super::shader_canvas::ShaderCanvas;
use super::util::*;
use crate::gfx::{Painter, Rgba};
use crate::input::Pad;
use crate::shader::Shader;

const KEYS: &str = "jkyudferJK";

pub struct PerfShader {
    pub canvas: ShaderCanvas,
    pub program: Shader,
    /// (shader id, knob). Index 3 is Speed.
    pub knobs: Vec<(&'static str, Param)>,
    file: &'static str,
    mapping: &'static str,
    accent: &'static str,
    x_label: &'static str,
    y_label: &'static str,
    pub reverse: bool,
    effect_x: bool,
    effect_y: bool,
    mix_x: f32,
    mix_y: f32,
    pub pulse_age: f32,
    direction: f32,
    tint_angle: f32,
    glow: f32,
    pub phase: f32,
}

impl PerfShader {
    pub fn new(
        file: &'static str,
        source: &str,
        mapping: &'static str,
        knobs: Vec<(&'static str, Param)>,
        labels: [&'static str; 3],
    ) -> Self {
        PerfShader {
            canvas: ShaderCanvas::new(),
            program: Shader::new(&format!("{file}.glsl"), source),
            knobs,
            file,
            mapping,
            accent: labels[0],
            x_label: labels[1],
            y_label: labels[2],
            reverse: false,
            effect_x: false,
            effect_y: false,
            mix_x: 0.0,
            mix_y: 0.0,
            pulse_age: 2.0,
            direction: 1.0,
            tint_angle: 0.0,
            glow: 1.0,
            phase: 0.0,
        }
    }

    pub fn knob(&self, i: usize) -> f32 {
        self.knobs[i].1.value
    }

    pub fn params(&mut self) -> Vec<&mut Param> {
        self.knobs.iter_mut().map(|(_, p)| p).collect()
    }

    pub fn on_enter(&mut self) {
        self.pulse_age = 2.0;
        self.canvas.restart_clock();
        self.canvas.beat = 0.0;
    }

    /// The part of drawScene() before setSceneInputs(); returns dt.
    pub fn begin(&mut self, f: &Frame) -> f32 {
        let dt = f.clock.frame_seconds;
        let ease = 1.0 - (-5.0 * dt).exp();
        self.mix_x = lerp(self.mix_x, if self.effect_x { 1.0 } else { 0.0 }, ease);
        self.mix_y = lerp(self.mix_y, if self.effect_y { 1.0 } else { 0.0 }, ease);
        self.direction = lerp(self.direction, if self.reverse { -1.0 } else { 1.0 }, ease);
        self.pulse_age = (self.pulse_age + dt).min(2.0);
        let p = &mut self.program;
        p.set("u_layers", &[self.mix_x, self.mix_y]);
        p.set1("u_pulse", self.pulse_age);
        p.set("u_grade", &[self.tint_angle, self.glow]);
        self.phase +=
            dt * self.direction * self.knobs[3].1.value * (1.0 + self.canvas.smooth_mid * 1.4);
        p.set1("u_phase", self.phase);
        dt
    }

    /// The part after setSceneInputs(): the shader over the whole picture.
    pub fn finish(&mut self, pg: &mut Painter, f: &Frame) {
        let uniforms: Vec<(&str, f32)> = [0, 1, 2, 4]
            .iter()
            .map(|&i| (self.knobs[i].0, self.knobs[i].1.value))
            .collect();
        pg.background(Rgba::gray(0.0));
        pg.push_style();
        self.canvas.draw(pg, f, &mut self.program, &uniforms);
        pg.pop_style();
    }

    pub fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let mut ps = self.params();
        route_params_to_sticks(c, &mut ps, w, h, false);
        if c.a.pressed {
            self.pulse_age = 0.0;
        }
        if c.b.pressed {
            self.reverse = !self.reverse;
        }
        if !c.lb.held && c.x.pressed {
            self.effect_x = !self.effect_x;
        }
        if !c.lb.held && c.y.pressed {
            self.effect_y = !self.effect_y;
        }
        // held D-pad, per 60 Hz tick as in Java
        if c.dpad_left.held {
            self.tint_angle -= 0.045;
        }
        if c.dpad_right.held {
            self.tint_angle += 0.045;
        }
        if c.dpad_up.held {
            self.glow = (self.glow + 0.025).min(2.0);
        }
        if c.dpad_down.held {
            self.glow = (self.glow - 0.025).max(0.2);
        }
    }

    pub fn claims_key(&self, k: char) -> bool {
        KEYS.contains(k) || "xABDFYUER".contains(k)
    }

    pub fn handle_key(&mut self, k: char) {
        if let Some(i) = KEYS.find(k) {
            self.knobs[i / 2]
                .1
                .nudge_norm(if i % 2 == 0 { -0.05 } else { 0.05 });
        }
        match k {
            'A' => self.pulse_age = 0.0,
            'B' => self.reverse = !self.reverse,
            'D' => self.effect_x = !self.effect_x,
            'F' => self.effect_y = !self.effect_y,
            'Y' => self.tint_angle -= 0.2,
            'U' => self.tint_angle += 0.2,
            'E' => self.glow = (self.glow - 0.1).max(0.2),
            'R' => self.glow = (self.glow + 0.1).min(2.0),
            'x' => {
                for (_, p) in self.knobs.iter_mut() {
                    p.reset();
                }
                self.reverse = false;
                self.effect_x = false;
                self.effect_y = false;
                self.pulse_age = 2.0;
                self.tint_angle = 0.0;
                self.glow = 1.0;
            }
            _ => {}
        }
    }

    pub fn code_lines(&self) -> Vec<String> {
        let l = |i: usize| self.knobs[i].1.label;
        vec![
            format!("{}.glsl", self.file),
            self.mapping.to_string(),
            format!("j/k {}   y/u {}", l(0), l(1)),
            format!("d/f {}   e/r Speed   J/K {}", l(2), l(4)),
            format!(
                "A {}   B Reverse   D {}   F {}",
                self.accent, self.x_label, self.y_label
            ),
            "Y/U Hue   E/R Glow   x Reset".to_string(),
        ]
    }
}

/// ParamRouter.routeParamsToSticks(): the sticks and triggers nudge the
/// first five knobs.
pub fn route_params_to_sticks(c: &Pad, p: &mut [&mut Param], w: f32, h: f32, reset_on_a: bool) {
    if p.is_empty() {
        return;
    }
    let lx = (c.lx - w * 0.5) / (w * 0.5);
    let ly = (c.ly - h * 0.5) / (h * 0.5);
    let rx = (c.rx - w * 0.5) / (w * 0.5);
    let ry = (c.ry - h * 0.5) / (h * 0.5);
    let dz = 0.12;
    let n = p.len();
    if n > 0 && lx.abs() > dz {
        p[0].nudge_norm(lx * 0.02);
    }
    if n > 1 && ly.abs() > dz {
        p[1].nudge_norm(-ly * 0.02);
    }
    if n > 2 && rx.abs() > dz {
        p[2].nudge_norm(rx * 0.02);
    }
    if n > 3 && ry.abs() > dz {
        p[3].nudge_norm(-ry * 0.02);
    }
    if n > 4 {
        if c.lt > 0.15 {
            p[4].nudge_norm(-0.02 * c.lt);
        }
        if c.rt > 0.15 {
            p[4].nudge_norm(0.02 * c.rt);
        }
    }
    if reset_on_a && c.a.pressed {
        for q in p.iter_mut() {
            q.reset();
        }
    }
}

/// Implements the Scene methods every performance shader scene shares.
#[macro_export]
macro_rules! perf_shader_common {
    () => {
        fn knobs(&mut self) -> Vec<&mut $crate::scenes::util::Param> {
            self.base.params()
        }
        fn claims_key(&self, k: char) -> bool {
            self.base.claims_key(k)
        }
        fn handle_key(&mut self, k: char, _w: f32) {
            self.base.handle_key(k)
        }
        fn apply_controller(&mut self, c: &$crate::input::Pad, w: f32, h: f32) {
            self.base.apply_controller(c, w, h)
        }
        fn code_lines(&self) -> Vec<String> {
            self.base.code_lines()
        }
    };
}
