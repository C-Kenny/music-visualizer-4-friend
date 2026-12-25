//! GPU drawing with wgpu (stands in for Processing's P2D/P3D OpenGL
//! renderer). Shapes are tessellated on the CPU with lyon, as Processing
//! does, and drawn as coloured triangles; images and text are textured
//! quads. Everything a frame draws is recorded first and submitted at the
//! end in as few draw calls as possible.
//!
//! Built for weak GPUs too: it asks only for WebGL2-level limits, so it runs
//! on integrated graphics over Vulkan or OpenGL (ES) 3, and `Quality` trades
//! anti-aliasing and render resolution for speed.

use anyhow::{Context, Result, anyhow};
use lyon::math::point;
use lyon::path::Path as LPath;
use lyon::tessellation::{
    BuffersBuilder, FillOptions, FillTessellator, FillVertex, LineCap as LCap, LineJoin as LJoin,
    StrokeOptions, StrokeTessellator, StrokeVertex, VertexBuffers,
};
use std::collections::HashMap;

// ── colours, transforms ────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug)]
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
        let h = h.rem_euclid(360.0) / 60.0;
        let s = (s / 255.0).clamp(0.0, 1.0);
        let v = (b / 255.0).clamp(0.0, 1.0);
        let i = h.floor();
        let f = h - i;
        let (p, q, t) = (v * (1.0 - s), v * (1.0 - s * f), v * (1.0 - s * (1.0 - f)));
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
    /// colorMode(HSB, 360, 100, 100, 100)
    pub fn hsb100(h: f32, s: f32, b: f32, a: f32) -> Self {
        Rgba::hsb(h, s * 2.55, b * 2.55, a * 2.55)
    }
    /// The same colour with another alpha (0..255).
    #[allow(dead_code)] // for the scenes still to port
    pub fn with_alpha(self, a: f32) -> Self {
        Rgba(self.0, self.1, self.2, a)
    }
    /// Premultiplied 0..1, as the shaders blend.
    fn premul(self) -> [f32; 4] {
        let c = |v: f32| v.clamp(0.0, 255.0) / 255.0;
        let a = c(self.3);
        [c(self.0) * a, c(self.1) * a, c(self.2) * a, a]
    }
    /// Pack like Processing's color(): 0xAARRGGBB with clamped channels.
    pub fn packed(self) -> u32 {
        let c = |v: f32| v.clamp(0.0, 255.0) as u32;
        (c(self.3) << 24) | (c(self.0) << 16) | (c(self.1) << 8) | c(self.2)
    }
}

#[path = "gfx_shader.rs"]
mod shaders;
pub use shaders::{Mesh, TexRef};

/// A 4x4 transform (row-major, column vectors: p' = M p). The 2D calls
/// (translate, rotate, scale) and Processing's P3D ones share it.
#[derive(Clone, Copy, Debug, PartialEq)]

pub struct M4(pub [f32; 16]);

#[allow(dead_code)] // the full P3D matrix toolbox; scenes use parts of it
impl M4 {
    pub const IDENTITY: M4 = M4([
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    ]);
    pub fn mul(&self, o: &M4) -> M4 {
        let (a, b) = (&self.0, &o.0);
        let mut r = [0.0f32; 16];
        for row in 0..4 {
            for col in 0..4 {
                r[row * 4 + col] = a[row * 4] * b[col]
                    + a[row * 4 + 1] * b[4 + col]
                    + a[row * 4 + 2] * b[8 + col]
                    + a[row * 4 + 3] * b[12 + col];
            }
        }
        M4(r)
    }
    #[inline]
    pub fn apply3(&self, x: f32, y: f32, z: f32) -> [f32; 4] {
        let m = &self.0;
        [
            m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11],
            m[12] * x + m[13] * y + m[14] * z + m[15],
        ]
    }
    #[inline]
    pub fn apply(&self, x: f32, y: f32) -> [f32; 4] {
        self.apply3(x, y, 0.0)
    }
    /// A direction (no translation).
    pub fn apply_dir(&self, x: f32, y: f32, z: f32) -> [f32; 3] {
        let m = &self.0;
        [
            m[0] * x + m[1] * y + m[2] * z,
            m[4] * x + m[5] * y + m[6] * z,
            m[8] * x + m[9] * y + m[10] * z,
        ]
    }
    /// The inverse, or None if the matrix flattens space.
    pub fn invert(&self) -> Option<M4> {
        let m = &self.0;
        let mut inv = [0.0f64; 16];
        let a: Vec<f64> = m.iter().map(|&v| v as f64).collect();
        inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15]
            + a[9] * a[7] * a[14]
            + a[13] * a[6] * a[11]
            - a[13] * a[7] * a[10];
        inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15]
            - a[8] * a[7] * a[14]
            - a[12] * a[6] * a[11]
            + a[12] * a[7] * a[10];
        inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15]
            + a[8] * a[7] * a[13]
            + a[12] * a[5] * a[11]
            - a[12] * a[7] * a[9];
        inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14]
            - a[8] * a[6] * a[13]
            - a[12] * a[5] * a[10]
            + a[12] * a[6] * a[9];
        inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15]
            - a[9] * a[3] * a[14]
            - a[13] * a[2] * a[11]
            + a[13] * a[3] * a[10];
        inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15]
            + a[8] * a[3] * a[14]
            + a[12] * a[2] * a[11]
            - a[12] * a[3] * a[10];
        inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15]
            - a[8] * a[3] * a[13]
            - a[12] * a[1] * a[11]
            + a[12] * a[3] * a[9];
        inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14]
            + a[8] * a[2] * a[13]
            + a[12] * a[1] * a[10]
            - a[12] * a[2] * a[9];
        inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15]
            + a[5] * a[3] * a[14]
            + a[13] * a[2] * a[7]
            - a[13] * a[3] * a[6];
        inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15]
            - a[4] * a[3] * a[14]
            - a[12] * a[2] * a[7]
            + a[12] * a[3] * a[6];
        inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15]
            + a[4] * a[3] * a[13]
            + a[12] * a[1] * a[7]
            - a[12] * a[3] * a[5];
        inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14]
            - a[4] * a[2] * a[13]
            - a[12] * a[1] * a[6]
            + a[12] * a[2] * a[5];
        inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11]
            - a[5] * a[3] * a[10]
            - a[9] * a[2] * a[7]
            + a[9] * a[3] * a[6];
        inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11]
            + a[4] * a[3] * a[10]
            + a[8] * a[2] * a[7]
            - a[8] * a[3] * a[6];
        inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11]
            - a[4] * a[3] * a[9]
            - a[8] * a[1] * a[7]
            + a[8] * a[3] * a[5];
        inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10]
            + a[4] * a[2] * a[9]
            + a[8] * a[1] * a[6]
            - a[8] * a[2] * a[5];
        let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
        if det.abs() < 1e-12 {
            return None;
        }
        let mut r = [0.0f32; 16];
        for i in 0..16 {
            r[i] = (inv[i] / det) as f32;
        }
        Some(M4(r))
    }
    pub fn translate(x: f32, y: f32, z: f32) -> M4 {
        M4([
            1.0, 0.0, 0.0, x, 0.0, 1.0, 0.0, y, 0.0, 0.0, 1.0, z, 0.0, 0.0, 0.0, 1.0,
        ])
    }
    pub fn scale(x: f32, y: f32, z: f32) -> M4 {
        M4([
            x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, 0.0, 0.0, z, 0.0, 0.0, 0.0, 0.0, 1.0,
        ])
    }
    pub fn rotate_z(a: f32) -> M4 {
        let (s, c) = a.sin_cos();
        M4([
            c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
        ])
    }
    pub fn rotate_x(a: f32) -> M4 {
        let (s, c) = a.sin_cos();
        M4([
            1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0,
        ])
    }
    pub fn rotate_y(a: f32) -> M4 {
        let (s, c) = a.sin_cos();
        M4([
            c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0,
        ])
    }
    /// Pixels (y down) to clip space, for 2D drawing.
    pub fn ortho_pixels(w: f32, h: f32) -> M4 {
        M4([
            2.0 / w,
            0.0,
            0.0,
            -1.0,
            0.0,
            -2.0 / h,
            0.0,
            1.0,
            0.0,
            0.0,
            0.0,
            0.5,
            0.0,
            0.0,
            0.0,
            1.0,
        ])
    }
    /// Processing's perspective(), for wgpu's 0..1 depth, with y flipped
    /// so world y points down the screen as in Processing.
    pub fn perspective(fov_y: f32, aspect: f32, near: f32, far: f32) -> M4 {
        let f = 1.0 / (fov_y / 2.0).tan();
        let nf = far / (near - far);
        M4([
            f / aspect,
            0.0,
            0.0,
            0.0,
            0.0,
            -f,
            0.0,
            0.0,
            0.0,
            0.0,
            nf,
            near * nf,
            0.0,
            0.0,
            -1.0,
            0.0,
        ])
    }
    /// Processing's ortho(left, right, bottom, top, near, far) in eye space.
    pub fn ortho(l: f32, r: f32, b: f32, t: f32, near: f32, far: f32) -> M4 {
        M4([
            2.0 / (r - l),
            0.0,
            0.0,
            -(r + l) / (r - l),
            0.0,
            -2.0 / (t - b),
            0.0,
            (t + b) / (t - b),
            0.0,
            0.0,
            -1.0 / (far - near),
            -near / (far - near),
            0.0,
            0.0,
            0.0,
            1.0,
        ])
    }
    /// camera(eye, centre, up): the view matrix.
    pub fn look_at(eye: [f32; 3], centre: [f32; 3], up: [f32; 3]) -> M4 {
        let sub = |a: [f32; 3], b: [f32; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let norm = |v: [f32; 3]| {
            let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-9);
            [v[0] / l, v[1] / l, v[2] / l]
        };
        let cross = |a: [f32; 3], b: [f32; 3]| {
            [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ]
        };
        let dot = |a: [f32; 3], b: [f32; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        let z = norm(sub(eye, centre));
        let x = norm(cross(up, z));
        let y = cross(z, x);
        M4([
            x[0],
            x[1],
            x[2],
            -dot(x, eye),
            y[0],
            y[1],
            y[2],
            -dot(y, eye),
            z[0],
            z[1],
            z[2],
            -dot(z, eye),
            0.0,
            0.0,
            0.0,
            1.0,
        ])
    }
    fn scale_factor(&self) -> f32 {
        let m = &self.0;
        ((m[0] * m[5] - m[1] * m[4]).abs()).sqrt().max(1e-6)
    }
}

// ── images ─────────────────────────────────────────────────────────────────

/// A picture made on the CPU (plasma, tunnel, ...), premultiplied RGBA8.
/// Drawing it uploads it when it changed.
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
    tex: Option<TexId>,
    dirty: bool,
}

impl Image {
    pub fn new(width: u32, height: u32) -> Self {
        Image {
            width,
            height,
            data: vec![0; (width * height * 4) as usize],
            tex: None,
            dirty: true,
        }
    }
    /// Call after changing `data`.
    pub fn touch(&mut self) {
        self.dirty = true;
    }
}

