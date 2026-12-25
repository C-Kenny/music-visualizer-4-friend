//! ClaudeLoomScene.pde + ClaudeLoomPictures.pde: the song weaves itself
//! into cloth. Jacquard's loom (1804) read punched cards to choose which
//! warp threads lift for each pass of the shuttle; here the music punches
//! the cards. 144 warp threads (three per spectrum band) vibrate with their
//! band; on every beat subdivision the shed opens, a glowing shuttle carries
//! a weft thread across and the reed beats it in. The weft's colour is the
//! loudest instrument, its brightness the loudness; in Jacquard weave the
//! loud bands pick the lifts, so the cloth becomes a woven spectrogram.
//! Left alone it changes weave, dye and camera with the song's phrases,
//! weaves pictures (the friend's emblem first) and the song title once.

use super::raster::{self, Path, Raster};
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Image, Kind, Painter, Rgba, put_argb};
use crate::hud::scene_hud;
use crate::input::Pad;
use crate::rng::Rng;

const WARP_COUNT: usize = 144;
const CLOTH_ROWS: usize = 360;
const CELL_PX: usize = 4;
const CLOTH_WIDTH: f32 = 1200.0;
const PICK_DEPTH: f32 = 9.0;
const CLOTH_LENGTH: f32 = CLOTH_ROWS as f32 * PICK_DEPTH;
const WARP_LENGTH: f32 = 640.0;
const HEDDLE_AT: f32 = 0.45;
const SHED_HEIGHT: f32 = 48.0;
const LOWERED_SHARE: f32 = 0.55;
const REED_REST_AT: f32 = 0.24;
const SHUTTLE_BEHIND_REED: f32 = 26.0;
const SHUTTLE_OVERSHOOT: f32 = 80.0;
const WARP_SEGMENTS: usize = 12;
const MESH_COLUMNS: usize = 16;
const MESH_ROWS: usize = 56;
const MESH_NEAR_DENSITY: f32 = 1.8;
const SHED_OPEN_END: f32 = 0.18;
const SHUTTLE_START: f32 = 0.12;
const SHUTTLE_END: f32 = 0.70;
const BEAT_IN_START: f32 = 0.80;
const REED_BACK_END: f32 = 0.14;
const FALLBACK_BPM: f32 = 96.0;
const MOST_PICKS_PER_SECOND: f32 = 6.0;
const BAND_AVERAGE_FOLLOW: f32 = 0.015;
const LOUD_RATIO_JACQUARD: f32 = 1.12;
const LOUD_FLOOR: f32 = 0.035;
const QUIET_LANE_LEVEL: f32 = 0.08;
const LOUDNESS_FULL: f32 = 0.55;
const DARKEST_WEFT: f32 = 0.38;
const LOUDNESS_FOLLOW: f32 = 0.05;
const VIBRATION_GAIN: f32 = 26.0;
const PLUCK_DECAY: f32 = 0.94;
const SLOWEST_STRING_HZ: f32 = 2.2;
const FASTEST_STRING_HZ: f32 = 7.5;
const CLOTH_FLOW_EASE: f32 = 0.22;
const BILLOW_BASE: f32 = 7.0;
const BILLOW_BASS: f32 = 24.0;
const BILLOW_WAVELENGTH: f32 = 0.0034;
const BILLOW_SPEED: f32 = 1.1;
const FELL_CALM_LENGTH: f32 = 160.0;
const WIND_ROLL: f32 = 0.06;
const RIPPLE_SLOTS: usize = 6;
const RIPPLE_SPEED: f32 = 900.0;
const RIPPLE_HEIGHT: f32 = 34.0;
const RIPPLE_WIDTH: f32 = 110.0;
const RIPPLE_FADE: f32 = 1.1;
const FOG_START: f32 = 0.3;
const SLOPE_SHADING: f32 = 2.6;
const CLOTH_BASE_LIGHT: f32 = 220.0;
const SHEEN_LIGHT: f32 = 40.0;
const CAMERA_DISTANCE: f32 = 1500.0;
const CAMERA_TARGET_Z: f32 = -470.0;
const LOWEST_PITCH: f32 = 0.20;
const HIGHEST_PITCH: f32 = 0.95;
const FIELD_OF_VIEW: f32 = PI / 3.0;
const NEAR_CLIP: f32 = 5.0;
const FAR_CLIP: f32 = 9000.0;
const KICK_PUSH: f32 = 26.0;
const IDLE_SWAY: f32 = 0.05;
const IDLE_SWAY_SPEED: f32 = 0.045;
const BEATS_PER_SHOT: i32 = 32;
const SHOT_OFFSET_BEATS: i32 = 16;
const SHOT_GLIDE: f32 = 0.006;
const DUST_COUNT: usize = 240;
const DUST_SPREAD_X: f32 = 1100.0;
const DUST_TOP: f32 = -520.0;
const DUST_NEAR_Z: f32 = 420.0;
const DUST_FAR_Z: f32 = -2600.0;
const DUST_RISE: f32 = 6.0;
const DUST_WIND_DRIFT: f32 = 70.0;
const STICK_DEADZONE: f32 = 0.12;
const KNOB_STICK_RATE: f32 = 0.45;
const HANDS_OFF_SECONDS: f32 = 12.0;
const BEATS_PER_WEAVE_CHANGE: i32 = 32;
const BEATS_PER_DYE_CHANGE: i32 = 64;
const TITLE_AFTER_SECONDS: f32 = 20.0;
const BADGE_SECONDS: f32 = 4.0;
const CELL_SUPERSAMPLE: usize = 8;
const TITLE_HEIGHT_CELLS: usize = 12;
const LETTER_BUFFER_H: usize = TITLE_HEIGHT_CELLS * CELL_SUPERSAMPLE;
const LETTER_BUFFER_W: usize = 2400;
const LETTER_FILL: f32 = 0.92;
const CELL_INK_NEEDED: f32 = 0.42;
const MOST_SQUEEZE: f32 = 1.15;
const TITLE_MARGIN_CELLS: usize = 6;
const TITLE_PICKS_PER_ROW: usize = 2;
const TITLE_GAP_PICKS: usize = 3;
const TITLE_MOST_CHARS: usize = 28;
const PICTURE_COLUMNS: usize = 104;
const PICTURE_MOST_ROWS: usize = 140;
const PICTURE_GAP_PICKS: usize = 4;
const INK_INSIDE: f32 = 0.5;
const COLOURFUL: f32 = 70.0;
const BROCADE_LIFT: f32 = 1.35;
const NEUTRAL_MUSIC_SHARE: f32 = 0.5;
const SPARSE_TIE: i64 = 6;
const BEATS_PER_PICTURE: i32 = 128;
const PICTURE_BEAT_OFFSET: i32 = 16;
const SHAPE_SIZE: usize = 256;
const FEWEST_ROWS: usize = 8;
const PICTURE_STYLE_NAMES: [&str; 5] = ["own style", "damask", "song-filled", "brocade", "tonal"];
const WEAVE_NAMES: [&str; 6] = [
    "Jacquard (the music picks)",
    "Plain",
    "Twill",
    "Satin",
    "Herringbone",
    "Diamond twill",
];
const TWILL_REPEAT: i64 = 4;
const SATIN_REPEAT: i64 = 5;
const SATIN_STEP: i64 = 2;
const HERRINGBONE_BLOCK: i64 = 8;
const DIAMOND_BLOCK: i64 = 16;
const WARP_STRIPE_WIDTH: usize = 6;
const PICKS_PER_BEAT_CHOICES: [i32; 3] = [1, 2, 4];
const SCENE_KEYS: &str = "aAeEiIfFrRuUjJkK";
const SHOTS: [[f32; 2]; 5] = [
    [-0.28, 0.55],
    [1.15, 0.22],
    [0.10, 0.97],
    [-1.10, 0.30],
    [0.45, 0.62],
];

type Rgb = [f32; 3];

struct Dye {
    name: &'static str,
    sky: Rgb,
    horizon: Rgb,
    lamp: Rgb,
    warp: [Rgb; 4],
    /// kick, bass line, snare, hats, vocals
    weft: [Rgb; 5],
    quiet_weft: Rgb,
    title_weft: Rgb,
}

