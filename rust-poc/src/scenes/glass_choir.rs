//! GlassChoirScene.pde: a braided glass ribbon (data/shaders/glass_choir.glsl).
//! Bass opens the braid, beats flex the glass, highs catch the edges.

use super::perf_shader::PerfShader;
use super::util::Param;
use super::util::lerp;
use super::{Frame, Scene};
use crate::gfx::Painter;

pub struct GlassChoirScene {
    base: PerfShader,
    bass_flow: f32,
    mid_flow: f32,
    high_flow: f32,
    beat_flow: f32,
}

impl GlassChoirScene {
    pub fn new() -> Self {
        GlassChoirScene {
            base: PerfShader::new(
                "glass_choir",
                include_str!("../../../Music_Visualizer_CK/data/shaders/glass_choir.glsl"),
                "Bass opens the braid, beats flex the glass, highs catch the edges.",
                vec![
                    ("twist", Param::new("Twist", -2.0, 2.0, 0.6)),
                    ("size", Param::new("Scale", 0.55, 1.45, 1.0)),
                    ("fold", Param::new("Fold", 0.1, 1.5, 0.85)),
                    ("speed", Param::new("Speed", 0.0, 2.5, 1.0)),
                    ("lens", Param::new("Ribbon width", 0.35, 2.4, 1.0)),
                ],
                ["Resonate", "Six petals", "Prism echoes"],
            ),
            bass_flow: 0.0,
            mid_flow: 0.0,
            high_flow: 0.0,
            beat_flow: 0.0,
        }
    }
}

impl Scene for GlassChoirScene {
    fn name(&self) -> &'static str {
        "GlassChoirScene"
    }

    crate::perf_shader_common!();

    fn on_enter(&mut self) {
        self.base.on_enter();
        self.bass_flow = 0.0;
        self.mid_flow = 0.0;
        self.high_flow = 0.0;
        self.beat_flow = 0.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let dt = self.base.begin(f);
        // A second low pass rounds the attack, including the canvas beat impulse.
        let c = &self.base.canvas;
        let follow = 1.0 - (-6.0 * dt).exp();
        self.bass_flow = lerp(self.bass_flow, c.smooth_bass, follow);
        self.mid_flow = lerp(self.mid_flow, c.smooth_mid, follow);
        self.high_flow = lerp(self.high_flow, c.smooth_high, 1.0 - (-10.0 * dt).exp());
        self.beat_flow = lerp(self.beat_flow, c.beat, 1.0 - (-12.0 * dt).exp());
        let flow = [
            self.bass_flow,
            self.mid_flow,
            self.high_flow,
            self.beat_flow,
        ];
        self.base.program.set("flow", &flow);
        self.base.finish(pg, f);
    }
}
