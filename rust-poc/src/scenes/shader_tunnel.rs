//! ShaderTunnelScene.pde: a neon tunnel drawn entirely by
//! data/shaders/tunnel.glsl. The scene only adds up how far we've flown
//! (speed follows the bass, and a shader has no memory between frames)
//! and holds the knobs; ShaderCanvas does the rest.

use super::shader_canvas::ShaderCanvas;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::shader::Shader;

const BASE_SPEED: f32 = 0.35;
const BASS_SPEED_BOOST: f32 = 0.9;
const MAX_FRAME_SECONDS: f32 = 0.1;

pub struct ShaderTunnelScene {
    shader: Shader,
    canvas: ShaderCanvas,
    travel: f32,
    speed: Param,
    twist: Param,
    spokes: Param,
    wall: Param,
}

impl ShaderTunnelScene {
    pub fn new() -> Self {
        ShaderTunnelScene {
            shader: Shader::new(
                "tunnel.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/tunnel.glsl"),
            ),
            canvas: ShaderCanvas::new(),
            travel: 0.0,
            speed: Param::new("Flight Speed", 0.2, 3.0, 1.0),
            twist: Param::new("Spiral Twist", -3.0, 3.0, 1.0),
            spokes: Param::new("Spokes", 3.0, 24.0, 12.0),
            wall: Param::new("Wall: Grid / Braid / Scales", 0.0, 2.0, 0.0),
        }
    }
}

impl Scene for ShaderTunnelScene {
    fn name(&self) -> &'static str {
        "ShaderTunnelScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        vec![
            &mut self.speed,
            &mut self.twist,
            &mut self.spokes,
            &mut self.wall,
        ]
    }

    fn on_enter(&mut self) {
        self.canvas.restart_clock();
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let dt = f.clock.frame_seconds.min(MAX_FRAME_SECONDS);
        self.travel +=
            dt * self.speed.value * (BASE_SPEED + BASS_SPEED_BOOST * self.canvas.smooth_bass);
        self.shader.set1("u_travel", self.travel);
        pg.background(Rgba::gray(0.0));
        let knobs = [
            ("twist", self.twist.value),
            ("spokes", self.spokes.value),
            ("wall", self.wall.value),
        ];
        self.canvas.draw(pg, f, &mut self.shader, &knobs);
    }

    // Java drives these knobs only through getParams() (the web sliders and
    // the autopilot), not the sticks.
    fn handle_key(&mut self, k: char, _w: f32) {
        if k == 'c' || k == 'C' {
            self.wall.value = ((self.wall.value.round() as i32 + 1) % 3) as f32;
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Shader Tunnel ===  C: cycle wall".into(),
            format!(
                "// one pass per pixel, drawn at {}% size",
                (self.canvas.current_scale() * 100.0) as i32
            ),
            "depth  = 1.0 / (radius + 0.05);".into(),
            "rings  = stripe(depth * 0.35 + travel, width);".into(),
            "spokes = stripe(angle / TAU * n + depth * twist, 0.05);".into(),
            "bass: thicker rings + flies faster   mid: colour".into(),
            "data/shaders/tunnel.glsl - read the comments".into(),
        ]
    }
}
