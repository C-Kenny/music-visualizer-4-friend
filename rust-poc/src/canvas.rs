//! A small Processing-style drawing layer over tiny-skia (stands in for
//! PGraphics / P3D): fill and stroke state, a matrix stack, quads, cubic
//! beziers, lines, rectangles, images and text. Everything is drawn on the
//! CPU, so the same code renders to a window or to PNG files headless.

use std::collections::HashMap;
use tiny_skia::{
    BlendMode, Color, FillRule, FilterQuality, LineCap, Paint, PathBuilder, Pixmap, PixmapPaint,
    Rect, Stroke, Transform,
};

#[derive(Clone, Copy)]
pub struct Rgba(pub f32, pub f32, pub f32, pub f32);

impl Rgba {
    pub fn gray(v: f32) -> Self {
        Rgba(v, v, v, 255.0)
    }
    pub fn rgb(r: f32, g: f32, b: f32) -> Self {
        Rgba(r, g, b, 255.0)
    }
    pub fn rgba(r: f32, g: f32, b: f32, a: f32) -> Self {
        Rgba(r, g, b, a)
    }
    /// Processing colorMode(HSB, 360, 255, 255).
    pub fn hsb(h: f32, s: f32, b: f32, a: f32) -> Self {
        let h = (h.rem_euclid(360.0)) / 60.0;
        let s = (s / 255.0).clamp(0.0, 1.0);
        let v = (b / 255.0).clamp(0.0, 1.0);
        let i = h.floor();
        let f = h - i;
        let p = v * (1.0 - s);
        let q = v * (1.0 - s * f);
        let t = v * (1.0 - s * (1.0 - f));
        let (r, g, bl) = match i as i32 % 6 {
            0 => (v, t, p),
            1 => (q, v, p),
            2 => (p, v, t),
            3 => (p, q, v),
            4 => (t, p, v),
            _ => (v, p, q),
        };
        Rgba(r * 255.0, g * 255.0, bl * 255.0, a)
    }
    fn to_color(self) -> Color {
        let c = |v: f32| v.clamp(0.0, 255.0) / 255.0;
        Color::from_rgba(c(self.0), c(self.1), c(self.2), c(self.3)).unwrap_or(Color::BLACK)
    }
    /// Pack like Processing's color(): 0xAARRGGBB with clamped channels.
    pub fn packed(self) -> u32 {
        let c = |v: f32| v.clamp(0.0, 255.0) as u32;
        (c(self.3) << 24) | (c(self.0) << 16) | (c(self.1) << 8) | c(self.2)
    }
}

#[derive(Clone)]
struct Style {
    fill: Option<Rgba>,
    stroke: Option<Rgba>,
    weight: f32,
    cap: LineCap,
}

pub struct Canvas {
    pub pix: Pixmap,
    t: Transform,
    matrix_stack: Vec<Transform>,
    style: Style,
    style_stack: Vec<Style>,
    pub font: Option<Font>,
}

impl Canvas {
    pub fn new(w: u32, h: u32) -> Self {
        Canvas {
            pix: Pixmap::new(w.max(1), h.max(1)).expect("pixmap"),
            t: Transform::identity(),
            matrix_stack: Vec::new(),
            style: Style {
                fill: Some(Rgba::gray(255.0)),
                stroke: Some(Rgba::gray(0.0)),
                weight: 1.0,
                cap: LineCap::Round,
            },
            style_stack: Vec::new(),
            font: Font::load(),
        }
    }

    pub fn width(&self) -> f32 {
        self.pix.width() as f32
    }
    pub fn height(&self) -> f32 {
        self.pix.height() as f32
    }

    pub fn resize(&mut self, w: u32, h: u32) {
        if w != self.pix.width() || h != self.pix.height() {
            self.pix = Pixmap::new(w.max(1), h.max(1)).expect("pixmap");
        }
    }