const DYES: [Dye; 5] = [
    Dye {
        name: "Claude",
        sky: [16.0, 12.0, 11.0],
        horizon: [46.0, 30.0, 24.0],
        lamp: [255.0, 178.0, 120.0],
        warp: [
            [58.0, 47.0, 41.0],
            [70.0, 56.0, 48.0],
            [46.0, 38.0, 34.0],
            [84.0, 64.0, 52.0],
        ],
        weft: [
            [217.0, 119.0, 87.0],
            [170.0, 78.0, 56.0],
            [242.0, 228.0, 208.0],
            [230.0, 184.0, 112.0],
            [205.0, 146.0, 150.0],
        ],
        quiet_weft: [96.0, 74.0, 62.0],
        title_weft: [255.0, 236.0, 205.0],
    },
    Dye {
        name: "Indigo",
        sky: [4.0, 7.0, 18.0],
        horizon: [18.0, 30.0, 58.0],
        lamp: [150.0, 190.0, 255.0],
        warp: [
            [26.0, 34.0, 70.0],
            [34.0, 46.0, 92.0],
            [20.0, 26.0, 52.0],
            [44.0, 58.0, 110.0],
        ],
        weft: [
            [236.0, 240.0, 255.0],
            [90.0, 150.0, 230.0],
            [250.0, 214.0, 120.0],
            [120.0, 220.0, 230.0],
            [235.0, 130.0, 120.0],
        ],
        quiet_weft: [58.0, 72.0, 120.0],
        title_weft: [255.0, 246.0, 220.0],
    },
    Dye {
        name: "Saffron and plum",
        sky: [14.0, 5.0, 13.0],
        horizon: [48.0, 16.0, 36.0],
        lamp: [255.0, 170.0, 80.0],
        warp: [
            [64.0, 22.0, 52.0],
            [84.0, 30.0, 66.0],
            [48.0, 16.0, 40.0],
            [100.0, 40.0, 70.0],
        ],
        weft: [
            [250.0, 168.0, 40.0],
            [200.0, 60.0, 110.0],
            [255.0, 226.0, 170.0],
            [255.0, 120.0, 70.0],
            [240.0, 150.0, 200.0],
        ],
        quiet_weft: [110.0, 52.0, 80.0],
        title_weft: [255.0, 230.0, 150.0],
    },
    Dye {
        name: "Neon jacquard",
        sky: [2.0, 2.0, 6.0],
        horizon: [14.0, 10.0, 30.0],
        lamp: [160.0, 120.0, 255.0],
        warp: [
            [22.0, 22.0, 34.0],
            [28.0, 26.0, 44.0],
            [18.0, 18.0, 28.0],
            [34.0, 30.0, 54.0],
        ],
        weft: [
            [255.0, 60.0, 170.0],
            [80.0, 120.0, 255.0],
            [240.0, 255.0, 255.0],
            [70.0, 255.0, 210.0],
            [255.0, 220.0, 60.0],
        ],
        quiet_weft: [60.0, 56.0, 96.0],
        title_weft: [255.0, 255.0, 255.0],
    },
    Dye {
        name: "Moss and ochre",
        sky: [6.0, 10.0, 7.0],
        horizon: [24.0, 36.0, 24.0],
        lamp: [230.0, 210.0, 140.0],
        warp: [
            [40.0, 52.0, 36.0],
            [52.0, 66.0, 44.0],
            [32.0, 42.0, 30.0],
            [62.0, 72.0, 46.0],
        ],
        weft: [
            [214.0, 160.0, 60.0],
            [120.0, 150.0, 70.0],
            [236.0, 230.0, 200.0],
            [190.0, 210.0, 120.0],
            [200.0, 120.0, 80.0],
        ],
        quiet_weft: [76.0, 90.0, 60.0],
        title_weft: [250.0, 240.0, 200.0],
    },
];

fn rgb(c: Rgb) -> Rgba {
    Rgba::rgb(c[0], c[1], c[2])
}
fn saturation(c: Rgb) -> f32 {
    let mx = c[0].max(c[1]).max(c[2]);
    let mn = c[0].min(c[1]).min(c[2]);
    if mx <= 0.0 {
        0.0
    } else {
        (mx - mn) / mx * 255.0
    }
}
fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    [
        lerp(a[0], b[0], t),
        lerp(a[1], b[1], t),
        lerp(a[2], b[2], t),
    ]
}

struct Picture {
    name: String,
    image: Raster,
    ink: Option<(usize, Vec<Vec<f32>>, Vec<Vec<Rgb>>)>,
}

/// The friend's Halo 3 emblem from the vector layers of core/Emblem.pde,
/// white points over the red rotor, with the rotor's centre left open.
fn draw_emblem() -> Raster {
    let mut r = Raster::new(SHAPE_SIZE, SHAPE_SIZE);
    let k = SHAPE_SIZE as f32 / 70.0;
    let c = SHAPE_SIZE as f32 / 2.0;
    let at = |x: f32, y: f32| (c + x * k, c + y * k);
    let mut points = Vec::new();
    for i in 0..4 {
        let a = i as f32 * HALF_PI;
        let (s, co) = (a.sin(), a.cos());
        let rot = |x: f32, y: f32| at(x * co - y * s, x * s + y * co);
        points.push(vec![
            rot(-34.38, -34.38),
            rot(-15.8, -30.0),
            rot(-4.57, -4.57),
            rot(-30.0, -15.8),
        ]);
    }
    r.fill(&points, [221.0 / 255.0, 219.0 / 255.0, 220.0 / 255.0, 1.0]);
    let start = at(-11.46, -29.96);
    let mut p = Path::start(start.0, start.1);
    for blade in 0..8 {
        let angle = blade as f32 * PI / 4.0;
        let (c1, s1) = (angle.cos(), angle.sin());
        p.cubic(
            at(-4.87 * c1 + 29.72 * s1, -4.87 * s1 - 29.72 * c1),
            at(3.43 * c1 + 22.42 * s1, 3.43 * s1 - 22.42 * c1),
            at(7.72 * c1 + 18.38 * s1, 7.72 * s1 - 18.38 * c1),
        );
        let (c2, s2) = ((angle + PI / 4.0).cos(), (angle + PI / 4.0).sin());
        p.quad(
            at(-6.12 * c2 + 27.2 * s2, -6.12 * s2 - 27.2 * c2),
            at(-11.46 * c2 + 29.96 * s2, -11.46 * s2 - 29.96 * c2),
        );
    }
    // the opposite winding leaves the four point tips showing through
    let hole: Vec<(f32, f32)> = (0..128)
        .map(|i| {
            let a = -TWO_PI * i as f32 / 128.0;
            at(14.08 * a.cos(), 14.08 * a.sin())
        })
        .collect();
    r.fill(
        &[p.pts, hole],
        [155.0 / 255.0, 50.0 / 255.0, 50.0 / 255.0, 1.0],
    );
    r
}

fn draw_shape(which: usize) -> Raster {
    let mut r = Raster::new(SHAPE_SIZE, SHAPE_SIZE);
    let s = SHAPE_SIZE as f32;
    let c = s / 2.0;
    let white = [1.0, 1.0, 1.0, 1.0];
    match which {
        0 => {
            let mut p = Path::start(c, s * 0.30);
            p.cubic((c, s * 0.10), (s * 0.05, s * 0.12), (s * 0.08, s * 0.40));
            p.cubic((s * 0.10, s * 0.60), (c, s * 0.78), (c, s * 0.92));
            p.cubic((c, s * 0.78), (s * 0.90, s * 0.60), (s * 0.92, s * 0.40));
            p.cubic((s * 0.95, s * 0.12), (c, s * 0.10), (c, s * 0.30));
            r.fill(&[p.pts], white);
        }
        1 => {
            let star: Vec<(f32, f32)> = (0..10)
                .map(|i| {
                    let rr = if i % 2 == 0 { 0.46 } else { 0.19 } * s;
                    let a = -HALF_PI + i as f32 * TWO_PI / 10.0;
                    (c + rr * a.cos(), c + rr * a.sin())
                })
                .collect();
            r.fill(&[star], white);
        }
        2 => {
            r.fill(&[raster::ellipse(c, c, s * 0.34, s * 0.34)], white);
            for i in 0..12 {
                let (a, w) = (i as f32 * TWO_PI / 12.0, 0.09);
                let tri = vec![
                    (c + s * 0.2 * (a - w).cos(), c + s * 0.2 * (a - w).sin()),
                    (c + s * 0.2 * (a + w).cos(), c + s * 0.2 * (a + w).sin()),
                    (c + s * 0.48 * a.cos(), c + s * 0.48 * a.sin()),
                ];
                r.fill(&[tri], white);
            }
        }
        3 => {
            r.fill(&[raster::ellipse(c, c, s * 0.84, s * 0.84)], white);
            r.clear(&[raster::ellipse(
                c + s * 0.2,
                c - s * 0.08,
                s * 0.70,
                s * 0.70,
            )]);
        }
        _ => {
            let cell = s / 4.0;
            for y in 0..4 {
                for x in 0..4 {
                    let (cx, cy, rr) = (
                        (x as f32 + 0.5) * cell,
                        (y as f32 + 0.5) * cell,
                        cell * 0.42,
                    );
                    r.fill(
                        &[vec![
                            (cx, cy - rr),
                            (cx + rr, cy),
                            (cx, cy + rr),
                            (cx - rr, cy),
                        ]],
                        white,
                    );
                }
            }
        }
    }
    r
}

