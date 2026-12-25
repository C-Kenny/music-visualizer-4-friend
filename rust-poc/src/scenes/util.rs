//! Small pieces of the Java app that many scenes use: Processing's math
//! helpers, SceneParam knobs and their keyboard / stick routing
//! (SceneParam.pde, ParamRouter.pde).

#![allow(dead_code)] // a toolbox: not every scene uses every piece

pub use std::f32::consts::{PI, TAU as TWO_PI};

pub const HALF_PI: f32 = PI / 2.0;

pub fn map(v: f32, a: f32, b: f32, c: f32, d: f32) -> f32 {
    c + (d - c) * ((v - a) / (b - a))
}
pub fn constrain(v: f32, lo: f32, hi: f32) -> f32 {
    v.max(lo).min(hi)
}
pub fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
pub fn dist(x1: f32, y1: f32, x2: f32, y2: f32) -> f32 {
    ((x2 - x1).powi(2) + (y2 - y1).powi(2)).sqrt()
}
/// Java's % on floats keeps the sign of the dividend.
pub fn fmod(a: f32, b: f32) -> f32 {
    a % b
}
/// nf(v, 1, d): fixed decimals.
pub fn nf(v: f32, decimals: usize) -> String {
    format!("{v:.decimals$}")
}

/// A stick axis as -1..1 from the 0..size mapping.
pub fn stick(v: f32, size: f32) -> f32 {
    (v - size * 0.5) / (size * 0.5)
}

/// SceneParam: a named knob with a range and a default.
#[derive(Clone)]
pub struct Param {
    pub label: &'static str,
    pub min: f32,
    pub max: f32,
    pub value: f32,
    pub default: f32,
    /// the idle autopilot may move it
    pub drifts: bool,
}

impl Param {
    pub fn new(label: &'static str, min: f32, max: f32, value: f32) -> Self {
        Param {
            label,
            min,
            max,
            value: constrain(value, min, max),
            default: value,
            drifts: true,
        }
    }
    pub fn set(&mut self, v: f32) {
        self.value = constrain(v, self.min, self.max);
    }
    pub fn set_norm(&mut self, t: f32) {
        self.value = lerp(self.min, self.max, constrain(t, 0.0, 1.0));
    }
    pub fn norm(&self) -> f32 {
        if self.max == self.min {
            0.0
        } else {
            (self.value - self.min) / (self.max - self.min)
        }
    }
    pub fn nudge_norm(&mut self, dt: f32) {
        self.set_norm(self.norm() + dt);
    }
    pub fn reset(&mut self) {
        self.value = self.default;
    }
}

/// handleParamKey(): < > (or , .) pick a knob, - + nudge it by 5%.
/// Returns true when the key was used.
pub fn param_key(params: &mut [&mut Param], selected: &mut usize, k: char) -> bool {
    if params.is_empty() {
        return false;
    }
    let n = params.len();
    *selected = (*selected).min(n - 1);
    match k {
        '<' | ',' => *selected = (*selected + n - 1) % n,
        '>' | '.' => *selected = (*selected + 1) % n,
        '-' => params[*selected].nudge_norm(-0.05),
        '+' => params[*selected].nudge_norm(0.05),
        _ => return false,
    }
    true
}

/// routeParamsToSticks(): sticks drive the first four knobs, the triggers
/// the fifth, A resets them all (when `reset_on_a`).
pub fn route_sticks(
    c: &crate::input::Pad,
    w: f32,
    h: f32,
    params: &mut [&mut Param],
    reset_on_a: bool,
) {
    let (lx, ly, rx, ry) = (
        stick(c.lx, w),
        stick(c.ly, h),
        stick(c.rx, w),
        stick(c.ry, h),
    );
    let dz = 0.12;
    let axes = [lx, -ly, rx, -ry];
    for (i, a) in axes.iter().enumerate() {
        if let Some(p) = params.get_mut(i) {
            if a.abs() > dz {
                p.nudge_norm(a * 0.02);
            }
        }
    }
    if let Some(p) = params.get_mut(4) {
        if c.lt > 0.15 {
            p.nudge_norm(-0.02 * c.lt);
        }
        if c.rt > 0.15 {
            p.nudge_norm(0.02 * c.rt);
        }
    }
    if reset_on_a && c.a.pressed {
        for p in params.iter_mut() {
            p.reset();
        }
    }
}

/// Java's sign() helper in the scenes: -1, 0 or 1.
pub trait Sign0 {
    fn signum0(self) -> f32;
}
impl Sign0 for f32 {
    fn signum0(self) -> f32 {
        if self < 0.0 {
            -1.0
        } else if self > 0.0 {
            1.0
        } else {
            0.0
        }
    }
}

/// HSB with hue 0..360, saturation and brightness 0..100, alpha 0..255
/// (colorMode(HSB, 360, 100, 100, 255)).
pub fn hsba(h: f32, s: f32, b: f32, a: f32) -> crate::gfx::Rgba {
    crate::gfx::Rgba::hsb(h, s * 2.55, b * 2.55, a)
}

/// The small B / M / H level bars many 3D scenes draw bottom left: a dark
/// rounded slot, the level in colour, and a letter under each.
#[allow(clippy::too_many_arguments)]
pub fn audio_bars(
    pg: &mut crate::gfx::Painter,
    ts: f32,
    (bx, by, bw, bh, gap): (f32, f32, f32, f32, f32),
    levels: [f32; 3],
    cols: [crate::gfx::Rgba; 3],
    slot: crate::gfx::Rgba,
    label_alpha: f32,
) {
    use crate::gfx::Rgba;
    pg.push_style();
    pg.no_stroke();
    for i in 0..3 {
        let x = bx + i as f32 * gap;
        let fh = bh * levels[i].clamp(0.0, 1.0);
        pg.fill(slot);
        pg.round_rect(x, by, bw, bh, 2.0);
        pg.fill(cols[i]);
        if fh > 0.5 {
            pg.round_rect(x, by + bh - fh, bw, fh, 2.0);
        }
        pg.text_v(
            ["B", "M", "H"][i],
            x + bw * 0.5,
            by + bh + 2.0 * ts,
            7.0 * ts,
            1,
            1,
            Rgba::rgba(255.0, 255.0, 255.0, label_alpha),
        );
    }
    pg.pop_style();
}

/// A Processing colour literal (#RRGGBB), opaque.
pub fn hex(rgb: u32) -> crate::gfx::Rgba {
    crate::gfx::Rgba::rgb(
        ((rgb >> 16) & 255) as f32,
        ((rgb >> 8) & 255) as f32,
        (rgb & 255) as f32,
    )
}

/// lerpColor() in RGB mode: each channel, alpha included, in a straight line.
pub fn lerp_color(a: crate::gfx::Rgba, b: crate::gfx::Rgba, t: f32) -> crate::gfx::Rgba {
    let t = t.clamp(0.0, 1.0);
    crate::gfx::Rgba(
        lerp(a.0, b.0, t),
        lerp(a.1, b.1, t),
        lerp(a.2, b.2, t),
        lerp(a.3, b.3, t),
    )
}

/// bezierPoint(): one coordinate of a cubic Bezier at t.
pub fn bezier_point(a: f32, b: f32, c: f32, d: f32, t: f32) -> f32 {
    let u = 1.0 - t;
    u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d
}

/// The smooth 0..1 ramp the newer scenes share (smoothstep).
pub fn ramp(a: f32, b: f32, t: f32) -> f32 {
    let q = ((t - a) / (b - a)).clamp(0.0, 1.0);
    q * q * (3.0 - 2.0 * q)
}