/// Premultiply one 0xAARRGGBB pixel into an RGBA8 buffer.
#[inline]
pub fn put_argb(data: &mut [u8], index: usize, argb: u32) {
    let a = (argb >> 24) & 0xFF;
    let (r, g, b) = ((argb >> 16) & 0xFF, (argb >> 8) & 0xFF, argb & 0xFF);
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

/// An offscreen picture the painter can draw into and later draw from
/// (Processing's createGraphics). Keeps its contents between frames.
pub struct Layer {
    pub width: u32,
    pub height: u32,
    tex: Option<TexId>,
}

impl Layer {
    pub fn new(width: u32, height: u32) -> Self {
        Layer {
            width: width.max(1),
            height: height.max(1),
            tex: None,
        }
    }
}

// ── quality ────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Quality {
    /// No anti-aliasing, 2/3 resolution: old or busy integrated graphics.
    Low,
    /// 4x anti-aliasing at 3/4 resolution: most integrated graphics.
    Medium,
    /// 4x anti-aliasing at full resolution.
    High,
}

impl Quality {
    pub fn parse(s: &str) -> Option<Quality> {
        match s {
            "low" => Some(Quality::Low),
            "medium" => Some(Quality::Medium),
            "high" => Some(Quality::High),
            _ => None,
        }
    }
    pub fn msaa(self) -> u32 {
        if self == Quality::Low { 1 } else { 4 }
    }
    pub fn render_scale(self) -> f32 {
        match self {
            Quality::Low => 2.0 / 3.0,
            Quality::Medium => 0.75,
            Quality::High => 1.0,
        }
    }
}

// ── GPU setup ──────────────────────────────────────────────────────────────

pub struct Gpu {
    /// Kept alive for the adapter and surface.
    #[allow(dead_code)]
    pub instance: wgpu::Instance,
    pub adapter: wgpu::Adapter,
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
}

impl Gpu {
    /// `surface`: the window's surface, so the adapter can present to it.
    pub fn new(
        instance: wgpu::Instance,
        surface: Option<&wgpu::Surface<'_>>,
        low_power: bool,
    ) -> Result<Gpu> {
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: if low_power {
                wgpu::PowerPreference::LowPower
            } else {
                wgpu::PowerPreference::HighPerformance
            },
            force_fallback_adapter: false,
            compatible_surface: surface,
            apply_limit_buckets: false,
        }))
        .map_err(|e| anyhow!("no usable GPU (Vulkan or OpenGL ES 3): {e}"))?;
        // WebGL2-level limits fit every integrated GPU wgpu supports.
        let limits = wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("visualizer"),
            required_features: wgpu::Features::empty(),
            required_limits: limits,
            ..Default::default()
        }))
        .context("opening the GPU")?;
        Ok(Gpu {
            instance,
            adapter,
            device,
            queue,
        })
    }

    pub fn new_instance() -> wgpu::Instance {
        wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::VULKAN | wgpu::Backends::GL,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        })
    }

    pub fn describe(&self) -> String {
        let i = self.adapter.get_info();
        format!("{} ({:?}, {:?})", i.name, i.backend, i.device_type)
    }

    /// Integrated or software GPUs start at a lighter quality.
    pub fn suggested_quality(&self) -> Quality {
        match self.adapter.get_info().device_type {
            wgpu::DeviceType::DiscreteGpu => Quality::High,
            wgpu::DeviceType::Cpu => Quality::Low,
            _ => Quality::Medium,
        }
    }
}

// ── the painter ────────────────────────────────────────────────────────────

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Vertex {
    /// clip space
    pos: [f32; 4],
    uv: [f32; 2],
    color: [f32; 4],
}