/// A picture as an ink grid: per crossing, the average of its block. A
/// transparent picture uses its alpha as ink, an opaque one the contrast
/// against its corner colour.
fn ink_grid(pic: &mut Picture, columns: usize, cell_width_per_depth: f32) {
    if matches!(&pic.ink, Some((c, _, _)) if *c == columns) {
        return;
    }
    let img = &pic.image;
    let rows = ((columns as f32 * img.h as f32 / img.w as f32 * cell_width_per_depth).round()
        as usize)
        .clamp(FEWEST_ROWS, PICTURE_MOST_ROWS);
    let corner = img.px[0];
    let transparent_bg = corner[3] < 0.5;
    let bright = |p: [f32; 4]| p[0].max(p[1]).max(p[2]) * 255.0;
    let corner_light = bright(corner);
    let mut ink = vec![vec![0.0f32; columns]; rows];
    let mut colour = vec![vec![[0.0f32; 3]; columns]; rows];
    let mut strongest = 1e-3f32;
    for r in 0..rows {
        let y0 = r * img.h / rows;
        let y1 = ((r + 1) * img.h / rows).max(y0 + 1);
        for col in 0..columns {
            let x0 = col * img.w / columns;
            let x1 = ((col + 1) * img.w / columns).max(x0 + 1);
            let (mut sum, mut rr, mut gg, mut bb) = (0.0, 0.0, 0.0, 0.0);
            for y in y0..y1 {
                for x in x0..x1 {
                    let p = img.px[y * img.w + x];
                    let a = p[3];
                    let pi = if transparent_bg {
                        a
                    } else {
                        a * (bright(p) - corner_light).abs() / 255.0
                    };
                    sum += pi;
                    rr += p[0] * 255.0 * pi;
                    gg += p[1] * 255.0 * pi;
                    bb += p[2] * 255.0 * pi;
                }
            }
            ink[r][col] = sum / ((y1 - y0) * (x1 - x0)) as f32;
            colour[r][col] = if sum > 0.0 {
                [rr / sum, gg / sum, bb / sum]
            } else {
                [0.0; 3]
            };
            strongest = strongest.max(ink[r][col]);
        }
    }
    // faint artwork still weaves at full strength
    for row in ink.iter_mut() {
        for v in row.iter_mut() {
            *v /= strongest;
        }
    }
    pic.ink = Some((columns, ink, colour));
}

/// <user data>/loom: the user's own PNGs join the built-in pictures.
fn user_pictures() -> Vec<Picture> {
    let dir = crate::user_paths::user_data_path("loom");
    let _ = std::fs::create_dir_all(&dir); // made once, so the user can find it
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(&dir) else {
        return out;
    };
    let mut files: Vec<_> = rd.flatten().map(|e| e.path()).collect();
    files.sort();
    for f in files {
        let is_png = f
            .extension()
            .map(|e| e.eq_ignore_ascii_case("png"))
            .unwrap_or(false);
        if !is_png {
            continue;
        }
        let Ok(bytes) = std::fs::read(&f) else {
            continue;
        };
        let Ok((w, h, px)) = decode_png(&bytes) else {
            eprintln!("[LOOM] could not read {}", f.display());
            continue;
        };
        let mut r = Raster::new(w as usize, h as usize);
        for (i, p) in px.iter().enumerate() {
            let c = |s: u32| ((p >> s) & 255) as f32 / 255.0;
            r.px[i] = [c(16), c(8), c(0), c(24)];
        }
        let name = f
            .file_stem()
            .map(|s| s.to_string_lossy().replace(['_', '-'], " "))
            .unwrap_or_default();
        out.push(Picture {
            name,
            image: r,
            ink: None,
        });
    }
    out
}

pub struct ClaudeLoomScene {
    rng: Rng,
    params: [Param; 6], // imprint, billow, looseness, camera height, camera angle, sheen
    shot: usize,
    cloth: Option<Image>,
    shade_warp: [f32; CELL_PX * CELL_PX],
    shade_weft: [f32; CELL_PX * CELL_PX],
    yarn: [f32; WARP_COUNT],
    glow: Image,
    font: Option<fontdue::Font>,
    picks_woven: i64,
    cloth_shown: f32,
    lift: [bool; WARP_COUNT],
    pick_phase: f32,
    own_beat_phase: f32,
    picks_per_beat_choice: usize,
    weave: usize,
    dye: usize,
    pick_weft: Rgb,
    loudness: f32,
    accent_pick: bool,
    band_average: Vec<f32>,
    string_phase: [f32; WARP_COUNT],
    pluck: [f32; WARP_COUNT],
    warp_rgb: [Rgb; WARP_COUNT],
    ripple_age: [f32; RIPPLE_SLOTS],
    ripple_strength: [f32; RIPPLE_SLOTS],
    next_ripple: usize,
    dust: Vec<[f32; 4]>, // x, y, z, twinkle
    hats_sparkle: f32,
    mesh_y: Vec<Vec<f32>>,
    mesh_distance: Vec<f32>,
    wind: f32,
    wind_target: f32,
    loosen_held: f32,
    loosen_target: f32,
    sheen_held: f32,
    sheen_target: f32,
    kick_lean: f32,
    beat_in_flash: f32,
    shuttle_glow: f32,
    seconds_since_input: f32,
    beats_counted: i32,
    cloth_time: f32,
    pictures: Vec<Picture>,
    picture_index: usize,
    picture_style: usize,
    picture_rows: usize,
    picture_rows_left: usize,
    cell_weft: [Option<Rgb>; WARP_COUNT],
    title_cells: Vec<[bool; WARP_COUNT]>,
    title_picks_left: usize,
    title_waiting: bool,
    title_woven_for: String,
    song_seconds: f32,
    last_song: String,
    song: String,
    badge: String,
    badge_until: f32,
    spectrum: Vec<f32>,
    lanes: [f32; 5],
    secs: f32,
}

impl ClaudeLoomScene {
    pub fn new(rng: &mut Rng) -> Self {
        let mut rng = Rng::new(rng.next_u64());
        let mut yarn = [0.0; WARP_COUNT];
        let mut phase = [0.0; WARP_COUNT];
        for j in 0..WARP_COUNT {
            yarn[j] = rng.range(0.9, 1.06);
            phase[j] = rng.random(TWO_PI);
        }
        // a crossing is a rounded thread: bright along its middle
        let (mut sw, mut sf) = ([0.0; CELL_PX * CELL_PX], [0.0; CELL_PX * CELL_PX]);
        for py in 0..CELL_PX {
            for px in 0..CELL_PX {
                let across = ((px as f32 + 0.5) / CELL_PX as f32 - 0.5).abs() * 2.0;
                let along = ((py as f32 + 0.5) / CELL_PX as f32 - 0.5).abs() * 2.0;
                sw[py * CELL_PX + px] = 1.05 - 0.45 * across * across;
                sf[py * CELL_PX + px] = 1.05 - 0.45 * along * along;
            }
        }
        let dust = (0..DUST_COUNT)
            .map(|_| {
                [
                    rng.range(-DUST_SPREAD_X, DUST_SPREAD_X),
                    rng.range(DUST_TOP, 0.0),
                    rng.range(DUST_FAR_Z, DUST_NEAR_Z),
                    rng.random(TWO_PI),
                ]
            })
            .collect();
        let mut glow = Image::new(64, 64);
        for y in 0..64 {
            for x in 0..64 {
                let d = dist(x as f32 + 0.5, y as f32 + 0.5, 32.0, 32.0) / 32.0;
                let a = (1.0 - d).clamp(0.0, 1.0);
                put_argb(
                    &mut glow.data,
                    y * 64 + x,
                    (((255.0 * a * a * a) as u32) << 24) | 0xFFFFFF,
                );
            }
        }
        glow.touch();
        let mut params = [
            Param::new("Music imprint", 0.0, 1.0, 0.55),
            Param::new("Cloth billow", 0.0, 2.0, 0.8),
            Param::new("Warp looseness", 0.2, 2.5, 1.0),
            Param::new("Camera height", 0.0, 1.0, 0.55),
            Param::new("Camera angle", -1.45, 1.45, -0.28),
            Param::new("Sheen", 0.0, 1.5, 0.6),
        ];
        // the shot director moves the camera knobs; the autopilot must not
        params[3].drifts = false;
        params[4].drifts = false;
        ClaudeLoomScene {
            rng,
            params,
            shot: 0,
            cloth: None,
            shade_warp: sw,
            shade_weft: sf,
            yarn,
            glow,
            font: None,
            picks_woven: 0,
            cloth_shown: 0.0,
            lift: [false; WARP_COUNT],
            pick_phase: 0.0,
            own_beat_phase: 0.0,
            picks_per_beat_choice: 1,
            weave: 0,
            dye: 0,
            pick_weft: DYES[0].quiet_weft,
            loudness: 0.0,
            accent_pick: false,
            band_average: Vec::new(),
            string_phase: phase,
            pluck: [0.0; WARP_COUNT],
            warp_rgb: [[0.0; 3]; WARP_COUNT],
            ripple_age: [0.0; RIPPLE_SLOTS],
            ripple_strength: [0.0; RIPPLE_SLOTS],
            next_ripple: 0,
            dust,
            hats_sparkle: 0.0,
            mesh_y: vec![vec![0.0; MESH_COLUMNS + 1]; MESH_ROWS + 1],
            mesh_distance: vec![0.0; MESH_ROWS + 1],
            wind: 0.0,
            wind_target: 0.0,
            loosen_held: 0.0,
            loosen_target: 0.0,
            sheen_held: 0.0,
            sheen_target: 0.0,
            kick_lean: 0.0,
            beat_in_flash: 0.0,
            shuttle_glow: 0.0,
            seconds_since_input: HANDS_OFF_SECONDS,
            beats_counted: 0,
            cloth_time: 0.0,
            pictures: Vec::new(),
            picture_index: 0,
            picture_style: 0,
            picture_rows: 0,
            picture_rows_left: 0,
            cell_weft: [None; WARP_COUNT],
            title_cells: Vec::new(),
            title_picks_left: 0,
            title_waiting: false,
            title_woven_for: String::new(),
            song_seconds: 0.0,
            last_song: String::new(),
            song: String::new(),
            badge: String::new(),
            badge_until: 0.0,
            spectrum: vec![0.0; 48],
            lanes: [0.0; 5],
            secs: 0.0,
        }
    }

