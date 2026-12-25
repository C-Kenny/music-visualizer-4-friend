//! Skybox.pde + ProceduralSkybox.pde: a six-face cube drawn around the eye,
//! behind everything. The faces are the three generated "auto_*" skies:
//! every pixel's colour comes only from its view direction, so the faces
//! meet with no seams. Each style is made once per run (in parallel) and
//! tinted by the first song's name, as in Java.
//!
//! Venue skybox packs (px.png .. nz.png in the user data folder) aren't
//! loaded yet; the Java app ships none either, so the generated skies are
//! what a fresh install shows.

use crate::gfx::{Image, Painter, Rgba, put_argb};
use crate::noise::Noise;
use crate::rng::Rng;
use rayon::prelude::*;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

pub const AUTO_NAMES: [&str; 3] = ["auto_stars", "auto_nebula", "auto_horizon"];
const FACE: usize = 384;
const SIZE: f32 = 2000.0;

type Faces = Arc<Vec<Vec<u8>>>;

fn cache() -> &'static Mutex<HashMap<String, Faces>> {
    static C: OnceLock<Mutex<HashMap<String, Faces>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Java's String.hashCode, for the same per-song tint.
fn java_hash(s: &str) -> i32 {
    s.encode_utf16()
        .fold(0i32, |h, c| h.wrapping_mul(31).wrapping_add(c as i32))
}

pub struct Skybox {
    pub name: &'static str,
    faces: Vec<Image>,
}

impl Skybox {
    pub fn new() -> Self {
        Skybox {
            name: AUTO_NAMES[0],
            faces: Vec::new(),
        }
    }

    pub fn loaded(&self) -> bool {
        self.faces.len() == 6
    }

    /// loadSkyboxByName(): index wraps round the list.
    pub fn load(&mut self, idx: i32, song_name: &str) -> usize {
        let n = AUTO_NAMES.len() as i32;
        let i = idx.rem_euclid(n) as usize;
        self.name = AUTO_NAMES[i];
        let faces = {
            let mut c = cache().lock().unwrap();
            c.entry(self.name.to_string())
                .or_insert_with(|| Arc::new(generate(self.name, song_name)))
                .clone()
        };
        self.faces = faces
            .iter()
            .map(|d| {
                let mut img = Image::new(FACE as u32, FACE as u32);
                img.data.copy_from_slice(d);
                img.touch();
                img
            })
            .collect();
        i
    }

    /// Skybox.draw(): around the eye, no depth test, full brightness.
    pub fn draw(&mut self, pg: &mut Painter) {
        if !self.loaded() {
            return;
        }
        let depth = pg.is_depth_test();
        pg.depth_test(false);
        pg.push_matrix();
        let e = pg.eye_in_model();
        pg.translate3(e[0], e[1], e[2]);
        let s = SIZE;
        // (face image, corners) as in Skybox.draw()
        let quads: [(usize, [[f32; 3]; 4]); 6] = [
            (4, [[s, -s, -s], [s, -s, s], [s, s, s], [s, s, -s]]),
            (5, [[-s, -s, s], [-s, -s, -s], [-s, s, -s], [-s, s, s]]),
            (3, [[-s, s, -s], [s, s, -s], [s, s, s], [-s, s, s]]),
            (2, [[-s, -s, s], [s, -s, s], [s, -s, -s], [-s, -s, -s]]),
            (1, [[s, -s, s], [-s, -s, s], [-s, s, s], [s, s, s]]),
            (0, [[-s, -s, -s], [s, -s, -s], [s, s, -s], [-s, s, -s]]),
        ];
        for (fi, c) in quads {
            pg.image_quad3(&mut self.faces[fi], c, Rgba::gray(255.0));
        }
        pg.pop_matrix();
        pg.depth_test(depth);
    }
}

