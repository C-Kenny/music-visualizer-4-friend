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

/// 2D affine transform: x' = a*x + c*y + e, y' = b*x + d*y + f.
#[derive(Clone, Copy, Debug)]
pub struct Xf {
    pub a: f32,
    pub b: f32,
    pub c: f32,
    pub d: f32,
    pub e: f32,
    pub f: f32,
}

impl Xf {
    pub const IDENTITY: Xf = Xf {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        e: 0.0,
        f: 0.0,
    };
    fn then_local(self, o: Xf) -> Xf {
        // self * o: apply o first (local space), like Processing.
        Xf {
            a: self.a * o.a + self.c * o.b,
            b: self.b * o.a + self.d * o.b,
            c: self.a * o.c + self.c * o.d,
            d: self.b * o.c + self.d * o.d,
            e: self.a * o.e + self.c * o.f + self.e,
            f: self.b * o.e + self.d * o.f + self.f,
        }
    }
    #[inline]
    pub fn apply(&self, x: f32, y: f32) -> (f32, f32) {
        (
            self.a * x + self.c * y + self.e,
            self.b * x + self.d * y + self.f,
        )
    }
    fn scale_factor(&self) -> f32 {
        ((self.a * self.d - self.b * self.c).abs()).sqrt().max(1e-6)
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
    pos: [f32; 2],
    uv: [f32; 2],
    color: [f32; 4],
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
    start: u32,
    end: u32,
}

struct Pass {
    target: Target,
    clear: Option<[f32; 4]>,
    batches: Vec<Batch>,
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
pub const SCENE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

pub struct Painter {
    pub gpu: Gpu,
    shader: wgpu::ShaderModule,
    pipeline_layout: wgpu::PipelineLayout,
    pipelines: HashMap<(Blend, u32), wgpu::RenderPipeline>,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    texes: Vec<Tex>,
    msaa: u32,
    // the scene picture (persistent: "stacking" draws over the last frame):
    // the resolved texture (also in `texes`, to draw it) and the MSAA one
    scene: Option<(TexId, Option<wgpu::Texture>)>,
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
    t: Xf,
    matrix_stack: Vec<Xf>,
    style: Style,
    style_stack: Vec<Style>,
    layer_return: Option<(Target, (f32, f32), Xf, f32)>,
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
@vertex fn vs(@location(0) pos: vec2<f32>, @location(1) uv: vec2<f32>, @location(2) color: vec4<f32>) -> VOut {
  var o: VOut; o.pos = vec4<f32>(pos, 0.0, 1.0); o.uv = uv; o.color = color; return o;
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
            t: Xf::IDENTITY,
            matrix_stack: Vec::new(),
            style: Style {
                fill: Some(Rgba::gray(255.0)),
                stroke: Some(Rgba::gray(0.0)),
                weight: 1.0,
                cap: LCap::Round,
                blend: Blend::Blend,
            },
            style_stack: Vec::new(),
            layer_return: None,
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
        for samples in [1, self.msaa] {
            if self.pipelines.contains_key(&(blend, samples)) {
                continue;
            }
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
                        attributes: &wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x2, 2 => Float32x4],
                    })],
                },
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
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
            self.pipelines.insert((blend, samples), pipe);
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
            });
        } else {
            self.passes.push(Pass {
                target: Target::Scene,
                clear: None,
                batches: Vec::new(),
            });
        }
        if self.output.is_none() || self.logical != (logical_w, logical_h) {
            let old = self.output;
            self.output = Some(self.make_tex(old, logical_w, logical_h, true));
            self.logical = (logical_w, logical_h);
        }
        self.target_size = (logical_w as f32, logical_h as f32);
        self.pixel_scale = width as f32 / logical_w as f32;
        self.t = Xf::IDENTITY;
        self.matrix_stack.clear();
        self.style_stack.clear();
        self.style.blend = Blend::Blend;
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
        });
        self.target_size = (self.logical.0 as f32, self.logical.1 as f32);
        self.pixel_scale = 1.0;
        self.t = Xf::IDENTITY;
        self.matrix_stack.clear();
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
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if let Some(vb) = &vbuf {
                rp.set_vertex_buffer(0, vb.slice(..));
                let mut bound: Option<Blend> = None;
                for b in &pass.batches {
                    if b.end > b.start {
                        if bound != Some(b.blend) {
                            rp.set_pipeline(&self.pipelines[&(b.blend, samples)]);
                            bound = Some(b.blend);
                        }
                        rp.set_bind_group(0, &self.texes[b.tex.0].bind, &[]);
                        rp.draw(b.start..b.end, 0..1);
                    }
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
                self.layer_return = Some((
                    self.passes.last().unwrap().target,
                    self.target_size,
                    self.t,
                    self.pixel_scale,
                ));
                // new layers start transparent
                self.passes.push(Pass {
                    target: Target::Layer(id),
                    clear: Some([0.0; 4]),
                    batches: Vec::new(),
                });
                self.target_size = (layer.width as f32, layer.height as f32);
                self.pixel_scale = 1.0;
                self.t = Xf::IDENTITY;
                return;
            }
        };
        self.layer_return = Some((
            self.passes.last().unwrap().target,
            self.target_size,
            self.t,
            self.pixel_scale,
        ));
        self.passes.push(Pass {
            target: Target::Layer(id),
            clear: None,
            batches: Vec::new(),
        });
        self.target_size = (layer.width as f32, layer.height as f32);
        self.pixel_scale = 1.0;
        self.t = Xf::IDENTITY;
    }

    pub fn end_layer(&mut self) {
        if let Some((target, size, t, ps)) = self.layer_return.take() {
            self.passes.push(Pass {
                target,
                clear: None,
                batches: Vec::new(),
            });
            self.target_size = size;
            self.pixel_scale = ps;
            self.t = t;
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
            self.t = t;
        }
    }
    pub fn translate(&mut self, x: f32, y: f32) {
        self.t = self.t.then_local(Xf {
            e: x,
            f: y,
            ..Xf::IDENTITY
        });
    }
    pub fn scale(&mut self, sx: f32, sy: f32) {
        self.t = self.t.then_local(Xf {
            a: sx,
            d: sy,
            ..Xf::IDENTITY
        });
    }
    /// Radians, like Processing's rotate().
    pub fn rotate(&mut self, angle: f32) {
        let (s, c) = angle.sin_cos();
        self.t = self.t.then_local(Xf {
            a: c,
            b: s,
            c: -s,
            d: c,
            e: 0.0,
            f: 0.0,
        });
    }

    // ── drawing ────────────────────────────────────────────────────────────

    /// background(): everything drawn before it this frame is gone.
    pub fn background(&mut self, c: Rgba) {
        let pass = self.passes.last_mut().unwrap();
        // Vertices already recorded for this pass become unreachable.
        pass.batches.clear();
        pass.clear = Some(c.premul());
    }

    fn ndc(&self, x: f32, y: f32) -> [f32; 2] {
        [
            x / self.target_size.0 * 2.0 - 1.0,
            1.0 - y / self.target_size.1 * 2.0,
        ]
    }

    fn push_tri_verts(&mut self, tex: TexId, verts: impl Iterator<Item = Vertex>) {
        let start = self.verts.len() as u32;
        self.verts.extend(verts);
        let end = self.verts.len() as u32;
        let blend = self.style.blend;
        let pass = self.passes.last_mut().unwrap();
        match pass.batches.last_mut() {
            Some(b) if b.tex == tex && b.blend == blend && b.end == start => b.end = end,
            _ => pass.batches.push(Batch {
                tex,
                blend,
                start,
                end,
            }),
        }
    }

    fn emit_geom(&mut self, color: Rgba) {
        let c = color.premul();
        let t = self.t;
        let mut out = Vec::with_capacity(self.geom.indices.len());
        for &i in &self.geom.indices {
            let p = self.geom.vertices[i as usize];
            let (x, y) = t.apply(p[0], p[1]);
            out.push(Vertex {
                pos: self.ndc(x, y),
                uv: [0.5, 0.5],
                color: c,
            });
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
                let t = self.t;
                let p =
                    [(x, y), (x + w, y), (x + w, y + h), (x, y + h)].map(|(a, b)| t.apply(a, b));
                let v = p.map(|(a, b)| self.vert(a, b, c));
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
        let t = self.t;
        let ring = |r_add: f32| -> Vec<[f32; 2]> {
            (0..n)
                .map(|i| {
                    let a = i as f32 / n as f32 * std::f32::consts::TAU;
                    let (x, y) = t.apply(cx + a.cos() * (rx + r_add), cy + a.sin() * (ry + r_add));
                    [x, y]
                })
                .collect()
        };
        if let Some(f) = self.style.fill {
            let c = f.premul();
            let (ccx, ccy) = t.apply(cx, cy);
            let centre = self.vert(ccx, ccy, c);
            let pts = ring(0.0);
            let mut out = Vec::with_capacity(n * 3);
            for i in 0..n {
                let (a, b) = (pts[i], pts[(i + 1) % n]);
                out.extend_from_slice(&[
                    centre,
                    self.vert(a[0], a[1], c),
                    self.vert(b[0], b[1], c),
                ]);
            }
            self.push_tri_verts(WHITE, out.into_iter());
        }
        if let Some(st) = self.style.stroke {
            let half = self.style.weight * 0.5;
            let c = st.premul();
            let (outer, inner) = (ring(half), ring(-half.min(rx.min(ry))));
            let mut out = Vec::with_capacity(n * 6);
            for i in 0..n {
                let j = (i + 1) % n;
                let (o0, o1, i0, i1) = (outer[i], outer[j], inner[i], inner[j]);
                let v = [
                    self.vert(o0[0], o0[1], c),
                    self.vert(o1[0], o1[1], c),
                    self.vert(i1[0], i1[1], c),
                    self.vert(i0[0], i0[1], c),
                ];
                out.extend_from_slice(&[v[0], v[1], v[2], v[0], v[2], v[3]]);
            }
            self.push_tri_verts(WHITE, out.into_iter());
        }
    }

    /// A vertex from already-transformed coordinates.
    fn vert(&self, x: f32, y: f32, color: [f32; 4]) -> Vertex {
        Vertex {
            pos: self.ndc(x, y),
            uv: [0.5, 0.5],
            color,
        }
    }

    /// A line as one quad, extended by half the weight at both ends (like a
    /// square cap), so lines that meet leave no gap.
    fn quad_line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, weight: f32, color: Rgba) {
        let (dx, dy) = (x2 - x1, y2 - y1);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-6 {
            return;
        }
        let half = weight * 0.5;
        let (ux, uy) = (dx / len * half, dy / len * half);
        let (nx, ny) = (-uy, ux);
        let c = color.premul();
        let t = self.t;
        let corner = |x: f32, y: f32| t.apply(x, y);
        let p = [
            corner(x1 - ux + nx, y1 - uy + ny),
            corner(x2 + ux + nx, y2 + uy + ny),
            corner(x2 + ux - nx, y2 + uy - ny),
            corner(x1 - ux - nx, y1 - uy - ny),
        ];
        let v = p.map(|(x, y)| self.vert(x, y, c));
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
        let t = self.t;
        let corners = [
            (x, y, uv[0], uv[1]),
            (x + w, y, uv[2], uv[1]),
            (x + w, y + h, uv[2], uv[3]),
            (x, y + h, uv[0], uv[3]),
        ];
        let v: Vec<Vertex> = corners
            .iter()
            .map(|&(px, py, u, vv)| {
                let (tx, ty) = t.apply(px, py);
                Vertex {
                    pos: self.ndc(tx, ty),
                    uv: [u, vv],
                    color: c,
                }
            })
            .collect();
        let tri = [v[0], v[1], v[2], v[0], v[2], v[3]];
        self.push_tri_verts(tex, tri.into_iter());
    }

    /// image(img, x, y, w, h): bilinear, alpha blended. Uploads if changed.
    pub fn image(&mut self, img: &mut Image, x: f32, y: f32, w: f32, h: f32) {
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
        self.textured_quad(id, x, y, w, h, [0.0, 0.0, 1.0, 1.0], Rgba::gray(255.0));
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
    /// Follows the current translation only (Processing scales text too;
    /// the scenes ported so far don't draw scaled text).
    pub fn text(&mut self, s: &str, x: f32, y: f32, size: f32, align: u8, color: Rgba) {
        if self.font.is_none() {
            return;
        }
        let width = if align >= 1 {
            self.text_width(s, size)
        } else {
            0.0
        };
        let (ox, oy) = (self.t.e, self.t.f);
        let mut pen = x + ox - if align == 2 { width } else { width / 2.0 };
        let base = y + oy;
        let saved = self.t;
        self.t = Xf::IDENTITY;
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
        self.t = saved;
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