    fn ensure_resources(&mut self) {
        if self.cloth.is_some() {
            return;
        }
        // Two copies of the ring buffer, one above the other, so the cloth
        // reads one continuous stretch without the texture wrapping.
        let mut cloth = Image::new(
            (WARP_COUNT * CELL_PX) as u32,
            (2 * CLOTH_ROWS * CELL_PX) as u32,
        );
        for i in 0..(cloth.width * cloth.height) as usize {
            put_argb(&mut cloth.data, i, 0xFF00_0000);
        }
        self.cloth = Some(cloth);
        // start on a dark twill, so the cloth is there from the first frame
        for row in 0..CLOTH_ROWS {
            for j in 0..WARP_COUNT {
                self.lift[j] = twill(j as i64, row as i64);
            }
            let q = DYES[self.dye].quiet_weft;
            self.write_row(row as i64, q, 0.5);
        }
        self.picks_woven = CLOTH_ROWS as i64;
        self.cloth_shown = self.picks_woven as f32;
        self.pictures = vec![Picture {
            name: "emblem".into(),
            image: draw_emblem(),
            ink: None,
        }];
        for (i, name) in [
            "heart",
            "star",
            "sunburst",
            "crescent moon",
            "diamond lattice",
        ]
        .iter()
        .enumerate()
        {
            self.pictures.push(Picture {
                name: name.to_string(),
                image: draw_shape(i),
                ink: None,
            });
        }
        let builtin = self.pictures.len();
        self.pictures.extend(user_pictures());
        eprintln!(
            "[LOOM] pictures: {builtin} built in, {} from {}",
            self.pictures.len() - builtin,
            crate::user_paths::user_data_path("loom").display()
        );
        self.font = raster::sans_bold();
        self.choose_shed();
    }

    fn structure_says_warp_on_top(&self, j: i64, row: i64) -> bool {
        match self.weave {
            1 => (j + row) % 2 == 0,
            3 => (j * SATIN_STEP + row) % SATIN_REPEAT != 0,
            4 => {
                let flipped = (j / HERRINGBONE_BLOCK) % 2 == 1;
                let diagonal = if flipped { j - row } else { j + row };
                diagonal.rem_euclid(TWILL_REPEAT) < TWILL_REPEAT / 2
            }
            5 => {
                let half = DIAMOND_BLOCK / 2;
                let from_centre =
                    (j % DIAMOND_BLOCK - half).abs() + (row % DIAMOND_BLOCK - half).abs();
                from_centre % TWILL_REPEAT < TWILL_REPEAT / 2
            }
            _ => twill(j, row),
        }
    }

    fn band_of(&self, j: usize) -> usize {
        let bands = self.spectrum.len().max(1);
        (j * bands / WARP_COUNT).min(bands - 1)
    }

    fn loud_ratio(&self, b: usize) -> f32 {
        match self.band_average.get(b) {
            Some(avg) => self.spectrum[b] / avg.max(1e-3),
            None => 1.0,
        }
    }

    /// The shed for the next pick: loud bands float the weft over the warp,
    /// in Jacquard weave always, otherwise as much as the imprint knob says.
    fn choose_shed(&mut self) {
        let row = self.picks_woven;
        self.cell_weft = [None; WARP_COUNT];
        if self.title_picks_left > 0 {
            self.title_shed();
            return;
        }
        let imprint = self.params[0].value;
        let jacquard = self.weave == 0;
        let loud_needed = if jacquard {
            LOUD_RATIO_JACQUARD
        } else {
            LOUD_RATIO_JACQUARD + (1.0 - imprint) * 2.5
        };
        let imprint_on = jacquard || imprint > 0.02;
        for j in 0..WARP_COUNT {
            let b = self.band_of(j);
            let loud =
                imprint_on && self.spectrum[b] > LOUD_FLOOR && self.loud_ratio(b) > loud_needed;
            self.lift[j] = if loud {
                false
            } else {
                self.structure_says_warp_on_top(j as i64, row)
            };
        }
        self.pick_weft = self.weft_for_music();
        if self.picture_rows_left > 0 {
            self.apply_picture(row);
        }
    }

    fn weave_picture(&mut self) {
        self.ensure_resources();
        if self.pictures.is_empty() {
            return;
        }
        let i = self.picture_index % self.pictures.len();
        let cwpd = (CLOTH_WIDTH / WARP_COUNT as f32) / PICK_DEPTH;
        ink_grid(&mut self.pictures[i], PICTURE_COLUMNS, cwpd);
        self.picture_rows = self.pictures[i]
            .ink
            .as_ref()
            .map(|(_, ink, _)| ink.len())
            .unwrap_or(0);
        self.picture_rows_left = self.picture_rows + 2 * PICTURE_GAP_PICKS;
        let name = self.pictures[i].name.clone();
        self.show_badge(format!(
            "weaving: {name} ({})",
            PICTURE_STYLE_NAMES[self.picture_style]
        ));
    }

    fn change_picture(&mut self, step: i32) {
        if self.pictures.is_empty() {
            return;
        }
        let n = self.pictures.len() as i32;
        self.picture_index = (self.picture_index as i32 + step).rem_euclid(n) as usize;
        self.weave_picture();
    }

    fn change_picture_style(&mut self, step: i32) {
        self.picture_style = (self.picture_style as i32 + step)
            .rem_euclid(PICTURE_STYLE_NAMES.len() as i32) as usize;
        if self.picture_rows_left > 0 {
            self.show_badge(format!(
                "picture style: {}",
                PICTURE_STYLE_NAMES[self.picture_style]
            ));
        } else {
            self.weave_picture();
        }
    }

    /// The picture's row overrides the music's shed inside the picture.
    fn apply_picture(&mut self, row: i64) {
        let total = self.picture_rows + 2 * PICTURE_GAP_PICKS;
        let r = total as i64 - self.picture_rows_left as i64 - PICTURE_GAP_PICKS as i64;
        if r < 0 || r >= self.picture_rows as i64 {
            return; // the plain picks around it keep the music
        }
        let r = r as usize;
        let i = self.picture_index % self.pictures.len();
        let Some((_, ink, colour)) = self.pictures[i].ink.clone() else {
            return;
        };
        let dye = &DYES[self.dye];
        let first = (WARP_COUNT - PICTURE_COLUMNS) / 2;
        for c in 0..PICTURE_COLUMNS {
            let j = first + c;
            let k = ink[r][c];
            let inside = k > INK_INSIDE;
            let satin_step = (j as i64 * SATIN_STEP + row) % SATIN_REPEAT;
            let warp_face = satin_step != 0;
            match self.picture_style {
                0 => {
                    let art = colour[r][c];
                    if !inside {
                        self.lift[j] = warp_face;
                    } else if saturation(art) > COLOURFUL {
                        self.lift[j] = false;
                        self.cell_weft[j] = Some(art.map(|v| (v * BROCADE_LIFT).min(255.0)));
                    } else {
                        // neutral parts: weft-faced, half the art's colour, half the song's
                        self.lift[j] = !warp_face;
                        self.cell_weft[j] = Some(mix(art, self.pick_weft, NEUTRAL_MUSIC_SHARE));
                    }
                }
                1 => self.lift[j] = if inside { warp_face } else { !warp_face },
                2 => {
                    if !inside {
                        self.lift[j] = (j as i64 + row) % SPARSE_TIE != 0;
                    }
                }
                3 => {
                    if inside {
                        self.lift[j] = false;
                        self.cell_weft[j] = Some(dye.title_weft);
                    }
                }
                _ => {
                    let weft_shows = 1 + (k * 3.0).round() as i64;
                    self.lift[j] = satin_step >= weft_shows;
                }
            }
        }
    }

    /// The loudest instrument lane colours the weft; silence the quiet colour.
    fn weft_for_music(&self) -> Rgb {
        let dye = &DYES[self.dye];
        if self.accent_pick {
            return dye.title_weft;
        }
        let mut loudest = None;
        let mut best = QUIET_LANE_LEVEL;
        for (lane, &l) in self.lanes.iter().enumerate() {
            if l > best {
                best = l;
                loudest = Some(lane);
            }
        }
        loudest.map(|l| dye.weft[l]).unwrap_or(dye.quiet_weft)
    }