/// An untextured vertex from clip-space coordinates.
#[inline]
fn vert(pos: [f32; 4], color: [f32; 4]) -> Vertex {
    Vertex {
        pos,
        uv: [0.5, 0.5],
        color,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct TexId(usize);

/// Processing's blendMode() for the modes its OpenGL renderer supports.
/// Colours are premultiplied, so each mode is one fixed-function blend.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Default)]
#[allow(dead_code)] // for the scenes still to port
pub enum Blend {
    #[default]
    Blend,
    Add,
    Subtract,
    Lightest,
    Darkest,
    Exclusion,
    Multiply,
    Screen,
    Replace,
}

impl Blend {
    fn state(self) -> wgpu::BlendState {
        use wgpu::{BlendComponent as C, BlendFactor as F, BlendOperation as O};
        let c = |src, dst, operation| C {
            src_factor: src,
            dst_factor: dst,
            operation,
        };
        let over = c(F::One, F::OneMinusSrcAlpha, O::Add);
        let (color, alpha) = match self {
            Blend::Blend => (over, over),
            Blend::Add => (c(F::One, F::One, O::Add), over),
            Blend::Subtract => (c(F::One, F::One, O::ReverseSubtract), over),
            Blend::Lightest => (c(F::One, F::One, O::Max), c(F::One, F::One, O::Max)),
            Blend::Darkest => (c(F::One, F::One, O::Min), c(F::One, F::One, O::Max)),
            Blend::Exclusion => (c(F::OneMinusDst, F::OneMinusSrc, O::Add), over),
            Blend::Multiply => (c(F::Dst, F::OneMinusSrcAlpha, O::Add), over),
            Blend::Screen => (c(F::OneMinusDst, F::One, O::Add), over),
            Blend::Replace => (c(F::One, F::Zero, O::Add), c(F::One, F::Zero, O::Add)),
        };
        wgpu::BlendState { color, alpha }
    }
}

const WHITE: TexId = TexId(0);
const ATLAS: TexId = TexId(1);

struct Tex {
    texture: wgpu::Texture,
    bind: wgpu::BindGroup,
    width: u32,
    height: u32,
}

#[derive(Clone, Copy, PartialEq)]
enum Target {
    Scene,
    Layer(TexId),
    Output(TexId),
}

struct Batch {
    tex: TexId,
    blend: Blend,
    depth: DepthKind,
    start: u32,
    end: u32,
    /// a sketch shader's draw (index into `custom_draws`)
    custom: Option<u32>,
}

struct Pass {
    target: Target,
    clear: Option<[f32; 4]>,
    batches: Vec<Batch>,
    /// a GPU copy (source, destination) run instead of drawing: filter()
    copy: Option<(TexId, TexId)>,
}

#[derive(Clone)]
struct Style {
    fill: Option<Rgba>,
    stroke: Option<Rgba>,
    weight: f32,
    cap: LCap,
    blend: Blend,
}

struct Glyph {
    w: u32,
    h: u32,
    xmin: i32,
    ymin: i32,
    advance: f32,
    u0: f32,
    v0: f32,
    u1: f32,
    v1: f32,
}

const ATLAS_SIZE: u32 = 1024;
const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

/// Which depth setup a pipeline is for: none (layers, the output), or the
/// scene's depth buffer with the test off (2D) or on (P3D).
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum DepthKind {
    NoTarget,
    Off,
    On,
    /// tested but not written: P3D strokes, so overlapping lines (a glow
    /// under a core) don't hide each other but solid shapes still hide them
    TestOnly,
}

struct LayerReturn {
    target: Target,
    size: (f32, f32),
    t: M4,
    proj: M4,
    pixel_scale: f32,
    mode3d: bool,
    depth_test: bool,
}
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

pub struct Painter {
    pub gpu: Gpu,
    shader: wgpu::ShaderModule,
    pipeline_layout: wgpu::PipelineLayout,
    pipelines: HashMap<(Blend, u32, DepthKind), wgpu::RenderPipeline>,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    texes: Vec<Tex>,
    msaa: u32,
    // the scene picture (persistent: "stacking" draws over the last frame):
    // the resolved texture (also in `texes`, to draw it) and the MSAA one
    scene: Option<(TexId, Option<wgpu::Texture>)>,
    /// P3D's depth buffer for the scene (same sample count as the scene).
    scene_depth: Option<wgpu::Texture>,
    width: u32,
    height: u32,
    // what goes on screen: the scene scaled to the window, then overlays
    output: Option<TexId>,
    logical: (u32, u32),
    // the outgoing scene during a crossfade, copied on the GPU
    snapshot: Option<TexId>,
    snapshot_pending: bool,
    // recording
    verts: Vec<Vertex>,
    passes: Vec<Pass>,
    target_size: (f32, f32),
    /// Physical pixels per logical pixel of the current target (render scale).
    pixel_scale: f32,
    /// The modelview (Processing's matrix stack) and the projection of the
    /// current target; `mvp` is their product, kept up to date.
    t: M4,
    proj: M4,
    mvp: M4,
    matrix_stack: Vec<M4>,
    /// After begin_3d(): strokes and points are sized on screen, as in P3D.
    mode3d: bool,
    depth_test: bool,
    /// emitting screen-space strokes (depth tested, not written)
    stroking: bool,
    /// hint(DISABLE_DEPTH_MASK) turns this off
    depth_write: bool,
    lights: Option<Lights>,
    shape: Option<ShapeBuild>,
    #[allow(dead_code)]
    sphere_detail: (usize, usize),
    style: Style,
    style_stack: Vec<Style>,
    layer_return: Option<LayerReturn>,
    // the sketch's GLSL shaders (see gfx_shader.rs)
    shaders: Vec<shaders::ShaderGpu>,
    custom_draws: Vec<shaders::CustomDraw>,
    custom_vs: Option<wgpu::ShaderModule>,
    /// filter()'s copies of a target, by size
    filter_tmp: HashMap<(u32, u32), TexId>,
    // text
    font: Option<fontdue::Font>,
    glyphs: HashMap<(char, u32), Glyph>,
    atlas_cursor: (u32, u32, u32),
    // tessellators
    fill_tess: FillTessellator,
    stroke_tess: StrokeTessellator,
    geom: VertexBuffers<[f32; 2], u32>,
}

const SHADER: &str = r#"
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, @location(1) color: vec4<f32> };
@vertex fn vs(@location(0) pos: vec4<f32>, @location(1) uv: vec2<f32>, @location(2) color: vec4<f32>) -> VOut {
  var o: VOut; o.pos = pos; o.uv = uv; o.color = color; return o;
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment fn fs(i: VOut) -> @location(0) vec4<f32> { return textureSample(tex, samp, i.uv) * i.color; }
"#;

impl Painter {
    pub fn new(gpu: Gpu, quality: Quality) -> Painter {
        let device = &gpu.device;
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("painter"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("tex"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("painter"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let msaa = Self::supported_msaa(&gpu, quality.msaa());
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("linear"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });
        let mut p = Painter {
            gpu,
            shader,
            pipeline_layout: pl,
            pipelines: HashMap::new(),
            layout,
            sampler,
            texes: Vec::new(),
            msaa,
            scene: None,
            scene_depth: None,
            width: 1,
            height: 1,
            output: None,
            logical: (1, 1),
            snapshot: None,
            snapshot_pending: false,
            verts: Vec::new(),
            passes: Vec::new(),
            target_size: (1.0, 1.0),
            pixel_scale: 1.0,
            t: M4::IDENTITY,
            proj: M4::IDENTITY,
            mvp: M4::IDENTITY,
            matrix_stack: Vec::new(),
            mode3d: false,
            depth_test: false,
            stroking: false,
            depth_write: true,
            lights: None,
            shape: None,
            sphere_detail: (30, 30),
            style: Style {
                fill: Some(Rgba::gray(255.0)),
                stroke: Some(Rgba::gray(0.0)),
                weight: 1.0,
                cap: LCap::Round,
                blend: Blend::Blend,
            },
            style_stack: Vec::new(),
            layer_return: None,
            shaders: Vec::new(),
            custom_draws: Vec::new(),
            custom_vs: None,
            filter_tmp: HashMap::new(),
            font: load_font(),
            glyphs: HashMap::new(),
            atlas_cursor: (1, 1, 0),
            fill_tess: FillTessellator::new(),
            stroke_tess: StrokeTessellator::new(),
            geom: VertexBuffers::new(),
        };
        let white = p.create_tex(1, 1, false);
        p.upload_region(white, 0, 0, 1, 1, vec![255; 4]);
        let atlas = p.create_tex(ATLAS_SIZE, ATLAS_SIZE, false);
        p.upload_region(
            atlas,
            0,
            0,
            ATLAS_SIZE,
            ATLAS_SIZE,
            vec![0; (ATLAS_SIZE * ATLAS_SIZE * 4) as usize],
        );
        debug_assert_eq!((white, atlas), (WHITE, ATLAS));
        p.ensure_pipeline(Blend::Blend);
        p.ensure_pipeline(Blend::Replace);
        p
    }

    /// Pipelines are made on first use of a blend mode, for 1x targets
    /// (layers, the output) and the scene's sample count.
    fn ensure_pipeline(&mut self, blend: Blend) {
        let kinds = [
            (1, DepthKind::NoTarget),
            (self.msaa, DepthKind::Off),
            (self.msaa, DepthKind::On),
            (self.msaa, DepthKind::TestOnly),
        ];
        for (samples, kind) in kinds {
            if self.pipelines.contains_key(&(blend, samples, kind)) {
                continue;
            }
            let depth_stencil = match kind {
                DepthKind::NoTarget => None,
                _ => Some(wgpu::DepthStencilState {
                    format: DEPTH_FORMAT,
                    depth_write_enabled: Some(kind == DepthKind::On),
                    depth_compare: Some(if kind == DepthKind::Off {
                        wgpu::CompareFunction::Always
                    } else {
                        wgpu::CompareFunction::LessEqual
                    }),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
            };
            let device = &self.gpu.device;
            let pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("painter"),
                layout: Some(&self.pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &self.shader,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<Vertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x2, 2 => Float32x4],
                    })],
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil,
                multisample: wgpu::MultisampleState {
                    count: samples,
                    ..Default::default()
                },
                fragment: Some(wgpu::FragmentState {
                    module: &self.shader,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: SCENE_FORMAT,
                        blend: Some(blend.state()),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            });
            self.pipelines.insert((blend, samples, kind), pipe);
        }
    }

    fn supported_msaa(gpu: &Gpu, want: u32) -> u32 {
        if want <= 1 {
            return 1;
        }
        let flags = gpu.adapter.get_texture_format_features(SCENE_FORMAT).flags;
        if flags.sample_count_supported(want) {
            want
        } else {
            1
        }
    }

    pub fn msaa(&self) -> u32 {
        self.msaa
    }

    fn create_tex(&mut self, w: u32, h: u32, render_target: bool) -> TexId {
        self.make_tex(None, w, h, render_target)
    }

    /// A new texture, or (with `reuse`) a new one in an old slot.
    fn make_tex(&mut self, reuse: Option<TexId>, w: u32, h: u32, render_target: bool) -> TexId {
        let mut usage = wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST;
        if render_target {
            usage |= wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC;
        }
        let texture = self.gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some(&format!(
                "tex{}",
                reuse.map(|r| r.0).unwrap_or(self.texes.len())
            )),
            size: wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: SCENE_FORMAT,
            usage,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let bind = self.bind_for(&texture);
        let tex = Tex {
            texture,
            bind,
            width: w,
            height: h,
        };
        match reuse {
            Some(id) => {
                self.texes[id.0] = tex;
                id
            }
            None => {
                self.texes.push(tex);
                TexId(self.texes.len() - 1)
            }
        }
    }

    fn bind_for(&self, texture: &wgpu::Texture) -> wgpu::BindGroup {
        let view = texture.create_view(&Default::default());
        self.gpu
            .device
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&view),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                ],
            })
    }

    // ── frame ──────────────────────────────────────────────────────────────

    pub fn width(&self) -> f32 {
        self.target_size.0
    }
    pub fn height(&self) -> f32 {
        self.target_size.1
    }
    /// Size of the picture that goes on screen (the window size).
    pub fn output_size(&self) -> (u32, u32) {
        self.logical
    }

    /// Start a frame. The scene draws in logical pixels (`logical_w` x
    /// `logical_h`, the window size) onto a picture `scale` times that size
    /// (the render scale), which is kept between frames.
    pub fn begin(&mut self, logical_w: u32, logical_h: u32, scale: f32) {
        let scale = scale.clamp(0.25, 1.0);
        let (logical_w, logical_h) = (logical_w.max(1), logical_h.max(1));
        let width = ((logical_w as f32 * scale).round() as u32).max(1);
        let height = ((logical_h as f32 * scale).round() as u32).max(1);
        self.passes.clear();
        self.verts.clear();
        if self.scene.is_none() || self.width != width || self.height != height {
            let old = self.scene.as_ref().map(|s| s.0);
            let resolved = self.make_tex(old, width, height, true);
            let ms = (self.msaa > 1).then(|| {
                self.gpu.device.create_texture(&wgpu::TextureDescriptor {
                    label: Some("scene msaa"),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: self.msaa,
                    dimension: wgpu::TextureDimension::D2,
                    format: SCENE_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                    view_formats: &[],
                    texture_binding_view_dimension: None,
                })
            });
            self.scene = Some((resolved, ms));
            self.scene_depth = Some(self.gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("scene depth"),
                size: wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: self.msaa,
                dimension: wgpu::TextureDimension::D2,
                format: DEPTH_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            }));
            let old_snap = self.snapshot;
            self.snapshot = Some(self.make_tex(old_snap, width, height, false));
            self.snapshot_pending = false;
            self.width = width;
            self.height = height;
            // a fresh picture starts black
            self.passes.push(Pass {
                target: Target::Scene,
                clear: Some([0.0, 0.0, 0.0, 1.0]),
                batches: Vec::new(),
                copy: None,
            });
        } else {
            self.passes.push(Pass {
                target: Target::Scene,
                clear: None,
                batches: Vec::new(),
                copy: None,
            });
        }
        if self.output.is_none() || self.logical != (logical_w, logical_h) {
            let old = self.output;
            self.output = Some(self.make_tex(old, logical_w, logical_h, true));
            self.logical = (logical_w, logical_h);
        }
        self.target_size = (logical_w as f32, logical_h as f32);
        self.pixel_scale = width as f32 / logical_w as f32;
        self.matrix_stack.clear();
        self.style_stack.clear();
        self.style.blend = Blend::Blend;
        self.mode3d = false;
        self.depth_test = false;
        self.lights = None;
        self.shape = None;
        self.depth_write = true;
        self.custom_draws.clear();
        self.reset_2d();
    }

    /// Pixel coordinates on the current target, no transform.
    fn reset_2d(&mut self) {
        self.proj = M4::ortho_pixels(self.target_size.0, self.target_size.1);
        self.set_t(M4::IDENTITY);
    }

    fn set_t(&mut self, t: M4) {
        self.t = t;
        self.mvp = self.proj.mul(&t);
    }

    /// Keep the scene picture as it was at the end of the last frame, for a
    /// crossfade (a GPU copy, done before this frame draws).
    pub fn capture_snapshot(&mut self) {
        self.snapshot_pending = true;
    }

    /// Done drawing the scene: from here on, drawing goes to the picture on
    /// screen (the scene scaled to the window, then HUDs and fades on top),
    /// so overlays never pile up in a scene that draws over its last frame.
    pub fn begin_output(&mut self) {
        let Some(out) = self.output else { return };
        self.passes.push(Pass {
            target: Target::Output(out),
            clear: Some([0.0, 0.0, 0.0, 1.0]),
            batches: Vec::new(),
            copy: None,
        });
        self.target_size = (self.logical.0 as f32, self.logical.1 as f32);
        self.pixel_scale = 1.0;
        self.matrix_stack.clear();
        self.mode3d = false;
        self.depth_test = false;
        self.lights = None;
        self.reset_2d();
        self.style.blend = Blend::Replace;
        let scene = self.scene.as_ref().unwrap().0;
        let (w, h) = self.target_size;
        self.textured_quad(
            scene,
            0.0,
            0.0,
            w,
            h,
            [0.0, 0.0, 1.0, 1.0],
            Rgba::gray(255.0),
        );
        self.style.blend = Blend::Blend;
    }

    /// Draw the outgoing scene (see capture_snapshot) over the output.
    pub fn draw_snapshot(&mut self, alpha: f32) {
        let Some(snap) = self.snapshot else { return };
        let (w, h) = self.target_size;
        self.textured_quad(
            snap,
            0.0,
            0.0,
            w,
            h,
            [0.0, 0.0, 1.0, 1.0],
            Rgba::rgba(255.0, 255.0, 255.0, alpha.clamp(0.0, 1.0) * 255.0),
        );
    }

    /// The finished picture for the screen, for presenting or reading back.
    pub fn output_texture(&self) -> &wgpu::Texture {
        &self.texes[self.output.expect("begin() first").0].texture
    }

    /// Upload pictures and draw everything recorded this frame.
    pub fn finish(&mut self, encoder: &mut wgpu::CommandEncoder) {
        if self.verts.is_empty()
            && self.passes.iter().all(|p| p.clear.is_none())
            && !self.snapshot_pending
        {
            return;
        }
        let vbuf = if self.verts.is_empty() {
            None
        } else {
            use wgpu::util::DeviceExt;
            Some(
                self.gpu
                    .device
                    .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("verts"),
                        contents: bytemuck::cast_slice(&self.verts),
                        usage: wgpu::BufferUsages::VERTEX,
                    }),
            )
        };
        let (scene_id, scene_ms) = self.scene.as_ref().unwrap();
        let scene = &self.texes[scene_id.0].texture;
        if self.snapshot_pending {
            self.snapshot_pending = false;
            if let Some(snap) = self.snapshot {
                encoder.copy_texture_to_texture(
                    scene.as_image_copy(),
                    self.texes[snap.0].texture.as_image_copy(),
                    wgpu::Extent3d {
                        width: self.width,
                        height: self.height,
                        depth_or_array_layers: 1,
                    },
                );
            }
        }
        let scene_view = scene.create_view(&Default::default());
        let ms_view = scene_ms
            .as_ref()
            .map(|t| t.create_view(&Default::default()));
        for pass in &self.passes {
            if let Some((src, dst)) = pass.copy {
                let t = &self.texes[src.0];
                encoder.copy_texture_to_texture(
                    t.texture.as_image_copy(),
                    self.texes[dst.0].texture.as_image_copy(),
                    wgpu::Extent3d {
                        width: t.width,
                        height: t.height,
                        depth_or_array_layers: 1,
                    },
                );
                continue;
            }
            if pass.batches.is_empty() && pass.clear.is_none() {
                continue;
            }
            let load = match pass.clear {
                Some(c) => wgpu::LoadOp::Clear(wgpu::Color {
                    r: c[0] as f64,
                    g: c[1] as f64,
                    b: c[2] as f64,
                    a: c[3] as f64,
                }),
                None => wgpu::LoadOp::Load,
            };
            let layer_view;
            let (view, resolve, samples) = match pass.target {
                Target::Scene => match &ms_view {
                    Some(ms) => (ms, Some(&scene_view), self.msaa),
                    None => (&scene_view, None, 1),
                },
                Target::Layer(id) | Target::Output(id) => {
                    layer_view = self.texes[id.0].texture.create_view(&Default::default());
                    (&layer_view, None, 1)
                }
            };
            let is_scene = pass.target == Target::Scene;
            let depth_view = if is_scene {
                self.scene_depth
                    .as_ref()
                    .map(|d| d.create_view(&Default::default()))
            } else {
                None
            };
            let kind_of = |depth: DepthKind| if is_scene { depth } else { DepthKind::NoTarget };
            let mut rp = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("draw"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load,
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: depth_view.as_ref().map(|v| {
                    wgpu::RenderPassDepthStencilAttachment {
                        view: v,
                        depth_ops: Some(wgpu::Operations {
                            load: if pass.clear.is_some() {
                                wgpu::LoadOp::Clear(1.0)
                            } else {
                                wgpu::LoadOp::Load
                            },
                            store: wgpu::StoreOp::Store,
                        }),
                        stencil_ops: None,
                    }
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if let Some(vb) = &vbuf {
                rp.set_vertex_buffer(0, vb.slice(..));
                let mut bound: Option<(Blend, DepthKind)> = None;
                for b in &pass.batches {
                    if b.end <= b.start {
                        continue;
                    }
                    let kind = kind_of(b.depth);
                    if let Some(ci) = b.custom {
                        let cd = &self.custom_draws[ci as usize];
                        let sg = &self.shaders[cd.shader];
                        if let Some(pipe) = sg.pipelines.get(&(b.blend, samples, kind)) {
                            rp.set_pipeline(pipe);
                            rp.set_bind_group(0, &cd.bind, &[]);
                            match &cd.mesh {
                                Some((mb, n)) => {
                                    rp.set_vertex_buffer(0, mb.slice(..));
                                    rp.draw(0..*n, 0..1);
                                    rp.set_vertex_buffer(0, vb.slice(..));
                                }
                                None => rp.draw(b.start..b.end, 0..1),
                            }
                        }
                        bound = None;
                        continue;
                    }
                    if bound != Some((b.blend, kind)) {
                        rp.set_pipeline(&self.pipelines[&(b.blend, samples, kind)]);
                        bound = Some((b.blend, kind));
                    }
                    rp.set_bind_group(0, &self.texes[b.tex.0].bind, &[]);
                    rp.draw(b.start..b.end, 0..1);
                }
            }
        }
    }

    // ── layers ─────────────────────────────────────────────────────────────

    /// Draw into `layer` until `end_layer()`. Its contents stay between frames.
    pub fn begin_layer(&mut self, layer: &mut Layer) {
        let id = match layer.tex {
            Some(id)
                if self.texes[id.0].width == layer.width
                    && self.texes[id.0].height == layer.height =>
            {
                id
            }
            _ => {
                let id = self.create_tex(layer.width, layer.height, true);
                layer.tex = Some(id);
                self.enter_layer(id, layer.width, layer.height, Some([0.0; 4]));
                return;
            }
        };
        self.enter_layer(id, layer.width, layer.height, None);
    }

    fn enter_layer(&mut self, id: TexId, w: u32, h: u32, clear: Option<[f32; 4]>) {
        self.layer_return = Some(LayerReturn {
            target: self.passes.last().unwrap().target,
            size: self.target_size,
            t: self.t,
            proj: self.proj,
            pixel_scale: self.pixel_scale,
            mode3d: self.mode3d,
            depth_test: self.depth_test,
        });
        self.passes.push(Pass {
            target: Target::Layer(id),
            clear,
            batches: Vec::new(),
            copy: None,
        });
        self.target_size = (w as f32, h as f32);
        self.pixel_scale = 1.0;
        self.mode3d = false;
        self.depth_test = false;
        self.reset_2d();
    }

    pub fn end_layer(&mut self) {
        if let Some(r) = self.layer_return.take() {
            self.passes.push(Pass {
                target: r.target,
                clear: None,
                batches: Vec::new(),
                copy: None,
            });
            self.target_size = r.size;
            self.pixel_scale = r.pixel_scale;
            self.proj = r.proj;
            self.mode3d = r.mode3d;
            self.depth_test = r.depth_test;
            self.set_t(r.t);
        }
    }

    pub fn draw_layer(&mut self, layer: &Layer, x: f32, y: f32, w: f32, h: f32) {
        if let Some(id) = layer.tex {
            self.textured_quad(id, x, y, w, h, [0.0, 0.0, 1.0, 1.0], Rgba::gray(255.0));
        }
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
        self.style.cap = LCap::Square;
    }
    pub fn stroke_cap_round(&mut self) {
        self.style.cap = LCap::Round;
    }
    /// blendMode(): how what is drawn next mixes with what is there.
    pub fn blend_mode(&mut self, b: Blend) {
        self.ensure_pipeline(b);
        self.style.blend = b;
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
            self.set_t(t);
        }
    }
    fn then(&mut self, m: M4) {
        let t = self.t.mul(&m);
        self.set_t(t);
    }
    pub fn translate(&mut self, x: f32, y: f32) {
        self.then(M4::translate(x, y, 0.0));
    }
    pub fn scale(&mut self, sx: f32, sy: f32) {
        self.then(M4::scale(sx, sy, 1.0));
    }
    /// Radians, like Processing's rotate().
    pub fn rotate(&mut self, angle: f32) {
        self.then(M4::rotate_z(angle));
    }
    /// resetMatrix(): back to the camera (3D) or to plain pixels (2D).
    #[allow(dead_code)]
    pub fn reset_matrix(&mut self) {
        if self.mode3d {
            let cam = self.default_camera();
            self.set_t(cam);
        } else {
            self.set_t(M4::IDENTITY);
        }
    }

    // ── drawing ────────────────────────────────────────────────────────────

    /// background(): everything drawn before it this frame is gone.
    pub fn background(&mut self, c: Rgba) {
        let pass = self.passes.last_mut().unwrap();
        // Vertices already recorded for this pass become unreachable.
        pass.batches.clear();
        pass.clear = Some(c.premul());
    }

    fn push_tri_verts(&mut self, tex: TexId, verts: impl Iterator<Item = Vertex>) {
        let start = self.verts.len() as u32;
        self.verts.extend(verts);
        let end = self.verts.len() as u32;
        let blend = self.style.blend;
        let depth = match (self.depth_test, self.stroking || !self.depth_write) {
            (false, _) => DepthKind::Off,
            (true, false) => DepthKind::On,
            (true, true) => DepthKind::TestOnly,
        };
        let pass = self.passes.last_mut().unwrap();
        match pass.batches.last_mut() {
            Some(b)
                if b.custom.is_none()
                    && b.tex == tex
                    && b.blend == blend
                    && b.depth == depth
                    && b.end == start =>
            {
                b.end = end
            }
            _ => pass.batches.push(Batch {
                tex,
                blend,
                depth,
                start,
                end,
                custom: None,
            }),
        }
    }

    fn emit_geom(&mut self, color: Rgba) {
        let c = color.premul();
        let t = self.mvp;
        let mut out = Vec::with_capacity(self.geom.indices.len());
        for &i in &self.geom.indices {
            let p = self.geom.vertices[i as usize];
            out.push(vert(t.apply(p[0], p[1]), c));
        }
        self.push_tri_verts(WHITE, out.into_iter());
    }

    fn tolerance(&self) -> f32 {
        (0.25 / (self.t.scale_factor() * self.pixel_scale)).max(0.0005)
    }

    fn fill_path(&mut self, path: &LPath, color: Rgba) {
        self.fill_path_rule(path, color, lyon::tessellation::FillRule::NonZero);
    }

    fn fill_path_rule(&mut self, path: &LPath, color: Rgba, rule: lyon::tessellation::FillRule) {
        self.geom.vertices.clear();
        self.geom.indices.clear();
        let opts = FillOptions::tolerance(self.tolerance()).with_fill_rule(rule);
        let _ = self.fill_tess.tessellate_path(
            path,
            &opts,
            &mut BuffersBuilder::new(&mut self.geom, |v: FillVertex| v.position().to_array()),
        );
        self.emit_geom(color);
    }

    fn stroke_path(&mut self, path: &LPath, color: Rgba, join: LJoin) {
        self.geom.vertices.clear();
        self.geom.indices.clear();
        let opts = StrokeOptions::tolerance(self.tolerance())
            .with_line_width(self.style.weight)
            .with_line_cap(self.style.cap)
            .with_line_join(join);
        let _ = self.stroke_tess.tessellate_path(
            path,
            &opts,
            &mut BuffersBuilder::new(&mut self.geom, |v: StrokeVertex| v.position().to_array()),
        );
        self.emit_geom(color);
    }

    fn draw_shape(&mut self, path: LPath, fill: bool, join: LJoin) {
        if fill {
            if let Some(f) = self.style.fill {
                self.fill_path(&path, f);
            }
        }
        if let Some(s) = self.style.stroke {
            self.stroke_path(&path, s, join);
        }
    }

    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32) {
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        if self.style.weight * self.t.scale_factor() * self.pixel_scale <= 3.0
            || self.style.stroke.is_none()
        {
            if let Some(f) = self.style.fill {
                let c = f.premul();
                let t = self.mvp;
                let v = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
                    .map(|(a, b)| vert(t.apply(a, b), c));
                self.push_tri_verts(WHITE, [v[0], v[1], v[2], v[0], v[2], v[3]].into_iter());
            }
            if let Some(st) = self.style.stroke {
                let wt = self.style.weight;
                self.quad_line(x, y, x + w, y, wt, st);
                self.quad_line(x + w, y, x + w, y + h, wt, st);
                self.quad_line(x + w, y + h, x, y + h, wt, st);
                self.quad_line(x, y + h, x, y, wt, st);
            }
            return;
        }
        let mut b = LPath::builder();
        b.begin(point(x, y));
        b.line_to(point(x + w, y));
        b.line_to(point(x + w, y + h));
        b.line_to(point(x, y + h));
        b.close();
        self.draw_shape(b.build(), true, LJoin::Miter);
    }

    pub fn quad(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x3: f32, y3: f32, x4: f32, y4: f32) {
        let mut b = LPath::builder();
        b.begin(point(x1, y1));
        b.line_to(point(x2, y2));
        b.line_to(point(x3, y3));
        b.line_to(point(x4, y4));
        b.close();
        self.draw_shape(b.build(), true, LJoin::Miter);
    }

    /// Filled as a closed shape and stroked open, like Processing.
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
        if let Some(f) = self.style.fill {
            let mut b = LPath::builder();
            b.begin(point(x1, y1));
            b.cubic_bezier_to(point(cx1, cy1), point(cx2, cy2), point(x2, y2));
            b.close();
            self.fill_path(&b.build(), f);
        }
        if let Some(s) = self.style.stroke {
            let mut b = LPath::builder();
            b.begin(point(x1, y1));
            b.cubic_bezier_to(point(cx1, cy1), point(cx2, cy2), point(x2, y2));
            b.end(false);
            self.stroke_path(&b.build(), s, LJoin::Miter);
        }
    }

    pub fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32) {
        let Some(s) = self.style.stroke else { return };
        // Thin lines (most of them) skip the tessellator: one quad, which
        // also keeps scenes that draw thousands of lines a frame fast.
        if self.style.weight * self.t.scale_factor() * self.pixel_scale <= 3.0 {
            self.quad_line(x1, y1, x2, y2, self.style.weight, s);
            return;
        }
        let mut b = LPath::builder();
        b.begin(point(x1, y1));
        b.line_to(point(x2, y2));
        b.end(false);
        self.stroke_path(&b.build(), s, LJoin::Miter);
    }

    /// A connected line with round joins.
    pub fn polyline(&mut self, pts: &[(f32, f32)]) {
        let Some(s) = self.style.stroke else { return };
        if pts.len() < 2 {
            return;
        }
        if self.style.weight * self.t.scale_factor() * self.pixel_scale <= 2.0 {
            let w = self.style.weight;
            for p in pts.windows(2) {
                self.quad_line(p[0].0, p[0].1, p[1].0, p[1].1, w, s);
            }
            return;
        }
        let mut b = LPath::builder();
        b.begin(point(pts[0].0, pts[0].1));
        for p in &pts[1..] {
            b.line_to(point(p.0, p.1));
        }
        b.end(false);
        self.stroke_path(&b.build(), s, LJoin::Round);
    }

    /// A line through `pts` with its own colour per segment (Processing
    /// scenes do this with one line() call per segment), drawn as quads
    /// that overlap at the joints, so thousands of segments stay cheap.
    pub fn gradient_polyline(&mut self, pts: &[(f32, f32)], colors: &[Rgba], weight: f32) {
        for (i, p) in pts.windows(2).enumerate() {
            let c = colors.get(i).copied().unwrap_or(Rgba::gray(255.0));
            self.quad_line(p[0].0, p[0].1, p[1].0, p[1].1, weight, c);
        }
    }

    /// Rounded rectangle with the current fill and stroke.
    pub fn round_rect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32) {
        let mut b = LPath::builder();
        b.add_rounded_rectangle(
            &lyon::math::Box2D::new(point(x, y), point(x + w, y + h)),
            &lyon::path::builder::BorderRadii::new(r),
            lyon::path::Winding::Positive,
        );
        self.draw_shape(b.build(), true, LJoin::Round);
    }

    /// ellipse(x, y, w, h) in Processing's default CENTER mode: centre and
    /// width / height (diameters). Built by hand (a fan and a ring) rather
    /// than tessellated: scenes draw thousands of dots a frame.
    pub fn ellipse(&mut self, cx: f32, cy: f32, w: f32, h: f32) {
        let (rx, ry) = (w.abs() * 0.5, h.abs() * 0.5);
        if rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let px = rx.max(ry) * self.t.scale_factor() * self.pixel_scale;
        let n = (px * 0.9).clamp(6.0, 160.0) as usize;
        let t = self.mvp;
        let local = |r_add: f32| -> Vec<(f32, f32)> {
            (0..n)
                .map(|i| {
                    let a = i as f32 / n as f32 * std::f32::consts::TAU;
                    (cx + a.cos() * (rx + r_add), cy + a.sin() * (ry + r_add))
                })
                .collect()
        };
        let ring = |r_add: f32| -> Vec<[f32; 4]> {
            local(r_add)
                .into_iter()
                .map(|(x, y)| t.apply(x, y))
                .collect()
        };
        if let Some(f) = self.style.fill {
            let c = f.premul();
            let centre = vert(t.apply(cx, cy), c);
            let pts = ring(0.0);
            let mut out = Vec::with_capacity(n * 3);
            for i in 0..n {
                let (a, b) = (pts[i], pts[(i + 1) % n]);
                out.extend_from_slice(&[centre, vert(a, c), vert(b, c)]);
            }
            self.push_tri_verts(WHITE, out.into_iter());
        }
        if self.mode3d {
            // P3D: the outline is a screen-space line, however it is turned.
            if let Some(st) = self.style.stroke {
                let mut pts = local(0.0);
                pts.push(pts[0]);
                let w = self.style.weight;
                for p in pts.windows(2) {
                    self.quad_line(p[0].0, p[0].1, p[1].0, p[1].1, w, st);
                }
            }
            return;
        }
        if let Some(st) = self.style.stroke {
            let half = self.style.weight * 0.5;
            let c = st.premul();
            let (outer, inner) = (ring(half), ring(-half.min(rx.min(ry))));
            let mut out = Vec::with_capacity(n * 6);
            for i in 0..n {
                let j = (i + 1) % n;
                let (o0, o1, i0, i1) = (outer[i], outer[j], inner[i], inner[j]);
                let v = [vert(o0, c), vert(o1, c), vert(i1, c), vert(i0, c)];
                out.extend_from_slice(&[v[0], v[1], v[2], v[0], v[2], v[3]]);
            }
            self.push_tri_verts(WHITE, out.into_iter());
        }
    }

    /// A line as one quad, extended by half the weight at both ends (like a
    /// square cap), so lines that meet leave no gap.
    fn quad_line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, weight: f32, color: Rgba) {
        if self.mode3d {
            let (a, b) = (self.mvp.apply(x1, y1), self.mvp.apply(x2, y2));
            self.screen_line(a, b, weight, color.premul(), color.premul());
            return;
        }
        let (dx, dy) = (x2 - x1, y2 - y1);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-6 {
            return;
        }
        let half = weight * 0.5;
        let (ux, uy) = (dx / len * half, dy / len * half);
        let (nx, ny) = (-uy, ux);
        let c = color.premul();
        let t = self.mvp;
        let v = [
            (x1 - ux + nx, y1 - uy + ny),
            (x2 + ux + nx, y2 + uy + ny),
            (x2 + ux - nx, y2 + uy - ny),
            (x1 - ux - nx, y1 - uy - ny),
        ]
        .map(|(x, y)| vert(t.apply(x, y), c));
        self.push_tri_verts(WHITE, [v[0], v[1], v[2], v[0], v[2], v[3]].into_iter());
    }

    /// circle(x, y, d)
    #[allow(dead_code)] // for the scenes still to port
    pub fn circle(&mut self, cx: f32, cy: f32, d: f32) {
        self.ellipse(cx, cy, d, d);
    }

    #[allow(dead_code)] // for the scenes still to port
    pub fn triangle(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x3: f32, y3: f32) {
        self.shape(&[(x1, y1), (x2, y2), (x3, y3)], true);
    }

    /// beginShape() / vertex() / endShape(CLOSE or not): filled as a
    /// polygon (even-odd, like Processing's tessellator), stroked along
    /// the points.
    pub fn shape(&mut self, pts: &[(f32, f32)], close: bool) {
        if pts.len() < 2 {
            return;
        }
        let build = |closed: bool| {
            let mut b = LPath::builder();
            b.begin(point(pts[0].0, pts[0].1));
            for p in &pts[1..] {
                b.line_to(point(p.0, p.1));
            }
            b.end(closed);
            b.build()
        };
        if let Some(f) = self.style.fill {
            if pts.len() >= 3 {
                self.fill_path_rule(&build(true), f, lyon::tessellation::FillRule::EvenOdd);
            }
        }
        if let Some(st) = self.style.stroke {
            self.stroke_path(&build(close), st, LJoin::Miter);
        }
    }

    /// A closed shape of cubic béziers (beginShape + bezierVertex), filled
    /// and stroked with the current style. `segs`: [c1x, c1y, c2x, c2y, x, y].
    pub fn bezier_shape(&mut self, start: (f32, f32), segs: &[[f32; 6]]) {
        let mut b = LPath::builder();
        b.begin(point(start.0, start.1));
        for s in segs {
            b.cubic_bezier_to(point(s[0], s[1]), point(s[2], s[3]), point(s[4], s[5]));
        }
        b.close();
        self.draw_shape(b.build(), true, LJoin::Miter);
    }

    /// arc(x, y, w, h, start, stop): the fill is a pie slice, the stroke
    /// only the curve (Processing's default mode).
    pub fn arc(&mut self, cx: f32, cy: f32, w: f32, h: f32, start: f32, stop: f32) {
        let (rx, ry) = (w * 0.5, h * 0.5);
        if stop <= start || rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let steps = ((stop - start) / (2.0 * std::f32::consts::PI) * 96.0)
            .ceil()
            .clamp(2.0, 192.0) as usize;
        let curve: Vec<(f32, f32)> = (0..=steps)
            .map(|i| {
                let a = start + (stop - start) * i as f32 / steps as f32;
                (cx + a.cos() * rx, cy + a.sin() * ry)
            })
            .collect();
        if let Some(f) = self.style.fill {
            let mut b = LPath::builder();
            b.begin(point(cx, cy));
            for p in &curve {
                b.line_to(point(p.0, p.1));
            }
            b.close();
            self.fill_path(&b.build(), f);
        }
        if let Some(st) = self.style.stroke {
            let mut b = LPath::builder();
            b.begin(point(curve[0].0, curve[0].1));
            for p in &curve[1..] {
                b.line_to(point(p.0, p.1));
            }
            b.end(false);
            self.stroke_path(&b.build(), st, LJoin::Round);
        }
    }

    /// point(x, y): a dot the size of the stroke weight.
    pub fn point(&mut self, x: f32, y: f32) {
        let Some(st) = self.style.stroke else { return };
        let d = self.style.weight.max(1.0);
        let saved = self.style.clone();
        self.style.fill = Some(st);
        self.style.stroke = None;
        if d <= 2.0 {
            self.rect(x - d * 0.5, y - d * 0.5, d, d);
        } else {
            self.ellipse(x, y, d, d);
        }
        self.style = saved;
    }

    fn textured_quad(
        &mut self,
        tex: TexId,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        uv: [f32; 4],
        tint: Rgba,
    ) {
        let c = tint.premul();
        let t = self.mvp;
        let corners = [
            (x, y, uv[0], uv[1]),
            (x + w, y, uv[2], uv[1]),
            (x + w, y + h, uv[2], uv[3]),
            (x, y + h, uv[0], uv[3]),
        ];
        let v: Vec<Vertex> = corners
            .iter()
            .map(|&(px, py, u, vv)| Vertex {
                pos: t.apply(px, py),
                uv: [u, vv],
                color: c,
            })
            .collect();
        let tri = [v[0], v[1], v[2], v[0], v[2], v[3]];
        self.push_tri_verts(tex, tri.into_iter());
    }

    /// image(img, x, y, w, h): bilinear, alpha blended. Uploads if changed.
    pub fn image(&mut self, img: &mut Image, x: f32, y: f32, w: f32, h: f32) {
        let id = self.image_tex(img);
        self.textured_quad(id, x, y, w, h, [0.0, 0.0, 1.0, 1.0], Rgba::gray(255.0));
    }

    /// tint(c); image(img, x, y, w, h); noTint()
    pub fn image_tinted(&mut self, img: &mut Image, x: f32, y: f32, w: f32, h: f32, tint: Rgba) {
        let id = self.image_tex(img);
        self.textured_quad(id, x, y, w, h, [0.0, 0.0, 1.0, 1.0], tint);
    }

    /// The GPU copy of a CPU image, uploaded if it changed.
    fn image_tex(&mut self, img: &mut Image) -> TexId {
        let id = match img.tex {
            Some(id)
                if self.texes[id.0].width == img.width && self.texes[id.0].height == img.height =>
            {
                id
            }
            _ => {
                let id = self.create_tex(img.width, img.height, false);
                img.tex = Some(id);
                img.dirty = true;
                id
            }
        };
        if img.dirty {
            // Queued now, lands before this frame's draws are submitted.
            let tex = &self.texes[id.0];
            self.gpu.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &tex.texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                &img.data,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(img.width * 4),
                    rows_per_image: Some(img.height),
                },
                wgpu::Extent3d {
                    width: img.width,
                    height: img.height,
                    depth_or_array_layers: 1,
                },
            );
            img.dirty = false;
        }
        id
    }

    /// beginShape(QUADS); texture(img); four vertex(x, y, z, u, v) with the
    /// image's corners in order: a textured quad in model space (skyboxes).
    pub fn image_quad3(&mut self, img: &mut Image, c: [[f32; 3]; 4], tint: Rgba) {
        let id = self.image_tex(img);
        let col = tint.premul();
        let uv = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
        let t = self.mvp;
        let v: Vec<Vertex> = (0..4)
            .map(|i| Vertex {
                pos: t.apply3(c[i][0], c[i][1], c[i][2]),
                uv: uv[i],
                color: col,
            })
            .collect();
        self.push_tri_verts(id, [v[0], v[1], v[2], v[0], v[2], v[3]].into_iter());
    }

    /// beginShape(TRIANGLES) with texture(img): (position, uv 0..1, tint)
    /// per corner, three corners a triangle, in the current 3D transform.
    pub fn image_tris3(&mut self, img: &mut Image, corners: &[([f32; 3], [f32; 2], Rgba)]) {
        let id = self.image_tex(img);
        let t = self.mvp;
        let v: Vec<Vertex> = corners
            .iter()
            .map(|(p, uv, tint)| Vertex {
                pos: t.apply3(p[0], p[1], p[2]),
                uv: *uv,
                color: tint.premul(),
            })
            .collect();
        self.push_tri_verts(id, v.into_iter());
    }

    // ── text ───────────────────────────────────────────────────────────────

    fn glyph(&mut self, ch: char, size: f32) -> Option<&Glyph> {
        let key = (ch, (size * 4.0) as u32);
        if !self.glyphs.contains_key(&key) {
            let font = self.font.as_ref()?;
            let (m, bitmap) = font.rasterize(ch, size);
            let (w, h) = (m.width as u32, m.height as u32);
            let (mut cx, mut cy, mut row_h) = self.atlas_cursor;
            if cx + w + 1 > ATLAS_SIZE {
                cx = 1;
                cy += row_h + 1;
                row_h = 0;
            }
            if cy + h + 1 > ATLAS_SIZE {
                // Atlas full: start over (glyphs are re-rasterised on demand).
                self.glyphs.clear();
                cx = 1;
                cy = 1;
                row_h = 0;
            }
            if w > 0 && h > 0 {
                let mut rgba = Vec::with_capacity((w * h * 4) as usize);
                for a in &bitmap {
                    rgba.extend_from_slice(&[*a, *a, *a, *a]);
                }
                self.upload_region(ATLAS, cx, cy, w, h, rgba);
            }
            let s = ATLAS_SIZE as f32;
            self.glyphs.insert(
                key,
                Glyph {
                    w,
                    h,
                    xmin: m.xmin,
                    ymin: m.ymin,
                    advance: m.advance_width,
                    u0: cx as f32 / s,
                    v0: cy as f32 / s,
                    u1: (cx + w) as f32 / s,
                    v1: (cy + h) as f32 / s,
                },
            );
            self.atlas_cursor = (cx + w + 1, cy, row_h.max(h));
        }
        self.glyphs.get(&key)
    }

    fn upload_region(&mut self, id: TexId, x: u32, y: u32, w: u32, h: u32, data: Vec<u8>) {
        let tex = &self.texes[id.0];
        self.gpu.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &tex.texture,
                mip_level: 0,
                origin: wgpu::Origin3d { x, y, z: 0 },
                aspect: wgpu::TextureAspect::All,
            },
            &data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(w * 4),
                rows_per_image: Some(h),
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
    }

    pub fn text_width(&mut self, s: &str, size: f32) -> f32 {
        let ps = self.pixel_scale;
        s.chars()
            .map(|c| self.glyph(c, size * ps).map(|g| g.advance).unwrap_or(0.0))
            .sum::<f32>()
            / ps
    }

    /// textAlign(h, TOP) etc.: text() with its top (`v` = 1), middle (2)
    /// or bottom (3) at y instead of the baseline (0).
    pub fn text_v(&mut self, s: &str, x: f32, y: f32, size: f32, align: u8, v: u8, color: Rgba) {
        let (asc, desc) = match &self.font {
            Some(f) => match f.horizontal_line_metrics(size) {
                Some(m) => (m.ascent, m.descent),
                None => (size * 0.8, -size * 0.2),
            },
            None => return,
        };
        let base = match v {
            1 => y + asc,
            2 => y + (asc + desc) * 0.5,
            3 => y + desc,
            _ => y,
        };
        self.text(s, x, base, size, align, color);
    }

    /// Text with its baseline at y. `align`: 0 left, 1 centre, 2 right.
    /// The anchor follows the transform (in 3D, it is projected); the
    /// glyphs themselves stay upright and unscaled (Processing turns and
    /// scales them too; the scenes ported so far don't need that).
    pub fn text(&mut self, s: &str, x: f32, y: f32, size: f32, align: u8, color: Rgba) {
        if self.font.is_none() {
            return;
        }
        let width = if align >= 1 {
            self.text_width(s, size)
        } else {
            0.0
        };
        let clip = self.mvp.apply(x, y);
        if clip[3] <= 0.0 {
            return;
        }
        let (tw, th) = self.target_size;
        let ox = (clip[0] / clip[3] + 1.0) * 0.5 * tw;
        let oy = (1.0 - clip[1] / clip[3]) * 0.5 * th;
        let mut pen = ox - if align == 2 { width } else { width / 2.0 };
        let base = oy;
        let (saved_t, saved_proj, saved_depth) = (self.t, self.proj, self.depth_test);
        self.proj = M4::ortho_pixels(tw, th);
        self.depth_test = false;
        self.set_t(M4::IDENTITY);
        // Glyphs are rasterised at the physical size so text stays sharp at
        // any render scale, then placed in logical pixels.
        let ps = self.pixel_scale;
        for ch in s.chars() {
            let Some(g) = self.glyph(ch, size * ps) else {
                continue;
            };
            let gx = (pen * ps + g.xmin as f32).round() / ps;
            let gy = (base * ps - g.h as f32 - g.ymin as f32).round() / ps;
            let (gw, gh, uv, adv) = (
                g.w as f32 / ps,
                g.h as f32 / ps,
                [g.u0, g.v0, g.u1, g.v1],
                g.advance / ps,
            );
            if gw > 0.0 {
                self.textured_quad(ATLAS, gx, gy, gw, gh, uv, color);
            }
            pen += adv;
        }
        self.proj = saved_proj;
        self.depth_test = saved_depth;
        self.set_t(saved_t);
    }

    // ── read back (headless) ───────────────────────────────────────────────

    /// The picture on screen as straight RGBA8 rows (for PNGs and tests).
    pub fn read_output(&self) -> Vec<u8> {
        let tex = self.output_texture();
        let (w, h) = self.logical;
        let row = (w * 4).div_ceil(256) * 256;
        let buf = self.gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("readback"),
            size: (row * h) as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut enc = self.gpu.device.create_command_encoder(&Default::default());
        enc.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &buf,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: Some(h),
                },
            },
            wgpu::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
        self.gpu.queue.submit([enc.finish()]);
        let slice = buf.slice(..);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        let _ = self.gpu.device.poll(wgpu::PollType::wait_indefinitely());
        let data = slice.get_mapped_range().expect("mapped");
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h as usize {
            let r = &data[y * row as usize..y * row as usize + (w * 4) as usize];
            for px in r.chunks_exact(4) {
                // un-premultiply
                let a = px[3] as u32;
                if a == 0 || a == 255 {
                    out.extend_from_slice(px);
                } else {
                    out.extend_from_slice(&[
                        (px[0] as u32 * 255 / a) as u8,
                        (px[1] as u32 * 255 / a) as u8,
                        (px[2] as u32 * 255 / a) as u8,
                        a as u8,
                    ]);
                }
            }
        }
        out
    }
}

