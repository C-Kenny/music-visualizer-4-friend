//! TheyDontKnowScene.pde + TDKRig.pde: the party diorama from Blender
//! meshes. A lonely guest in a party hat stands apart from the crowd with a
//! red cup; nine dancers bounce on the bass, string lights and a disco ball
//! glow, and a thought bubble carries his dry one-line observations.
//! The meshes (data/theydontknow/meshes) carry baked light as vertex
//! colours ("v x y z r g b"), drawn through the sketch's party shaders.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Mesh, Painter, Rgba};
use crate::input::Pad;
use crate::shader::Shader;

macro_rules! tdk {
    ($f:literal) => {
        include_str!(concat!(
            "../../../Music_Visualizer_CK/data/theydontknow/",
            $f
        ))
    };
}

const WORLD_PARTS: [(&str, &str); 7] = [
    ("floor", tdk!("meshes/floor.obj")),
    ("room", tdk!("meshes/room.obj")),
    ("lights", tdk!("meshes/lights.obj")),
    ("speaker", tdk!("meshes/speaker.obj")),
    ("speaker_led", tdk!("meshes/speaker_led.obj")),
    ("plant", tdk!("meshes/plant.obj")),
    ("table", tdk!("meshes/table.obj")),
];
const VARIANTS: [&str; 3] = ["a", "b", "c"];
const DANCERS: [(&str, &str); 3] = [
    (
        tdk!("meshes/dancer_a_body.obj"),
        tdk!("meshes/dancer_a_arm.obj"),
    ),
    (
        tdk!("meshes/dancer_b_body.obj"),
        tdk!("meshes/dancer_b_arm.obj"),
    ),
    (
        tdk!("meshes/dancer_c_body.obj"),
        tdk!("meshes/dancer_c_arm.obj"),
    ),
];

// Fresh, short, character-driven lines. The joke stays "they don't know ...".
const QUOTES: [&str; 14] = [
    "they don't know I came for the cheese",
    "they don't know I'm leaving at nine",
    "they don't know the dip is my masterpiece",
    "they don't know I rehearsed this nod",
    "they don't know I'm the designated driver",
    "they don't know the plant is my plus one",
    "they don't know I only came for the dog",
    "they don't know I have already peaked",
    "they don't know the playlist is on shuffle",
    "they don't know I'm standing in the good spot",
    "they don't know I taught them that move",
    "they don't know I can hear the fridge hum",
    "they don't know I already said goodbye",
    "they don't know this hat was a compromise",
];

const EYE: [f32; 3] = [0.55, 2.10, 6.90];
const AIM: [f32; 3] = [0.25, 1.35, -0.80];
const FIELD_OF_VIEW: f32 = PI / 4.4;
const NEAR_CLIP: f32 = 0.05;
const FAR_CLIP: f32 = 60.0;
const BOUNCE_SECONDS: f32 = 0.85;
const ARM_SECONDS: f32 = 1.7;
const SHIMMY_SECONDS: f32 = 3.1;
const BOUNCE_HEIGHT: f32 = 0.17;
const ARM_SWING: f32 = 0.30;
const BODY_LEAN: f32 = 0.05;
const LONELY_SWAY_SECONDS: f32 = 6.5;
const LONELY_SIP_SECONDS: f32 = 11.0;
const DISCO_SPIN_SECONDS: f32 = 14.0;
const FLASH_FADE_PER_SECOND: f32 = 4.2;
const QUOTE_APPEAR_SECONDS: f32 = 0.45;

