//! SacredFractalsScene.pde and the reusable renderers in src/fractals/: a
//! gallery of ten fractals inside a Flower of Life halo.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Image, Painter, Rgba, put_argb};
use crate::hud::scene_hud;
use crate::input::Pad;
use crate::rng::Rng;

/// FractalParams: what every renderer reads each frame.
#[derive(Clone, Copy, Default)]
struct Params {
    bass: f32,
    mid: f32,
    high: f32,
    hue: f32,
    seed: u64,
}

fn hsb(h: f32, s: f32, b: f32, a: f32) -> Rgba {
    Rgba::hsb(h % 360.0, s, b, a)
}

/// kochSegment(): replace a->b with four segments and a triangular bump.
fn koch(pg: &mut Painter, a: (f32, f32), b: (f32, f32), depth: i32) {
    if depth == 0 {
        pg.line(a.0, a.1, b.0, b.1);
        return;
    }
    let p1 = (lerp(a.0, b.0, 1.0 / 3.0), lerp(a.1, b.1, 1.0 / 3.0));
    let p2 = (lerp(a.0, b.0, 2.0 / 3.0), lerp(a.1, b.1, 2.0 / 3.0));
    let d = (p2.0 - p1.0, p2.1 - p1.1);
    let ang = -PI / 3.0;
    let tip = (
        p1.0 + d.0 * ang.cos() - d.1 * ang.sin(),
        p1.1 + d.0 * ang.sin() + d.1 * ang.cos(),
    );
    koch(pg, a, p1, depth - 1);
    koch(pg, p1, tip, depth - 1);
    koch(pg, tip, p2, depth - 1);
    koch(pg, p2, b, depth - 1);
}

fn halo(pg: &mut Painter, p: &Params) {
    let petals = 12;
    pg.push_style();
    pg.no_fill();
    let r = pg.width().min(pg.height()) * 0.42;
    pg.stroke_weight(1.0 + p.high * 1.2);
    pg.stroke(hsb(p.hue + 180.0, 180.0, 255.0, 70.0 + p.bass * 80.0));
    pg.ellipse(0.0, 0.0, r * 2.0, r * 2.0);
    for i in 0..petals {
        let a = TWO_PI * i as f32 / petals as f32;
        pg.stroke(hsb(
            p.hue + i as f32 * (360.0 / petals as f32),
            200.0,
            255.0,
            50.0 + p.mid * 90.0,
        ));
        pg.ellipse(a.cos() * r, a.sin() * r, r * 0.55, r * 0.55);
    }
    pg.pop_style();
}

fn fern(pg: &mut Painter, p: &Params) {
    let pts = 6000 + (p.bass * 14000.0) as i32;
    let scale = pg.width().min(pg.height()) * 0.045;
    pg.push_matrix();
    pg.scale(1.0, -1.0);
    pg.translate(0.0, -pg.height() * 0.35);
    let mut rng = Rng::new(p.seed);
    pg.no_fill();
    pg.stroke_weight(1.6 + p.high * 1.4);
    let (mut x, mut y) = (0.0f32, 0.0f32);
    for _ in 0..pts {
        let r = rng.next_f32();
        let (nx, ny) = if r < 0.01 {
            (0.0, 0.16 * y)
        } else if r < 0.86 {
            (0.85 * x + 0.04 * y, -0.04 * x + 0.85 * y + 1.6)
        } else if r < 0.93 {
            (0.20 * x - 0.26 * y, 0.23 * x + 0.22 * y + 1.6)
        } else {
            (-0.15 * x + 0.28 * y, 0.26 * x + 0.24 * y + 0.44)
        };
        x = nx;
        y = ny;
        pg.stroke(hsb(p.hue + 110.0 + y * 6.0, 200.0, 255.0, 180.0));
        pg.point(x * scale, y * scale);
    }
    pg.pop_matrix();
}