const CORNERS: [[[f32; 3]; 4]; 6] = [
    [
        [-1., -1., -1.],
        [1., -1., -1.],
        [1., 1., -1.],
        [-1., 1., -1.],
    ],
    [[1., -1., 1.], [-1., -1., 1.], [-1., 1., 1.], [1., 1., 1.]],
    [
        [-1., -1., 1.],
        [1., -1., 1.],
        [1., -1., -1.],
        [-1., -1., -1.],
    ],
    [[-1., 1., -1.], [1., 1., -1.], [1., 1., 1.], [-1., 1., 1.]],
    [[1., -1., -1.], [1., -1., 1.], [1., 1., 1.], [1., 1., -1.]],
    [
        [-1., -1., 1.],
        [-1., -1., -1.],
        [-1., 1., -1.],
        [-1., 1., 1.],
    ],
];

fn generate(style: &str, song_name: &str) -> Vec<Vec<u8>> {
    let hash = java_hash(if song_name.is_empty() { "x" } else { song_name });
    let seed_hue = hash.rem_euclid(360) as f32 / 360.0;
    let noise = Noise::new(&mut Rng::new(hash as u32 as u64 ^ 0x5eed));
    let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
    (0..6)
        .map(|f| {
            let [tl, tr, br, bl] = CORNERS[f];
            let mut data = vec![0u8; FACE * FACE * 4];
            data.par_chunks_mut(FACE * 4)
                .enumerate()
                .for_each(|(j, row)| {
                    let v = j as f32 / (FACE - 1) as f32;
                    for i in 0..FACE {
                        let u = i as f32 / (FACE - 1) as f32;
                        let mut d = [0.0f32; 3];
                        for k in 0..3 {
                            d[k] = lerp(lerp(tl[k], tr[k], u), lerp(bl[k], br[k], u), v);
                        }
                        let len = (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt();
                        let (dx, dy, dz) = (d[0] / len, d[1] / len, d[2] / len);
                        let rgb = match style {
                            "auto_stars" => stars(&noise, dx, dy, dz, seed_hue),
                            "auto_nebula" => nebula(&noise, dx, dy, dz, seed_hue),
                            _ => horizon(dx, dy, dz, seed_hue),
                        };
                        put_argb(row, i, rgb);
                    }
                });
            data
        })
        .collect()
}

fn cell_hash(x: i32, y: i32, z: i32) -> f32 {
    let h = x
        .wrapping_mul(374761393)
        .wrapping_add(y.wrapping_mul(668265263))
        .wrapping_add(z.wrapping_mul(1274126177));
    let h = (h ^ (h >> 13)).wrapping_mul(1103515245);
    ((h ^ (h >> 16)) & 0x7fffffff) as f32 / 0x7fffffff as f32
}

fn pack(r: f32, g: f32, b: f32) -> u32 {
    let c = |v: f32| v.clamp(0.0, 255.0) as u32;
    0xff000000 | (c(r) << 16) | (c(g) << 8) | c(b)
}

fn stars(noise: &Noise, dx: f32, dy: f32, dz: f32, seed_hue: f32) -> u32 {
    let mut bright = 0.0f32;
    for layer in 0..2 {
        let (cells, radius, chance) = if layer == 0 {
            (44.0, 0.10, 0.18)
        } else {
            (16.0, 0.16, 0.10)
        };
        let (cx, cy, cz) = (
            (dx * cells).floor() as i32,
            (dy * cells).floor() as i32,
            (dz * cells).floor() as i32,
        );
        if cell_hash(cx + layer * 911, cy, cz) < chance {
            let sx = cx as f32 + cell_hash(cx, cy + 7, cz);
            let sy = cy as f32 + cell_hash(cx + 3, cy, cz + 5);
            let sz = cz as f32 + cell_hash(cx + 9, cy + 1, cz);
            let (ex, ey, ez) = (dx * cells - sx, dy * cells - sy, dz * cells - sz);
            let core = (1.0 - (ex * ex + ey * ey + ez * ez).sqrt() / radius).max(0.0);
            bright = bright.max(core * core * (0.5 + 0.5 * cell_hash(cx, cy, cz + 13)));
        }
    }
    let haze = noise.noise3(dx * 1.6 + 31.7, dy * 1.6 + 47.2, dz * 1.6 + 11.9);
    let haze = (haze - 0.52).max(0.0) * 0.55;
    pack(
        bright * 255.0 + haze * 70.0 * (0.6 + seed_hue * 0.4),
        bright * 245.0 + haze * 60.0,
        bright * 235.0 + haze * 110.0 * (1.2 - seed_hue * 0.4),
    )
}

fn nebula(noise: &Noise, dx: f32, dy: f32, dz: f32, seed_hue: f32) -> u32 {
    let (mut amp, mut freq, mut sum) = (0.5f32, 1.3f32, 0.0f32);
    for _ in 0..4 {
        sum += noise.noise3(dx * freq + 91.3, dy * freq + 12.7, dz * freq + 55.1) * amp;
        freq *= 2.1;
        amp *= 0.5;
    }
    let t = ((sum - 0.25) / 0.5).clamp(0.0, 1.0);
    let hue = (seed_hue + 0.55 * t) % 1.0;
    let bri = t * t * 200.0;
    let tau = std::f32::consts::TAU;
    let s = stars(noise, dx, dy, dz, seed_hue);
    let r = (bri * (0.6 + 0.4 * (tau * hue).cos()) + ((s >> 16) & 0xff) as f32 * 0.8).min(255.0);
    let g = (bri * (0.45 + 0.4 * (tau * (hue + 0.33)).cos()) + ((s >> 8) & 0xff) as f32 * 0.8)
        .min(255.0);
    let b = (bri * (0.7 + 0.3 * (tau * (hue + 0.66)).cos()) + (s & 0xff) as f32 * 0.8).min(255.0);
    pack(r, g, b)
}

fn stripe_area(x: f32, width: f32) -> f32 {
    let cell = x.floor();
    cell * width + (x - cell).min(width)
}

fn stripe(coord: f32, half: f32, footprint: f32) -> f32 {
    if footprint >= 2.0 {
        return 2.0 * half;
    }
    let start = coord + half - footprint * 0.5;
    let area = stripe_area(start + footprint, 2.0 * half) - stripe_area(start, 2.0 * half);
    let a = area / footprint;
    (a + (2.0 * half - a) * (footprint - 1.0).max(0.0)).clamp(0.0, 1.0)
}

fn horizon(dx: f32, dy: f32, dz: f32, seed_hue: f32) -> u32 {
    let lerp = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let (mut r, mut g, mut b);
    if dy <= 0.0 {
        let up = -dy;
        r = lerp(70.0, 8.0, up);
        g = lerp(20.0, 4.0, up);
        b = lerp(90.0, 30.0, up);
        let sun = dy * 0.20 + dz * -0.98;
        if sun > 0.965 {
            let core = (sun - 0.965) / (1.0 - 0.965);
            let scanline = dy > -0.06 && ((dy * 220.0) as i32 & 1) == 0;
            if !scanline {
                r = lerp(r, 255.0, core);
                g = lerp(g, 120.0 + 100.0 * (1.0 - core), core);
                b = lerp(b, 40.0, core * 0.9);
            }
        }
    } else {
        let (gx, gz) = (dx / dy * 1.4, dz / dy * 1.4);
        let fade = (dy * 2.2).clamp(0.0, 1.0);
        let texel = 2.8 / ((FACE - 1) as f32 * dy);
        let half = 0.035 * (0.4 + dy);
        let cx = stripe(gx, half, texel * (1.0 + (dx / dy).powi(2)).sqrt());
        let cz = stripe(gz, half, texel * (1.0 + (dz / dy).powi(2)).sqrt());
        let cov = cx + cz - cx * cz;
        let hue = (seed_hue + 0.5) % 1.0;
        r = lerp(10.0, 120.0 + 135.0 * hue, cov) * fade;
        g = lerp(4.0, 40.0, cov) * fade;
        b = lerp(18.0, 255.0 - 100.0 * hue, cov) * fade;
    }
    pack(r, g, b)
}