/// TDKMeshBuilder.appendObj(): vertex-coloured OBJ triangles, each corner
/// tagged with the part's kind and seed (the "party" attribute).
fn append_obj(mesh: &mut Mesh, src: &str, kind: f32, seed: f32) {
    let (mut pts, mut cols, mut nrm): (Vec<[f32; 3]>, Vec<[f32; 3]>, Vec<[f32; 3]>) =
        (Vec::new(), Vec::new(), Vec::new());
    let num = |s: &str| s.parse::<f32>().unwrap_or(0.0);
    let index = |s: &str, n: usize| -> Option<usize> {
        let k: i64 = s.parse().ok()?;
        let i = if k < 0 { n as i64 + k } else { k - 1 };
        (0..n as i64).contains(&i).then_some(i as usize)
    };
    for row in src.lines() {
        let f: Vec<&str> = row.split_whitespace().collect();
        if row.starts_with("v ") && f.len() >= 4 {
            pts.push([num(f[1]), num(f[2]), num(f[3])]);
            cols.push(if f.len() >= 7 {
                [num(f[4]), num(f[5]), num(f[6])]
            } else {
                [0.5; 3]
            });
        } else if row.starts_with("vn ") && f.len() >= 4 {
            nrm.push([num(f[1]), num(f[2]), num(f[3])]);
        } else if row.starts_with("f ") {
            let corners: Vec<(Option<usize>, Option<usize>)> = f[1..]
                .iter()
                .map(|c| {
                    let p: Vec<&str> = c.split('/').collect();
                    let v = index(p[0], pts.len());
                    let n = p
                        .get(2)
                        .filter(|s| !s.is_empty())
                        .and_then(|s| index(s, nrm.len()));
                    (v, n)
                })
                .collect();
            for i in 1..corners.len().saturating_sub(1) {
                let tri = [corners[0], corners[i], corners[i + 1]];
                if tri.iter().any(|(v, _)| v.is_none()) {
                    continue;
                }
                let smooth = tri.iter().all(|(_, n)| n.is_some());
                let p: Vec<[f32; 3]> = tri.iter().map(|(v, _)| pts[v.unwrap()]).collect();
                let flat = {
                    let (u, w) = (
                        [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]],
                        [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]],
                    );
                    let n = [
                        u[1] * w[2] - u[2] * w[1],
                        u[2] * w[0] - u[0] * w[2],
                        u[0] * w[1] - u[1] * w[0],
                    ];
                    let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-9);
                    [n[0] / l, n[1] / l, n[2] / l]
                };
                let first_colour = cols[tri[0].0.unwrap()];
                for (k, (v, n)) in tri.iter().enumerate() {
                    let (nn, c) = if smooth {
                        (nrm[n.unwrap()], cols[v.unwrap()])
                    } else {
                        (flat, first_colour)
                    };
                    mesh.push(&[
                        p[k][0], p[k][1], p[k][2], 1.0, nn[0], nn[1], nn[2], c[0], c[1], c[2], 1.0,
                        kind, seed,
                    ]);
                }
            }
        }
    }
}

fn new_mesh() -> Mesh {
    Mesh::new(&[("position", 4), ("normal", 3), ("color", 4), ("party", 2)])
}

#[derive(Clone)]
struct Figure {
    variant: usize,
    x: f32,
    z: f32,
    yaw: f32,
    scale: f32,
    phase: f32,
}

struct Diorama {
    world: Mesh,
    lonely_body: Mesh,
    lonely_arm: Mesh,
    dancer_body: Vec<Mesh>,
    dancer_arm: Vec<Mesh>,
    ball: Mesh,
}

pub struct TheyDontKnowScene {
    shader: Shader,
    diorama: Option<Diorama>,
    lonely: Figure,
    crowd: Vec<Figure>,
    lonely_shoulder: [f32; 3],
    shoulders: [[f32; 3]; 3],
    ball: [f32; 3],
    drawn_triangles: i64,
    params: [Param; 4],
    time: f32,
    bass: f32,
    mid: f32,
    high: f32,
    warmth: f32,
    beat_flash: f32,
    quote_timer: f32,
    quote_index: usize,
    neon: [f32; 3],
    selected: usize,
    rng: crate::rng::Rng,
}