    /// Reset per-frame state (Processing does this at beginDraw).
    pub fn begin(&mut self) {
        self.t = Transform::identity();
        self.matrix_stack.clear();
        self.style_stack.clear();
    }

    // ── state ──────────────────────────────────────────────────────────────
    pub fn fill(&mut self, c: Rgba) {
        self.style.fill = Some(c);
    }
    pub fn no_fill(&mut self) {
        self.style.fill = None;
    }
    pub fn stroke(&mut self, c: Rgba) {
        self.style.stroke = Some(c);
    }
    pub fn no_stroke(&mut self) {
        self.style.stroke = None;
    }
    pub fn stroke_weight(&mut self, w: f32) {
        self.style.weight = w;
    }
    pub fn stroke_cap_square(&mut self) {
        self.style.cap = LineCap::Square;
    }
    pub fn stroke_cap_round(&mut self) {
        self.style.cap = LineCap::Round;
    }
    pub fn push_style(&mut self) {
        self.style_stack.push(self.style.clone());
    }
    pub fn pop_style(&mut self) {
        if let Some(s) = self.style_stack.pop() {
            self.style = s;
        }
    }
    pub fn push_matrix(&mut self) {
        self.matrix_stack.push(self.t);
    }
    pub fn pop_matrix(&mut self) {
        if let Some(t) = self.matrix_stack.pop() {
            self.t = t;
        }
    }
    pub fn translate(&mut self, x: f32, y: f32) {
        self.t = self.t.pre_translate(x, y);
    }
    pub fn scale(&mut self, sx: f32, sy: f32) {
        self.t = self.t.pre_scale(sx, sy);
    }
    /// Radians, like Processing's rotate().
    pub fn rotate(&mut self, a: f32) {
        let (s, c) = a.sin_cos();
        self.t = self
            .t
            .pre_concat(Transform::from_row(c, s, -s, c, 0.0, 0.0));
    }

    // ── drawing ────────────────────────────────────────────────────────────
    pub fn background(&mut self, c: Rgba) {
        self.pix.fill(c.to_color());
    }