    fn title_words(&self) -> String {
        let mut name = self.song.clone();
        if name.starts_with("Live Audio") || name.starts_with("No audio") {
            name.clear();
        }
        let lower = name.to_lowercase();
        for ext in [".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aiff", ".aif"] {
            if lower.ends_with(ext) {
                name.truncate(name.len() - ext.len());
                break;
            }
        }
        // drop tags like "[playlist]" or "(official video)"
        let mut cleaned = String::new();
        let mut depth = 0;
        for ch in name.chars() {
            match ch {
                '[' | '(' | '{' => depth += 1,
                ']' | ')' | '}' if depth > 0 => {
                    depth -= 1;
                    cleaned.push(' ');
                }
                _ if depth == 0 => cleaned.push(ch),
                _ => {}
            }
        }
        let up: String = cleaned
            .to_uppercase()
            .chars()
            .map(|c| {
                if c.is_ascii_uppercase() || c.is_ascii_digit() || c == '&' {
                    c
                } else {
                    ' '
                }
            })
            .collect();
        let mut words = up.split_whitespace().collect::<Vec<_>>().join(" ");
        if words.is_empty() {
            words = "CLAUDE".into();
        }
        while words.len() > TITLE_MOST_CHARS {
            match words.rfind(' ') {
                Some(p) if p > 0 => words.truncate(p),
                _ => break,
            }
        }
        if words.len() > TITLE_MOST_CHARS {
            words.truncate(TITLE_MOST_CHARS);
        }
        words
    }

    /// Draw the words large, then read them back as a grid of cells, each
    /// the average of its block: a punched card for the next few picks.
    fn weave_title(&mut self) {
        if self.picture_rows_left > 0 {
            self.title_waiting = true;
            self.show_badge("title next, after the picture".into());
            return;
        }
        self.title_waiting = false;
        self.ensure_resources();
        let Some(font) = self.font.as_ref() else {
            return;
        };
        let mut words = self.title_words();
        let size = LETTER_BUFFER_H as f32 * LETTER_FILL;
        let usable = WARP_COUNT - 2 * TITLE_MARGIN_CELLS;
        let widest = usable as f32 * CELL_SUPERSAMPLE as f32 * MOST_SQUEEZE;
        while raster::text_width(font, &words, size) > widest {
            match words.rfind(' ') {
                Some(p) if p > 0 => words.truncate(p),
                _ => break,
            }
        }
        let mut buf = vec![0u8; LETTER_BUFFER_W * LETTER_BUFFER_H];
        raster::draw_text(
            &mut buf,
            LETTER_BUFFER_W,
            LETTER_BUFFER_H,
            font,
            &words,
            size,
            0.0,
            LETTER_BUFFER_H as f32 / 2.0 - LETTER_BUFFER_H as f32 * 0.06,
        );
        let text_wide = (LETTER_BUFFER_W as f32).min(raster::text_width(font, &words, size));
        let cell_px = (CELL_SUPERSAMPLE as f32).max(text_wide / usable as f32);
        let cells_wide = usable.min((text_wide / cell_px).ceil() as usize);
        let first = (WARP_COUNT - cells_wide) / 2;
        let mut cells = vec![[false; WARP_COUNT]; TITLE_HEIGHT_CELLS];
        for (r, row) in cells.iter_mut().enumerate() {
            let y0 = r * CELL_SUPERSAMPLE;
            for c in 0..cells_wide {
                let x0 = (c as f32 * cell_px) as usize;
                let x1 = LETTER_BUFFER_W.min(((c + 1) as f32 * cell_px) as usize);
                let (mut ink, mut count) = (0.0, 0);
                for y in y0..y0 + CELL_SUPERSAMPLE {
                    for x in x0..x1 {
                        ink += buf[y * LETTER_BUFFER_W + x] as f32 / 255.0;
                        count += 1;
                    }
                }
                row[first + c] = count > 0 && ink / count as f32 > CELL_INK_NEEDED;
            }
        }
        self.title_cells = cells;
        self.title_picks_left = TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW + 2 * TITLE_GAP_PICKS;
        self.title_woven_for = self.song.clone();
        self.show_badge(format!("weaving: {words}"));
    }

    /// The cloth flows away from you, so the glyphs' top row is woven
    /// first and the words read upright.
    fn title_shed(&mut self) {
        let total = TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW + 2 * TITLE_GAP_PICKS;
        let done = total - self.title_picks_left;
        let glyph_pick = done as i64 - TITLE_GAP_PICKS as i64;
        let in_glyph =
            glyph_pick >= 0 && (glyph_pick as usize) < TITLE_HEIGHT_CELLS * TITLE_PICKS_PER_ROW;
        for j in 0..WARP_COUNT {
            let on = in_glyph && self.title_cells[glyph_pick as usize / TITLE_PICKS_PER_ROW][j];
            self.lift[j] = !on;
        }
        self.pick_weft = DYES[self.dye].title_weft;
    }

    /// One pick into the cloth picture (both copies of the ring buffer).
    fn write_row(&mut self, pick: i64, weft: Rgb, brightness: f32) {
        let dye = &DYES[self.dye];
        let row_top = (pick.rem_euclid(CLOTH_ROWS as i64) as usize) * CELL_PX;
        let row_w = WARP_COUNT * CELL_PX;
        let w = weft.map(|v| v * brightness);
        let cloth = self.cloth.as_mut().unwrap();
        for j in 0..WARP_COUNT {
            let warp = dye.warp[(j / WARP_STRIPE_WIDTH) % dye.warp.len()];
            let on_top = self.lift[j];
            let c = if on_top {
                warp.map(|v| v * self.yarn[j])
            } else {
                self.cell_weft[j].unwrap_or(w)
            };
            let shade = if on_top {
                &self.shade_warp
            } else {
                &self.shade_weft
            };
            for py in 0..CELL_PX {
                for px in 0..CELL_PX {
                    let s = shade[py * CELL_PX + px];
                    let argb = 0xFF00_0000
                        | (((c[0] * s).min(255.0) as u32) << 16)
                        | (((c[1] * s).min(255.0) as u32) << 8)
                        | ((c[2] * s).min(255.0) as u32);
                    for copy in 0..2 {
                        let y = row_top + py + copy * CLOTH_ROWS * CELL_PX;
                        put_argb(&mut cloth.data, y * row_w + j * CELL_PX + px, argb);
                    }
                }
            }
        }
        cloth.touch();
    }

    /// The reed has beaten the weft in: it becomes cloth.
    fn beat_in(&mut self) {
        let brightness = if self.title_picks_left > 0 || self.accent_pick {
            1.0
        } else {
            lerp(DARKEST_WEFT, 1.0, self.loudness)
        };
        self.write_row(self.picks_woven, self.pick_weft, brightness);
        self.picks_woven += 1;
        self.beat_in_flash = 1.0;
        self.accent_pick = false;
        if self.title_picks_left > 0 {
            self.title_picks_left -= 1;
        } else if self.picture_rows_left > 0 {
            self.picture_rows_left -= 1;
        }
        if self.picture_rows_left == 0 && self.title_waiting {
            self.weave_title();
        }
        self.choose_shed();
    }

    /// A: every string is plucked and this pick is woven in gold.
    fn throw_shuttle(&mut self) {
        for j in 0..WARP_COUNT {
            self.pluck[j] += self.rng.range(0.6, 1.2);
        }
        self.accent_pick = true;
        self.pick_weft = DYES[self.dye].title_weft;
        self.shuttle_glow = 1.0;
        self.spawn_ripple(1.0);
    }

    fn change_weave(&mut self, step: i32) {
        self.weave = (self.weave as i32 + step).rem_euclid(WEAVE_NAMES.len() as i32) as usize;
        self.show_badge(format!("weave: {}", WEAVE_NAMES[self.weave]));
    }

    /// A new dye only colours what is woven from now on.
    fn change_dye(&mut self, step: i32) {
        self.dye = (self.dye as i32 + step).rem_euclid(DYES.len() as i32) as usize;
        self.show_badge(format!("dye: {}", DYES[self.dye].name));
    }

    fn change_picks_per_beat(&mut self, step: i32) {
        self.picks_per_beat_choice =
            (self.picks_per_beat_choice as i32 + step).clamp(0, 2) as usize;
        self.show_badge(format!(
            "{} picks per beat",
            PICKS_PER_BEAT_CHOICES[self.picks_per_beat_choice]
        ));
    }

    fn reset_camera(&mut self) {
        self.params[4].reset();
        self.params[3].reset();
        self.shot = 0;
    }

    fn show_badge(&mut self, text: String) {
        self.badge = text;
        self.badge_until = self.secs + BADGE_SECONDS;
    }

    fn spawn_ripple(&mut self, strength: f32) {
        self.ripple_age[self.next_ripple] = 0.0;
        self.ripple_strength[self.next_ripple] = strength;
        self.next_ripple = (self.next_ripple + 1) % RIPPLE_SLOTS;
    }