impl TheyDontKnowScene {
    pub fn new(rng: &mut crate::rng::Rng) -> Self {
        let fig = |v: usize, x, z, yaw, scale, phase| Figure {
            variant: v,
            x,
            z,
            yaw,
            scale,
            phase,
        };
        let mut s = TheyDontKnowScene {
            shader: Shader::with_vertex(
                "theydontknow/party",
                tdk!("shaders/party.frag"),
                tdk!("shaders/party.vert"),
            ),
            diorama: None,
            lonely: fig(0, -1.85, 0.75, 0.28, 1.0, 0.7),
            crowd: vec![
                fig(0, 0.35, -2.75, -0.22, 1.00, 0.00),
                fig(1, 1.25, -2.95, 0.14, 0.97, 0.37),
                fig(2, 2.15, -2.45, -0.30, 1.03, 0.71),
                fig(0, 3.00, -1.95, 0.36, 0.98, 0.18),
                fig(2, -0.35, -1.75, 0.20, 0.96, 0.55),
                fig(1, 0.75, -1.50, -0.12, 1.02, 0.83),
                fig(0, 1.75, -1.22, 0.24, 1.00, 0.29),
                fig(1, 2.62, -0.80, -0.20, 0.95, 0.64),
                fig(2, 0.05, -0.68, 0.30, 0.99, 0.92),
            ],
            lonely_shoulder: [0.235, 1.46, 0.0],
            shoulders: [[0.19, 1.37, 0.0], [0.18, 1.35, 0.0], [0.19, 1.37, 0.0]],
            ball: [0.95, 3.55, -1.35],
            drawn_triangles: 44346,
            params: [
                Param::new("Crowd Hype", 0.0, 2.5, 1.0),
                Param::new("Neon Glow", 0.0, 2.0, 0.8),
                Param::new("Room Haze", 0.0, 1.5, 0.65),
                Param::new("Thought Cycle (s)", 2.0, 10.0, 6.5),
            ],
            time: 0.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            warmth: 0.0,
            beat_flash: 0.0,
            quote_timer: 0.0,
            quote_index: 0,
            neon: [0.0; 3],
            selected: 0,
            rng: crate::rng::Rng::new(rng.next_u64()),
        };
        s.read_layout();
        s
    }

    /// The layout comes from the generator's manifest, so the scene and the
    /// Blender preview agree; the defaults above match tools/they_dont_know.py.
    fn read_layout(&mut self) {
        let Ok(m) = serde_json::from_str::<serde_json::Value>(tdk!("theydontknow.json")) else {
            return;
        };
        let v3 = |v: &serde_json::Value| -> Option<[f32; 3]> {
            let a = v.as_array()?;
            Some([
                a.first()?.as_f64()? as f32,
                a.get(1)?.as_f64()? as f32,
                a.get(2)?.as_f64()? as f32,
            ])
        };
        let p = &m["pivots"];
        if let Some(s) = v3(&p["lonely_shoulder"]) {
            self.lonely_shoulder = s;
        }
        for (i, v) in VARIANTS.iter().enumerate() {
            if let Some(s) = v3(&p["dancer_shoulder"][v]) {
                self.shoulders[i] = s;
            }
        }
        if let Some(s) = v3(&p["disco_ball"]) {
            self.ball = s;
        }
        let figure = |e: &serde_json::Value, default: usize| -> Figure {
            let f = |k: &str, d: f32| e[k].as_f64().map(|x| x as f32).unwrap_or(d);
            let variant = e["variant"]
                .as_str()
                .and_then(|v| VARIANTS.iter().position(|x| *x == v))
                .unwrap_or(default);
            Figure {
                variant,
                x: e["pos"][0].as_f64().map(|x| x as f32).unwrap_or(-1.85),
                z: e["pos"][1].as_f64().map(|x| x as f32).unwrap_or(0.75),
                yaw: f("yaw", 0.0),
                scale: f("scale", 1.0),
                phase: f("phase", 0.0),
            }
        };
        if m["figures"]["lonely"].is_object() {
            self.lonely = figure(&m["figures"]["lonely"], 0);
        }
        if let Some(c) = m["figures"]["crowd"].as_array() {
            self.crowd = c.iter().map(|e| figure(e, 0)).collect();
        }
        if let Some(t) = m["drawn_triangles"].as_i64() {
            self.drawn_triangles = t;
        }
    }

