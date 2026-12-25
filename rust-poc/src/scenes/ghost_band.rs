//! GhostBandScene.pde + GhostBandRig.pde + GhostBandCharacter.pde: an empty
//! neon stage where the instruments play themselves.
//!
//!   kick drum   front skin bulges, beater swings      lanes.kick
//!   snare       top skin jumps                        lanes.snare
//!   hi-hat, crash  tilt on their stands and wobble    lanes.hats
//!   speakers    cones pump                            lanes.bass_line
//!   microphone  head glows                            lanes.vocals
//!
//! Ghost hands play the snare, hi-hat and crash with glowing sticks
//! (ghost_band_groove.rs). The stage is ONE mesh built once; per frame the
//! CPU sends ~40 numbers and the vertex shader swings and pushes the parts.
//! The hands are one more mesh, skinned on the GPU. Four draws: haze
//! backdrop, stage, ghosts, light beams.
//!
//! The Blender meshes and the hands are bundled with the program, so the
//! Java scene's placeholder solids (for missing files) are not ported.

use super::ghost_band_groove::{
    LANE_ACCENT, LANE_COUNT, LANE_DEFAULT_PARTS, LANE_HATS, LANE_NAMES, LANE_SNARE, LEARN_HATS,
    LEARN_KICK, LEARN_SNARE, NO_SLOT, Performer, StrikePoint,
};
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Mesh, Painter, Rgba};
use crate::input::Pad;
use crate::lanes::Lane;
use crate::shader::Shader;
use serde_json::Value;

macro_rules! data {
    ($f:expr) => {
        include_str!(concat!("../../../Music_Visualizer_CK/data/ghostband/", $f))
    };
}

fn mesh_file(name: &str) -> Option<&'static str> {
    Some(match name {
        "static.obj" => data!("meshes/static.obj"),
        "neon.obj" => data!("meshes/neon.obj"),
        "kick_skin.obj" => data!("meshes/kick_skin.obj"),
        "kick_beater.obj" => data!("meshes/kick_beater.obj"),
        "snare_skin.obj" => data!("meshes/snare_skin.obj"),
        "hihat_top.obj" => data!("meshes/hihat_top.obj"),
        "crash.obj" => data!("meshes/crash.obj"),
        "speaker_cone.obj" => data!("meshes/speaker_cone.obj"),
        "mic_head.obj" => data!("meshes/mic_head.obj"),
        "ghost_hands_skin.obj" => data!("hands/ghost_hands_skin.obj"),
        "ghost_hands_sticks.obj" => data!("hands/ghost_hands_sticks.obj"),
        _ => return None,
    })
}

// Part numbers: they index the uniform arrays in stage.vert.
const PART_STATIC: usize = 0;
const PART_KICK_SKIN: usize = 1;
const PART_BEATER: usize = 2;
const PART_SNARE_SKIN: usize = 3;
const PART_HIHAT: usize = 4;
const PART_CYMBAL: usize = 5;
const PART_CONE: usize = 6;
const PART_MIC_HEAD: usize = 7;
const PART_FLOOR: usize = 8;
const PART_NEON: usize = 9;
const PART_COUNT: usize = 10;
// neon colour groups
const GROUP_KIT: usize = 0;
const GROUP_SPEAKERS: usize = 1;
const GROUP_MIC: usize = 2;
const GROUP_STAGE: usize = 3;
const GROUP_COUNT: usize = 4;

// motion feel: hertz = wobbles per second, damping 0 rings forever, 1 never overshoots
const KICK_SKIN_HERTZ: f32 = 7.0;
const KICK_SKIN_DAMPING: f32 = 0.42;
const KICK_SKIN_PUSH: f32 = 0.55;
const BEATER_HERTZ: f32 = 4.5;
const BEATER_DAMPING: f32 = 0.55;
const BEATER_SWING: f32 = 9.0;
const BEATER_REST_ANGLE: f32 = -0.35;
const BEATER_FURTHEST_BACK: f32 = -0.06;
const SNARE_SKIN_HERTZ: f32 = 11.0;
const SNARE_SKIN_DAMPING: f32 = 0.38;
const SNARE_SKIN_PUSH: f32 = 0.4;
const HIHAT_HERTZ: f32 = 2.4;
const HIHAT_DAMPING: f32 = 0.12;
const HIHAT_TILT: f32 = 1.3;
const CYMBAL_HERTZ: f32 = 1.6;
const CYMBAL_DAMPING: f32 = 0.08;
const CYMBAL_TILT: f32 = 0.8;
const SKIN_MOST_BULGE: f32 = 0.05;
const CYMBAL_MOST_TILT: f32 = 0.5;
const CONE_TRAVEL: f32 = 0.035;
const KICK_SHARE_OF_CONES: f32 = 0.45;
const CONE_ATTACK_PER_SECOND: f32 = 28.0;
const CONE_RELEASE_PER_SECOND: f32 = 7.0;
const UNSURE_DRIFT: f32 = 0.35;
const FLASH_FADE_PER_SECOND: f32 = 5.0;
const RING_SPEED: f32 = 3.2;
const RING_FADE_PER_SECOND: f32 = 1.6;
const IDLE_BREATH_SECONDS: f32 = 7.0;
const CRASH_TILT: f32 = 1.4;
const CYMBAL_SHARE_OF_HATS: f32 = 0.3;
const ACCENT_LIFT: f32 = 0.16;
const ACCENT_TRUST: f32 = 0.35;
const CRASH_REST_SECONDS: f32 = 2.5;
const MASTER_AVERAGE_PER_SECOND: f32 = 0.4;
const GHOST_HUE_SHIFT: f32 = -0.3;

// camera: low, front-left of the kit, slowly wandering, never square-on
const CAMERA_SIDE_ANGLE: f32 = -0.55;
const CAMERA_ORBIT_RANGE: f32 = 0.8;
const CAMERA_SWAY: f32 = 0.2;
const CAMERA_HEIGHT: f32 = 1.35;
const CAMERA_HEIGHT_SWAY: f32 = 0.22;
const CAMERA_DISTANCE: f32 = 3.9;
const CAMERA_DISTANCE_SWAY: f32 = 0.3;
const SWAY_SECONDS: f32 = 41.0;
const HEIGHT_SECONDS: f32 = 29.0;
const DISTANCE_SECONDS: f32 = 53.0;
const WANDER_SECONDS: f32 = 67.0;
const LOOK_CENTRE: f32 = -0.6;
const LOOK_HEIGHT: f32 = 0.75;
const LOOK_DEPTH: f32 = -0.8;
const LOOK_WANDER: f32 = 0.55;
const COMPOSITION_SHIFT: f32 = 0.65;
const FIELD_OF_VIEW: f32 = PI / 3.6;
const NEAR_CLIP: f32 = 0.05;
const FAR_CLIP: f32 = 60.0;
const CAMERA_FOLLOW: f32 = 0.05;

// the mic hid the speakers, so the whole mic moves a little left and forward
const MIC_SHIFT_X: f32 = -0.55;
const MIC_SHIFT_Z: f32 = 0.1;
const MIC_STAND_RADIUS: f32 = 0.17;

const MOST_BONES: usize = 24;
const ROWS_PER_BONE: usize = 12;
const DEFAULT_CONTACT_RADIUS: f32 = 0.01;
const DEFAULT_ROOT_TRAVEL: f32 = 0.25;