    /// The hands-off show, once per beat.
    fn direct_show(&mut self) {
        if self.seconds_since_input < HANDS_OFF_SECONDS {
            return;
        }
        self.beats_counted += 1;
        let b = self.beats_counted;
        if b % BEATS_PER_PICTURE == PICTURE_BEAT_OFFSET
            && self.title_picks_left == 0
            && self.picture_rows_left == 0
            && !self.pictures.is_empty()
        {
            // the first is always the emblem in its own style; after that, half the time
            let first = b < BEATS_PER_PICTURE;
            let emblem = first || self.rng.random(1.0) < 0.5;
            let others = (self.pictures.len() - 1).max(1);
            self.picture_index = if emblem {
                0
            } else {
                1 + self.rng.random(others as f32) as usize
            };
            self.picture_style = if first || (emblem && self.rng.random(1.0) < 0.6) {
                0
            } else {
                self.rng.random(PICTURE_STYLE_NAMES.len() as f32) as usize
                    % PICTURE_STYLE_NAMES.len()
            };
            self.weave_picture();
        }
        if b % BEATS_PER_SHOT == SHOT_OFFSET_BEATS {
            self.shot =
                (self.shot + 1 + self.rng.random((SHOTS.len() - 1) as f32) as usize) % SHOTS.len();
        }
        if b % BEATS_PER_DYE_CHANGE == 0 {
            let step = 1 + self.rng.random((DYES.len() - 1) as f32) as i32;
            self.change_dye(step);
        } else if b % BEATS_PER_WEAVE_CHANGE == 0 {
            // come back to Jacquard often: it is the one the music draws
            if self.weave != 0 && self.rng.random(1.0) < 0.5 {
                self.change_weave(-(self.weave as i32));
            } else {
                let step = 1 + self.rng.random((WEAVE_NAMES.len() - 1) as f32) as i32;
                self.change_weave(step);
            }
        }
    }

    fn cloth_height(&self, x: f32, distance: f32, bass: f32) -> f32 {
        let calm = (distance / FELL_CALM_LENGTH).clamp(0.0, 1.0);
        let t = self.cloth_time;
        let swell = self.params[1].value
            * (BILLOW_BASE + BILLOW_BASS * bass)
            * (distance * BILLOW_WAVELENGTH - t * BILLOW_SPEED).sin();
        let roll = self.wind
            * x
            * WIND_ROLL
            * (distance * BILLOW_WAVELENGTH * 0.5 - t * BILLOW_SPEED * 0.7).sin();
        calm * (swell + roll) - self.ripple_light(distance) * RIPPLE_HEIGHT * calm
    }

    fn ripple_light(&self, distance: f32) -> f32 {
        let mut light = 0.0;
        for i in 0..RIPPLE_SLOTS {
            if self.ripple_strength[i] <= 0.0 {
                continue;
            }
            let off = (distance - self.ripple_age[i] * RIPPLE_SPEED) / RIPPLE_WIDTH;
            light += self.ripple_strength[i]
                * (-self.ripple_age[i] * RIPPLE_FADE).exp()
                * (-off * off).exp();
        }
        light
    }

    fn shed_open(&self) -> f32 {
        let p = self.pick_phase;
        if p < SHED_OPEN_END {
            let s = p / SHED_OPEN_END;
            return s * s * (3.0 - 2.0 * s);
        }
        if p < BEAT_IN_START {
            return 1.0;
        }
        1.0 - (p - BEAT_IN_START) / (1.0 - BEAT_IN_START)
    }

    /// The reed as a share of the warp length: back at rest, then a hard
    /// swing onto the fell that lands exactly on the subdivision.
    fn reed_at(&self) -> f32 {
        let p = self.pick_phase;
        if p < REED_BACK_END {
            return REED_REST_AT * (p / REED_BACK_END);
        }
        if p < BEAT_IN_START {
            return REED_REST_AT;
        }
        let swing = (p - BEAT_IN_START) / (1.0 - BEAT_IN_START);
        REED_REST_AT * (1.0 - swing * swing)
    }

    fn shed_middle(&self, along: f32) -> f32 {
        0.5 * (-SHED_HEIGHT + SHED_HEIGHT * LOWERED_SHARE) * self.shed_open() * heddle_shape(along)
    }

    fn draw_sky(&mut self, pg: &mut Painter, bass: f32) {
        let dye = &DYES[self.dye];
        let (w, h) = (pg.width(), pg.height());
        pg.background(rgb(dye.sky));
        pg.no_stroke();
        pg.begin_shape(Kind::Quads);
        pg.fill(rgb(dye.sky));
        pg.vertex(0.0, 0.0);
        pg.vertex(w, 0.0);
        pg.fill(rgb(dye.horizon));
        pg.vertex(w, h * 0.62);
        pg.vertex(0.0, h * 0.62);
        pg.vertex(0.0, h * 0.62);
        pg.vertex(w, h * 0.62);
        pg.fill(rgb(dye.sky));
        pg.vertex(w, h);
        pg.vertex(0.0, h);
        pg.end_shape(false);
        pg.blend_mode(Blend::Add);
        let lamp = h * (1.1 + 0.25 * bass);
        let tint = Rgba::rgba(
            dye.lamp[0],
            dye.lamp[1],
            dye.lamp[2],
            70.0 + 40.0 * self.loudness,
        );
        pg.image_tinted(
            &mut self.glow,
            w * 0.8 - lamp / 2.0,
            h * 0.16 - lamp / 2.0,
            lamp,
            lamp,
            tint,
        );
        pg.blend_mode(Blend::Blend);
    }

    fn draw_cloth(&mut self, pg: &mut Painter, bass: f32) {
        for i in 0..=MESH_ROWS {
            let t = i as f32 / MESH_ROWS as f32;
            self.mesh_distance[i] = CLOTH_LENGTH * t.powf(MESH_NEAR_DENSITY);
            for k in 0..=MESH_COLUMNS {
                let x = -CLOTH_WIDTH / 2.0 + CLOTH_WIDTH * k as f32 / MESH_COLUMNS as f32;
                self.mesh_y[i][k] = self.cloth_height(x, self.mesh_distance[i], bass);
            }
        }
        // v counts picks; keep it small so float precision holds
        let base = (self.cloth_shown / CLOTH_ROWS as f32).floor() * CLOTH_ROWS as f32;
        let sheen = self.params[5].value + self.sheen_held;
        let mut corners: Vec<([f32; 3], [f32; 2], Rgba)> =
            Vec::with_capacity(MESH_ROWS * MESH_COLUMNS * 6);
        let vert = |row: usize, k: usize, s: &Self| -> ([f32; 3], [f32; 2], Rgba) {
            let x = -CLOTH_WIDTH / 2.0 + CLOTH_WIDTH * k as f32 / MESH_COLUMNS as f32;
            let u = k as f32 / MESH_COLUMNS as f32;
            let d = s.mesh_distance[row];
            let v = (s.cloth_shown - base - d / PICK_DEPTH) / CLOTH_ROWS as f32;
            let t = d / CLOTH_LENGTH;
            let mut fog = 1.0 - ((t - FOG_START) / (1.0 - FOG_START)).clamp(0.0, 1.0);
            fog *= fog;
            let slope = if row < MESH_ROWS {
                (s.mesh_y[row + 1][k] - s.mesh_y[row][k]) / (s.mesh_distance[row + 1] - d).max(1.0)
            } else {
                0.0
            };
            let light = CLOTH_BASE_LIGHT * (1.0 - slope * SLOPE_SHADING)
                + SHEEN_LIGHT
                    * sheen
                    * (d * 0.004 - s.cloth_time * 0.5 + x * 0.0015)
                        .sin()
                        .max(0.0)
                        .powi(6)
                + 60.0 * s.ripple_light(d)
                + 50.0 * s.beat_in_flash * (1.0 - d / FELL_CALM_LENGTH).max(0.0);
            let l = light.clamp(0.0, 255.0);
            // the doubled ring buffer: v in (-1, 1) becomes (0, 1)
            (
                [x, s.mesh_y[row][k], -d],
                [u, (v + 1.0) / 2.0],
                Rgba::rgba(l, l, l, 255.0 * fog),
            )
        };
        for i in 0..MESH_ROWS {
            for k in 0..MESH_COLUMNS {
                let a = vert(i, k, self);
                let b = vert(i + 1, k, self);
                let c = vert(i, k + 1, self);
                let d = vert(i + 1, k + 1, self);
                corners.extend_from_slice(&[a, b, d, a, d, c]);
            }
        }
        pg.no_stroke();
        if let Some(cloth) = self.cloth.as_mut() {
            pg.image_tris3(cloth, &corners);
        }
    }