    fn kind_of(name: &str) -> f32 {
        let m: Option<serde_json::Value> = serde_json::from_str(tdk!("theydontknow.json")).ok();
        if let Some(k) = m.as_ref().and_then(|m| m["files"][name]["kind"].as_f64()) {
            return k as f32;
        }
        match name {
            "floor" => 2.0,
            "disco_ball" => 4.0,
            "lights" | "speaker_led" => 1.0,
            _ => 0.0,
        }
    }

    fn build(&mut self) {
        let mut world = new_mesh();
        for (i, (name, src)) in WORLD_PARTS.iter().enumerate() {
            append_obj(&mut world, src, Self::kind_of(name), i as f32 * 0.31);
        }
        let part = |name: &str, src: &str, seed: f32| {
            let mut m = new_mesh();
            append_obj(&mut m, src, Self::kind_of(name), seed);
            m
        };
        let names = ["dancer_a", "dancer_b", "dancer_c"];
        self.diorama = Some(Diorama {
            world,
            lonely_body: part("lonely_body", tdk!("meshes/lonely_body.obj"), 0.11),
            lonely_arm: part("lonely_arm", tdk!("meshes/lonely_arm.obj"), 0.53),
            dancer_body: (0..3)
                .map(|i| {
                    part(
                        &format!("{}_body", names[i]),
                        DANCERS[i].0,
                        0.7 + i as f32 * 0.19,
                    )
                })
                .collect(),
            dancer_arm: (0..3)
                .map(|i| {
                    part(
                        &format!("{}_arm", names[i]),
                        DANCERS[i].1,
                        1.3 + i as f32 * 0.19,
                    )
                })
                .collect(),
            ball: part("disco_ball", tdk!("meshes/disco_ball.obj"), 2.4),
        });
    }

    /// HSB, all 0..1, into the neon colour.
    fn hsv(&mut self, h: f32, s: f32, b: f32) {
        let h = h - h.floor();
        let sector = h * 6.0;
        let f = sector - sector.floor();
        let (p, q, t) = (b * (1.0 - s), b * (1.0 - s * f), b * (1.0 - s * (1.0 - f)));
        let w = sector.floor() as i32 % 6;
        self.neon = match w {
            0 => [b, t, p],
            1 => [q, b, p],
            2 => [p, b, t],
            3 => [p, q, b],
            4 => [t, p, b],
            _ => [b, p, q],
        };
    }