    fn paint(c: Rgba) -> Paint<'static> {
        let mut p = Paint::default();
        p.set_color(c.to_color());
        p.anti_alias = true;
        p
    }

    fn draw_path(&mut self, path: tiny_skia::Path, closed_fill: bool) {
        if closed_fill {
            if let Some(f) = self.style.fill {
                self.pix
                    .fill_path(&path, &Self::paint(f), FillRule::Winding, self.t, None);
            }
        }
        if let Some(s) = self.style.stroke {
            let stroke = Stroke {
                width: self.style.weight,
                line_cap: self.style.cap,
                ..Default::default()
            };
            self.pix
                .stroke_path(&path, &Self::paint(s), &stroke, self.t, None);
        }
    }

    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        if let Some(r) = Rect::from_xywh(x, y, w, h) {
            let path = PathBuilder::from_rect(r);
            self.draw_path(path, true);
        }
    }

    pub fn quad(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x3: f32, y3: f32, x4: f32, y4: f32) {
        let mut pb = PathBuilder::new();
        pb.move_to(x1, y1);
        pb.line_to(x2, y2);
        pb.line_to(x3, y3);
        pb.line_to(x4, y4);
        pb.close();
        if let Some(path) = pb.finish() {
            self.draw_path(path, true);
        }
    }

    /// bezier(x1,y1, cx1,cy1, cx2,cy2, x2,y2): filled as a closed shape and
    /// stroked open, like Processing.
    pub fn bezier(
        &mut self,
        x1: f32,
        y1: f32,
        cx1: f32,
        cy1: f32,
        cx2: f32,
        cy2: f32,
        x2: f32,
        y2: f32,
    ) {
        let mut pb = PathBuilder::new();
        pb.move_to(x1, y1);
        pb.cubic_to(cx1, cy1, cx2, cy2, x2, y2);
        if let Some(path) = pb.finish() {
            if let Some(f) = self.style.fill {
                let mut closed = PathBuilder::new();
                closed.push_path(&path);
                closed.close();
                if let Some(cp) = closed.finish() {
                    self.pix
                        .fill_path(&cp, &Self::paint(f), FillRule::Winding, self.t, None);
                }
            }
            self.draw_path(path, false);
        }
    }

    pub fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32) {
        let mut pb = PathBuilder::new();
        pb.move_to(x1, y1);
        pb.line_to(x2, y2);
        if let Some(path) = pb.finish() {
            self.draw_path(path, false);
        }
    }

    /// A connected polyline with round joins. Processing's LINES pairs
    /// (p0-p1, p1-p2, ...) with round caps draw the same picture; one
    /// outline is several times cheaper than a thousand capped segments.
    pub fn polyline(&mut self, pts: &[(f32, f32)]) {
        if pts.len() < 2 {
            return;
        }
        let mut pb = PathBuilder::new();
        pb.move_to(pts[0].0, pts[0].1);
        for p in &pts[1..] {
            pb.line_to(p.0, p.1);
        }
        if let (Some(path), Some(s)) = (pb.finish(), self.style.stroke) {
            let stroke = Stroke {
                width: self.style.weight,
                line_cap: self.style.cap,
                line_join: tiny_skia::LineJoin::Round,
                ..Default::default()
            };
            self.pix
                .stroke_path(&path, &Self::paint(s), &stroke, self.t, None);
        }
    }

    /// image(img, x, y, w, h) with bilinear filtering, alpha blended.
    pub fn image(&mut self, img: &Pixmap, x: f32, y: f32, w: f32, h: f32) {
        // Every image this scene draws is only translated: use the fast path.
        let t = self.t;
        if t.sx == 1.0 && t.sy == 1.0 && t.kx == 0.0 && t.ky == 0.0 {
            blit_bilinear(&mut self.pix, img, x + t.tx, y + t.ty, w, h);
            return;
        }
        let sx = w / img.width() as f32;
        let sy = h / img.height() as f32;
        let t = self
            .t
            .pre_concat(Transform::from_row(sx, 0.0, 0.0, sy, x, y));
        let paint = PixmapPaint {
            quality: FilterQuality::Bilinear,
            blend_mode: BlendMode::SourceOver,
            ..Default::default()
        };
        self.pix.draw_pixmap(0, 0, img.as_ref(), &paint, t, None);
    }

    // ── text ───────────────────────────────────────────────────────────────

    pub fn text_width(&mut self, s: &str, size: f32) -> f32 {
        match self.font.as_mut() {
            Some(f) => f.width(s, size),
            None => 0.0,
        }
    }

    /// Draw text with its baseline at y. `align`: 0 left, 1 centre.
    pub fn text(&mut self, s: &str, x: f32, y: f32, size: f32, align: u8, color: Rgba) {
        let (ox, oy) = (self.t.tx, self.t.ty); // text only follows translation
        let Some(font) = self.font.as_mut() else {
            return;
        };
        let width = if align == 1 { font.width(s, size) } else { 0.0 };
        let mut pen = x + ox - width / 2.0;
        let base = y + oy;
        let (cr, cg, cb, ca) = (
            color.0.clamp(0.0, 255.0),
            color.1.clamp(0.0, 255.0),
            color.2.clamp(0.0, 255.0),
            color.3.clamp(0.0, 255.0) / 255.0,
        );
        let pw = self.pix.width() as i32;
        let ph = self.pix.height() as i32;
        for ch in s.chars() {
            let g = font.glyph(ch, size);
            let gx = (pen + g.xmin as f32).round() as i32;
            let gy = (base - g.height as f32 - g.ymin as f32).round() as i32;
            let data = self.pix.data_mut();
            for row in 0..g.height as i32 {
                let py = gy + row;
                if py < 0 || py >= ph {
                    continue;
                }
                for col in 0..g.width as i32 {
                    let px = gx + col;
                    if px < 0 || px >= pw {
                        continue;
                    }
                    let cov = g.bitmap[(row as usize) * g.width + col as usize] as f32 / 255.0 * ca;
                    if cov <= 0.0 {
                        continue;
                    }
                    let i = ((py * pw + px) * 4) as usize;
                    // premultiplied source-over
                    let inv = 1.0 - cov;
                    data[i] = (cr * cov + data[i] as f32 * inv) as u8;
                    data[i + 1] = (cg * cov + data[i + 1] as f32 * inv) as u8;
                    data[i + 2] = (cb * cov + data[i + 2] as f32 * inv) as u8;
                    data[i + 3] = (255.0 * cov + data[i + 3] as f32 * inv) as u8;
                }
            }
            pen += g.advance;
        }
    }
}

