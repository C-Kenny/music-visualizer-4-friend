//! IScene.pde and SceneRegistry.pde: every scene behind one trait, and the
//! order LB/RB, `<` `>` and the number keys step through.

pub mod afterglow;
pub mod astra;
pub mod claude_loom;
pub mod coast_globe;
pub mod cosmic_lattice;
pub mod fable_murmuration;
pub mod fractal;
pub mod ghost_band;
pub mod ghost_band_groove;
pub mod glass_choir;
pub mod gravity_strings;
pub mod halo_emblem;
pub mod hyperspace_bloom;
pub mod lissajous_knot;
pub mod meridian;
pub mod merkaba_star;
pub mod mirror_tide;
pub mod museum;
pub mod neural_weave;
pub mod octave_earth;
pub mod original;
pub mod paralyzed;
pub mod pentagonal_vortex;
pub mod perf_shader;
pub mod prism_codex;
pub mod psychedelic_eye;
pub mod raster;
pub mod recursive_mandala;
pub mod rose_curve;
pub mod sacred_fractals;
pub mod sacred_geometry;
pub mod seedlight;
pub mod shader_canvas;
pub mod shader_scene;
pub mod shader_tunnel;
pub mod skybox;
pub mod strange_attractor;
pub mod they_dont_know;
pub mod torus_knot;
pub mod util;
pub mod void_bloom;
pub mod worm;

use crate::analysis::Analysis;
use crate::clock::FrameClock;
use crate::gfx::Painter;
use crate::input::Pad;
use crate::rng::Rng;

/// Everything a scene reads from the frame loop.
pub struct Frame<'a> {
    pub audio: &'a Analysis,
    pub clock: &'a FrameClock,
    pub millis: u64,
    /// uiScale(): max(1, min(width, height) / 1080)
    pub ui_scale: f32,
    /// (position, length) in ms when a song file plays.
    pub position: Option<(f64, f64)>,
    pub show_hud: bool,
    pub song_name: &'a str,
    pub song_path: &'a str,
    pub logical_frame_count: i32,
    pub using_controller: bool,
    /// a headless run at a fixed frame rate (Java's frameClock.isFixed())
    pub headless: bool,
    /// the idle autopilot's last stick or key activity, None while it is off
    pub autopilot_last_activity: Option<i32>,
}

impl Frame<'_> {
    /// beatOnce(): true on the first drawn frame of a beat's tick.
    pub fn beat_once(&self) -> bool {
        self.audio.is_beat && self.clock.new_tick()
    }
}

/// IScene. Only `draw` is required; the rest default to "not used".
pub trait Scene {
    /// The Java class name: what `--scene` and the registry go by.
    fn name(&self) -> &'static str;
    fn draw(&mut self, pg: &mut Painter, f: &Frame);
    /// Once per 60 Hz tick while a controller is connected. Sticks are
    /// mapped to 0..width / 0..height, as in Controller.pde.
    fn apply_controller(&mut self, _c: &Pad, _width: f32, _height: f32) {}
    fn handle_key(&mut self, _k: char, _width: f32) {}
    /// Typing mode (Prism Codex): sees every key, Enter ('\n'), Backspace
    /// ('\u{8}'), Tab ('\t') and Esc ('\u{1b}') included, before anything
    /// else does. True swallows the key.
    fn compose_key(&mut self, _k: char) -> bool {
        false
    }
    /// True keeps the key from the global shortcuts.
    fn claims_key(&self, _k: char) -> bool {
        false
    }
    fn code_lines(&self) -> Vec<String> {
        Vec::new()
    }
    fn mouse_clicked(&mut self) {}
    fn on_enter(&mut self) {}
    /// getParams(): the knobs sticks, keys and the idle autopilot drive.
    fn knobs(&mut self) -> Vec<&mut util::Param> {
        Vec::new()
    }
    fn on_exit(&mut self) {}
    fn in_rotation(&self) -> bool {
        true
    }
    /// Numbers the headless run prints and tests check.
    fn stats(&self) -> Vec<(&'static str, f64)> {
        Vec::new()
    }
}