    fn render(&mut self, pg: &mut Painter, f: &Frame) {
        let t = self.time;
        let sway = 0.16 * (TWO_PI * t / 29.0).sin();
        let eye_y = EYE[1] + 0.09 * (TWO_PI * t / 37.0).sin();
        let eye_z = EYE[2] + 0.22 * (TWO_PI * t / 43.0).sin();
        let (w, h) = (pg.width(), pg.height());
        pg.push_style();
        pg.push_matrix();
        pg.background(Rgba::rgb(6.0, 4.0, 18.0));
        pg.begin_3d();
        pg.no_stroke();
        // stage coordinates are Y up in metres; Processing is Y down, so flip once
        pg.perspective(FIELD_OF_VIEW, w / h, NEAR_CLIP, FAR_CLIP);
        pg.camera(
            EYE[0] + sway,
            -eye_y,
            eye_z,
            AIM[0],
            -AIM[1],
            AIM[2],
            0.0,
            1.0,
            0.0,
        );
        pg.scale3(1.0, -1.0, 1.0);
        let s = &mut self.shader;
        s.set1("uTime", t);
        s.set1("uPulse", self.beat_flash);
        s.set1("uWarmth", self.warmth);
        s.set1("uGlow", self.params[1].value);
        s.set1("uHaze", self.params[2].value);
        s.set("uNeon", &self.neon);
        let d = self.diorama.as_mut().unwrap();
        pg.shader_mesh(&mut self.shader, &mut d.world);

        // the lonely guest: barely moving, one slow sip of the red cup
        let lonely_sway = 0.012 * (TWO_PI * t / LONELY_SWAY_SECONDS).sin();
        let sip = (TWO_PI * (t - 3.0) / LONELY_SIP_SECONDS)
            .sin()
            .max(0.0)
            .powi(6);
        let l = &self.lonely;
        pg.push_matrix();
        pg.translate3(l.x + lonely_sway, 0.0, l.z);
        pg.rotate_y(l.yaw);
        pg.scale3(l.scale, l.scale, l.scale);
        pg.shader_mesh(&mut self.shader, &mut d.lonely_body);
        pg.push_matrix();
        let ls = self.lonely_shoulder;
        pg.translate3(ls[0], ls[1], ls[2]);
        pg.rotate_x(-sip * 0.85);
        pg.shader_mesh(&mut self.shader, &mut d.lonely_arm);
        pg.pop_matrix();
        pg.pop_matrix();

        // the dancers: bounce on the bass, lean on the mid, arms swinging
        let energy = (self.bass * self.params[0].value).clamp(0.0, 1.5);
        for fig in &self.crowd {
            let slot = fig.variant.min(2);
            let phase = fig.phase * TWO_PI;
            let wave = (TWO_PI * t / BOUNCE_SECONDS + phase).sin().max(0.0);
            let bounce = BOUNCE_HEIGHT * energy * wave * wave;
            let lean = BODY_LEAN * self.mid * (TWO_PI * t / SHIMMY_SECONDS + phase).sin();
            let swing = ARM_SWING * (0.35 + energy) * (TWO_PI * t / ARM_SECONDS + phase).sin();
            pg.push_matrix();
            pg.translate3(fig.x, bounce, fig.z);
            pg.rotate_y(fig.yaw + 0.06 * (TWO_PI * t / SHIMMY_SECONDS + phase).sin());
            pg.rotate_z(lean);
            pg.scale3(fig.scale, fig.scale, fig.scale);
            pg.shader_mesh(&mut self.shader, &mut d.dancer_body[slot]);
            let sh = self.shoulders[slot];
            for side in [1.0f32, -1.0] {
                pg.push_matrix();
                pg.translate3(side * sh[0], sh[1], sh[2]);
                if side < 0.0 {
                    pg.scale3(-1.0, 1.0, 1.0);
                }
                pg.rotate_z(if side > 0.0 { swing } else { -swing });
                pg.shader_mesh(&mut self.shader, &mut d.dancer_arm[slot]);
                pg.pop_matrix();
            }
            pg.pop_matrix();
        }
        pg.push_matrix();
        pg.translate3(self.ball[0], self.ball[1], self.ball[2]);
        pg.rotate_y(TWO_PI * t / DISCO_SPIN_SECONDS);
        pg.shader_mesh(&mut self.shader, &mut d.ball);
        pg.pop_matrix();
        pg.end_3d();
        pg.pop_matrix();
        pg.pop_style();
        self.thought_bubble(pg, f, QUOTES[self.quote_index]);
    }