pub fn smooth_step(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Turn v about a unit axis by an angle (Rodrigues' formula, as in stage.vert).
pub fn turned(v: [f32; 3], k: [f32; 3], radians: f32) -> [f32; 3] {
    if radians == 0.0 {
        return v;
    }
    let (c, s) = (radians.cos(), radians.sin());
    let along = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1.0 - c);
    [
        v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * along,
        v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * along,
        v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * along,
    ]
}

fn unit(v: [f32; 3]) -> [f32; 3] {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-6);
    [v[0] / l, v[1] / l, v[2] / l]
}
fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn len(v: [f32; 3]) -> f32 {
    (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
}
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// A drum skin, beater or cymbal on a spring, advanced with the exact
/// damped-spring formula so any frame length lands on the same curve.
pub struct Spring {
    hertz: f32,
    damping: f32,
    pub offset: f32,
    pub speed: f32,
}

impl Spring {
    pub fn new(hertz: f32, damping: f32) -> Self {
        Spring {
            hertz,
            damping: damping.clamp(0.01, 0.95),
            offset: 0.0,
            speed: 0.0,
        }
    }
    fn strike(&mut self, added: f32) {
        self.speed += added;
    }
    pub fn advance(&mut self, seconds: f32) {
        if seconds <= 0.0 {
            return;
        }
        let natural = TWO_PI * self.hertz;
        let fade = self.damping * natural;
        let wobble = natural * (1.0 - self.damping * self.damping).sqrt();
        let shrink = (-fade * seconds).exp();
        let (c, s) = ((wobble * seconds).cos(), (wobble * seconds).sin());
        let sine_share = (self.speed + fade * self.offset) / wobble;
        let next_offset = shrink * (self.offset * c + sine_share * s);
        let next_speed = shrink * (self.speed * c - (fade * sine_share + wobble * self.offset) * s);
        self.offset = next_offset;
        self.speed = next_speed;
    }
    pub fn reset(&mut self) {
        self.offset = 0.0;
        self.speed = 0.0;
    }
}

/// A spring struck from rest swings out furthest after this many seconds.
fn seconds_to_peak(hertz: f32, damping: f32) -> f32 {
    let settle = (1.0 - damping * damping).sqrt();
    settle.atan2(damping) / (TWO_PI * hertz * settle)
}

// How much to believe one instrument lane right now: a sensible hit pace and
// a smooth level earn trust; an unsure lane only glows softly.
const HIT_RATE_WINDOW_SECONDS: f32 = 2.5;
const TOO_FEW_HITS_PER_SECOND: f32 = 0.25;
const ENOUGH_HITS_PER_SECOND: f32 = 0.9;
const BUSY_HITS_PER_SECOND: f32 = 5.5;
const NOISE_HITS_PER_SECOND: f32 = 9.0;
const CALM_CHANGE_PER_TICK: f32 = 0.05;
const JITTERY_CHANGE_PER_TICK: f32 = 0.18;
const JITTER_AVERAGING_PER_TICK: f32 = 0.08;
const TRUST_SETTLE_PER_SECOND: f32 = 0.8;
const STEADY_FOLLOW_PER_SECOND: f32 = 12.0;
const UNSURE_FOLLOW_PER_SECOND: f32 = 1.8;
const BASELINE_FOLLOW_PER_SECOND: f32 = 0.5;
const SMALLEST_HEADROOM: f32 = 0.15;
const LANE_CONFIDENCE_FLOOR: f32 = 0.4;

#[derive(Default)]
struct LaneTrust {
    hit_rate: f32,
    jitter: f32,
    previous_level: f32,
    trust: f32,
    soft_level: f32,
    baseline: f32,
    hit_now: bool,
    confidence: f32,
}

impl LaneTrust {
    fn update(&mut self, lane: &Lane, seconds: f32, new_tick: bool) {
        self.hit_now = lane.hit && new_tick;
        self.confidence = lane.confidence.clamp(0.0, 1.0);
        self.hit_rate *= (-seconds / HIT_RATE_WINDOW_SECONDS).exp();
        if self.hit_now {
            self.hit_rate += 1.0 / HIT_RATE_WINDOW_SECONDS;
        }
        if new_tick {
            let change = (lane.level - self.previous_level).abs();
            self.previous_level = lane.level;
            self.jitter += (change - self.jitter) * JITTER_AVERAGING_PER_TICK;
        }
        let pace = smooth_step(
            TOO_FEW_HITS_PER_SECOND,
            ENOUGH_HITS_PER_SECOND,
            self.hit_rate,
        ) * (1.0
            - smooth_step(BUSY_HITS_PER_SECOND, NOISE_HITS_PER_SECOND, self.hit_rate));
        let calm = self.calmness();
        let target = pace * (0.5 + 0.5 * calm) * self.presence();
        self.trust += (target - self.trust) * (1.0 - (-seconds * TRUST_SETTLE_PER_SECOND).exp());
        let follow = lerp(UNSURE_FOLLOW_PER_SECOND, STEADY_FOLLOW_PER_SECOND, calm);
        self.soft_level +=
            (lane.level.clamp(0.0, 1.0) - self.soft_level) * (1.0 - (-seconds * follow).exp());
        self.baseline += (self.soft_level - self.baseline)
            * (1.0 - (-seconds * BASELINE_FOLLOW_PER_SECOND).exp());
    }
    /// how far the level stands above its recent average
    fn lift(&self) -> f32 {
        ((self.soft_level - self.baseline) / SMALLEST_HEADROOM.max(1.0 - self.baseline))
            .clamp(0.0, 1.0)
    }
    fn calmness(&self) -> f32 {
        1.0 - smooth_step(CALM_CHANGE_PER_TICK, JITTERY_CHANGE_PER_TICK, self.jitter)
    }
    fn presence(&self) -> f32 {
        LANE_CONFIDENCE_FLOOR + (1.0 - LANE_CONFIDENCE_FLOOR) * self.confidence
    }
}

/// One moving (or still) part: where it turns and which way it is pushed.
struct Part {
    names: &'static str,
    group: usize,
    pivot: [f32; 3],
    axis: [f32; 3],
    push: [f32; 3],
    bulge_radius: f32,
    rest_angle: f32,
    strike_sign: f32,
    most_push: f32,
    most_swing: f32,
    /// rest_rotation baked into the vertices: axis xyz, radians
    turn: [f32; 4],
}

impl Part {
    fn new(names: &'static str, group: usize) -> Self {
        Part {
            names,
            group,
            pivot: [0.0; 3],
            axis: [0.0, 1.0, 0.0],
            push: [0.0; 3],
            bulge_radius: 0.0,
            rest_angle: 0.0,
            strike_sign: 1.0,
            most_push: -1.0,
            most_swing: -1.0,
            turn: [0.0, 1.0, 0.0, 0.0],
        }
    }
    fn pivot(mut self, x: f32, y: f32, z: f32) -> Self {
        self.pivot = [x, y, z];
        self
    }
    fn axis(mut self, x: f32, y: f32, z: f32) -> Self {
        self.axis = unit([x, y, z]);
        self
    }
    fn push(mut self, x: f32, y: f32, z: f32, radius: f32) -> Self {
        self.push = unit([x, y, z]);
        self.bulge_radius = radius;
        self
    }
    fn turn_axis(&self) -> [f32; 3] {
        [self.turn[0], self.turn[1], self.turn[2]]
    }
}

#[derive(Clone, Copy)]
struct StageVertex {
    p: [f32; 3],
    n: [f32; 3],
    c: [f32; 3],
    pivot: [f32; 3],
    rig: [f32; 4],
    look: [f32; 2],
}

/// Collects triangles with their rig data, then one Mesh.
struct MeshBuilder {
    v: Vec<StageVertex>,
    part: usize,
    pivot: [f32; 3],
    push: [f32; 3],
    bulge: f32,
    group: usize,
    emissive: bool,
    rgb: [f32; 3],
}

impl MeshBuilder {
    fn new() -> Self {
        MeshBuilder {
            v: Vec::new(),
            part: 0,
            pivot: [0.0; 3],
            push: [0.0; 3],
            bulge: 0.0,
            group: 0,
            emissive: false,
            rgb: [0.5; 3],
        }
    }
    fn use_part(&mut self, i: usize, part: &Part, pivot: [f32; 3]) {
        self.part = i;
        self.pivot = pivot;
        self.push = part.push;
        self.bulge = part.bulge_radius;
        self.group = part.group;
        self.emissive = false;
    }
    fn colour(&mut self, rgb: u32) {
        self.rgb = [
            ((rgb >> 16) & 255) as f32 / 255.0,
            ((rgb >> 8) & 255) as f32 / 255.0,
            (rgb & 255) as f32 / 255.0,
        ];
    }
    fn corner(&mut self, p: [f32; 3], n: [f32; 3]) {
        // how far a skin bulges here: 1 at the centre, 0 at the rim (a dome)
        let (mut weight, mut slope) = (0.0, 0.0);
        if self.bulge > 0.0 {
            let local = sub(p, self.pivot);
            let along = dot(local, self.push);
            let across = sub(
                local,
                [
                    self.push[0] * along,
                    self.push[1] * along,
                    self.push[2] * along,
                ],
            );
            let from_centre = len(across) / self.bulge;
            weight = (1.0 - from_centre * from_centre).max(0.0);
            slope = 2.0 / (self.bulge * self.bulge);
        }
        self.v.push(StageVertex {
            p,
            n,
            c: self.rgb,
            pivot: self.pivot,
            rig: [self.part as f32, weight, slope, 0.0],
            look: [self.group as f32, if self.emissive { 1.0 } else { 0.0 }],
        });
    }
    fn triangle(&mut self, a: [f32; 3], b: [f32; 3], c: [f32; 3]) {
        let n = cross(sub(b, a), sub(c, a));
        let l = len(n).max(1e-9);
        let n = [n[0] / l, n[1] / l, n[2] / l];
        self.corner(a, n);
        self.corner(b, n);
        self.corner(c, n);
    }
    fn quad(&mut self, a: [f32; 3], b: [f32; 3], c: [f32; 3], d: [f32; 3]) {
        self.triangle(a, b, c);
        self.triangle(a, c, d);
    }
    fn cuboid(&mut self, c: [f32; 3], w: f32, h: f32, d: f32) {
        let (x0, x1, y0, y1, z0, z1) = (
            c[0] - w / 2.0,
            c[0] + w / 2.0,
            c[1] - h / 2.0,
            c[1] + h / 2.0,
            c[2] - d / 2.0,
            c[2] + d / 2.0,
        );
        self.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
        self.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
        self.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
        self.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
        self.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
        self.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    }

    /// A Blender OBJ (triangles; optional "v x y z r g b" colours), its
    /// vertices relative to the part's pivot, first turned by the part's
    /// rest rotation.
    fn append_obj(&mut self, text: &str, offset: [f32; 3], turn: [f32; 4]) {
        let k = [turn[0], turn[1], turn[2]];
        let (mut pts, mut cols, mut nrm) = (Vec::new(), Vec::new(), Vec::new());
        let num = |s: &str| s.parse::<f32>().unwrap_or(0.0);
        for row in text.lines() {
            let f: Vec<&str> = row.split_whitespace().collect();
            match f.first() {
                Some(&"v") if f.len() >= 4 => {
                    pts.push(turned([num(f[1]), num(f[2]), num(f[3])], k, turn[3]));
                    cols.push(if f.len() >= 7 {
                        [num(f[4]), num(f[5]), num(f[6])]
                    } else {
                        [0.5; 3]
                    });
                }
                Some(&"vn") if f.len() >= 4 => {
                    nrm.push(turned([num(f[1]), num(f[2]), num(f[3])], k, turn[3]))
                }
                Some(&"f") => {
                    let index = |field: &str, count: usize| -> i64 {
                        let n: i64 = field.parse().unwrap_or(0);
                        if n < 0 { count as i64 + n } else { n - 1 }
                    };
                    let corners: Vec<(i64, i64)> = f[1..]
                        .iter()
                        .map(|c| {
                            let p: Vec<&str> = c.split('/').collect();
                            let vi = index(p[0], pts.len());
                            let ni = if p.len() >= 3 && !p[2].is_empty() {
                                index(p[2], nrm.len())
                            } else {
                                -1
                            };
                            (vi, ni)
                        })
                        .collect();
                    let at = |i: i64| -> [f32; 3] {
                        let p = pts[i as usize];
                        [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]]
                    };
                    for i in 1..corners.len().saturating_sub(1) {
                        let tri = [corners[0], corners[i], corners[i + 1]];
                        if tri.iter().any(|c| c.0 < 0 || c.0 as usize >= pts.len()) {
                            continue;
                        }
                        let smooth = tri.iter().all(|c| c.1 >= 0 && (c.1 as usize) < nrm.len());
                        if !smooth {
                            self.rgb = cols[tri[0].0 as usize];
                            self.triangle(at(tri[0].0), at(tri[1].0), at(tri[2].0));
                            continue;
                        }
                        for c in tri {
                            self.rgb = cols[c.0 as usize];
                            self.corner(at(c.0), nrm[c.1 as usize]);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn build(&self) -> Mesh {
        let mut m = Mesh::new(&[
            ("position", 4),
            ("normal", 3),
            ("color", 4),
            ("pivot", 3),
            ("rig", 4),
            ("look", 2),
        ]);
        for v in &self.v {
            m.push(&[
                v.p[0], v.p[1], v.p[2], 1.0, v.n[0], v.n[1], v.n[2], v.c[0], v.c[1], v.c[2], 1.0,
                v.pivot[0], v.pivot[1], v.pivot[2], v.rig[0], v.rig[1], v.rig[2], v.rig[3],
                v.look[0], v.look[1],
            ]);
        }
        m
    }
}

// ── characters: bones and limbs, skinned on the GPU ────────────────────────

struct Bone {
    parent: i32,
    head: [f32; 3],
    limb: i32,
    glow_share: f32,
    posed_by_limb: bool,
}

/// A two-bone chain root -> joint -> tip, solved analytically.
pub struct Limb {
    root_bone: usize,
    joint_bone: usize,
    pub rest_root: [f32; 3],
    rest_joint: [f32; 3],
    pub rest_tip: [f32; 3],
    upper: f32,
    lower: f32,
    bend: [f32; 3],
    pub contact_radius: f32,
    pub root_travel: f32,
    targets: Vec<String>,
    pub home: String,
    rest_upper: [f32; 9],
    rest_lower: [f32; 9],
    /// aimed every frame by the performer
    pub root: [f32; 3],
    pub tip: [f32; 3],
    pub glow: f32,
    last_pole: [f32; 3],
}

impl Limb {
    fn prepare(&mut self) {
        self.upper = len(sub(self.rest_joint, self.rest_root));
        self.lower = len(sub(self.rest_tip, self.rest_joint));
        let u = sub(self.rest_joint, self.rest_root);
        let l = sub(self.rest_tip, self.rest_joint);
        let mut n = cross(u, l);
        if len(n) < 1e-6 {
            n = cross(self.bend, u);
        }
        frame(&mut self.rest_upper, u, n);
        frame(&mut self.rest_lower, l, n);
        self.root = self.rest_root;
        self.tip = self.rest_tip;
        self.last_pole = self.bend;
    }
    /// The bend direction the rest pose shows: from the root-to-tip line toward the joint.
    fn bend_from_rest(&mut self) {
        let d = unit(sub(self.rest_tip, self.rest_root));
        let j = sub(self.rest_joint, self.rest_root);
        let along = dot(j, d);
        let p = sub(j, [d[0] * along, d[1] * along, d[2] * along]);
        let side = len(p);
        if side > 1e-4 {
            self.bend = [p[0] / side, p[1] / side, p[2] / side];
        }
    }
    pub fn reach(&self) -> f32 {
        self.upper + self.lower
    }
    /// Two-bone IK by the law of cosines; the joint goes to the bend side.
    fn solve(&mut self, rows: &mut [f32]) {
        let mut d = sub(self.tip, self.root);
        let mut distance = len(d);
        if distance < 1e-5 {
            d = sub(self.rest_tip, self.rest_root);
            distance = len(d).max(1e-5);
        }
        let d = [d[0] / distance, d[1] / distance, d[2] / distance];
        let shortest = (self.upper - self.lower).abs() + 1e-4;
        let reachable = distance.clamp(shortest, self.reach() * 0.999);
        let along = dot(self.bend, d);
        let mut p = sub(self.bend, [d[0] * along, d[1] * along, d[2] * along]);
        let side = len(p);
        if side < 1e-4 {
            p = self.last_pole;
        } else {
            p = [p[0] / side, p[1] / side, p[2] / side];
            self.last_pole = p;
        }
        let cos_root = ((self.upper * self.upper + reachable * reachable
            - self.lower * self.lower)
            / (2.0 * self.upper * reachable))
            .clamp(-1.0, 1.0);
        let sin_root = (1.0 - cos_root * cos_root).sqrt();
        let joint = [
            self.root[0] + (d[0] * cos_root + p[0] * sin_root) * self.upper,
            self.root[1] + (d[1] * cos_root + p[1] * sin_root) * self.upper,
            self.root[2] + (d[2] * cos_root + p[2] * sin_root) * self.upper,
        ];
        let end = [
            self.root[0] + d[0] * reachable,
            self.root[1] + d[1] * reachable,
            self.root[2] + d[2] * reachable,
        ];
        let n = cross(p, d);
        write_turn(
            rows,
            self.root_bone,
            &self.rest_upper,
            sub(joint, self.root),
            n,
            self.rest_root,
            self.root,
        );
        write_turn(
            rows,
            self.joint_bone,
            &self.rest_lower,
            sub(end, joint),
            n,
            self.rest_joint,
            joint,
        );
    }
    pub fn plays(&self, part: &str) -> bool {
        self.targets.is_empty() || self.targets.iter().any(|t| t == part)
    }
    pub fn preference_of(&self, part: &str) -> usize {
        self.targets
            .iter()
            .position(|t| t == part)
            .unwrap_or(self.targets.len())
    }
}

/// An orthonormal frame (three columns): the bone direction, the bend-plane
/// normal, and their cross product.
fn frame(into: &mut [f32; 9], u: [f32; 3], n: [f32; 3]) {
    let ul = len(u).max(1e-9);
    let u = [u[0] / ul, u[1] / ul, u[2] / ul];
    let along = dot(n, u);
    let n = sub(n, [along * u[0], along * u[1], along * u[2]]);
    let nl = len(n).max(1e-9);
    let n = [n[0] / nl, n[1] / nl, n[2] / nl];
    let c = cross(u, n);
    *into = [u[0], u[1], u[2], n[0], n[1], n[2], c[0], c[1], c[2]];
}

/// Bone matrix = the turn that carries the rest frame onto the posed frame
/// (posed * rest transposed), about the rest head, then moved to the head now.
fn write_turn(
    rows: &mut [f32],
    bone: usize,
    rest: &[f32; 9],
    u: [f32; 3],
    n: [f32; 3],
    rest_at: [f32; 3],
    now: [f32; 3],
) {
    let mut posed = [0.0; 9];
    frame(&mut posed, u, n);
    let at = bone * ROWS_PER_BONE;
    for i in 0..3 {
        let (mut r0, mut r1, mut r2) = (0.0, 0.0, 0.0);
        for column in 0..3 {
            let p = posed[column * 3 + i];
            r0 += p * rest[column * 3];
            r1 += p * rest[column * 3 + 1];
            r2 += p * rest[column * 3 + 2];
        }
        rows[at + i * 4] = r0;
        rows[at + i * 4 + 1] = r1;
        rows[at + i * 4 + 2] = r2;
        rows[at + i * 4 + 3] = now[i] - (r0 * rest_at[0] + r1 * rest_at[1] + r2 * rest_at[2]);
    }
}

/// Every character on the stage: one skeleton list, one mesh, one draw.
struct Cast {
    bones: Vec<Bone>,
    limbs: Vec<Limb>,
    rows: Vec<f32>,
    glow: Vec<f32>,
    mesh: Option<Mesh>,
    triangles: usize,
    source: &'static str,
    lane_parts: [String; LANE_COUNT],
}

fn triple(v: &Value, key: &str) -> Option<[f32; 3]> {
    let a = v.get(key)?.as_array()?;
    if a.len() != 3 {
        return None;
    }
    Some([
        a[0].as_f64()? as f32,
        a[1].as_f64()? as f32,
        a[2].as_f64()? as f32,
    ])
}

impl Cast {
    fn new() -> Self {
        Cast {
            bones: Vec::new(),
            limbs: Vec::new(),
            rows: vec![0.0; MOST_BONES * ROWS_PER_BONE],
            glow: vec![0.0; MOST_BONES],
            mesh: None,
            triangles: 0,
            source: "none",
            lane_parts: LANE_DEFAULT_PARTS.map(|s| s.to_string()),
        }
    }

    /// The ghost hands from Blender: bones, sockets, limbs and a skinned OBJ
    /// (v with colour / vn / vb b0 b1 w0 w1 / va opacity / f).
    fn load(&mut self, json: &str) -> Result<(), String> {
        let rig: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
        let o = triple(&rig, "offset").unwrap_or([0.0; 3]);
        let bones = rig
            .get("bones")
            .and_then(|b| b.as_array())
            .ok_or("no bones")?;
        if bones.len() > MOST_BONES {
            return Err(format!("more than {MOST_BONES} bones"));
        }
        for (i, b) in bones.iter().enumerate() {
            let parent = b.get("parent").and_then(|p| p.as_i64()).unwrap_or(-1) as i32;
            if parent >= i as i32 {
                return Err("a bone is listed before its parent".into());
            }
            let h = triple(b, "head").ok_or("a bone has no head")?;
            self.bones.push(Bone {
                parent,
                head: [h[0] + o[0], h[1] + o[1], h[2] + o[2]],
                limb: -1,
                glow_share: 0.0,
                posed_by_limb: false,
            });
        }
        let sockets = rig.get("sockets").ok_or("no sockets")?;
        for l in rig
            .get("limbs")
            .and_then(|l| l.as_array())
            .ok_or("no limbs")?
        {
            let chain = l
                .get("bones")
                .and_then(|b| b.as_array())
                .ok_or("limb without bones")?;
            let tip_name = l.get("tip_socket").and_then(|s| s.as_str()).unwrap_or("");
            let tip = sockets.get(tip_name).ok_or("limb without tip socket")?;
            if chain.len() < 2 {
                return Err("a limb needs two bones".into());
            }
            let bone = |i: usize| -> Result<usize, String> {
                let b = chain[i].as_i64().ok_or("bad bone")? as usize;
                if b >= self.bones.len() {
                    Err("missing bone".into())
                } else {
                    Ok(b)
                }
            };
            let (root, joint) = (bone(0)?, bone(1)?);
            let t = triple(tip, "position").ok_or("tip socket has no position")?;
            let targets: Vec<String> = l
                .get("targets")
                .and_then(|t| t.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|s| s.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            let home = l
                .get("home")
                .and_then(|h| h.as_str())
                .map(String::from)
                .unwrap_or_else(|| targets.first().cloned().unwrap_or_default());
            let mut limb = Limb {
                root_bone: root,
                joint_bone: joint,
                rest_root: self.bones[root].head,
                rest_joint: self.bones[joint].head,
                rest_tip: [t[0] + o[0], t[1] + o[1], t[2] + o[2]],
                upper: 0.0,
                lower: 0.0,
                bend: [0.0, 1.0, 0.0],
                contact_radius: tip
                    .get("contact_radius")
                    .and_then(|r| r.as_f64())
                    .map(|r| r as f32)
                    .unwrap_or(DEFAULT_CONTACT_RADIUS),
                root_travel: l
                    .get("root_travel")
                    .and_then(|r| r.as_f64())
                    .map(|r| r as f32)
                    .unwrap_or(DEFAULT_ROOT_TRAVEL),
                targets,
                home,
                rest_upper: [0.0; 9],
                rest_lower: [0.0; 9],
                root: [0.0; 3],
                tip: [0.0; 3],
                glow: 0.0,
                last_pole: [0.0, 1.0, 0.0],
            };
            match triple(l, "bend") {
                Some(b) => limb.bend = unit(b),
                None => limb.bend_from_rest(),
            }
            self.limbs.push(limb);
        }
        if let Some(lanes) = rig.get("performer").and_then(|p| p.get("lanes")) {
            for (lane, name) in LANE_NAMES.iter().enumerate() {
                if let Some(part) = lanes.get(*name).and_then(|p| p.as_str()) {
                    self.lane_parts[lane] = part.to_string();
                }
            }
        }
        let mut mesh = Mesh::new(&[
            ("position", 4),
            ("normal", 3),
            ("color", 4),
            ("skin", 4),
            ("ghost", 2),
        ]);
        let mut count = 0;
        for m in rig
            .get("meshes")
            .and_then(|m| m.as_array())
            .ok_or("no meshes")?
        {
            let file = m.get("file").and_then(|f| f.as_str()).unwrap_or("");
            let self_lit = if m.get("blend").and_then(|b| b.as_str()) == Some("emissive") {
                1.0
            } else {
                0.0
            };
            let text = mesh_file(file).ok_or_else(|| format!("mesh {file} missing"))?;
            count += append_skinned(&mut mesh, text, bones.len(), self_lit, o)?;
        }
        self.triangles = count / 3;
        self.mesh = Some(mesh);
        self.source = "Blender characters";
        Ok(())
    }

    /// Which bones show which limb's glow, rest matrices for every bone.
    fn finish(&mut self) {
        for (i, l) in self.limbs.iter_mut().enumerate() {
            l.prepare();
            let r = &mut self.bones[l.root_bone];
            r.limb = i as i32;
            r.glow_share = 0.35;
            r.posed_by_limb = true;
            let j = &mut self.bones[l.joint_bone];
            j.limb = i as i32;
            j.glow_share = 1.0;
            j.posed_by_limb = true;
        }
        // riders (stick, fingers) glow with the bone they ride on
        for i in 0..self.bones.len() {
            let p = self.bones[i].parent;
            if self.bones[i].limb < 0 && p >= 0 && self.bones[p as usize].limb >= 0 {
                self.bones[i].limb = self.bones[p as usize].limb;
                self.bones[i].glow_share = self.bones[p as usize].glow_share;
            }
        }
        for i in 0..MOST_BONES {
            self.set_identity(i);
        }
        eprintln!(
            "[GhostBand] cast: {} limbs, {} bones, {} triangles ({})",
            self.limbs.len(),
            self.bones.len(),
            self.triangles,
            self.source
        );
    }

    fn set_identity(&mut self, bone: usize) {
        let at = bone * ROWS_PER_BONE;
        self.rows[at..at + ROWS_PER_BONE].fill(0.0);
        self.rows[at] = 1.0;
        self.rows[at + 5] = 1.0;
        self.rows[at + 10] = 1.0;
    }

    /// After the performer aimed every limb: solve them, then every other
    /// bone rides on its parent.
    fn pose(&mut self) {
        for l in self.limbs.iter_mut() {
            l.solve(&mut self.rows);
        }
        for i in 0..self.bones.len() {
            let at = i * ROWS_PER_BONE;
            if !self.bones[i].posed_by_limb {
                let p = self.bones[i].parent;
                if p >= 0 {
                    let from = p as usize * ROWS_PER_BONE;
                    self.rows.copy_within(from..from + ROWS_PER_BONE, at);
                } else {
                    self.set_identity(i); // the cast's drift stays 0, as in Java
                }
            }
            let b = &self.bones[i];
            self.glow[i] = if b.limb >= 0 {
                self.limbs[b.limb as usize].glow * b.glow_share
            } else {
                0.0
            };
        }
    }
}

/// Appends a skinned OBJ; returns the corners added.
fn append_skinned(
    mesh: &mut Mesh,
    text: &str,
    bone_count: usize,
    self_lit: f32,
    o: [f32; 3],
) -> Result<usize, String> {
    let (mut pts, mut cols, mut nrm, mut skins, mut opacity) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut out: Vec<f32> = Vec::new();
    let num = |s: &str| s.parse::<f32>().unwrap_or(f32::NAN);
    for row in text.lines() {
        let f: Vec<&str> = row.split_whitespace().collect();
        match f.first() {
            Some(&"v") if f.len() >= 4 => {
                pts.push([num(f[1]) + o[0], num(f[2]) + o[1], num(f[3]) + o[2]]);
                cols.push(if f.len() >= 7 {
                    [num(f[4]), num(f[5]), num(f[6])]
                } else {
                    [0.6, 0.7, 0.8]
                });
            }
            Some(&"vn") if f.len() >= 4 => nrm.push([num(f[1]), num(f[2]), num(f[3])]),
            Some(&"vb") if f.len() >= 5 => {
                let (b0, b1) = (
                    f[1].parse::<i64>().unwrap_or(-1),
                    f[2].parse::<i64>().unwrap_or(-1),
                );
                let (mut w0, mut w1) = (num(f[3]), num(f[4]));
                if b0 < 0
                    || b1 < 0
                    || b0 as usize >= bone_count
                    || b1 as usize >= bone_count
                    || w0.is_nan()
                    || w1.is_nan()
                {
                    return Err(format!("bad bone line: {row}"));
                }
                let mut total = w0 + w1;
                if total <= 0.0 {
                    w0 = 1.0;
                    w1 = 0.0;
                    total = 1.0;
                }
                skins.push([b0 as f32, b1 as f32, w0 / total, w1 / total]);
            }
            Some(&"va") if f.len() >= 2 => opacity.push(num(f[1]).clamp(0.0, 1.0)),
            Some(&"f") if f.len() >= 4 => {
                let corner = |field: &str| -> Option<usize> {
                    let n: i64 = field.split('/').next()?.parse().ok()?;
                    let i = if n < 0 { pts.len() as i64 + n } else { n - 1 };
                    (i >= 0 && (i as usize) < pts.len()).then_some(i as usize)
                };
                let first = corner(f[1]).ok_or("bad face")?;
                let mut previous = corner(f[2]).ok_or("bad face")?;
                for field in &f[3..] {
                    let next = corner(field).ok_or("bad face")?;
                    for v in [first, previous, next] {
                        if v >= nrm.len() || v >= skins.len() {
                            return Err("needs one vn and one vb per v".into());
                        }
                        let (p, n, c, s) = (pts[v], nrm[v], cols[v], skins[v]);
                        let a = opacity.get(v).copied().unwrap_or(1.0);
                        out.extend_from_slice(&[
                            p[0], p[1], p[2], 1.0, n[0], n[1], n[2], c[0], c[1], c[2], 1.0, s[0],
                            s[1], s[2], s[3], a, self_lit,
                        ]);
                    }
                    previous = next;
                }
            }
            _ => {}
        }
    }
    let corners = out.len() / 17;
    for v in out.chunks(17) {
        mesh.push(v);
    }
    Ok(corners)
}

/// Hue/saturation/brightness (0..1) to RGB, with w = glow.
fn neon(into: &mut [f32], index: usize, h: f32, sat: f32, bright: f32, glow: f32) {
    let h = h - h.floor();
    let sector = h * 6.0;
    let f = sector - sector.floor();
    let (p, q, t) = (
        bright * (1.0 - sat),
        bright * (1.0 - sat * f),
        bright * (1.0 - sat * (1.0 - f)),
    );
    let which = (sector.floor() as i32).rem_euclid(6);
    let r = match which {
        0 | 5 => bright,
        1 => q,
        4 => t,
        _ => p,
    };
    let g = match which {
        1 | 2 => bright,
        0 => t,
        3 => q,
        _ => p,
    };
    let b = match which {
        3 | 4 => bright,
        2 => t,
        5 => q,
        _ => p,
    };
    into[index * 4..index * 4 + 4].copy_from_slice(&[r, g, b, glow]);
}

pub struct GhostBandScene {
    params: [Param; 5], // orbit, response, hue, haze, ghost brightness
    parts: Vec<Part>,
    cone_centres: Vec<[f32; 3]>,
    cone_turns: Vec<[f32; 4]>,
    stage: Option<Mesh>,
    beams: Option<Mesh>,
    stage_shader: Shader,
    beam_shader: Shader,
    backdrop_shader: Shader,
    ghost_shader: Shader,
    cast: Cast,
    performer: Performer,
    strike_parts: Vec<usize>,
    master_average: f32,
    last_crash: f32,
    kick_swung_for: i32,
    kick_skin_for: i32,
    beater_lead: f32,
    kick_skin_lead: f32,
    kick_skin: Spring,
    beater: Spring,
    snare_skin: Spring,
    hihat: Spring,
    cymbal: Spring,
    kick_trust: LaneTrust,
    snare_trust: LaneTrust,
    hats_trust: LaneTrust,
    bass_trust: LaneTrust,
    vocal_trust: LaneTrust,
    swing: [f32; PART_COUNT * 4],
    push: [f32; PART_COUNT * 4],
    part_glow: [f32; PART_COUNT],
    group_colour: [f32; GROUP_COUNT * 4],
    beam_colour: [f32; 12],
    ghost_tint: [f32; 4],
    time: f32,
    camera_orbit: f32,
    cone_push: f32,
    kick_flash: f32,
    snare_flash: f32,
    hats_flash: f32,
    ring_age: f32,
    ring_strength: f32,
    ring: [f32; 2],
    triangles: usize,
}

impl GhostBandScene {
    pub fn new() -> Self {
        let mut parts = vec![
            Part::new("static", GROUP_KIT),
            Part::new("kick_skin", GROUP_KIT)
                .pivot(-1.2, 0.3, -0.6)
                .push(0.0, 0.0, 1.0, 0.28),
            Part::new("kick_beater", GROUP_KIT)
                .pivot(-1.2, 0.05, -1.25)
                .axis(1.0, 0.0, 0.0),
            Part::new("snare_skin", GROUP_KIT)
                .pivot(-0.75, 0.67, -1.1)
                .push(0.0, 1.0, 0.0, 0.18),
            Part::new("hihat_top|hihat", GROUP_KIT)
                .pivot(-0.3, 0.95, -1.2)
                .axis(1.0, 0.0, 0.35),
            Part::new("crash|cymbal", GROUP_KIT)
                .pivot(-1.8, 1.35, -1.1)
                .axis(0.3, 0.0, 1.0),
            Part::new("speaker_cone", GROUP_SPEAKERS).push(0.0, 0.0, 1.0, 0.18),
            Part::new("mic_head", GROUP_MIC).pivot(0.6, 1.55, 0.6),
            Part::new("floor", GROUP_STAGE),
            Part::new("neon", GROUP_STAGE),
        ];
        parts[PART_BEATER].rest_angle = BEATER_REST_ANGLE;
        let mut params = [
            Param::new("Camera orbit", -1.0, 1.0, 0.0),
            Param::new("Response strength", 0.3, 1.8, 1.0),
            Param::new("Neon hue", 0.0, 1.0, 0.88),
            Param::new("Haze", 0.0, 1.0, 0.6),
            Param::new("Ghost brightness", 0.8, 3.0, 1.8),
        ];
        params[0].drifts = true;
        GhostBandScene {
            params,
            parts,
            cone_centres: vec![
                [2.4, 0.25, -0.94],
                [2.4, 0.65, -0.94],
                [2.4, 1.15, -0.94],
                [2.4, 1.55, -0.94],
            ],
            cone_turns: Vec::new(),
            stage: None,
            beams: None,
            stage_shader: Shader::with_vertex(
                "ghostband/stage",
                data!("shaders/stage.frag"),
                data!("shaders/stage.vert"),
            ),
            beam_shader: Shader::with_vertex(
                "ghostband/beams",
                data!("shaders/beams.frag"),
                data!("shaders/beams.vert"),
            ),
            backdrop_shader: Shader::new("ghostband/backdrop.glsl", data!("shaders/backdrop.glsl")),
            ghost_shader: Shader::with_vertex(
                "ghostband/ghost",
                data!("shaders/ghost.frag"),
                data!("shaders/ghost.vert"),
            ),
            cast: Cast::new(),
            performer: Performer::new(),
            strike_parts: Vec::new(),
            master_average: 0.0,
            last_crash: -99.0,
            kick_swung_for: NO_SLOT,
            kick_skin_for: NO_SLOT,
            beater_lead: 0.0,
            kick_skin_lead: 0.0,
            kick_skin: Spring::new(KICK_SKIN_HERTZ, KICK_SKIN_DAMPING),
            beater: Spring::new(BEATER_HERTZ, BEATER_DAMPING),
            snare_skin: Spring::new(SNARE_SKIN_HERTZ, SNARE_SKIN_DAMPING),
            hihat: Spring::new(HIHAT_HERTZ, HIHAT_DAMPING),
            cymbal: Spring::new(CYMBAL_HERTZ, CYMBAL_DAMPING),
            kick_trust: LaneTrust::default(),
            snare_trust: LaneTrust::default(),
            hats_trust: LaneTrust::default(),
            bass_trust: LaneTrust::default(),
            vocal_trust: LaneTrust::default(),
            swing: [0.0; PART_COUNT * 4],
            push: [0.0; PART_COUNT * 4],
            part_glow: [0.0; PART_COUNT],
            group_colour: [0.0; GROUP_COUNT * 4],
            beam_colour: [0.0; 12],
            ghost_tint: [0.0; 4],
            time: 0.0,
            camera_orbit: 0.0,
            cone_push: 0.0,
            kick_flash: 0.0,
            snare_flash: 0.0,
            hats_flash: 0.0,
            ring_age: 99.0,
            ring_strength: 0.0,
            ring: [0.0; 2],
            triangles: 0,
        }
    }

    // ── building the stage (once) ──────────────────────────────────────────

    fn build_stage(&mut self) {
        let manifest: Value =
            serde_json::from_str(data!("meshes/ghostband.json")).unwrap_or(Value::Null);
        let entries = manifest.get("parts").cloned().unwrap_or(Value::Null);
        self.read_pivots(&entries);
        // move the mic aside (it hid the speakers)
        let old_mic = self.parts[PART_MIC_HEAD].pivot;
        self.parts[PART_MIC_HEAD].pivot = [
            old_mic[0] + MIC_SHIFT_X,
            old_mic[1],
            old_mic[2] + MIC_SHIFT_Z,
        ];

        let mut mesh = MeshBuilder::new();
        self.build_floor(&mut mesh);
        for (i, stage_coordinates) in [
            (PART_STATIC, true),
            (PART_KICK_SKIN, false),
            (PART_BEATER, false),
            (PART_SNARE_SKIN, false),
            (PART_HIHAT, false),
            (PART_CYMBAL, false),
        ] {
            self.append_part(&mut mesh, &entries, i, stage_coordinates, old_mic);
        }
        // speaker cones: one OBJ at every listed centre
        if let Some(file) = self
            .entry_for(&entries, PART_CONE)
            .and_then(|e| e.get("file"))
            .and_then(|f| f.as_str())
        {
            if let Some(text) = mesh_file(file) {
                for (at, turn) in self.cone_centres.iter().zip(&self.cone_turns) {
                    mesh.use_part(PART_CONE, &self.parts[PART_CONE], *at);
                    mesh.append_obj(text, *at, *turn);
                }
            }
        }
        self.append_part(&mut mesh, &entries, PART_MIC_HEAD, false, old_mic);
        self.append_part(&mut mesh, &entries, PART_NEON, true, old_mic);
        self.triangles = mesh.v.len() / 3;
        self.stage = Some(mesh.build());
        self.beams = Some(self.build_beams());
        let skin = self.parts[PART_KICK_SKIN].pivot;
        self.ring = [skin[0], skin[2]];
        eprintln!(
            "[GhostBand] stage mesh: {} triangles, Blender meshes",
            self.triangles
        );
        let points = self.build_strike_points(&entries);
        if let Err(e) = self.cast.load(data!("hands/ghost_hands.json")) {
            eprintln!("[GhostBand] character skipped: {e}");
        }
        self.cast.finish();
        let lane_parts = self.cast.lane_parts.clone();
        self.performer.cast(&self.cast.limbs, points, &lane_parts);
        self.performer.reset(&mut self.cast.limbs, self.time);
    }

    fn entry_for<'a>(&self, entries: &'a Value, part: usize) -> Option<&'a Value> {
        self.parts[part]
            .names
            .split('|')
            .find_map(|n| entries.get(n))
    }

    fn rest_rotation(entry: &Value) -> Option<[f32; 4]> {
        let rest = entry.get("rest_rotation")?;
        let axis = unit(triple(rest, "axis")?);
        let degrees = rest.get("degrees")?.as_f64()? as f32;
        Some([axis[0], axis[1], axis[2], degrees.to_radians()])
    }

    /// Pivots, rest rotations, motion axes and radii from the manifest.
    /// Motion axes are in the part's own frame, so they turn with it.
    fn read_pivots(&mut self, entries: &Value) {
        for i in 0..PART_COUNT {
            let Some(entry) = self.entry_for(entries, i).cloned() else {
                continue;
            };
            let part = &mut self.parts[i];
            if let Some(p) = triple(&entry, "pivot") {
                part.pivot = p;
            }
            if let Some(t) = Self::rest_rotation(&entry) {
                part.turn = t;
            }
            let motion = entry.get("motion");
            let mut axis = motion
                .and_then(|m| triple(m, "axis"))
                .or_else(|| triple(&entry, "axis"));
            let pushes = i == PART_KICK_SKIN || i == PART_SNARE_SKIN || i == PART_CONE;
            if pushes {
                if let Some(r) = entry.get("radius").and_then(|r| r.as_f64()) {
                    part.bulge_radius = r as f32;
                }
            }
            let kind = motion
                .and_then(|m| m.get("type"))
                .and_then(|t| t.as_str())
                .unwrap_or("");
            let swings = kind == "swing" || kind == "wobble";
            if !pushes && !swings {
                axis = None; // e.g. the hi-hat "slide": keep the scene's own tilt axis
            }
            let num = |k: &str| {
                motion
                    .and_then(|m| m.get(k))
                    .and_then(|v| v.as_f64())
                    .map(|v| v as f32)
            };
            if let Some(v) = num("max_bulge") {
                part.most_push = v;
            }
            if let Some(v) = num("travel") {
                part.most_push = v;
            }
            if let Some(v) = num("max_degrees") {
                part.most_swing = v.to_radians();
            }
            if let Some(a) = axis {
                let t = turned(a, part.turn_axis(), part.turn[3]);
                if pushes {
                    part.push = unit(t);
                } else {
                    part.axis = unit(t);
                }
            }
            if let Some(v) = num("strike_degrees") {
                part.strike_sign = if v < 0.0 { -1.0 } else { 1.0 };
            }
            if i == PART_BEATER {
                part.rest_angle = 0.0; // Blender bakes the lean into rest_rotation
            }
        }
        // speaker cone centres (cones, their beam and rim colours)
        if let Some(instances) = entries
            .get("speaker_cone")
            .and_then(|c| c.get("instances"))
            .and_then(|i| i.as_array())
        {
            if !instances.is_empty() {
                self.cone_centres.clear();
                self.cone_turns.clear();
                for inst in instances {
                    let at = if inst.is_object() {
                        triple(inst, "pivot")
                    } else {
                        inst.as_array().and_then(|a| {
                            Some([
                                a.first()?.as_f64()? as f32,
                                a.get(1)?.as_f64()? as f32,
                                a.get(2)?.as_f64()? as f32,
                            ])
                        })
                    };
                    self.cone_centres.push(at.unwrap_or([0.0; 3]));
                    self.cone_turns
                        .push(Self::rest_rotation(inst).unwrap_or([0.0, 1.0, 0.0, 0.0]));
                }
                // the cones all face the same way: the first one's turn aims the shared push
                let t = self.cone_turns[0];
                let cones = &mut self.parts[PART_CONE];
                cones.push = unit(turned(cones.push, [t[0], t[1], t[2]], t[3]));
            }
        }
    }

    fn append_part(
        &self,
        mesh: &mut MeshBuilder,
        entries: &Value,
        i: usize,
        stage_coordinates: bool,
        old_mic: [f32; 3],
    ) {
        let Some(entry) = self.entry_for(entries, i) else {
            return;
        };
        let Some(file) = entry.get("file").and_then(|f| f.as_str()) else {
            return;
        };
        let Some(text) = mesh_file(file) else {
            eprintln!("[GhostBand] missing {file}");
            return;
        };
        let part = &self.parts[i];
        mesh.use_part(i, part, part.pivot);
        let before = mesh.v.len();
        let offset = if stage_coordinates {
            [0.0; 3]
        } else {
            part.pivot
        };
        mesh.append_obj(text, offset, part.turn);
        if stage_coordinates {
            // the mic stand in static.obj and neon.obj moves with the mic
            for v in &mut mesh.v[before..] {
                if dist(v.p[0], v.p[2], old_mic[0], old_mic[2]) > MIC_STAND_RADIUS {
                    continue;
                }
                v.p[0] += MIC_SHIFT_X;
                v.p[2] += MIC_SHIFT_Z;
                v.pivot[0] += MIC_SHIFT_X;
                v.pivot[2] += MIC_SHIFT_Z;
            }
            self.group_by_nearest_instrument(mesh, before);
        }
        if entry.get("emissive").and_then(|e| e.as_bool()) == Some(true) {
            for v in &mut mesh.v[before..] {
                v.look[1] = 1.0;
            }
        }
    }

    /// Each still vertex takes the rim colour of the instrument it stands closest to.
    fn group_by_nearest_instrument(&self, mesh: &mut MeshBuilder, from: usize) {
        let kit = self.parts[PART_SNARE_SKIN].pivot;
        let speaker = self.cone_centres[0];
        let mic = self.parts[PART_MIC_HEAD].pivot;
        for v in &mut mesh.v[from..] {
            let (x, z) = (v.p[0], v.p[2]);
            let mut group = GROUP_STAGE;
            let mut nearest = 1.6;
            let to_kit = dist(x, z, kit[0], kit[2]);
            if to_kit < nearest {
                nearest = to_kit;
                group = GROUP_KIT;
            }
            let to_speakers = dist(x, z, speaker[0], speaker[2]);
            if to_speakers < nearest {
                nearest = to_speakers;
                group = GROUP_SPEAKERS;
            }
            if dist(x, z, mic[0], mic[2]) < nearest {
                group = GROUP_MIC;
            }
            v.look[0] = group as f32;
        }
    }

    /// The stage platform with a neon front edge.
    fn build_floor(&self, mesh: &mut MeshBuilder) {
        let (left, right, back, front, thick, strip) = (-4.6, 4.6, -3.2, 2.3, 0.35, 0.03);
        let p = &self.parts;
        mesh.use_part(PART_FLOOR, &p[PART_FLOOR], p[PART_FLOOR].pivot);
        mesh.colour(0x0f0c13);
        mesh.quad(
            [left, 0.0, front],
            [right, 0.0, front],
            [right, 0.0, back],
            [left, 0.0, back],
        );
        mesh.use_part(PART_STATIC, &p[PART_STATIC], p[PART_STATIC].pivot);
        mesh.group = GROUP_STAGE;
        mesh.colour(0x0c0a10);
        mesh.quad(
            [left, -thick, front],
            [right, -thick, front],
            [right, 0.0, front],
            [left, 0.0, front],
        );
        mesh.use_part(PART_NEON, &p[PART_NEON], p[PART_NEON].pivot);
        mesh.emissive = true;
        mesh.colour(0xffffff);
        mesh.cuboid(
            [0.0, -strip, front + strip / 2.0],
            right - left,
            strip,
            strip,
        );
        mesh.cuboid(
            [0.0, strip / 2.0, back + 1.1],
            right - left - 1.2,
            strip,
            strip,
        );
    }

    /// Three soft light cones hanging from an unseen truss, one per instrument.
    fn build_beams(&self) -> Mesh {
        let (truss, floor_r, source_r, sides) = (4.4, 0.95, 0.06, 20);
        let snare = self.parts[PART_SNARE_SKIN].pivot;
        let mic = self.parts[PART_MIC_HEAD].pivot;
        let targets = [
            [snare[0] - 0.2, snare[2] + 0.2],
            [self.cone_centres[0][0], self.cone_centres[0][2] + 0.4],
            [mic[0], mic[2]],
        ];
        let source_x = [0.4, -0.5, -0.3];
        let mut m = Mesh::new(&[("position", 4), ("normal", 3), ("beam", 2)]);
        for (beam, t) in targets.iter().enumerate() {
            let (top_x, top_z) = (t[0] + source_x[beam], t[1] - 0.8);
            for i in 0..sides {
                let a0 = TWO_PI * i as f32 / sides as f32;
                let a1 = TWO_PI * (i + 1) as f32 / sides as f32;
                let ring = [
                    [
                        top_x + a0.cos() * source_r,
                        truss,
                        top_z + a0.sin() * source_r,
                        0.0,
                        a0.cos(),
                        a0.sin(),
                    ],
                    [
                        t[0] + a0.cos() * floor_r,
                        0.0,
                        t[1] + a0.sin() * floor_r,
                        1.0,
                        a0.cos(),
                        a0.sin(),
                    ],
                    [
                        t[0] + a1.cos() * floor_r,
                        0.0,
                        t[1] + a1.sin() * floor_r,
                        1.0,
                        a1.cos(),
                        a1.sin(),
                    ],
                    [
                        top_x + a1.cos() * source_r,
                        truss,
                        top_z + a1.sin() * source_r,
                        0.0,
                        a1.cos(),
                        a1.sin(),
                    ],
                ];
                for k in [0, 1, 2, 0, 2, 3] {
                    let r = ring[k];
                    m.push(&[r[0], r[1], r[2], 1.0, r[4], 0.0, r[5], beam as f32, r[3]]);
                }
            }
        }
        m
    }

    /// Where sticks land: the manifest's "strike" per part, or a guess.
    fn build_strike_points(&mut self, entries: &Value) -> Vec<StrikePoint> {
        let names = ["snare_skin", "hihat_top", "crash"];
        let part_of = [PART_SNARE_SKIN, PART_HIHAT, PART_CYMBAL];
        let guesses = [[0.0, 0.0, -0.04], [0.0, 0.02, -0.1], [0.0, 0.0, -0.19]];
        self.strike_parts = part_of.to_vec();
        (0..names.len())
            .map(|i| {
                let part = &self.parts[part_of[i]];
                let strike = entries
                    .get(names[i])
                    .and_then(|e| e.get("strike"))
                    .filter(|s| !s.is_null());
                let point = strike.and_then(|s| triple(s, "point")).unwrap_or_else(|| {
                    let l = turned(guesses[i], part.turn_axis(), part.turn[3]);
                    [
                        part.pivot[0] + l[0],
                        part.pivot[1] + l[1],
                        part.pivot[2] + l[2],
                    ]
                });
                let normal = strike
                    .and_then(|s| triple(s, "normal"))
                    .unwrap_or_else(|| turned([0.0, 1.0, 0.0], part.turn_axis(), part.turn[3]));
                StrikePoint::new(names[i], point, normal)
            })
            .collect()
    }

    // ── every frame ────────────────────────────────────────────────────────

    fn listen(&mut self, f: &Frame, dt: f32) {
        let a = f.audio;
        let new_tick = f.clock.new_tick();
        for s in [
            &mut self.kick_skin,
            &mut self.beater,
            &mut self.snare_skin,
            &mut self.hihat,
            &mut self.cymbal,
        ] {
            s.advance(dt);
        }
        let fade = (-dt * FLASH_FADE_PER_SECOND).exp();
        self.kick_flash *= fade;
        self.snare_flash *= fade;
        self.hats_flash *= fade;
        self.ring_age += dt;
        let l = &a.lanes;
        self.kick_trust.update(&l.kick, dt, new_tick);
        self.snare_trust.update(&l.snare, dt, new_tick);
        self.hats_trust.update(&l.hats, dt, new_tick);
        self.bass_trust.update(&l.bass_line, dt, new_tick);
        self.vocal_trust.update(&l.vocals, dt, new_tick);
        let strength = self.params[1].value;
        // before the band plays along, the kick drum reacts to detected kicks
        if self.kick_trust.hit_now && !self.performer.kick_from_grid() {
            let sure = 0.25 + 0.75 * self.kick_trust.trust;
            self.kick_skin.strike(KICK_SKIN_PUSH * strength * sure);
            self.beater.strike(BEATER_SWING * strength.min(1.2) * sure);
            self.kick_flash = self.kick_flash.max(sure);
            self.ring_age = 0.0;
            self.ring_strength = sure;
        }
        self.perform(f, dt);
        self.play_scheduled_kick(dt, strength);
        // speaker cones follow the bass line (the kick shoves them too)
        let b = &self.bass_trust;
        let bass = (b.lift() * (UNSURE_DRIFT + (1.0 - UNSURE_DRIFT) * b.calmness()) * b.presence()
            + KICK_SHARE_OF_CONES * self.kick_flash)
            .clamp(0.0, 1.0);
        let rate = if bass > self.cone_push {
            CONE_ATTACK_PER_SECOND
        } else {
            CONE_RELEASE_PER_SECOND
        };
        self.cone_push += (bass - self.cone_push) * (1.0 - (-dt * rate).exp());
        self.camera_orbit = lerp(
            self.camera_orbit,
            self.params[0].value,
            f.clock.ease(CAMERA_FOLLOW),
        );
    }

    /// Lanes -> strokes -> instrument reactions, then aim every limb.
    fn perform(&mut self, f: &Frame, dt: f32) {
        for (i, &pi) in self.strike_parts.iter().enumerate() {
            let p = &self.parts[pi];
            let angle = self.swing[pi * 4 + 3];
            self.performer.points[i].follow(p.pivot, p.axis, angle);
        }
        let a = f.audio;
        let strength = self.params[1].value;
        self.master_average +=
            (a.master - self.master_average) * (1.0 - (-dt * MASTER_AVERAGE_PER_SECOND).exp());
        let accent = self.kick_trust.hit_now
            && self.kick_trust.trust > ACCENT_TRUST
            && a.master - self.master_average > ACCENT_LIFT
            && self.time - self.last_crash > CRASH_REST_SECONDS;
        if accent {
            self.last_crash = self.time;
        }
        let mut hits = [false; LANE_COUNT];
        hits[LANE_SNARE] = self.snare_trust.hit_now;
        hits[LANE_HATS] = self.hats_trust.hit_now;
        hits[LANE_ACCENT] = accent;
        let mut trust = [0.0; LANE_COUNT];
        trust[LANE_SNARE] = self.snare_trust.trust;
        trust[LANE_HATS] = self.hats_trust.trust;
        trust[LANE_ACCENT] = self.kick_trust.trust.max(self.hats_trust.trust);
        let lane_strength = trust.map(|t| (0.25 + 0.75 * t) * strength.min(1.2));
        self.performer.update(
            &mut self.cast.limbs,
            a,
            f.clock.new_tick(),
            self.time,
            dt,
            &hits,
            &lane_strength,
            self.kick_trust.hit_now,
            strength,
        );
        let sound = self.performer.sound_now;
        let (snare, hats, crash) = (sound[LANE_SNARE], sound[LANE_HATS], sound[LANE_ACCENT]);
        if snare > 0.0 {
            self.snare_skin.strike(SNARE_SKIN_PUSH * snare);
            self.snare_flash = self.snare_flash.max(snare);
        }
        if hats > 0.0 {
            self.hihat.strike(HIHAT_TILT * hats);
            let away = if self.cymbal.offset > 0.0 { -1.0 } else { 1.0 };
            self.cymbal
                .strike(CYMBAL_TILT * CYMBAL_SHARE_OF_HATS * hats * away);
            self.hats_flash = self.hats_flash.max(hats);
        }
        if crash > 0.0 {
            let away = if self.cymbal.offset > 0.0 { -1.0 } else { 1.0 };
            self.cymbal.strike(CRASH_TILT * crash * away);
            self.hats_flash = self.hats_flash.max(crash);
        }
    }

    /// Playing along: each spring is struck that much BEFORE the planned
    /// contact, so beater and skin meet on the beat.
    fn play_scheduled_kick(&mut self, dt: f32, strength: f32) {
        let p = &self.performer;
        let slot = p.kick_slot;
        let half_frame = dt * 0.5;
        if slot != NO_SLOT {
            if slot != self.kick_swung_for && self.time + half_frame >= p.kick_at - self.beater_lead
            {
                self.beater
                    .strike(BEATER_SWING * strength.min(1.2) * p.kick_strength);
                self.kick_swung_for = slot;
            }
            if slot != self.kick_skin_for
                && self.time + half_frame >= p.kick_at - self.kick_skin_lead
            {
                self.kick_skin
                    .strike(KICK_SKIN_PUSH * strength * p.kick_strength);
                self.kick_skin_for = slot;
            }
        }
        let kick = p.kick_contact_now;
        if kick > 0.0 {
            self.kick_flash = self.kick_flash.max(kick);
            self.ring_age = 0.0;
            self.ring_strength = kick;
        }
    }

    fn fill_uniforms(&mut self, master: f32) {
        let strength = self.params[1].value;
        for (i, p) in self.parts.iter().enumerate() {
            self.swing[i * 4..i * 4 + 4].copy_from_slice(&[p.axis[0], p.axis[1], p.axis[2], 0.0]);
            self.push[i * 4..i * 4 + 4].copy_from_slice(&[p.push[0], p.push[1], p.push[2], 0.0]);
            self.part_glow[i] = 0.0;
        }
        let limit = |m: f32, d: f32| if m > 0.0 { m } else { d };
        let (kt, st, ht) = (&self.kick_trust, &self.snare_trust, &self.hats_trust);
        // unsure lanes still drift with their slow average, but gently
        let kick_drift =
            (1.0 - kt.trust) * UNSURE_DRIFT * kt.soft_level * SKIN_MOST_BULGE * strength;
        let snare_drift =
            (1.0 - st.trust) * UNSURE_DRIFT * st.soft_level * SKIN_MOST_BULGE * strength;
        let kick_most = limit(self.parts[PART_KICK_SKIN].most_push, SKIN_MOST_BULGE);
        let snare_most = limit(self.parts[PART_SNARE_SKIN].most_push, SKIN_MOST_BULGE);
        self.push[PART_KICK_SKIN * 4 + 3] =
            (self.kick_skin.offset + kick_drift).clamp(-kick_most * 0.5, kick_most);
        self.push[PART_SNARE_SKIN * 4 + 3] =
            (self.snare_skin.offset + snare_drift).clamp(-snare_most * 0.5, snare_most);
        self.push[PART_CONE * 4 + 3] = self.cone_push
            * limit(self.parts[PART_CONE].most_push, CONE_TRAVEL)
            * strength.min(1.4);
        let beater = &self.parts[PART_BEATER];
        self.swing[PART_BEATER * 4 + 3] =
            beater.rest_angle + beater.strike_sign * self.beater.offset.max(BEATER_FURTHEST_BACK);
        let hihat_most = limit(self.parts[PART_HIHAT].most_swing, CYMBAL_MOST_TILT);
        let cymbal_most = limit(self.parts[PART_CYMBAL].most_swing, CYMBAL_MOST_TILT);
        self.swing[PART_HIHAT * 4 + 3] = self.hihat.offset.clamp(-hihat_most, hihat_most);
        self.swing[PART_CYMBAL * 4 + 3] = self.cymbal.offset.clamp(-cymbal_most, cymbal_most);

        // glow: a sure hit flashes; an unsure lane glows softly
        let breath = 0.5 + 0.5 * (TWO_PI * self.time / IDLE_BREATH_SECONDS).sin();
        let g = &mut self.part_glow;
        g[PART_KICK_SKIN] = self.kick_flash + (1.0 - kt.trust) * 0.5 * kt.soft_level;
        g[PART_BEATER] = self.kick_flash * 0.6;
        g[PART_SNARE_SKIN] = self.snare_flash + (1.0 - st.trust) * 0.5 * st.soft_level;
        g[PART_HIHAT] = self.hats_flash + (1.0 - ht.trust) * 0.4 * ht.soft_level;
        g[PART_CYMBAL] = self.hats_flash * 0.7 + (1.0 - ht.trust) * 0.3 * ht.soft_level;
        g[PART_CONE] = self.cone_push * 0.8;
        let vt = &self.vocal_trust;
        let voice = 0.25 * vt.soft_level + 0.75 * vt.lift();
        g[PART_MIC_HEAD] = 2.2 * voice * (UNSURE_DRIFT + (1.0 - UNSURE_DRIFT) * vt.calmness());
        for v in g.iter_mut() {
            *v *= strength.min(1.4);
        }
        // neon colours: kit at the chosen hue, speakers opposite, mic in between
        let h = self.params[2].value;
        let gc = &mut self.group_colour;
        neon(gc, GROUP_KIT, h, 0.8, 1.0, 0.35 + 0.15 * breath);
        neon(
            gc,
            GROUP_SPEAKERS,
            h - 0.36,
            0.85,
            1.0,
            0.3 + 0.4 * self.cone_push,
        );
        neon(gc, GROUP_MIC, h + 0.24, 0.7, 1.0, 0.3 + 0.15 * breath);
        neon(gc, GROUP_STAGE, h - 0.12, 0.6, 0.9, 0.25 + 0.25 * master);
        let mic_glow = self.part_glow[PART_MIC_HEAD];
        neon(
            &mut self.beam_colour,
            0,
            h,
            0.7,
            1.0,
            0.1 + 0.35 * self.kick_flash + 0.05 * breath,
        );
        neon(
            &mut self.beam_colour,
            1,
            h - 0.36,
            0.7,
            1.0,
            0.08 + 0.3 * self.cone_push,
        );
        neon(
            &mut self.beam_colour,
            2,
            h + 0.24,
            0.5,
            1.0,
            0.08 + 0.35 * mic_glow / 2.2,
        );
        neon(&mut self.ghost_tint, 0, h + GHOST_HUE_SHIFT, 0.55, 1.0, 0.0);
    }

    fn render(&mut self, pg: &mut Painter, master: f32) {
        let t = self.time;
        let yaw = CAMERA_SIDE_ANGLE
            + self.camera_orbit * CAMERA_ORBIT_RANGE
            + CAMERA_SWAY * (TWO_PI * t / SWAY_SECONDS).sin();
        let height = CAMERA_HEIGHT + CAMERA_HEIGHT_SWAY * (TWO_PI * t / HEIGHT_SECONDS).sin();
        let distance =
            CAMERA_DISTANCE + CAMERA_DISTANCE_SWAY * (TWO_PI * t / DISTANCE_SECONDS).sin();
        let look_x = LOOK_CENTRE + LOOK_WANDER * (TWO_PI * t / WANDER_SECONDS).sin();
        // aim a little to the right of the band, so it sits off-centre
        let (right_x, right_z) = (yaw.cos(), -yaw.sin());
        let (aim_x, aim_z) = (
            look_x + right_x * COMPOSITION_SHIFT,
            LOOK_DEPTH + right_z * COMPOSITION_SHIFT,
        );
        let (eye_x, eye_z) = (
            look_x + yaw.sin() * distance,
            LOOK_DEPTH + yaw.cos() * distance,
        );
        let haze = self.params[3].value;

        pg.push_style();
        pg.background(Rgba::gray(0.0));
        let (pw, ph) = pg.pixel_size();
        let (w, h) = (pg.width(), pg.height());
        let b = &mut self.backdrop_shader;
        b.set("resolution", &[pw, ph]);
        b.set("look", &[t, haze, yaw, master]);
        b.set("kitColour", &self.group_colour[0..3]);
        b.set("speakerColour", &self.group_colour[4..7]);
        pg.no_stroke();
        pg.fill(Rgba::gray(255.0));
        pg.shader_rect(&mut self.backdrop_shader, 0.0, 0.0, w, h);

        // stage coordinates are Y up in metres; Processing is Y down, so flip once
        pg.begin_3d();
        pg.push_matrix();
        pg.perspective(FIELD_OF_VIEW, w / h, NEAR_CLIP, FAR_CLIP);
        pg.camera(
            eye_x,
            -height,
            eye_z,
            aim_x,
            -LOOK_HEIGHT,
            aim_z,
            0.0,
            1.0,
            0.0,
        );
        pg.scale3(1.0, -1.0, 1.0);
        let s = &mut self.stage_shader;
        s.set("swing", &self.swing);
        s.set("push", &self.push);
        s.set("partGlow", &self.part_glow);
        s.set("groupColour", &self.group_colour);
        let fade = (-self.ring_age * RING_FADE_PER_SECOND).exp() * self.params[1].value.min(1.4);
        s.set(
            "ring",
            &[
                self.ring[0],
                self.ring[1],
                self.ring_age * RING_SPEED,
                self.ring_strength * fade,
            ],
        );
        s.set1("haze", haze);
        if let Some(stage) = self.stage.as_mut() {
            pg.shader_mesh(&mut self.stage_shader, stage);
        }
        // ghosts and light beams add on top like light: solid drums still
        // hide them, but they never hide anything
        pg.blend_mode(Blend::Add);
        pg.depth_mask(false);
        let g = &mut self.ghost_shader;
        g.set("tint", &self.ghost_tint[0..3]);
        g.set(
            "look",
            &[t, self.performer.presence, haze, self.params[4].value],
        );
        g.set("boneRows", &self.cast.rows);
        g.set("boneGlow", &self.cast.glow);
        if let Some(m) = self.cast.mesh.as_mut() {
            pg.shader_mesh(&mut self.ghost_shader, m);
        }
        self.beam_shader.set("beamColour", &self.beam_colour);
        self.beam_shader.set1("haze", haze);
        if let Some(m) = self.beams.as_mut() {
            pg.shader_mesh(&mut self.beam_shader, m);
        }
        pg.depth_mask(true);
        pg.blend_mode(Blend::Blend);
        pg.pop_matrix();
        pg.end_3d();
        pg.pop_style();
    }

    /// Everything plays at once: a ghostly "boo".
    fn spook(&mut self) {
        let r = self.params[1].value;
        self.kick_skin.strike(KICK_SKIN_PUSH * r);
        self.beater.strike(BEATER_SWING);
        self.snare_skin.strike(SNARE_SKIN_PUSH * r);
        self.hihat.strike(HIHAT_TILT * r);
        self.cymbal.strike(CYMBAL_TILT * r);
        self.kick_flash = 1.0;
        self.snare_flash = 1.0;
        self.hats_flash = 1.0;
        self.ring_age = 0.0;
        self.ring_strength = 1.0;
        self.performer.spook(&self.cast.limbs, self.time);
    }
}

impl Scene for GhostBandScene {
    fn name(&self) -> &'static str {
        "GhostBandScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        for s in [
            &mut self.kick_skin,
            &mut self.beater,
            &mut self.snare_skin,
            &mut self.hihat,
            &mut self.cymbal,
        ] {
            s.reset();
        }
        for t in [
            &mut self.kick_trust,
            &mut self.snare_trust,
            &mut self.hats_trust,
            &mut self.bass_trust,
            &mut self.vocal_trust,
        ] {
            *t = LaneTrust::default();
        }
        self.time = 0.0;
        self.cone_push = 0.0;
        self.kick_flash = 0.0;
        self.snare_flash = 0.0;
        self.hats_flash = 0.0;
        self.ring_strength = 0.0;
        self.ring_age = 99.0;
        self.camera_orbit = self.params[0].value;
        self.master_average = 0.0;
        self.last_crash = -99.0;
        self.kick_swung_for = NO_SLOT;
        self.kick_skin_for = NO_SLOT;
        self.beater_lead = seconds_to_peak(BEATER_HERTZ, BEATER_DAMPING);
        self.kick_skin_lead = seconds_to_peak(KICK_SKIN_HERTZ, KICK_SKIN_DAMPING);
        if self.stage.is_none() {
            self.build_stage();
        } else {
            self.performer.reset(&mut self.cast.limbs, self.time);
        }
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        if self.stage.is_none() {
            self.on_enter();
        }
        let dt = f.clock.frame_seconds;
        self.time += dt;
        self.listen(f, dt);
        self.fill_uniforms(f.audio.master);
        self.cast.pose();
        self.render(pg, f.audio.master);
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        self.params[0].nudge_norm((2.0 * c.lx / w - 1.0) * 0.02);
        self.params[1].nudge_norm((1.0 - 2.0 * c.ry / h) * 0.016);
        self.params[2].nudge_norm((2.0 * c.rx / w - 1.0) * 0.008);
        if c.a.pressed {
            self.spook();
        }
    }

    fn claims_key(&self, k: char) -> bool {
        " jlkuyrx".contains(k)
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            ' ' => self.spook(),
            'j' => self.params[0].nudge_norm(-0.08),
            'l' => self.params[0].nudge_norm(0.08),
            'k' => self.params[2].nudge_norm(-0.04),
            'u' => self.params[2].nudge_norm(0.04),
            'y' => self.params[1].nudge_norm(-0.1),
            'r' => self.params[1].nudge_norm(0.1),
            'x' => self.params.iter_mut().for_each(|p| p.reset()),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        let g = &self.performer.groove;
        vec![
            "Ghost Band   Blender stage".into(),
            format!(
                "trust  kick {:.2}  snare {:.2}  hats {:.2}",
                self.kick_trust.trust, self.snare_trust.trust, self.hats_trust.trust
            ),
            format!(
                "ghosts {}, {} limbs, {} triangles",
                self.cast.source,
                self.cast.limbs.len(),
                self.cast.triangles
            ),
            format!("drummer {}", self.performer.status()),
            format!(
                "groove  hats {}  snare {}  kick {}   (x learned, o basic)",
                g.pattern_line(LEARN_HATS),
                g.pattern_line(LEARN_SNARE),
                g.pattern_line(LEARN_KICK)
            ),
            "Space boo   j/l orbit   k/u hue   y/r response   x reset".into(),
        ]
    }
}