    /// The warp: strings from the fell toward you, split into the shed,
    /// each swinging with its band.
    fn draw_warp(&self, pg: &mut Painter) {
        let opening = self.shed_open();
        let loose = self.params[2].value * (1.0 + 2.0 * self.loosen_held);
        let sag = 10.0 * self.loosen_held;
        pg.stroke_weight(1.3);
        pg.no_fill();
        pg.begin_shape(Kind::Lines);
        for j in 0..WARP_COUNT {
            let energy = self.spectrum[self.band_of(j)] + self.pluck[j];
            let swing = energy * VIBRATION_GAIN * loose * self.string_phase[j].sin();
            let lift = if self.lift[j] {
                -SHED_HEIGHT
            } else {
                SHED_HEIGHT * LOWERED_SHARE
            };
            let glow_up = (energy * 1.6).clamp(0.0, 1.4) + if self.lift[j] { 0.25 } else { 0.0 };
            let w = self.warp_rgb[j];
            let r = (w[0] * (1.2 + glow_up * 1.4) + 40.0 * glow_up).min(255.0);
            let g = (w[1] * (1.2 + glow_up * 1.4) + 30.0 * glow_up).min(255.0);
            let b = (w[2] * (1.2 + glow_up * 1.4) + 24.0 * glow_up).min(255.0);
            let alpha = 90.0 + 120.0 * glow_up.clamp(0.0, 1.0);
            let x = warp_x(j);
            let (mut py, mut pz) = (0.0, 0.0);
            pg.stroke(Rgba::rgba(r, g, b, alpha));
            for s in 1..=WARP_SEGMENTS {
                let along = s as f32 / WARP_SEGMENTS as f32;
                let y = lift * opening * heddle_shape(along)
                    + swing * (PI * along).sin()
                    + sag * (PI * along).sin();
                let z = along * WARP_LENGTH;
                pg.vertex3(x, py, pz);
                pg.vertex3(x, y, z);
                py = y;
                pz = z;
            }
        }
        pg.end_shape(false);
    }

    fn draw_reed_and_shuttle(&mut self, pg: &mut Painter, yaw: f32) {
        let dye = &DYES[self.dye];
        let reed_z = self.reed_at() * WARP_LENGTH;
        let half_wide = CLOTH_WIDTH / 2.0 + 30.0;
        let flash = self.beat_in_flash;
        pg.stroke_weight(2.0 + 2.0 * flash);
        pg.stroke(Rgba::rgba(
            lerp(130.0, 255.0, flash),
            lerp(100.0, 220.0, flash),
            lerp(80.0, 170.0, flash),
            90.0 + 150.0 * flash,
        ));
        pg.line3(
            -half_wide,
            -SHED_HEIGHT * 0.9,
            reed_z,
            half_wide,
            -SHED_HEIGHT * 0.9,
            reed_z,
        );
        // the shuttle: left to right on even picks, back on odd ones
        let mut flight =
            ((self.pick_phase - SHUTTLE_START) / (SHUTTLE_END - SHUTTLE_START)).clamp(0.0, 1.0);
        flight = flight * flight * (3.0 - 2.0 * flight);
        let ltr = self.picks_woven % 2 == 0;
        let start_x = if ltr { -1.0 } else { 1.0 } * (CLOTH_WIDTH / 2.0 + SHUTTLE_OVERSHOOT);
        let shuttle_x = lerp(start_x, -start_x, flight);
        let shuttle_z = REED_REST_AT * WARP_LENGTH + SHUTTLE_BEHIND_REED;
        let shuttle_y = self.shed_middle(shuttle_z / WARP_LENGTH);
        // the weft it pays out lies just in front of the reed
        let weft_z = (reed_z - 6.0).max(0.0);
        let edge = start_x.clamp(-CLOTH_WIDTH / 2.0, CLOTH_WIDTH / 2.0);
        let laid = shuttle_x.clamp(-CLOTH_WIDTH / 2.0, CLOTH_WIDTH / 2.0);
        let pw = self.pick_weft;
        if self.pick_phase > SHUTTLE_START {
            pg.stroke_weight(2.2);
            pg.stroke(Rgba::rgba(pw[0], pw[1], pw[2], 240.0));
            let y = self.shed_middle(weft_z / WARP_LENGTH);
            pg.line3(edge, y, weft_z, laid, y, weft_z);
        }
        let flying = self.pick_phase > SHUTTLE_START && self.pick_phase < SHUTTLE_END + 0.05;
        if flying || self.shuttle_glow > 0.05 {
            pg.push_matrix();
            pg.translate3(shuttle_x, shuttle_y, shuttle_z);
            pg.no_stroke();
            pg.fill(Rgba::rgb(120.0, 78.0, 48.0));
            pg.box3(46.0, 9.0, 14.0);
            pg.rotate_y(yaw); // face the camera
            pg.depth_mask(false);
            pg.blend_mode(Blend::Add);
            let size = 220.0 + 200.0 * self.shuttle_glow + 80.0 * self.sheen_held;
            let h = size / 2.0;
            let tint = Rgba::rgba(pw[0], pw[1], pw[2], 200.0);
            pg.image_quad3(
                &mut self.glow,
                [[-h, -h, 0.0], [h, -h, 0.0], [h, h, 0.0], [-h, h, 0.0]],
                tint,
            );
            pg.blend_mode(Blend::Blend);
            pg.depth_mask(true);
            pg.pop_matrix();
        }
        // a warm line of light along the fell when the reed lands
        if flash > 0.02 {
            pg.stroke_weight(4.0);
            pg.stroke(Rgba::rgba(
                dye.lamp[0],
                dye.lamp[1],
                dye.lamp[2],
                200.0 * flash,
            ));
            pg.line3(-CLOTH_WIDTH / 2.0, -1.0, 0.0, CLOTH_WIDTH / 2.0, -1.0, 0.0);
        }
    }

    fn draw_dust(&self, pg: &mut Painter) {
        let l = DYES[self.dye].lamp;
        pg.depth_mask(false);
        pg.blend_mode(Blend::Add);
        pg.stroke_weight(2.4);
        pg.begin_shape(Kind::Points);
        for (i, d) in self.dust.iter().enumerate() {
            let twinkle = 0.35
                + 0.35 * (d[3] + self.cloth_time * 1.7).sin()
                + self.hats_sparkle * if i % 3 == 0 { 0.8 } else { 0.2 };
            pg.stroke(Rgba::rgba(
                l[0],
                l[1],
                l[2],
                120.0 * twinkle.clamp(0.0, 1.2),
            ));
            pg.vertex3(d[0], d[1], d[2]);
        }
        pg.end_shape(false);
        pg.blend_mode(Blend::Blend);
        pg.depth_mask(true);
    }

    fn knob_nudge(&mut self, i: usize, stick: f32, dt: f32) {
        if stick != 0.0 {
            self.params[i].nudge_norm(stick * KNOB_STICK_RATE * dt);
        }
    }
}

fn twill(j: i64, row: i64) -> bool {
    (j + row) % TWILL_REPEAT < TWILL_REPEAT / 2
}

fn heddle_shape(s: f32) -> f32 {
    if s < HEDDLE_AT {
        s / HEDDLE_AT
    } else {
        (1.0 - s) / (1.0 - HEDDLE_AT)
    }
}

fn warp_x(j: usize) -> f32 {
    -CLOTH_WIDTH / 2.0 + (j as f32 + 0.5) * CLOTH_WIDTH / WARP_COUNT as f32
}