    /// Plain 2D, so the text stays crisp and apart from the diorama.
    fn thought_bubble(&self, pg: &mut Painter, f: &Frame, text: &str) {
        let (w, h) = (pg.width(), pg.height());
        let size = (24.0 * f.ui_scale).min(w * 0.016);
        let pad = size * 1.1;
        let bw = (pg.text_width(text, size) + pad * 2.0).min(w * 0.92);
        let bh = size * 1.2 + pad * 2.0;
        let (bx, by) = (w * 0.32, h * 0.14);
        let (tx, ty) = (w * 0.24, h * 0.40);
        let appear = (self.quote_timer / QUOTE_APPEAR_SECONDS).clamp(0.0, 1.0);
        pg.push_style();
        pg.stroke(Rgba::rgba(24.0, 20.0, 34.0, 230.0 * appear));
        pg.stroke_weight((2.2 * f.ui_scale).max(1.0));
        pg.fill(Rgba::rgba(255.0, 248.0, 233.0, 246.0 * appear));
        pg.ellipse(bx, by, bw, bh);
        for i in 1..=4 {
            let k = i as f32 / 5.0;
            let px = lerp(bx - bw * 0.18, tx, k);
            let py = lerp(by + bh * 0.42, ty, k);
            let dot = lerp(size * 0.95, size * 0.3, k);
            pg.ellipse(px, py, dot, dot);
        }
        pg.no_stroke();
        pg.text_v(
            text,
            bx,
            by - size * 0.05,
            size,
            1,
            2,
            Rgba::rgba(24.0, 20.0, 34.0, 255.0 * appear),
        );
        pg.pop_style();
    }
}

impl Scene for TheyDontKnowScene {
    fn name(&self) -> &'static str {
        "TheyDontKnowScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.time = 0.0;
        self.bass = 0.0;
        self.mid = 0.0;
        self.high = 0.0;
        self.warmth = 0.0;
        self.beat_flash = 0.0;
        self.quote_timer = 0.0;
        self.quote_index = self.rng.random(QUOTES.len() as f32) as usize % QUOTES.len();
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        if self.diorama.is_none() {
            self.build();
        }
        let (c, a) = (f.clock, f.audio);
        let dt = c.frame_seconds;
        self.time += dt;
        self.bass = lerp(self.bass, a.bass.clamp(0.0, 1.0), c.ease(0.25));
        self.mid = lerp(self.mid, a.mid.clamp(0.0, 1.0), c.ease(0.18));
        self.high = lerp(self.high, a.high.clamp(0.0, 1.0), c.ease(0.18));
        self.warmth = lerp(self.warmth, a.master.clamp(0.0, 1.0), c.ease(0.12));
        if f.beat_once() {
            self.beat_flash = 1.0;
        }
        self.beat_flash *= (-dt * FLASH_FADE_PER_SECOND).exp();
        // The hue drifts slowly; the music only lifts brightness, so the
        // palette never flickers between frames at a high refresh rate.
        let t = self.time;
        self.hsv(
            0.83 + 0.06 * (TWO_PI * t / 41.0).sin(),
            0.72,
            0.55 + 0.35 * self.high + 0.3 * self.beat_flash,
        );
        self.quote_timer += dt;
        if self.quote_timer > self.params[3].value {
            self.quote_timer = 0.0;
            self.quote_index = (self.quote_index + 1) % QUOTES.len();
        }
        self.render(pg, f);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let mut ps: Vec<&mut Param> = self.params.iter_mut().collect();
        route_sticks(c, w, h, &mut ps, true);
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let mut ps: Vec<&mut Param> = self.params.iter_mut().collect();
        let mut sel = self.selected;
        param_key(&mut ps, &mut sel, k);
        self.selected = sel;
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "They Dont Know   Blender diorama".into(),
            format!(
                "meshes {} triangles, {} draw calls",
                self.drawn_triangles,
                4 + self.crowd.len() * 3
            ),
            format!(
                "bass {}  mid {}  high {}",
                nf(self.bass, 2),
                nf(self.mid, 2),
                nf(self.high, 2)
            ),
            format!(
                "thought {}/{}  every {} s",
                self.quote_index + 1,
                QUOTES.len(),
                nf(self.params[3].value, 1)
            ),
            "< > select knob, - + nudge".into(),
        ]
    }
}