fn romanesco(pg: &mut Painter, p: &Params) {
    let n = 600 + (p.bass * 900.0) as i32;
    let base = pg.width().min(pg.height()) * 0.012;
    let phi = PI * (3.0 - 5f32.sqrt());
    pg.no_stroke();
    for i in 0..n {
        let a = i as f32 * phi;
        let rad = base * (i as f32).sqrt() * (1.0 + p.mid * 0.4);
        let (x, y) = (a.cos() * rad, a.sin() * rad);
        let sz = base * (3.0 - 2.0 * i as f32 / n as f32) * (1.0 + p.high * 0.6);
        let h = p.hue + i as f32 * 0.6;
        pg.fill(hsb(h, 220.0, 255.0, 200.0));
        pg.ellipse(x, y, sz, sz);
        for b in 0..5 {
            let ba = b as f32 * TWO_PI / 5.0 + a;
            pg.fill(hsb(h, 180.0, 255.0, 140.0));
            pg.ellipse(
                x + ba.cos() * sz * 0.45,
                y + ba.sin() * sz * 0.45,
                sz * 0.35,
                sz * 0.35,
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn bolt(
    pg: &mut Painter,
    p: &Params,
    rng: &mut Rng,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    depth: i32,
    w: f32,
) {
    if depth <= 0 {
        return;
    }
    let (dx, dy) = (x2 - x1, y2 - y1);
    let jitter = (dx * dx + dy * dy).sqrt() * 0.18 * (1.0 + p.high);
    let mx = (x1 + x2) * 0.5 + rng.range(-jitter, jitter);
    let my = (y1 + y2) * 0.5 + rng.range(-jitter, jitter);
    pg.stroke(hsb(p.hue + 200.0, 80.0, 255.0, 200.0));
    pg.stroke_weight(w * (1.0 + p.high * 0.8));
    pg.line(x1, y1, mx, my);
    pg.line(mx, my, x2, y2);
    bolt(pg, p, rng, x1, y1, mx, my, depth - 1, w * 0.7);
    bolt(pg, p, rng, mx, my, x2, y2, depth - 1, w * 0.7);
    if rng.next_f32() < 0.35 + p.bass * 0.4 {
        let fx = mx + rng.range(-jitter, jitter) * 1.5;
        let fy = my + rng.range(-jitter, jitter) * 1.5;
        bolt(pg, p, rng, mx, my, fx, fy, depth - 2, w * 0.5);
    }
}

fn lightning(pg: &mut Painter, p: &Params) {
    let mut rng = Rng::new(p.seed);
    let bolts = 1 + (p.bass * 5.0) as i32;
    let len = pg.width().min(pg.height()) * 0.42;
    for _ in 0..bolts {
        let a = rng.random(TWO_PI);
        bolt(
            pg,
            p,
            &mut rng,
            0.0,
            0.0,
            a.cos() * len,
            a.sin() * len,
            6 + (p.mid * 4.0) as i32,
            1.0,
        );
    }
}

fn snowflake(pg: &mut Painter, p: &Params) {
    let depth = (2 + (p.bass * 4.0) as i32).clamp(2, 5);
    let r = pg.width().min(pg.height()) * 0.34;
    pg.no_fill();
    pg.stroke(hsb(p.hue, 200.0, 255.0, 230.0));
    pg.stroke_weight(1.0 + p.high * 1.5);
    let tri: Vec<(f32, f32)> = (0..3)
        .map(|i| {
            let a = -HALF_PI + TWO_PI * i as f32 / 3.0;
            (a.cos() * r, a.sin() * r)
        })
        .collect();
    for i in 0..3 {
        koch(pg, tri[i], tri[(i + 1) % 3], depth);
    }
}

fn bark_split(
    pg: &mut Painter,
    p: &Params,
    rng: &mut Rng,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    depth: i32,
) {
    if depth <= 0 || (w < 8.0 && h < 8.0) {
        return;
    }
    pg.stroke(hsb(
        p.hue + 25.0 + depth as f32 * 8.0,
        180.0,
        60.0 + depth as f32 * 20.0,
        200.0,
    ));
    pg.stroke_weight(0.6 + p.high * 1.2);
    if w > h {
        let sx = x + w * (0.35 + rng.random(0.3));
        pg.line(sx, y, sx + rng.range(-w * 0.05, w * 0.05), y + h);
        bark_split(pg, p, rng, x, y, sx - x, h, depth - 1);
        bark_split(pg, p, rng, sx, y, x + w - sx, h, depth - 1);
    } else {
        let sy = y + h * (0.35 + rng.random(0.3));
        pg.line(x, sy, x + w, sy + rng.range(-h * 0.05, h * 0.05));
        bark_split(pg, p, rng, x, y, w, sy - y, depth - 1);
        bark_split(pg, p, rng, x, sy, w, y + h - sy, depth - 1);
    }
}

fn bark(pg: &mut Painter, p: &Params) {
    let mut rng = Rng::new(p.seed);
    let (w, h) = (pg.width() * 0.7, pg.height() * 0.7);
    let depth = (4 + (p.bass * 4.0) as i32).clamp(4, 8);
    bark_split(pg, p, &mut rng, -w * 0.5, -h * 0.5, w, h, depth);
}

#[allow(clippy::too_many_arguments)]
fn sierpinski_sub(
    pg: &mut Painter,
    p: &Params,
    a: (f32, f32),
    b: (f32, f32),
    c: (f32, f32),
    depth: i32,
    level: i32,
) {
    pg.stroke(hsb(p.hue + level as f32 * 35.0, 220.0, 255.0, 200.0));
    pg.line(a.0, a.1, b.0, b.1);
    pg.line(b.0, b.1, c.0, c.1);
    pg.line(c.0, c.1, a.0, a.1);
    if depth <= 0 {
        return;
    }
    let mid = |u: (f32, f32), v: (f32, f32)| ((u.0 + v.0) * 0.5, (u.1 + v.1) * 0.5);
    let (ab, bc, ca) = (mid(a, b), mid(b, c), mid(c, a));
    sierpinski_sub(pg, p, a, ab, ca, depth - 1, level + 1);
    sierpinski_sub(pg, p, ab, b, bc, depth - 1, level + 1);
    sierpinski_sub(pg, p, ca, bc, c, depth - 1, level + 1);
}

fn sierpinski(pg: &mut Painter, p: &Params) {
    let depth = (3 + (p.bass * 5.0) as i32).clamp(3, 8);
    let r = pg.width().min(pg.height()) * 0.4;
    pg.no_fill();
    pg.stroke_weight(0.8 + p.high * 1.4);
    sierpinski_sub(
        pg,
        p,
        (0.0, -r),
        (-r * 0.866, r * 0.5),
        (r * 0.866, r * 0.5),
        depth,
        0,
    );
}

fn koch_curve(pg: &mut Painter, p: &Params) {
    let depth = (2 + (p.bass * 4.0) as i32).clamp(2, 5);
    let r = pg.width().min(pg.height()) * 0.4;
    pg.no_fill();
    pg.stroke_weight(1.0 + p.high * 1.2);
    for i in 0..6 {
        pg.push_matrix();
        pg.rotate(TWO_PI * i as f32 / 6.0);
        pg.stroke(hsb(p.hue + i as f32 * 60.0, 220.0, 255.0, 220.0));
        koch(pg, (-r, 0.0), (r, 0.0), depth);
        pg.pop_matrix();
    }
}

/// MandelbrotRenderer: escape time into a 240x180 picture, scaled up. Its
/// own pan / zoom (from the controller), not driven by the audio.
struct Mandelbrot {
    img: Image,
    cx: f32,
    cy: f32,
    zoom: f32,
}

impl Mandelbrot {
    const W: u32 = 240;
    const H: u32 = 180;
    fn new() -> Self {
        Mandelbrot {
            img: Image::new(Self::W, Self::H),
            cx: -0.5,
            cy: 0.0,
            zoom: 1.0,
        }
    }
    fn draw(&mut self, pg: &mut Painter, p: &Params) {
        let max_iter = 60 + (p.bass * 120.0) as i32;
        let z = self.zoom * (1.0 + p.mid * 0.3);
        let (bw, bh) = (Self::W as usize, Self::H as usize);
        for py in 0..bh {
            for px in 0..bw {
                let x0 = self.cx + (px as f32 - bw as f32 * 0.5) * (3.0 / bw as f32) / z;
                let y0 = self.cy + (py as f32 - bh as f32 * 0.5) * (3.0 / bw as f32) / z;
                let (mut zx, mut zy, mut it) = (0.0f32, 0.0f32, 0);
                while zx * zx + zy * zy < 4.0 && it < max_iter {
                    let t = zx * zx - zy * zy + x0;
                    zy = 2.0 * zx * zy + y0;
                    zx = t;
                    it += 1;
                }
                let c = if it == max_iter {
                    Rgba::gray(0.0)
                } else {
                    hsb(p.hue + it as f32 * 6.0, 220.0, 255.0, 255.0)
                };
                put_argb(&mut self.img.data, py * bw + px, c.packed());
            }
        }
        self.img.touch();
        let dw = pg.width().min(pg.height()) * 0.75;
        let dh = dw * bh as f32 / bw as f32;
        pg.image(&mut self.img, -dw / 2.0, -dh / 2.0, dw, dh);
    }
}

fn bifurcation(pg: &mut Painter, p: &Params) {
    let (w, h) = (pg.width() * 0.85, pg.height() * 0.7);
    pg.push_matrix();
    pg.translate(-w * 0.5, -h * 0.5);
    pg.no_stroke();
    let cols = 360;
    let samples = 80 + (p.bass * 200.0) as i32;
    for i in 0..cols {
        let r = 2.5 + 1.5 * i as f32 / cols as f32;
        let mut x = 0.5f32;
        for _ in 0..80 {
            x = r * x * (1.0 - x);
        }
        pg.fill(hsb(
            p.hue + i as f32 * 0.5,
            220.0,
            255.0,
            60.0 + p.mid * 100.0,
        ));
        for _ in 0..samples {
            x = r * x * (1.0 - x);
            pg.rect(
                i as f32 * (w / cols as f32) - 0.7,
                h - x * h - 0.7,
                1.4,
                1.4,
            );
        }
    }
    pg.pop_matrix();
}

fn tree_branch(pg: &mut Painter, p: &Params, len: f32, depth: i32, angle: f32, level: i32) {
    if depth <= 0 {
        return;
    }
    pg.stroke(hsb(p.hue + level as f32 * 18.0, 200.0, 255.0, 220.0));
    pg.stroke_weight(map(depth as f32, 0.0, 12.0, 0.5, 4.0) * (1.0 + p.high * 0.6));
    pg.line(0.0, 0.0, 0.0, -len);
    pg.translate(0.0, -len);
    for dir in [1.0, -1.0] {
        pg.push_matrix();
        pg.rotate(dir * angle);
        tree_branch(pg, p, len * 0.72, depth - 1, angle, level + 1);
        pg.pop_matrix();
    }
}

fn tree(pg: &mut Painter, p: &Params) {
    pg.push_matrix();
    pg.translate(0.0, pg.height() * 0.35);
    pg.rotate(PI);
    let len = pg.width().min(pg.height()) * 0.18;
    let depth = (7 + (p.bass * 5.0) as i32).clamp(7, 12);
    let angle = (20.0 + p.mid * 35.0).to_radians();
    tree_branch(pg, p, len, depth, angle, 0);
    pg.pop_matrix();
}

const NAMES: [&str; 10] = [
    "Barnsley Fern",
    "Romanesco Spiral",
    "Lightning",
    "Koch Snowflake",
    "Tree Bark Cracks",
    "Sierpinski Triangle",
    "Koch Curve",
    "Mandelbrot",
    "Logistic Bifurcation",
    "Recursive Tree",
];
const MANDEL: usize = 7;

pub struct SacredFractalsScene {
    mandel: Mandelbrot,
    mode: usize,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    rotation: f32,
    hue: f32,
    seed: u64,
    show_halo: bool,
    spin: f32,
    spin_rate: Param,
    selected: usize,
    auto_rotate: bool,
    started: u64,
}

impl SacredFractalsScene {
    pub fn new(mut rng: Rng) -> Self {
        SacredFractalsScene {
            mandel: Mandelbrot::new(),
            mode: 0,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            rotation: 0.0,
            hue: 0.0,
            seed: 1,
            show_halo: true,
            spin: 0.0,
            spin_rate: Param::new("Rotation Speed", -2.0, 2.0, 1.0),
            selected: 0,
            auto_rotate: true,
            started: rng.next_u64() % 100_000,
        }
    }

    fn next(&mut self, d: isize) {
        self.mode = (self.mode as isize + d).rem_euclid(NAMES.len() as isize) as usize;
    }
}

impl Scene for SacredFractalsScene {
    fn name(&self) -> &'static str {
        "SacredFractalsScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        vec![&mut self.spin_rate]
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::rgb(4.0, 3.0, 10.0));
        let c = f.clock;
        self.s_bass = lerp(self.s_bass, f.audio.bass, c.ease(0.18));
        self.s_mid = lerp(self.s_mid, f.audio.mid, c.ease(0.18));
        self.s_high = lerp(self.s_high, f.audio.high, c.ease(0.22));
        let target = f.audio.rot_dir * self.spin_rate.value * (0.0025 + self.s_mid * 0.012);
        self.spin = if self.auto_rotate {
            lerp(self.spin, target, c.ease(0.055))
        } else {
            0.0
        };
        self.rotation += c.step_at60(self.spin);
        self.hue = (self.hue + c.step_at60(0.3 + self.s_high * 4.0)) % 360.0;
        if f.beat_once() {
            self.seed += 1;
        }
        let p = Params {
            bass: self.s_bass,
            mid: self.s_mid,
            high: self.s_high,
            hue: self.hue,
            seed: self.seed,
        };

        pg.push_style();
        if self.show_halo {
            pg.push_matrix();
            pg.translate(pg.width() * 0.5, pg.height() * 0.5);
            pg.rotate(-self.rotation * 0.5);
            halo(pg, &p);
            pg.pop_matrix();
        }
        pg.push_matrix();
        pg.translate(pg.width() * 0.5, pg.height() * 0.5);
        pg.rotate(self.rotation);
        match self.mode {
            0 => fern(pg, &p),
            1 => romanesco(pg, &p),
            2 => lightning(pg, &p),
            3 => snowflake(pg, &p),
            4 => bark(pg, &p),
            5 => sierpinski(pg, &p),
            6 => koch_curve(pg, &p),
            7 => self.mandel.draw(pg, &p),
            8 => bifurcation(pg, &p),
            _ => tree(pg, &p),
        }
        pg.pop_matrix();
        pg.pop_style();

        scene_hud(
            pg,
            "Sacred Fractals",
            &[
                format!(
                    "Mode: {}  ({}/{})",
                    NAMES[self.mode],
                    self.mode + 1,
                    NAMES.len()
                ),
                "A / SPACE  cycle    D-pad \u{2190}/\u{2192}  prev/next    0-9  jump".into(),
                "B / R      regenerate    Y / H  toggle halo    X / O  auto-rotate".into(),
                "LStick     pan Mandelbrot   RT/LT   zoom in/out".into(),
                format!(
                    "Bass {:.2}  Mid {:.2}  High {:.2}",
                    self.s_bass, self.s_mid, self.s_high
                ),
            ],
            f.ui_scale,
        );
    }

    fn apply_controller(&mut self, c: &Pad, _w: f32, _h: f32) {
        if c.a.pressed {
            self.next(1);
        }
        if c.b.pressed {
            self.seed += 1;
        }
        if c.y.pressed {
            self.show_halo = !self.show_halo;
        }
        if c.x.pressed {
            self.auto_rotate = !self.auto_rotate;
        }
        if c.dpad_right.pressed {
            self.next(1);
        }
        if c.dpad_left.pressed {
            self.next(-1);
        }
        if self.mode == MANDEL {
            // Java pans by the raw 0..width stick position; kept as is.
            self.mandel.cx += c.lx * 0.01 / self.mandel.zoom;
            self.mandel.cy += c.ly * 0.01 / self.mandel.zoom;
            self.mandel.zoom = (self.mandel.zoom * (1.0 + (c.rt - c.lt) * 0.04)).clamp(0.3, 5000.0);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            ' ' => self.next(1),
            'r' | 'R' => self.seed += 1,
            'h' | 'H' => self.show_halo = !self.show_halo,
            'o' | 'O' => self.auto_rotate = !self.auto_rotate,
            '0'..='9' => {
                let i = k as usize - '0' as usize;
                if i < NAMES.len() {
                    self.mode = i;
                }
            }
            _ => {
                param_key(&mut [&mut self.spin_rate], &mut self.selected, k);
            }
        }
    }

    /// The scene uses 0-9 to pick a fractal, as in Java (where they also
    /// switch scene: the key reaches both).
    fn on_enter(&mut self) {
        self.rotation = 0.0;
        self.spin = 0.0;
        self.hue = 0.0;
        self.s_bass = 0.0;
        self.s_mid = 0.0;
        self.s_high = 0.0;
        self.started += 1;
        self.seed = self.started;
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "// Sacred Fractals (gallery)",
            "Renderers composed from src/fractals/",
            "z = z^2 + c        (Mandelbrot)",
            "x = r\u{b7}x\u{b7}(1-x)      (logistic map)",
            "Koch / Sierpinski / IFS / L-system",
        ]
        .map(String::from)
        .to_vec()
    }
}