// ── fonts ─────────────────────────────────────────────────────────────────

pub struct Glyph {
    width: usize,
    height: usize,
    xmin: i32,
    ymin: i32,
    advance: f32,
    bitmap: Vec<u8>,
}

pub struct Font {
    font: fontdue::Font,
    cache: HashMap<(char, u32), Glyph>,
}

/// Processing's createFont("Monospaced") is DejaVu Sans Mono on Debian.
const FONT_CANDIDATES: &[&str] = &[
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/TTF/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf",
];

impl Font {
    pub fn load() -> Option<Font> {
        let custom = std::env::var("MV_FONT").ok();
        let paths: Vec<String> = custom
            .into_iter()
            .chain(FONT_CANDIDATES.iter().map(|s| s.to_string()))
            .collect();
        for p in paths {
            if let Ok(bytes) = std::fs::read(&p) {
                if let Ok(font) = fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default())
                {
                    return Some(Font {
                        font,
                        cache: HashMap::new(),
                    });
                }
            }
        }
        eprintln!(
            "[Text] no monospace font found (apt install fonts-dejavu-core, or set MV_FONT); text is hidden"
        );
        None
    }

    fn glyph(&mut self, ch: char, size: f32) -> &Glyph {
        let key = (ch, (size * 4.0) as u32);
        let font = &self.font;
        self.cache.entry(key).or_insert_with(|| {
            let (m, bitmap) = font.rasterize(ch, size);
            Glyph {
                width: m.width,
                height: m.height,
                xmin: m.xmin,
                ymin: m.ymin,
                advance: m.advance_width,
                bitmap,
            }
        })
    }

    pub fn width(&mut self, s: &str, size: f32) -> f32 {
        s.chars().map(|c| self.glyph(c, size).advance).sum()
    }
}

/// Premultiply one ARGB pixel for a tiny-skia pixmap.
#[inline]
pub fn put_argb(data: &mut [u8], index: usize, argb: u32) {
    let a = (argb >> 24) & 0xFF;
    let r = (argb >> 16) & 0xFF;
    let g = (argb >> 8) & 0xFF;
    let b = argb & 0xFF;
    let i = index * 4;
    if a == 255 {
        data[i] = r as u8;
        data[i + 1] = g as u8;
        data[i + 2] = b as u8;
        data[i + 3] = 255;
    } else {
        data[i] = (r * a / 255) as u8;
        data[i + 1] = (g * a / 255) as u8;
        data[i + 2] = (b * a / 255) as u8;
        data[i + 3] = a as u8;
    }
}

#[inline(always)]
fn lerp_px(a: u32, b: u32, f: u32) -> u32 {
    // f in 0..=256; red/blue and green/alpha pairs at once.
    let g = 256 - f;
    let rb = (((a & 0x00FF_00FF) * g + (b & 0x00FF_00FF) * f) >> 8) & 0x00FF_00FF;
    let ag = (((a >> 8) & 0x00FF_00FF) * g + ((b >> 8) & 0x00FF_00FF) * f) & 0xFF00_FF00;
    rb | ag
}