/// Processing's createFont("Monospaced") is DejaVu Sans Mono on Debian.
const FONT_CANDIDATES: &[&str] = &[
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/TTF/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf",
];

fn load_font() -> Option<fontdue::Font> {
    let custom = std::env::var("MV_FONT").ok();
    for p in custom
        .into_iter()
        .chain(FONT_CANDIDATES.iter().map(|s| s.to_string()))
    {
        if let Ok(bytes) = std::fs::read(&p) {
            if let Ok(font) = fontdue::Font::from_bytes(bytes, fontdue::FontSettings::default()) {
                return Some(font);
            }
        }
    }
    eprintln!(
        "[Text] no monospace font found (apt install fonts-dejavu-core, or set MV_FONT); text is hidden"
    );
    None
}

pub fn save_png(path: &std::path::Path, w: u32, h: u32, rgba: &[u8]) -> Result<()> {
    let file = std::io::BufWriter::new(std::fs::File::create(path)?);
    let mut enc = png::Encoder::new(file, w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header()?.write_image_data(rgba)?;
    Ok(())
}

// ── P3D: camera, depth, lights and 3D shapes ───────────────────────────────

/// lights() and friends. Colours 0..1; directions and positions in eye
/// space, fixed when the light is set (as in Processing).
#[allow(dead_code)]
#[derive(Clone, Default)]
pub struct Lights {
    ambient: [f32; 3],
    /// (colour, direction the light travels)
    directional: Vec<([f32; 3], [f32; 3])>,
    /// (colour, position)
    point: Vec<([f32; 3], [f32; 3])>,
}

/// beginShape(kind)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[allow(dead_code)] // every Processing kind, for the scenes still to port
pub enum Kind {
    Polygon,
    Points,
    Lines,
    LineStrip,
    Triangles,
    TriangleStrip,
    TriangleFan,
    Quads,
    QuadStrip,
}

#[derive(Clone, Copy)]
struct ShapeVert {
    p: [f32; 3],
    fill: Option<Rgba>,
    stroke: Option<Rgba>,
    n: Option<[f32; 3]>,
}

pub struct ShapeBuild {
    kind: Kind,
    verts: Vec<ShapeVert>,
    normal: Option<[f32; 3]>,
}

fn sub3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot3(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn norm3(v: [f32; 3]) -> [f32; 3] {
    let l = dot3(v, v).sqrt();
    if l < 1e-12 {
        [0.0, 0.0, 1.0]
    } else {
        [v[0] / l, v[1] / l, v[2] / l]
    }
}

#[allow(dead_code)] // the P3D toolbox; scenes use parts of it
impl Painter {
    /// The P3D defaults: Processing's camera and perspective, so z = 0 lies
    /// exactly on the screen's pixels, and the depth test on. 2D drawing
    /// still works and lands where it would in 2D.
    pub fn begin_3d(&mut self) {
        self.mode3d = true;
        self.depth_test = true;
        self.depth_write = true;
        self.perspective_default();
        let cam = self.default_camera();
        self.set_t(cam);
    }

    /// Back to flat 2D drawing in pixels (for a HUD after the 3D part):
    /// what drawing into a fresh 2D buffer over the 3D picture gives.
    pub fn end_3d(&mut self) {
        self.mode3d = false;
        self.depth_test = false;
        self.lights = None;
        self.reset_2d();
    }

    /// Processing's default eye distance: (height / 2) / tan(30°).
    pub fn camera_z(&self) -> f32 {
        (self.target_size.1 / 2.0) / (std::f32::consts::PI / 6.0).tan()
    }

    fn default_camera(&self) -> M4 {
        let (w, h) = self.target_size;
        M4::look_at(
            [w / 2.0, h / 2.0, self.camera_z()],
            [w / 2.0, h / 2.0, 0.0],
            [0.0, 1.0, 0.0],
        )
    }

    /// camera(eye, centre, up): replaces the matrix with the view.
    #[allow(clippy::too_many_arguments)]
    pub fn camera(
        &mut self,
        ex: f32,
        ey: f32,
        ez: f32,
        cx: f32,
        cy: f32,
        cz: f32,
        ux: f32,
        uy: f32,
        uz: f32,
    ) {
        self.set_t(M4::look_at([ex, ey, ez], [cx, cy, cz], [ux, uy, uz]));
    }
    pub fn camera_default(&mut self) {
        let cam = self.default_camera();
        self.set_t(cam);
    }
    pub fn perspective(&mut self, fov_y: f32, aspect: f32, near: f32, far: f32) {
        self.proj = M4::perspective(fov_y, aspect, near, far);
        let t = self.t;
        self.set_t(t);
    }
    pub fn perspective_default(&mut self) {
        let (w, h) = self.target_size;
        let cz = self.camera_z();
        self.perspective(std::f32::consts::PI / 3.0, w / h, cz / 10.0, cz * 10.0);
    }
    /// ortho(): parallel projection, the screen centre at the origin.
    pub fn ortho_default(&mut self) {
        let (w, h) = self.target_size;
        let cz = self.camera_z();
        self.proj = M4::ortho(-w / 2.0, w / 2.0, -h / 2.0, h / 2.0, 0.0, cz * 10.0);
        let t = self.t;
        self.set_t(t);
    }
    /// hint(ENABLE_DEPTH_TEST) / hint(DISABLE_DEPTH_TEST)
    pub fn depth_test(&mut self, on: bool) {
        self.depth_test = on;
    }
    /// hint(ENABLE_DEPTH_MASK) / hint(DISABLE_DEPTH_MASK)
    pub fn depth_mask(&mut self, on: bool) {
        self.depth_write = on;
    }
    pub fn translate3(&mut self, x: f32, y: f32, z: f32) {
        self.then(M4::translate(x, y, z));
    }
    pub fn rotate_x(&mut self, a: f32) {
        self.then(M4::rotate_x(a));
    }
    pub fn rotate_y(&mut self, a: f32) {
        self.then(M4::rotate_y(a));
    }
    pub fn rotate_z(&mut self, a: f32) {
        self.then(M4::rotate_z(a));
    }
    pub fn scale3(&mut self, x: f32, y: f32, z: f32) {
        self.then(M4::scale(x, y, z));
    }
    pub fn apply_matrix(&mut self, m: M4) {
        self.then(m);
    }
    /// Where a local point lands on the target, in pixels (screenX/Y).
    /// Where the eye is in the current model space (getMatrix().invert()
    /// applied to the origin).
    pub fn eye_in_model(&self) -> [f32; 3] {
        match self.t.invert() {
            Some(inv) => {
                let e = inv.apply3(0.0, 0.0, 0.0);
                [e[0] / e[3], e[1] / e[3], e[2] / e[3]]
            }
            None => [0.0, 0.0, 0.0],
        }
    }
    pub fn is_depth_test(&self) -> bool {
        self.depth_test
    }
    pub fn screen_xy(&self, x: f32, y: f32, z: f32) -> (f32, f32) {
        let c = self.mvp.apply3(x, y, z);
        let w = if c[3].abs() < 1e-9 { 1e-9 } else { c[3] };
        let (tw, th) = self.target_size;
        ((c[0] / w + 1.0) * 0.5 * tw, (1.0 - c[1] / w) * 0.5 * th)
    }

    // lights

    /// lights(): Processing's default ambient + one directional light.
    pub fn lights(&mut self) {
        self.lights = Some(Lights::default());
        self.ambient_light(128.0, 128.0, 128.0);
        self.directional_light(128.0, 128.0, 128.0, 0.0, 0.0, -1.0);
    }
    pub fn no_lights(&mut self) {
        self.lights = None;
    }
    pub fn ambient_light(&mut self, r: f32, g: f32, b: f32) {
        let l = self.lights.get_or_insert_with(Lights::default);
        l.ambient = [
            (l.ambient[0] + r / 255.0).min(1.0),
            (l.ambient[1] + g / 255.0).min(1.0),
            (l.ambient[2] + b / 255.0).min(1.0),
        ];
    }
    pub fn directional_light(&mut self, r: f32, g: f32, b: f32, nx: f32, ny: f32, nz: f32) {
        let d = norm3(self.t.apply_dir(nx, ny, nz));
        let l = self.lights.get_or_insert_with(Lights::default);
        l.directional.push(([r / 255.0, g / 255.0, b / 255.0], d));
    }
    pub fn point_light(&mut self, r: f32, g: f32, b: f32, x: f32, y: f32, z: f32) {
        let p = self.t.apply3(x, y, z);
        let l = self.lights.get_or_insert_with(Lights::default);
        l.point
            .push(([r / 255.0, g / 255.0, b / 255.0], [p[0], p[1], p[2]]));
    }

    /// The fill colour after lighting, for a local point and normal
    /// (Processing's per-vertex lighting, without specular). Without a
    /// normal the face is lit from either side.
    fn lit(&self, c: Rgba, p: [f32; 3], n: [f32; 3], two_sided: bool) -> [f32; 4] {
        let Some(l) = &self.lights else {
            return c.premul();
        };
        let n = norm3(self.t.apply_dir(n[0], n[1], n[2]));
        let e = self.t.apply3(p[0], p[1], p[2]);
        let e = [e[0], e[1], e[2]];
        let mut k = l.ambient;
        let mut add = |col: [f32; 3], to_light: [f32; 3]| {
            let d = dot3(n, to_light);
            let d = if two_sided { d.abs() } else { d.max(0.0) };
            for i in 0..3 {
                k[i] += col[i] * d;
            }
        };
        for (col, dir) in &l.directional {
            add(*col, [-dir[0], -dir[1], -dir[2]]);
        }
        for (col, pos) in &l.point {
            add(*col, norm3(sub3(*pos, e)));
        }
        let lc = Rgba(
            c.0 * k[0].min(1.0),
            c.1 * k[1].min(1.0),
            c.2 * k[2].min(1.0),
            c.3,
        );
        lc.premul()
    }

    // shapes

    pub fn begin_shape(&mut self, kind: Kind) {
        self.shape = Some(ShapeBuild {
            kind,
            verts: Vec::new(),
            normal: None,
        });
    }
    pub fn normal(&mut self, x: f32, y: f32, z: f32) {
        if let Some(s) = self.shape.as_mut() {
            s.normal = Some([x, y, z]);
        }
    }
    pub fn vertex(&mut self, x: f32, y: f32) {
        self.vertex3(x, y, 0.0);
    }
    pub fn vertex3(&mut self, x: f32, y: f32, z: f32) {
        let (fill, stroke) = (self.style.fill, self.style.stroke);
        if let Some(s) = self.shape.as_mut() {
            let n = s.normal;
            s.verts.push(ShapeVert {
                p: [x, y, z],
                fill,
                stroke,
                n,
            });
        }
    }

    pub fn end_shape(&mut self, close: bool) {
        let Some(sb) = self.shape.take() else { return };
        let v = &sb.verts;
        let n = v.len();
        let mut tris: Vec<[usize; 3]> = Vec::new();
        let mut edges: Vec<[usize; 2]> = Vec::new();
        match sb.kind {
            Kind::Points => {
                let wt = self.style.weight;
                for sv in v {
                    if let Some(c) = sv.stroke {
                        self.screen_point(sv.p, wt, c);
                    }
                }
                return;
            }
            Kind::Lines => {
                for i in (0..n.saturating_sub(1)).step_by(2) {
                    edges.push([i, i + 1]);
                }
            }
            Kind::LineStrip => {
                for i in 1..n {
                    edges.push([i - 1, i]);
                }
            }
            Kind::Triangles => {
                for i in (0..n.saturating_sub(2)).step_by(3) {
                    tris.push([i, i + 1, i + 2]);
                    edges.extend_from_slice(&[[i, i + 1], [i + 1, i + 2], [i + 2, i]]);
                }
            }
            Kind::TriangleStrip => {
                for i in 2..n {
                    tris.push([i - 2, i - 1, i]);
                    edges.extend_from_slice(&[[i - 2, i - 1], [i - 1, i], [i, i - 2]]);
                }
            }
            Kind::TriangleFan => {
                for i in 2..n {
                    tris.push([0, i - 1, i]);
                    edges.extend_from_slice(&[[0, i - 1], [i - 1, i], [i, 0]]);
                }
            }
            Kind::Quads => {
                for i in (0..n.saturating_sub(3)).step_by(4) {
                    tris.push([i, i + 1, i + 2]);
                    tris.push([i, i + 2, i + 3]);
                    edges.extend_from_slice(&[
                        [i, i + 1],
                        [i + 1, i + 2],
                        [i + 2, i + 3],
                        [i + 3, i],
                    ]);
                }
            }
            Kind::QuadStrip => {
                let mut i = 0;
                while i + 3 < n {
                    tris.push([i, i + 1, i + 3]);
                    tris.push([i, i + 3, i + 2]);
                    edges.extend_from_slice(&[
                        [i, i + 1],
                        [i + 1, i + 3],
                        [i + 3, i + 2],
                        [i + 2, i],
                    ]);
                    i += 2;
                }
            }
            Kind::Polygon => {
                // A flat 2D polygon goes through the tessellator (concave
                // shapes, even-odd), like shape(); in 3D, a fan.
                let flat = !self.mode3d && v.iter().all(|sv| sv.p[2] == 0.0);
                let one_fill = v
                    .windows(2)
                    .all(|w| w[0].fill.map(|c| c.packed()) == w[1].fill.map(|c| c.packed()));
                if flat && one_fill && sb.normal.is_none() {
                    let pts: Vec<(f32, f32)> = v.iter().map(|sv| (sv.p[0], sv.p[1])).collect();
                    let saved = self.style.clone();
                    self.style.fill = v.first().and_then(|sv| sv.fill);
                    self.style.stroke = v.first().and_then(|sv| sv.stroke);
                    self.shape(&pts, close);
                    self.style = saved;
                    return;
                }
                for i in 2..n {
                    tris.push([0, i - 1, i]);
                }
                for i in 1..n {
                    edges.push([i - 1, i]);
                }
                if close && n > 2 {
                    edges.push([n - 1, 0]);
                }
            }
        }
        self.emit_tris(v, &tris);
        let wt = self.style.weight;
        for e in edges {
            let (a, b) = (v[e[0]], v[e[1]]);
            if let (Some(ca), Some(cb)) = (a.stroke, b.stroke) {
                self.line_between(a.p, b.p, wt, ca, cb);
            }
        }
    }

    fn emit_tris(&mut self, v: &[ShapeVert], tris: &[[usize; 3]]) {
        if tris.is_empty() {
            return;
        }
        let t = self.mvp;
        let mut out = Vec::with_capacity(tris.len() * 3);
        for tri in tris {
            let (a, b, c) = (v[tri[0]], v[tri[1]], v[tri[2]]);
            if a.fill.is_none() {
                continue;
            }
            let face = norm3(cross3(sub3(b.p, a.p), sub3(c.p, a.p)));
            for sv in [a, b, c] {
                let col = sv.fill.unwrap_or(Rgba::gray(255.0));
                let color = match sv.n {
                    Some(n) => self.lit(col, sv.p, n, false),
                    None => self.lit(col, sv.p, face, true),
                };
                out.push(vert(t.apply3(sv.p[0], sv.p[1], sv.p[2]), color));
            }
        }
        self.push_tri_verts(WHITE, out.into_iter());
    }

    /// A line between two local points: on screen in 3D, a plain quad in 2D.
    fn line_between(&mut self, a: [f32; 3], b: [f32; 3], weight: f32, ca: Rgba, cb: Rgba) {
        if self.mode3d {
            let (pa, pb) = (
                self.mvp.apply3(a[0], a[1], a[2]),
                self.mvp.apply3(b[0], b[1], b[2]),
            );
            self.screen_line(pa, pb, weight, ca.premul(), cb.premul());
        } else {
            self.quad_line(a[0], a[1], b[0], b[1], weight, ca);
        }
    }

    /// line(x1, y1, z1, x2, y2, z2)
    pub fn line3(&mut self, x1: f32, y1: f32, z1: f32, x2: f32, y2: f32, z2: f32) {
        if let Some(s) = self.style.stroke {
            let w = self.style.weight;
            self.line_between([x1, y1, z1], [x2, y2, z2], w, s, s);
        }
    }

    /// point(x, y, z)
    pub fn point3(&mut self, x: f32, y: f32, z: f32) {
        if let Some(s) = self.style.stroke {
            let w = self.style.weight;
            self.screen_point([x, y, z], w, s);
        }
    }

    /// A line `weight` pixels wide on screen between two clip-space points,
    /// as P3D draws strokes. Lines reaching behind the camera are dropped.
    fn screen_line(&mut self, a: [f32; 4], b: [f32; 4], weight: f32, ca: [f32; 4], cb: [f32; 4]) {
        if a[3] <= 1e-5 || b[3] <= 1e-5 {
            return;
        }
        let (tw, th) = self.target_size;
        let na = [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
        let nb = [b[0] / b[3], b[1] / b[3], b[2] / b[3]];
        // direction in pixels
        let (dx, dy) = ((nb[0] - na[0]) * tw * 0.5, (nb[1] - na[1]) * th * 0.5);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-4 {
            return;
        }
        let half = weight.max(0.5) * 0.5;
        let (ux, uy) = (dx / len * half, dy / len * half);
        // offsets back in NDC: along (cap) and across
        let along = (ux * 2.0 / tw, uy * 2.0 / th);
        let across = (-uy * 2.0 / tw, ux * 2.0 / th);
        let corner = |n: [f32; 3], s_along: f32, s_across: f32, c: [f32; 4]| {
            vert(
                [
                    n[0] + along.0 * s_along + across.0 * s_across,
                    n[1] + along.1 * s_along + across.1 * s_across,
                    n[2].clamp(0.0, 1.0),
                    1.0,
                ],
                c,
            )
        };
        // No caps: P3D lines are plain quads, and caps would double up
        // (bright dots) where segments of an additive curve meet.
        let v = [
            corner(na, 0.0, 1.0, ca),
            corner(nb, 0.0, 1.0, cb),
            corner(nb, 0.0, -1.0, cb),
            corner(na, 0.0, -1.0, ca),
        ];
        self.stroking = true;
        self.push_tri_verts(WHITE, [v[0], v[1], v[2], v[0], v[2], v[3]].into_iter());
        self.stroking = false;
    }

    /// A dot `weight` pixels across at a local point.
    fn screen_point(&mut self, p: [f32; 3], weight: f32, color: Rgba) {
        let c = self.mvp.apply3(p[0], p[1], p[2]);
        if c[3] <= 1e-5 {
            return;
        }
        let (tw, th) = self.target_size;
        let n = [c[0] / c[3], c[1] / c[3], (c[2] / c[3]).clamp(0.0, 1.0)];
        let r = weight.max(1.0) * 0.5;
        let (rx, ry) = (r * 2.0 / tw, r * 2.0 / th);
        let col = color.premul();
        let sides = if weight <= 3.0 { 4 } else { 10 };
        let centre = vert([n[0], n[1], n[2], 1.0], col);
        let ring: Vec<Vertex> = (0..sides)
            .map(|i| {
                let a = (i as f32 + 0.5) / sides as f32 * std::f32::consts::TAU;
                vert([n[0] + a.cos() * rx, n[1] + a.sin() * ry, n[2], 1.0], col)
            })
            .collect();
        let mut out = Vec::with_capacity(sides * 3);
        for i in 0..sides {
            out.extend_from_slice(&[centre, ring[i], ring[(i + 1) % sides]]);
        }
        self.stroking = true;
        self.push_tri_verts(WHITE, out.into_iter());
        self.stroking = false;
    }

    /// box(w, h, d) around the origin, with outward normals.
    pub fn box3(&mut self, w: f32, h: f32, d: f32) {
        let (x, y, z) = (w / 2.0, h / 2.0, d / 2.0);
        let faces: [([f32; 3], [[f32; 3]; 4]); 6] = [
            (
                [0.0, 0.0, 1.0],
                [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]],
            ),
            (
                [0.0, 0.0, -1.0],
                [[x, -y, -z], [-x, -y, -z], [-x, y, -z], [x, y, -z]],
            ),
            (
                [1.0, 0.0, 0.0],
                [[x, -y, z], [x, -y, -z], [x, y, -z], [x, y, z]],
            ),
            (
                [-1.0, 0.0, 0.0],
                [[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]],
            ),
            (
                [0.0, -1.0, 0.0],
                [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]],
            ),
            (
                [0.0, 1.0, 0.0],
                [[-x, y, z], [x, y, z], [x, y, -z], [-x, y, -z]],
            ),
        ];
        self.begin_shape(Kind::Quads);
        for (n, q) in faces {
            self.normal(n[0], n[1], n[2]);
            for p in q {
                self.vertex3(p[0], p[1], p[2]);
            }
        }
        self.end_shape(false);
    }

    /// sphereDetail(u, v)
    pub fn sphere_detail(&mut self, u: usize, v: usize) {
        self.sphere_detail = (u.max(3), v.max(2));
    }

    /// sphere(r): a UV sphere with smooth normals (sphereDetail).
    pub fn sphere(&mut self, r: f32) {
        let (us, vs) = self.sphere_detail;
        let at = |i: usize, j: usize| {
            let th = i as f32 / us as f32 * std::f32::consts::TAU;
            let ph = j as f32 / vs as f32 * std::f32::consts::PI;
            [ph.sin() * th.cos(), -ph.cos(), ph.sin() * th.sin()]
        };
        let (fill, stroke) = (self.style.fill, self.style.stroke);
        let mut verts = Vec::with_capacity(us * vs * 6);
        for j in 0..vs {
            for i in 0..us {
                let q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
                for k in [0, 1, 2, 0, 2, 3] {
                    let n = q[k];
                    verts.push(ShapeVert {
                        p: [n[0] * r, n[1] * r, n[2] * r],
                        fill,
                        stroke,
                        n: Some(n),
                    });
                }
            }
        }
        let tris: Vec<[usize; 3]> = (0..verts.len() / 3)
            .map(|i| [i * 3, i * 3 + 1, i * 3 + 2])
            .collect();
        self.emit_tris(&verts, &tris);
        if let Some(s) = stroke {
            let w = self.style.weight;
            for tri in &tris {
                for (a, b) in [(0, 1), (1, 2)] {
                    self.line_between(verts[tri[a]].p, verts[tri[b]].p, w, s, s);
                }
            }
        }
    }
}
