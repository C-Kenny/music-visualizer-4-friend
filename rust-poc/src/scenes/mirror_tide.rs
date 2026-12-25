//! MirrorTideScene.pde: a boat on a mirror sea at sunset
//! (data/shaders/mirror_tide.glsl). Bass lifts the swell, beats ripple
//! across the water, highs light the foam; the crew dance and fish.

use super::perf_shader::PerfShader;
use super::util::Param;
use super::util::lerp;
use super::{Frame, Scene};
use crate::gfx::Painter;

pub struct MirrorTideScene {
    base: PerfShader,
    // The boat position at emission, kept as a phase, so a speeding or
    // reversing boat cannot drag an expanding ring along with it.
    lure_age: f32,
    bow_age: f32,
    lure_phase: f32,
    bow_phase: f32,
    cast_phase: f32,
    // Crew and fishing run forward even when drift is stopped or reversed.
    dance: f32,
    accent: f32,
    fishing: f32,
    release_phase: f32,
}

impl MirrorTideScene {
    pub fn new() -> Self {
        MirrorTideScene {
            base: PerfShader::new(
                "mirror_tide",
                include_str!("../../../Music_Visualizer_CK/data/shaders/mirror_tide.glsl"),
                "Bass lifts the swell, beats ripple across the water, highs light the foam.",
                vec![
                    ("pan", Param::new("Sun X", -0.52, 0.52, 0.12)),
                    ("lift", Param::new("Sun height", 0.04, 0.35, 0.19)),
                    ("swell", Param::new("Swell", 0.15, 2.0, 0.85)),
                    ("speed", Param::new("Speed", 0.0, 2.5, 1.0)),
                    ("lens", Param::new("Zoom", 0.7, 2.2, 1.0)),
                ],
                ["Lure ripple", "Eclipse", "Aurora"],
            ),
            lure_age: 0.0,
            bow_age: 0.84,
            lure_phase: 0.0,
            bow_phase: 0.0,
            cast_phase: 0.0,
            dance: 0.0,
            accent: 0.0,
            fishing: 0.0,
            release_phase: 0.0,
        }
    }
}

impl Scene for MirrorTideScene {
    fn name(&self) -> &'static str {
        "MirrorTideScene"
    }

    crate::perf_shader_common!();

    fn on_enter(&mut self) {
        self.base.on_enter();
        self.dance = 0.0;
        self.accent = 0.0;
        self.fishing = 0.0;
        let phase = self.base.phase;
        self.lure_phase = phase;
        self.bow_phase = phase;
        self.release_phase = phase;
        self.lure_age = 0.0;
        self.bow_age = 0.84;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let dt = self.base.begin(f);
        let phase = self.base.phase;
        let c = &self.base.canvas;
        // Ease the beat envelope instead of snapping the joints on each onset.
        self.accent = lerp(self.accent, c.beat, 1.0 - (-8.0 * dt).exp());
        self.dance += dt * (2.55 + 1.4 * self.accent + 0.65 * c.smooth_mid);
        let before = self.fishing;
        self.fishing = (self.fishing + dt) % 12.0;
        if before < 7.0 && self.fishing >= 7.0 {
            self.release_phase = phase;
        }
        self.lure_age += dt;
        self.bow_age += dt;
        if self.lure_age >= 3.0 {
            self.lure_age -= 3.0;
            self.lure_phase = phase;
        }
        if self.bow_age >= 3.0 {
            self.bow_age -= 3.0;
            self.bow_phase = phase;
        }
        if self.base.pulse_age <= dt {
            self.cast_phase = phase;
        }
        let p = &mut self.base.program;
        p.set(
            "u_crew",
            &[self.dance, self.accent, self.fishing, self.release_phase],
        );
        p.set(
            "u_emission",
            &[self.lure_phase, self.bow_phase, self.cast_phase],
        );
        p.set("u_age", &[self.lure_age, self.bow_age]);
        self.base.finish(pg, f);
    }
}