/// Stretch `src` onto `dst` at (x, y, w, h), bilinear, premultiplied
/// source-over, rows in parallel. Much faster than tiny-skia's general
/// pipeline for the plasma and tunnel backgrounds, which cover the picture.
pub fn blit_bilinear(dst: &mut Pixmap, src: &Pixmap, x: f32, y: f32, w: f32, h: f32) {
    use rayon::prelude::*;
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let (dw, dh) = (dst.width() as i32, dst.height() as i32);
    let (sw, sh) = (src.width() as i32, src.height() as i32);
    let x0 = x.round().max(0.0) as i32;
    let y0 = y.round().max(0.0) as i32;
    let x1 = ((x + w).round() as i32).min(dw);
    let y1 = ((y + h).round() as i32).min(dh);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let kx = sw as f32 / w;
    let ky = sh as f32 / h;
    let cols: Vec<(u32, u32, u32)> = (x0..x1)
        .map(|dx| {
            let sx = ((dx as f32 + 0.5 - x) * kx - 0.5).clamp(0.0, (sw - 1) as f32);
            let l = sx as i32;
            let r = (l + 1).min(sw - 1);
            let f = (((sx - l as f32) * 256.0) as u32).min(256);
            (l as u32, r as u32, f)
        })
        .collect();
    let spx: Vec<u32> = src
        .data()
        .chunks_exact(4)
        .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    let row_bytes = (dw * 4) as usize;
    dst.data_mut()
        .par_chunks_mut(row_bytes)
        .enumerate()
        .skip(y0 as usize)
        .take((y1 - y0) as usize)
        .for_each(|(dy, row)| {
            let sy = ((dy as f32 + 0.5 - y) * ky - 0.5).clamp(0.0, (sh - 1) as f32);
            let t = sy as usize;
            let b = (t + 1).min(sh as usize - 1);
            let fy = (((sy - t as f32) * 256.0) as u32).min(256);
            let top = &spx[t * sw as usize..(t + 1) * sw as usize];
            let bot = &spx[b * sw as usize..(b + 1) * sw as usize];
            let out = &mut row[(x0 * 4) as usize..(x1 * 4) as usize];
            for (o, &(l, r, fx)) in out.chunks_exact_mut(4).zip(&cols) {
                let (l, r) = (l as usize, r as usize);
                let p = lerp_px(lerp_px(top[l], top[r], fx), lerp_px(bot[l], bot[r], fx), fy);
                let a = p >> 24;
                if a >= 255 {
                    o.copy_from_slice(&p.to_le_bytes());
                } else if a > 0 {
                    let d = u32::from_le_bytes([o[0], o[1], o[2], o[3]]);
                    // d * (255 - a) / 255, as an 8-bit weight
                    let keep = 256 - a - (a >> 7);
                    let rb = (((d & 0x00FF_00FF) * keep) >> 8) & 0x00FF_00FF;
                    let ag = (((d >> 8) & 0x00FF_00FF) * keep) & 0xFF00_FF00;
                    let blended = p.wrapping_add(rb | ag);
                    o.copy_from_slice(&blended.to_le_bytes());
                }
            }
        });
}

#[cfg(test)]
mod bench {
    #[test]
    #[ignore]
    fn blit_speed() {
        let src = tiny_skia::Pixmap::new(640, 360).unwrap();
        let mut dst = tiny_skia::Pixmap::new(1280, 720).unwrap();
        let t = std::time::Instant::now();
        for _ in 0..50 {
            super::blit_bilinear(&mut dst, &src, 0.0, 0.0, 1280.0, 720.0);
        }
        eprintln!("blit {:.2} ms", t.elapsed().as_secs_f64() * 1000.0 / 50.0);
        let mut c = super::Canvas::new(1280, 720);
        let t = std::time::Instant::now();
        for _ in 0..50 {
            c.background(super::Rgba::gray(0.0));
            c.fill(super::Rgba::gray(200.0));
            c.rect(280.0, 0.0, 720.0, 720.0);
        }
        eprintln!(
            "bg+rect {:.2} ms",
            t.elapsed().as_secs_f64() * 1000.0 / 50.0
        );
    }
}
