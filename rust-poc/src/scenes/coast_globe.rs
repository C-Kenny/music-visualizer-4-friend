//! CoastGlobeScene.pde + CoastAtlas.pde: a slowly spinning planet with only
//! two coasts (New Zealand and Canada's Pacific coast), drawn by
//! data/shaders/globe_coasts.glsl from a distance-to-shore picture. Each
//! coast is a data file in data/coasts/ (outline, colours, kelp, jellyfish
//! and plankton amounts); both ship a baked country map, which is what the
//! atlas uses.
//!
//! Music: bass the swell rings, caustic glow, haze and a little spin; mid
//! how fast the swell travels; high the plankton sparkle; beats swell the
//! jellyfish and brighten the surf line.
//! Controls: A / f face the next coast, B / r spin freely again.

use super::shader_canvas::ShaderCanvas;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Image, Painter, Rgba, put_argb};
use crate::input::Pad;
use crate::shader::Shader;

/// One coast's square map, in pixels, and how many the shader has slots for.
const MAP: u32 = 1024;
const SLOTS: usize = 2;
const BASE_SPIN_PER_SECOND: f32 = 0.16;
const BASS_SPIN_BOOST: f32 = 0.12;
const FOCUS_EASE_PER_FRAME: f32 = 0.04;
const MAX_FRAME_SECONDS: f32 = 0.1;

const COASTS: [(&str, &[u8]); 2] = [
    (
        include_str!("../../../Music_Visualizer_CK/data/coasts/canada_pacific.json"),
        include_bytes!("../../../Music_Visualizer_CK/data/coasts/canada_pacific.png"),
    ),
    (
        include_str!("../../../Music_Visualizer_CK/data/coasts/new_zealand.json"),
        include_bytes!("../../../Music_Visualizer_CK/data/coasts/new_zealand.png"),
    ),
];

#[derive(Clone)]
struct Coast {
    /// for the dive into the reef (not ported yet)
    #[allow(dead_code)]
    globe_lat: f32,
    globe_lon: f32,
    patch_radians: f32,
    centre: [f32; 3],
    east: [f32; 3],
    north: [f32; 3],
    colours: [[f32; 3]; 7],
    life: [f32; 3],
}

const COLOUR_KEYS: [(&str, [f32; 3]); 7] = [
    ("shallow", [0.2, 0.7, 0.7]),
    ("mid", [0.05, 0.4, 0.6]),
    ("deep", [0.01, 0.1, 0.25]),
    ("land", [0.2, 0.4, 0.2]),
    ("peak", [0.9, 0.9, 0.95]),
    ("kelp", [0.5, 0.4, 0.1]),
    ("glow", [0.5, 0.9, 1.0]),
];
const COLOUR_UNIFORMS: [&str; 7] = [
    "u_cShallow",
    "u_cMid",
    "u_cDeep",
    "u_cLand",
    "u_cPeak",
    "u_cKelp",
    "u_cGlow",
];

impl Coast {
    fn read(json: &str) -> anyhow::Result<Coast> {
        let j: serde_json::Value = serde_json::from_str(json)?;
        let num = |v: &serde_json::Value, d: f32| v.as_f64().map(|x| x as f32).unwrap_or(d);
        let g = &j["globe"];
        let (lat_d, lon_d) = (num(&g["lat"], 0.0), num(&g["lon"], 0.0));
        let mut colours = [[0.0; 3]; 7];
        for (i, (k, d)) in COLOUR_KEYS.iter().enumerate() {
            colours[i] = match j["palette"][k].as_array() {
                Some(a) if a.len() >= 3 => [num(&a[0], 0.0), num(&a[1], 0.0), num(&a[2], 0.0)],
                _ => *d,
            };
        }
        let l = &j["life"];
        let (lat, lon) = (lat_d.to_radians(), lon_d.to_radians());
        Ok(Coast {
            globe_lat: lat_d,
            globe_lon: lon_d,
            patch_radians: num(&g["patchRadians"], 0.8),
            centre: [lat.cos() * lon.sin(), lat.sin(), lat.cos() * lon.cos()],
            east: [lon.cos(), 0.0, -lon.sin()],
            north: [-lat.sin() * lon.sin(), lat.cos(), -lat.sin() * lon.cos()],
            colours,
            life: [
                num(&l["kelp"], 0.6),
                num(&l["jellyfish"], 0.4),
                num(&l["plankton"], 0.5),
            ],
        })
    }
}

pub struct CoastGlobeScene {
    shader: Shader,
    canvas: ShaderCanvas,
    coasts: Vec<Coast>,
    atlas: Option<Image>,
    spin: f32,
    focused: i32,
    params: [Param; 4],
}

