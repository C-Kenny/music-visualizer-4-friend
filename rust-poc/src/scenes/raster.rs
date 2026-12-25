//! A small CPU rasterizer for pictures a scene reads back pixel by pixel
//! (Processing's JAVA2D createGraphics + loadPixels): filled outlines with
//! the nonzero rule and 4x4 supersampled edges, and text from a TTF font.

/// A straight-alpha RGBA picture, 0..1 per channel, row 0 at the top.
pub struct Raster {
    pub w: usize,
    pub h: usize,
    pub px: Vec<[f32; 4]>,
}

const SS: usize = 4;

impl Raster {
    pub fn new(w: usize, h: usize) -> Self {
        Raster {
            w,
            h,
            px: vec![[0.0; 4]; w * h],
        }
    }

    /// Coverage 0..1 of each pixel by the outlines (nonzero winding).
    fn coverage(&self, contours: &[Vec<(f32, f32)>]) -> Vec<f32> {
        let mut cov = vec![0.0f32; self.w * self.h];
        let mut xs: Vec<(f32, i32)> = Vec::new();
        for sy in 0..self.h * SS {
            let y = (sy as f32 + 0.5) / SS as f32;
            xs.clear();
            for c in contours {
                let n = c.len();
                for i in 0..n {
                    let (a, b) = (c[i], c[(i + 1) % n]);
                    if (a.1 <= y) != (b.1 <= y) {
                        let t = (y - a.1) / (b.1 - a.1);
                        xs.push((a.0 + t * (b.0 - a.0), if b.1 > a.1 { 1 } else { -1 }));
                    }
                }
            }
            xs.sort_by(|p, q| p.0.total_cmp(&q.0));
            let mut wind = 0;
            let row = sy / SS;
            for k in 0..xs.len() {
                let before = wind;
                wind += xs[k].1;
                if before == 0 && wind != 0 {
                    // a span starts; find where it ends
                    let x0 = xs[k].0;
                    let mut w2 = wind;
                    let mut x1 = x0;
                    for e in xs.iter().skip(k + 1) {
                        w2 += e.1;
                        if w2 == 0 {
                            x1 = e.0;
                            break;
                        }
                    }
                    // sample columns whose centres fall inside [x0, x1)
                    let s0 = ((x0 * SS as f32) - 0.5).ceil().max(0.0) as usize;
                    let s1 = ((x1 * SS as f32) - 0.5).ceil().min((self.w * SS) as f32) as usize;
                    for sx in s0..s1 {
                        cov[row * self.w + sx / SS] += 1.0 / (SS * SS) as f32;
                    }
                }
            }
        }
        cov
    }

    /// fill(rgba); beginShape(); ... endShape(CLOSE), composited over.
    pub fn fill(&mut self, contours: &[Vec<(f32, f32)>], rgba: [f32; 4]) {
        let cov = self.coverage(contours);
        for (p, c) in self.px.iter_mut().zip(cov) {
            let a = rgba[3] * c.min(1.0);
            if a <= 0.0 {
                continue;
            }
            let out_a = a + p[3] * (1.0 - a);
            for k in 0..3 {
                p[k] = if out_a > 0.0 {
                    (rgba[k] * a + p[k] * p[3] * (1.0 - a)) / out_a
                } else {
                    0.0
                };
            }
            p[3] = out_a;
        }
    }

    /// blendMode(REPLACE) with a transparent fill: cut the outlines out.
    pub fn clear(&mut self, contours: &[Vec<(f32, f32)>]) {
        let cov = self.coverage(contours);
        for (p, c) in self.px.iter_mut().zip(cov) {
            p[3] *= 1.0 - c.min(1.0);
        }
    }
}

/// A closed polygon approximating an ellipse (centre, width, height).
pub fn ellipse(cx: f32, cy: f32, w: f32, h: f32) -> Vec<(f32, f32)> {
    (0..72)
        .map(|i| {
            let a = i as f32 / 72.0 * std::f32::consts::TAU;
            (cx + w / 2.0 * a.cos(), cy + h / 2.0 * a.sin())
        })
        .collect()
}

/// Flattens beginShape()'s vertex / bezierVertex / quadraticVertex.
pub struct Path {
    pub pts: Vec<(f32, f32)>,
}

impl Path {
    pub fn start(x: f32, y: f32) -> Self {
        Path { pts: vec![(x, y)] }
    }
    pub fn cubic(&mut self, c1: (f32, f32), c2: (f32, f32), p: (f32, f32)) {
        let p0 = *self.pts.last().unwrap();
        for k in 1..=16 {
            let t = k as f32 / 16.0;
            let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            self.pts.push((
                a * p0.0 + b * c1.0 + c * c2.0 + d * p.0,
                a * p0.1 + b * c1.1 + c * c2.1 + d * p.1,
            ));
        }
    }
    pub fn quad(&mut self, c: (f32, f32), p: (f32, f32)) {
        let p0 = *self.pts.last().unwrap();
        for k in 1..=12 {
            let t = k as f32 / 12.0;
            let u = 1.0 - t;
            self.pts.push((
                u * u * p0.0 + 2.0 * u * t * c.0 + t * t * p.0,
                u * u * p0.1 + 2.0 * u * t * c.1 + t * t * p.1,
            ));
        }
    }
}

/// createFont("SansSerif.bold"): DejaVu Sans Bold on Debian, or the
/// monospace font the HUD uses.
pub fn sans_bold() -> Option<fontdue::Font> {
    let custom = std::env::var("MV_FONT").ok();
    for p in [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain(custom)
    {
        if let Ok(bytes) = std::fs::read(&p) {
            if let Ok(f) = fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default()) {
                return Some(f);
            }
        }
    }
    None
}

pub fn text_width(font: &fontdue::Font, s: &str, size: f32) -> f32 {
    s.chars().map(|c| font.metrics(c, size).advance_width).sum()
}

/// White text on a black, one-channel picture (coverage 0..255), its left
/// end at x and its vertical middle (textAlign(LEFT, CENTER)) at y.
#[allow(clippy::too_many_arguments)]
pub fn draw_text(
    buf: &mut [u8],
    w: usize,
    h: usize,
    font: &fontdue::Font,
    s: &str,
    size: f32,
    x: f32,
    y: f32,
) {
    let (asc, desc) = font
        .horizontal_line_metrics(size)
        .map(|m| (m.ascent, m.descent))
        .unwrap_or((size * 0.8, -size * 0.2));
    let base = y + (asc + desc) * 0.5;
    let mut pen = x;
    for ch in s.chars() {
        let (m, bitmap) = font.rasterize(ch, size);
        let gx = (pen + m.xmin as f32).round() as i64;
        let gy = (base - m.height as f32 - m.ymin as f32).round() as i64;
        for row in 0..m.height {
            for col in 0..m.width {
                let (px, py) = (gx + col as i64, gy + row as i64);
                if px >= 0 && py >= 0 && (px as usize) < w && (py as usize) < h {
                    let i = py as usize * w + px as usize;
                    buf[i] = buf[i].max(bitmap[row * m.width + col]);
                }
            }
        }
        pen += m.advance_width;
    }
}