impl Scene for ClaudeLoomScene {
    fn name(&self) -> &'static str {
        "ClaudeLoomScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.params.iter_mut().collect()
    }

    fn on_enter(&mut self) {
        self.ensure_resources();
        self.seconds_since_input = HANDS_OFF_SECONDS;
        self.beats_counted = 0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.spectrum.clear();
        self.spectrum.extend_from_slice(&a.spectrum);
        if self.spectrum.is_empty() {
            self.spectrum.push(0.0);
        }
        let l = &a.lanes;
        self.lanes = [
            l.kick.level,
            l.bass_line.level,
            l.snare.level,
            l.hats.level,
            l.vocals.level,
        ];
        self.secs = c.scene_seconds;
        self.ensure_resources();
        let dt = c.frame_seconds;
        self.cloth_time += dt;
        self.seconds_since_input += dt;

        // music
        let bands = self.spectrum.len();
        if self.band_average.len() != bands {
            self.band_average = self.spectrum.clone();
        }
        let follow = c.ease(BAND_AVERAGE_FOLLOW);
        for b in 0..bands {
            self.band_average[b] = lerp(self.band_average[b], self.spectrum[b], follow);
        }
        self.loudness = lerp(
            self.loudness,
            (a.master / LOUDNESS_FULL).clamp(0.0, 1.0),
            c.ease(LOUDNESS_FOLLOW),
        );
        if c.new_tick() {
            if l.kick.hit {
                self.spawn_ripple((l.kick.level * 1.5).clamp(0.4, 1.0));
                self.kick_lean = 1.0;
            }
            if l.snare.hit {
                for j in (0..WARP_COUNT).step_by(2) {
                    self.pluck[j] += 0.5 * l.snare.level;
                }
            }
            if l.hats.hit {
                self.hats_sparkle = 1.0;
            }
        }
        if f.beat_once() {
            self.direct_show();
        }
        // Woven words are part of the picture: with the HUD hidden (a
        // screenshot), the title falls back to its fixed word.
        let name = if f.show_hud {
            f.song_name.to_string()
        } else {
            String::new()
        };
        self.song = name.clone();
        if name != self.last_song {
            self.last_song = name.clone();
            self.song_seconds = 0.0;
        }
        self.song_seconds += dt;
        if self.seconds_since_input >= HANDS_OFF_SECONDS
            && self.song_seconds > TITLE_AFTER_SECONDS
            && self.title_picks_left == 0
            && name != self.title_woven_for
        {
            self.weave_title();
        }

        // the pick follows the beat
        let bpm = if a.has_tempo { a.bpm } else { FALLBACK_BPM };
        let mut ppb = PICKS_PER_BEAT_CHOICES[self.picks_per_beat_choice];
        while ppb > 1 && bpm / 60.0 * ppb as f32 > MOST_PICKS_PER_SECOND {
            ppb /= 2;
        }
        let beat_phase = if a.has_tempo {
            a.beat_phase
        } else {
            self.own_beat_phase = (self.own_beat_phase + dt * FALLBACK_BPM / 60.0) % 1.0;
            self.own_beat_phase
        };
        let previous = self.pick_phase;
        self.pick_phase = (beat_phase * ppb as f32) % 1.0;
        // wrapped past 1: the reed landed (a big jump back with no wrap is a tempo fix)
        if self.pick_phase < previous && previous - self.pick_phase > 0.5 {
            self.beat_in();
        }

        // motion
        self.cloth_shown = lerp(
            self.cloth_shown,
            self.picks_woven as f32,
            c.ease(CLOTH_FLOW_EASE),
        );
        if self.seconds_since_input >= HANDS_OFF_SECONDS {
            let glide = c.ease(SHOT_GLIDE);
            let s = SHOTS[self.shot];
            let (ang, hei) = (self.params[4].value, self.params[3].value);
            self.params[4].set(lerp(ang, s[0], glide));
            self.params[3].set(lerp(hei, s[1], glide));
        }
        self.wind = lerp(self.wind, self.wind_target, c.ease(0.04));
        self.loosen_held = lerp(self.loosen_held, self.loosen_target, c.ease(0.1));
        self.sheen_held = lerp(self.sheen_held, self.sheen_target, c.ease(0.1));
        self.kick_lean *= c.decay(0.9);
        self.beat_in_flash *= c.decay(0.88);
        self.shuttle_glow *= c.decay(0.95);
        self.hats_sparkle *= c.decay(0.9);
        for age in self.ripple_age.iter_mut() {
            *age += dt;
        }
        let keep = c.decay(PLUCK_DECAY);
        let (lo, hi) = (SLOWEST_STRING_HZ * TWO_PI, FASTEST_STRING_HZ * TWO_PI);
        let dye = &DYES[self.dye];
        let cf = c.ease(0.05);
        for j in 0..WARP_COUNT {
            self.pluck[j] *= keep;
            self.string_phase[j] += lerp(lo, hi, j as f32 / (WARP_COUNT - 1) as f32) * dt;
            let w = dye.warp[(j / WARP_STRIPE_WIDTH) % dye.warp.len()];
            self.warp_rgb[j] = mix(self.warp_rgb[j], w, cf);
        }
        for d in self.dust.iter_mut() {
            d[1] -= DUST_RISE * dt;
            d[0] += self.wind * DUST_WIND_DRIFT * dt;
            if d[1] < DUST_TOP {
                d[1] = 0.0;
            }
            if d[0] > DUST_SPREAD_X {
                d[0] -= 2.0 * DUST_SPREAD_X;
            }
            if d[0] < -DUST_SPREAD_X {
                d[0] += 2.0 * DUST_SPREAD_X;
            }
        }

        // drawing
        pg.push_style();
        pg.push_matrix();
        self.draw_sky(pg, a.bass);
        let hands_off = self.seconds_since_input >= HANDS_OFF_SECONDS;
        let yaw = self.params[4].value
            + if hands_off {
                IDLE_SWAY * (self.cloth_time * IDLE_SWAY_SPEED * TWO_PI).sin()
            } else {
                0.0
            };
        let pitch = lerp(LOWEST_PITCH, HIGHEST_PITCH, self.params[3].value);
        let distance = CAMERA_DISTANCE - self.kick_lean * KICK_PUSH;
        let ex = distance * yaw.sin() * pitch.cos();
        let ey = -distance * pitch.sin();
        let ez = CAMERA_TARGET_Z + distance * yaw.cos() * pitch.cos();
        let (w, h) = (pg.width(), pg.height());
        pg.begin_3d();
        pg.camera(ex, ey, ez, 0.0, 0.0, CAMERA_TARGET_Z, 0.0, 1.0, 0.0);
        pg.perspective(FIELD_OF_VIEW, w / h, NEAR_CLIP, FAR_CLIP);
        self.draw_cloth(pg, a.bass);
        self.draw_warp(pg);
        self.draw_reed_and_shuttle(pg, yaw);
        self.draw_dust(pg);
        pg.end_3d();
        pg.pop_matrix();
        pg.pop_style();
        if f.show_hud && self.secs <= self.badge_until && !self.badge.is_empty() {
            scene_hud(pg, "Claude Loom", &[self.badge.clone()], f.ui_scale);
        }
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let axis = |raw: f32, span: f32| {
            let v = (raw / span * 2.0 - 1.0).clamp(-1.0, 1.0);
            if v.abs() < STICK_DEADZONE { 0.0 } else { v }
        };
        let (lx, ly, rx, ry) = (axis(c.lx, w), axis(c.ly, h), axis(c.rx, w), axis(c.ry, h));
        let chord = c.lb.held; // LB+X / LB+Y belong to global effects
        let touched = lx != 0.0
            || ly != 0.0
            || rx != 0.0
            || ry != 0.0
            || c.lt > STICK_DEADZONE
            || c.rt > STICK_DEADZONE
            || c.a.pressed
            || c.b.pressed
            || (!chord && (c.x.pressed || c.y.pressed))
            || c.left_stick.pressed
            || c.right_stick.pressed
            || c.dpad_up.pressed
            || c.dpad_down.pressed
            || c.dpad_left.pressed
            || c.dpad_right.pressed;
        if touched {
            self.seconds_since_input = 0.0;
        }
        // applyController runs once per 60 Hz tick
        let dt = 1.0 / 60.0;
        self.wind_target = lx;
        self.knob_nudge(1, -ly, dt);
        self.knob_nudge(4, rx, dt);
        self.knob_nudge(3, -ry, dt);
        self.loosen_target = c.lt;
        self.sheen_target = c.rt;
        if c.a.pressed {
            self.throw_shuttle();
        }
        if c.b.pressed {
            self.change_weave(1);
        }
        if !chord && c.x.pressed {
            self.change_dye(1);
        }
        if !chord && c.y.pressed {
            self.weave_title();
        }
        if c.left_stick.pressed {
            self.reset_camera();
        }
        if c.right_stick.pressed {
            self.change_picks_per_beat(1);
        }
        if c.dpad_up.pressed {
            self.change_picture(1);
        }
        if c.dpad_down.pressed {
            self.change_picture_style(1);
        }
        if c.dpad_right.pressed {
            self.change_dye(1);
        }
        if c.dpad_left.pressed {
            self.change_dye(-1);
        }
    }

    fn claims_key(&self, k: char) -> bool {
        SCENE_KEYS.contains(k)
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if SCENE_KEYS.contains(k) {
            self.seconds_since_input = 0.0;
        }
        match k {
            'a' | 'A' => self.throw_shuttle(),
            'e' => self.change_weave(1),
            'E' => self.change_weave(-1),
            'r' => self.change_dye(1),
            'R' => self.change_dye(-1),
            'i' | 'I' => self.weave_title(),
            'f' => self.change_picks_per_beat(1),
            'F' => self.change_picks_per_beat(-1),
            'u' | 'U' => self.reset_camera(),
            'j' => self.change_picture(1),
            'J' => self.change_picture(-1),
            'k' => self.change_picture_style(1),
            'K' => self.change_picture_style(-1),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        let pic = self
            .pictures
            .get(self.picture_index)
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "none".into());
        vec![
            "=== Claude Loom ===".into(),
            String::new(),
            format!(
                "weave: {}   dye: {}",
                WEAVE_NAMES[self.weave], DYES[self.dye].name
            ),
            format!(
                "picks woven: {}   picks per beat: {}",
                self.picks_woven, PICKS_PER_BEAT_CHOICES[self.picks_per_beat_choice]
            ),
            String::new(),
            format!("warp j vibrates with band(j) = j * bands / {WARP_COUNT}"),
            "lift[j] = loud(band) ? weft floats : weave(j, row)".into(),
            format!(
                "loud(b) = spectrum[b] > average[b] * {}",
                nf(LOUD_RATIO_JACQUARD, 2)
            ),
            "weft colour = loudest instrument, brightness = loudness".into(),
            "reed lands on each beat subdivision; the cloth keeps the song".into(),
            format!(
                "picture: {pic} ({}){}   own pictures: {}",
                PICTURE_STYLE_NAMES[self.picture_style],
                if self.picture_rows_left > 0 {
                    format!("  rows left {}", self.picture_rows_left)
                } else {
                    String::new()
                },
                crate::user_paths::user_data_path("loom").display()
            ),
            format!(
                "camera shot {} of {}{}",
                self.shot + 1,
                SHOTS.len(),
                if self.seconds_since_input >= HANDS_OFF_SECONDS {
                    " (director)"
                } else {
                    " (yours)"
                }
            ),
        ]
    }
}