impl CoastGlobeScene {
    pub fn new() -> Self {
        CoastGlobeScene {
            shader: Shader::new(
                "globe_coasts.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/globe_coasts.glsl"),
            ),
            canvas: ShaderCanvas::new(),
            coasts: Vec::new(),
            atlas: None,
            spin: 0.0,
            focused: -1,
            params: [
                Param::new("Spin Speed", 0.0, 3.0, 1.0),
                Param::new("Tilt (degrees)", -30.0, 60.0, 0.0),
                Param::new("Camera Distance", 2.0, 6.0, 3.2),
                Param::new("Jellyfish and Plankton", 0.0, 2.0, 1.0),
            ],
        }
    }

    /// Read the coasts and lay their maps side by side, once. A broken
    /// file is skipped: with no coasts the globe is plain ocean.
    fn build_atlas(&mut self) {
        let mut img = Image::new(MAP * SLOTS as u32, MAP);
        for i in 0..(img.width * img.height) as usize {
            put_argb(&mut img.data, i, 0xFFFF_FFFF); // far out at sea
        }
        for (json, png) in COASTS {
            if self.coasts.len() >= SLOTS {
                break;
            }
            let coast = match Coast::read(json) {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("[CoastAtlas] skipped a coast: {e}");
                    continue;
                }
            };
            let slot = self.coasts.len() as u32;
            match decode_png(png) {
                Ok((w, h, px)) if w == MAP && h == MAP => {
                    for y in 0..MAP {
                        for x in 0..MAP {
                            let i = (y * MAP * SLOTS as u32 + slot * MAP + x) as usize;
                            put_argb(&mut img.data, i, px[(y * MAP + x) as usize]);
                        }
                    }
                }
                _ => eprintln!("[CoastAtlas] a country map didn't load; that coast is plain sea"),
            }
            self.coasts.push(coast);
        }
        img.touch();
        if let Some(c) = self.coasts.first() {
            self.spin = -c.globe_lon.to_radians();
        }
        self.atlas = Some(img);
    }

    fn facing_coast(&self) -> i32 {
        let mut best = -1;
        let mut best_facing = -2.0;
        for (i, c) in self.coasts.iter().enumerate() {
            let facing = (c.globe_lon.to_radians() + self.spin).cos();
            if facing > best_facing {
                best_facing = facing;
                best = i as i32;
            }
        }
        best
    }

    fn focus_next(&mut self) {
        if self.coasts.is_empty() {
            return;
        }
        // From free spin, focus the coast already facing us; else step on.
        self.focused = if self.focused < 0 {
            self.facing_coast()
        } else {
            (self.focused + 1) % self.coasts.len() as i32
        };
    }
}

impl Scene for CoastGlobeScene {
    fn name(&self) -> &'static str {
        "CoastGlobeScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        if self.atlas.is_none() {
            self.build_atlas();
        }
        // keep the islands' detail at display resolution
        self.canvas.pinned = Some(0);
        self.canvas.restart_clock();
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        if self.atlas.is_none() {
            self.on_enter();
        }
        let dt = f.clock.frame_seconds.min(MAX_FRAME_SECONDS);
        let focus = (self.focused >= 0)
            .then(|| self.coasts.get(self.focused as usize))
            .flatten()
            .map(|c| c.globe_lon);
        match focus {
            Some(lon) => {
                // a coast faces the camera when spin = -its longitude; the short way round
                let target = -lon.to_radians();
                let shortest = (target - self.spin).sin().atan2((target - self.spin).cos());
                self.spin += shortest * f.clock.ease(FOCUS_EASE_PER_FRAME);
            }
            None => {
                let dwell = 0.34 + 1.7 * self.spin.sin().powi(2);
                self.spin += dwell
                    * dt
                    * self.params[0].value
                    * (BASE_SPIN_PER_SECOND + BASS_SPIN_BOOST * self.canvas.smooth_bass);
            }
        }
        let tilt = self.params[1].value.to_radians();
        let sh = &mut self.shader;
        sh.set1("u_dive", 0.0);
        sh.set("u_spin", &[self.spin.cos(), self.spin.sin()]);
        sh.set("u_tilt", &[tilt.cos(), tilt.sin()]);
        sh.set1("u_camDist", self.params[2].value);
        if let Some(img) = self.atlas.as_mut() {
            let t = pg.image_ref(img);
            sh.set_texture("u_atlas", t);
        }
        for slot in 0..SLOTS {
            let c = self.coasts.get(slot);
            let look = c.or(self.coasts.first()).cloned();
            let Some(look) = look else { continue };
            sh.set(&format!("u_centre{slot}"), &look.centre);
            sh.set(&format!("u_east{slot}"), &look.east);
            sh.set(&format!("u_north{slot}"), &look.north);
            // zero means this slot is unused
            let size = if c.is_some() {
                look.patch_radians.sin()
            } else {
                0.0
            };
            sh.set1(&format!("u_mapSize{slot}"), size);
            for (i, name) in COLOUR_UNIFORMS.iter().enumerate() {
                sh.set(&format!("{name}{slot}"), &look.colours[i]);
            }
            sh.set(&format!("u_life{slot}"), &look.life);
        }
        pg.background(Rgba::gray(0.0));
        let knobs = [("life", self.params[3].value)];
        self.canvas.draw(pg, f, &mut self.shader, &knobs);
    }

    fn apply_controller(&mut self, c: &Pad, _w: f32, _h: f32) {
        if c.a.pressed {
            self.focus_next();
        }
        if c.b.pressed {
            self.focused = -1;
        }
        // Y dives into the facing coast's reef in Java; the reef scenes
        // aren't ported yet.
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'f' | 'F' => self.focus_next(),
            'r' | 'R' => self.focused = -1,
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Coast Globe ===".into(),
            format!(
                "// drawn at {}% size, one pass per pixel",
                (self.canvas.current_scale() * 100.0) as i32
            ),
            "hit   = ray-sphere: t = -b - sqrt(b*b - c)".into(),
            "map   = (g.east, g.north) / sin(patchRadius)".into(),
            "sdf   = distance to shore: sea +, land -, shore 0".into(),
            "swell = sin(38 sdf - time)   kelp = band(sdf)".into(),
            "bass: swell, haze   mid: swell speed   high: sparkle".into(),
            "data/coasts/*.json - edit a coast, no code".into(),
        ]
    }
}