/// The rotation of the Java app: CURATED_SCENE_ORDER, then the newer
/// scenes in registry order. Scenes not ported yet are skipped, so the
/// number keys pick the n-th ported scene.
pub const ROTATION: &[&str] = &[
    "OriginalScene",
    "MazePuzzleScene",
    "LissajousKnotScene",
    "TableTennis3DScene",
    "SimCubeScene",
    "PrismCodexScene",
    "GravityStringsScene",
    "NeuralWeaveScene",
    "FractalScene",
    "ShaderScene",
    "WormScene",
    "RecursiveMandalaScene",
    "VoidBloomScene",
    "SacredGeometryScene",
    "TorusKnotScene",
    "RoseCurveScene",
    "PsychedelicEyeScene",
    "CosmicLatticeScene",
    "MerkabaStarScene",
    "PentagonalVortexScene",
    "StrangeAttractorScene",
    "HyperspaceBloomScene",
    "FableMurmurationScene",
    "ParalyzedScene",
    "SacredFractalsScene",
    "KartRaceScene",
    "ShaderTunnelScene",
    "CoastGlobeScene",
    "NZReefScene",
    "CanadaReefScene",
    "TheyDontKnowScene",
    // registerNewScenes()
    "AfterglowScene",
    "AstraScene",
    "ClaudeLoomScene",
    "GhostBandScene",
    "GlassChoirScene",
    "HaloEmblemScene",
    "MeridianScene",
    "MilkDropScene",
    "MirrorTideScene",
    "MuseumScene",
    "OctaveEarthScene",
    "PresetLabScene",
    "SeedlightScene",
];

/// All ported scenes: the rotation first, in order, then the rest.
pub fn registry(rng: &mut Rng, width: f32, height: f32) -> Vec<Box<dyn Scene>> {
    let mut all: Vec<Box<dyn Scene>> = vec![
        Box::new(original::OriginalScene::new(
            Rng::new(rng.next_u64()),
            width,
            height,
        )),
        Box::new(fractal::FractalScene::new()),
        Box::new(neural_weave::NeuralWeaveScene::new(Rng::new(
            rng.next_u64(),
        ))),
        Box::new(sacred_geometry::SacredGeometryScene::new()),
        Box::new(rose_curve::RoseCurveScene::new()),
        Box::new(torus_knot::TorusKnotScene::new()),
        Box::new(lissajous_knot::LissajousKnotScene::new(rng)),
        Box::new(merkaba_star::MerkabaStarScene::new()),
        Box::new(strange_attractor::StrangeAttractorScene::new(rng)),
        Box::new(gravity_strings::GravityStringsScene::new(rng)),
        Box::new(hyperspace_bloom::HyperspaceBloomScene::new(rng)),
        Box::new(fable_murmuration::FableMurmurationScene::new(rng)),
        Box::new(shader_tunnel::ShaderTunnelScene::new()),
        Box::new(psychedelic_eye::PsychedelicEyeScene::new()),
        Box::new(shader_scene::ShaderScene::new()),
        Box::new(pentagonal_vortex::PentagonalVortexScene::new()),
        Box::new(recursive_mandala::RecursiveMandalaScene::new(rng)),
        Box::new(prism_codex::PrismCodexScene::new(rng)),
        Box::new(glass_choir::GlassChoirScene::new()),
        Box::new(mirror_tide::MirrorTideScene::new()),
        Box::new(afterglow::AfterglowScene::new()),
        Box::new(seedlight::SeedlightScene::new()),
        Box::new(octave_earth::OctaveEarthScene::new()),
        Box::new(museum::MuseumScene::new()),
        Box::new(astra::AstraScene::new()),
        Box::new(meridian::MeridianScene::new()),
        Box::new(coast_globe::CoastGlobeScene::new()),
        Box::new(they_dont_know::TheyDontKnowScene::new(rng)),
        Box::new(halo_emblem::HaloEmblemScene::new(Rng::new(rng.next_u64()))),
        Box::new(claude_loom::ClaudeLoomScene::new(rng)),
        Box::new(ghost_band::GhostBandScene::new()),
        Box::new(cosmic_lattice::CosmicLatticeScene::new()),
        Box::new(paralyzed::ParalyzedScene::new(Rng::new(rng.next_u64()))),
        Box::new(sacred_fractals::SacredFractalsScene::new(Rng::new(
            rng.next_u64(),
        ))),
        Box::new(void_bloom::VoidBloomScene::new(Rng::new(rng.next_u64()))),
        Box::new(worm::WormScene::new(Rng::new(rng.next_u64()))),
    ];
    all.sort_by_key(|s| {
        ROTATION
            .iter()
            .position(|n| *n == s.name())
            .unwrap_or(usize::MAX)
    });
    all
}
