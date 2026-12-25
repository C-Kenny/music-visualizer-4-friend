//! The painter's side of the sketch's GLSL shaders (shader.rs translates
//! them): compiling, pipelines for every blend and depth mode, and drawing
//! a rectangle with one, as Processing's shader(s); rect(...) does.

use super::*;
use crate::shader::{Shader, Translated, pack};
use std::sync::Arc;

pub(super) struct ShaderGpu {
    translated: Arc<Translated>,
    module: wgpu::ShaderModule,
    /// the shader's own vertex stage (loadShader(frag, vert))
    vs: Option<wgpu::ShaderModule>,
    layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    pub(super) pipelines: HashMap<(Blend, u32, DepthKind), wgpu::RenderPipeline>,
}

pub(super) struct CustomDraw {
    pub(super) shader: usize,
    pub(super) bind: wgpu::BindGroup,
    /// a mesh's own vertices (shader_mesh), instead of the painter's
    pub(super) mesh: Option<(wgpu::Buffer, u32)>,
}

/// A triangle list with the attributes a vertex shader reads (PShape with
/// attrib()), kept on the GPU until it changes.
pub struct Mesh {
    attrs: Vec<(String, usize)>,
    data: Vec<f32>,
    stride: usize,
    buf: Option<wgpu::Buffer>,
    dirty: bool,
}

impl Mesh {
    /// `attrs` are (name, components) in the vertex shader's order.
    pub fn new(attrs: &[(&str, usize)]) -> Self {
        Mesh {
            attrs: attrs.iter().map(|(n, c)| (n.to_string(), *c)).collect(),
            stride: attrs.iter().map(|(_, c)| c).sum(),
            data: Vec::new(),
            buf: None,
            dirty: true,
        }
    }
    /// One vertex: every attribute's components, in order.
    pub fn push(&mut self, v: &[f32]) {
        debug_assert_eq!(v.len(), self.stride);
        self.data.extend_from_slice(v);
        self.dirty = true;
    }
    #[allow(dead_code)] // for meshes that change
    pub fn clear(&mut self) {
        self.data.clear();
        self.dirty = true;
    }
    pub fn vertex_count(&self) -> u32 {
        (self.data.len() / self.stride.max(1)) as u32
    }
}

/// Where a shader's sampler2D reads from, and whether its rows run bottom
/// up: a picture drawn on the GPU (layer, filter copy) does, as an OpenGL
/// framebuffer does; an image (PImage) has row 0 at t = 0, as Processing
/// uploads it.
#[derive(Clone, Copy)]
pub struct TexRef(pub(super) TexId, pub(super) bool);

const CUSTOM_VS: &str = r#"
struct VOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) tex_coord: vec4<f32>,
    @location(1) color: vec4<f32>,
};
@vertex
fn vs(@location(0) pos: vec4<f32>, @location(1) uv: vec2<f32>, @location(2) color: vec4<f32>) -> VOut {
    var o: VOut;
    o.pos = pos;
    // GL convention for the shaders: t = 0 at the bottom
    o.tex_coord = vec4<f32>(uv.x, 1.0 - uv.y, 0.0, 1.0);
    // straight alpha, as Processing hands vertColor over
    o.color = select(vec4<f32>(0.0), vec4<f32>(color.rgb / color.a, color.a), color.a > 0.0);
    return o;
}
"#;

impl Painter {
    /// Compile a shader (once). On failure the error is kept on the shader
    /// and printed, and drawing with it does nothing.
    /// Compile a shader now (it compiles on first draw otherwise). False
    /// when it fails; the error is on `sh.error`.
    pub fn prepare_shader(&mut self, sh: &mut Shader) -> bool {
        self.ensure_shader(sh).is_some()
    }

    fn ensure_shader(&mut self, sh: &mut Shader) -> Option<usize> {
        if let Some(i) = sh.gpu {
            return Some(i);
        }
        if sh.error.is_some() {
            return None;
        }
        let t = match sh.translated() {
            Ok(t) => t,
            Err(e) => {
                eprintln!("[Shader] {}: {e}", sh.name);
                sh.error = Some(e.to_string());
                return None;
            }
        };
        let parsed = wgpu::naga::front::glsl::Frontend::default().parse(
            &wgpu::naga::front::glsl::Options::from(wgpu::naga::ShaderStage::Fragment),
            &t.source,
        );
        let module = match parsed {
            Ok(m) => m,
            Err(e) => {
                let msg = t.explain(&e.emit_to_string(&t.source));
                eprintln!("[Shader] {} doesn't compile:\n{msg}", sh.name);
                sh.error = Some(msg);
                return None;
            }
        };
        if let Err(e) = wgpu::naga::valid::Validator::new(
            wgpu::naga::valid::ValidationFlags::all(),
            wgpu::naga::valid::Capabilities::empty(),
        )
        .validate(&module)
        {
            let msg = t.explain(&e.emit_to_string(&t.source));
            eprintln!("[Shader] {} doesn't validate:\n{msg}", sh.name);
            sh.error = Some(msg);
            return None;
        }
        let vs_naga = match &t.vertex {
            None => None,
            Some(v) => {
                let parsed = wgpu::naga::front::glsl::Frontend::default().parse(
                    &wgpu::naga::front::glsl::Options::from(wgpu::naga::ShaderStage::Vertex),
                    &v.source,
                );
                let explain = |m: String| {
                    m.lines()
                        .map(|l| match l.find("glsl:") {
                            Some(p) => {
                                let rest = &l[p + 5..];
                                let n: String =
                                    rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                                match n.parse::<usize>() {
                                    Ok(k) => format!(
                                        "{}line {}{}",
                                        &l[..p],
                                        k.saturating_sub(v.header_lines),
                                        &rest[n.len()..]
                                    ),
                                    Err(_) => l.to_string(),
                                }
                            }
                            None => l.to_string(),
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                };
                let m = match parsed {
                    Ok(m) => m,
                    Err(e) => {
                        let msg = explain(e.emit_to_string(&v.source));
                        eprintln!("[Shader] {} (vertex) doesn't compile:\n{msg}", sh.name);
                        sh.error = Some(msg);
                        return None;
                    }
                };
                if let Err(e) = wgpu::naga::valid::Validator::new(
                    wgpu::naga::valid::ValidationFlags::all(),
                    wgpu::naga::valid::Capabilities::empty(),
                )
                .validate(&m)
                {
                    let msg = explain(e.emit_to_string(&v.source));
                    eprintln!("[Shader] {} (vertex) doesn't validate:\n{msg}", sh.name);
                    sh.error = Some(msg);
                    return None;
                }
                Some(m)
            }
        };
        let device = &self.gpu.device;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some(&sh.name),
            source: wgpu::ShaderSource::Naga(std::borrow::Cow::Owned(module)),
        });
        let vs = vs_naga.map(|m| {
            device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some(&sh.name),
                source: wgpu::ShaderSource::Naga(std::borrow::Cow::Owned(m)),
            })
        });
        if self.custom_vs.is_none() {
            self.custom_vs = Some(device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("sketch shader quad"),
                source: wgpu::ShaderSource::Wgsl(CUSTOM_VS.into()),
            }));
        }
        let mut entries = vec![wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        }];
        for i in 0..t.samplers.len() as u32 {
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 1 + 2 * i,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            });
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 2 + 2 * i,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            });
        }
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some(&sh.name),
            entries: &entries,
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some(&sh.name),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        self.shaders.push(ShaderGpu {
            translated: t,
            module,
            vs,
            layout,
            pipeline_layout,
            pipelines: HashMap::new(),
        });
        let i = self.shaders.len() - 1;
        sh.gpu = Some(i);
        Some(i)
    }

    fn ensure_custom_pipeline(&mut self, i: usize, blend: Blend) {
        let kinds = [
            (1, DepthKind::NoTarget),
            (self.msaa, DepthKind::Off),
            (self.msaa, DepthKind::On),
            (self.msaa, DepthKind::TestOnly),
        ];
        for (samples, kind) in kinds {
            if self.shaders[i]
                .pipelines
                .contains_key(&(blend, samples, kind))
            {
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
            let sg = &self.shaders[i];
            let mesh_attrs: Vec<wgpu::VertexAttribute> = match &sg.translated.vertex {
                Some(v) => {
                    let mut off = 0u64;
                    v.attributes
                        .iter()
                        .enumerate()
                        .map(|(loc, (_, comps))| {
                            let a = wgpu::VertexAttribute {
                                format: match comps {
                                    1 => wgpu::VertexFormat::Float32,
                                    2 => wgpu::VertexFormat::Float32x2,
                                    3 => wgpu::VertexFormat::Float32x3,
                                    _ => wgpu::VertexFormat::Float32x4,
                                },
                                offset: off,
                                shader_location: loc as u32,
                            };
                            off += 4 * *comps as u64;
                            a
                        })
                        .collect()
                }
                None => Vec::new(),
            };
            let mesh_stride: u64 = mesh_attrs.iter().map(|a| a.format.size()).sum();
            let quad_attrs =
                wgpu::vertex_attr_array![0 => Float32x4, 1 => Float32x2, 2 => Float32x4];
            let (vs_module, vs_entry, buffer) = match &sg.vs {
                Some(m) => (
                    m,
                    "main",
                    wgpu::VertexBufferLayout {
                        array_stride: mesh_stride,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &mesh_attrs,
                    },
                ),
                None => (
                    self.custom_vs.as_ref().unwrap(),
                    "vs",
                    wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<Vertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &quad_attrs,
                    },
                ),
            };
            let pipe = self
                .gpu
                .device
                .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("sketch shader"),
                    layout: Some(&sg.pipeline_layout),
                    vertex: wgpu::VertexState {
                        module: vs_module,
                        entry_point: Some(vs_entry),
                        compilation_options: Default::default(),
                        buffers: &[Some(buffer)],
                    },
                    primitive: wgpu::PrimitiveState::default(),
                    depth_stencil,
                    multisample: wgpu::MultisampleState {
                        count: samples,
                        ..Default::default()
                    },
                    fragment: Some(wgpu::FragmentState {
                        module: &sg.module,
                        entry_point: Some("main"),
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
            self.shaders[i]
                .pipelines
                .insert((blend, samples, kind), pipe);
        }
    }

    /// The uniform buffer and textures for one draw with shader `i`.
    fn custom_bind(&mut self, i: usize, sh: &Shader, mesh: Option<(wgpu::Buffer, u32)>) -> u32 {
        let blend = self.style.blend;
        self.ensure_custom_pipeline(i, blend);
        let t = self.shaders[i].translated.clone();
        let target_h = self.pixel_size().1;
        let mut values = sh.values.clone();
        for name in &t.samplers {
            let bottom_up = sh.textures.get(name).map(|r| r.1).unwrap_or(true);
            values.set(
                &format!("_vm_fy_{name}"),
                &[if bottom_up { 1.0 } else { 0.0 }],
            );
        }
        let bytes = pack(&t, &values, target_h);
        use wgpu::util::DeviceExt;
        let buf = self
            .gpu
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("sketch shader uniforms"),
                contents: &bytes,
                usage: wgpu::BufferUsages::UNIFORM,
            });
        let views: Vec<wgpu::TextureView> = t
            .samplers
            .iter()
            .map(|name| {
                let id = sh.textures.get(name).map(|r| r.0).unwrap_or(WHITE);
                self.texes[id.0].texture.create_view(&Default::default())
            })
            .collect();
        let mut entries = vec![wgpu::BindGroupEntry {
            binding: 0,
            resource: buf.as_entire_binding(),
        }];
        for (k, v) in views.iter().enumerate() {
            entries.push(wgpu::BindGroupEntry {
                binding: 1 + 2 * k as u32,
                resource: wgpu::BindingResource::TextureView(v),
            });
            entries.push(wgpu::BindGroupEntry {
                binding: 2 + 2 * k as u32,
                resource: wgpu::BindingResource::Sampler(&self.sampler),
            });
        }
        let bind = self
            .gpu
            .device
            .create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.shaders[i].layout,
                entries: &entries,
            });
        self.custom_draws.push(CustomDraw {
            shader: i,
            bind,
            mesh,
        });
        (self.custom_draws.len() - 1) as u32
    }

    /// The current target's size in physical pixels: what gl_FragCoord
    /// counts in (ShaderCanvas sets u_resolution to this).
    pub fn pixel_size(&self) -> (f32, f32) {
        (
            (self.target_size.0 * self.pixel_scale).round(),
            (self.target_size.1 * self.pixel_scale).round(),
        )
    }

    /// A layer's texture, for a shader's sampler2D (None until it was drawn into).
    #[allow(dead_code)] // for the scenes still to port
    pub fn layer_ref(&self, layer: &Layer) -> Option<TexRef> {
        layer.tex.map(|t| TexRef(t, true))
    }

    /// An image's texture (uploaded if it changed), for a sampler2D.
    #[allow(dead_code)] // for the scenes still to port
    pub fn image_ref(&mut self, img: &mut Image) -> TexRef {
        TexRef(self.image_tex(img), false)
    }

    /// shader(sh); rect(x, y, w, h); resetShader(): the shader paints the
    /// rectangle, blended like any other drawing.
    pub fn shader_rect(&mut self, sh: &mut Shader, x: f32, y: f32, w: f32, h: f32) {
        let Some(i) = self.ensure_shader(sh) else {
            return;
        };
        let blend = self.style.blend;
        let ci = self.custom_bind(i, sh, None);

        let c = self.style.fill.unwrap_or(Rgba::gray(255.0)).premul();
        let m = self.mvp;
        let corners = [
            (x, y, 0.0, 0.0),
            (x + w, y, 1.0, 0.0),
            (x + w, y + h, 1.0, 1.0),
            (x, y + h, 0.0, 1.0),
        ];
        let v: Vec<Vertex> = corners
            .iter()
            .map(|&(px, py, u, vv)| Vertex {
                pos: m.apply(px, py),
                uv: [u, vv],
                color: c,
            })
            .collect();
        let start = self.verts.len() as u32;
        self.verts
            .extend_from_slice(&[v[0], v[1], v[2], v[0], v[2], v[3]]);
        let end = self.verts.len() as u32;
        let depth = if self.depth_test {
            DepthKind::On
        } else {
            DepthKind::Off
        };
        self.passes.last_mut().unwrap().batches.push(Batch {
            tex: WHITE,
            blend,
            depth,
            start,
            end,
            custom: Some(ci),
        });
    }
}

impl Painter {
    /// shader(sh); image(layer, x, y, w, h): a texture shader over a picture.
    /// Its sampler2D "texture" reads the layer, texOffset is one texel.
    pub fn shader_layer(&mut self, sh: &mut Shader, layer: &Layer, x: f32, y: f32, w: f32, h: f32) {
        let Some(id) = layer.tex else { return };
        sh.set_texture("texture", TexRef(id, true));
        sh.set(
            "texOffset",
            &[1.0 / layer.width as f32, 1.0 / layer.height as f32],
        );
        self.shader_rect(sh, x, y, w, h);
    }

    /// filter(sh): run the picture drawn so far (scene or layer) through a
    /// texture shader. The picture is copied on the GPU, and the shader
    /// paints the whole target from the copy.
    pub fn filter(&mut self, sh: &mut Shader) {
        let target = self.passes.last().unwrap().target;
        let src = match target {
            Target::Scene => self.scene.as_ref().unwrap().0,
            Target::Layer(id) | Target::Output(id) => id,
        };
        let (tw, th) = (self.texes[src.0].width, self.texes[src.0].height);
        let tmp = match self.filter_tmp.get(&(tw, th)) {
            Some(&t) => t,
            None => {
                let t = self.create_tex(tw, th, true);
                self.filter_tmp.insert((tw, th), t);
                t
            }
        };
        self.passes.push(Pass {
            target,
            clear: None,
            batches: Vec::new(),
            copy: Some((src, tmp)),
        });
        self.passes.push(Pass {
            target,
            clear: None,
            batches: Vec::new(),
            copy: None,
        });
        sh.set_texture("texture", TexRef(tmp, true));
        sh.set("texOffset", &[1.0 / tw as f32, 1.0 / th as f32]);
        // the whole target, in pixels, whatever the matrix and mode
        let saved = (
            self.t,
            self.proj,
            self.mvp,
            self.depth_test,
            self.style.clone(),
        );
        self.proj = M4::ortho_pixels(self.target_size.0, self.target_size.1);
        self.t = M4::IDENTITY;
        self.mvp = self.proj;
        self.depth_test = false;
        self.style.blend = Blend::Replace;
        self.style.fill = Some(Rgba::gray(255.0));
        let (w, h) = self.target_size;
        self.shader_rect(sh, 0.0, 0.0, w, h);
        self.t = saved.0;
        self.proj = saved.1;
        self.mvp = saved.2;
        self.depth_test = saved.3;
        self.style = saved.4;
    }
}

impl Painter {
    /// shader(sh); shape(mesh): a vertex shader of the sketch's own over a
    /// triangle list. It gets Processing's matrices (transform /
    /// transformMatrix, modelview, projection, normalMatrix) for the
    /// current camera and model transform, and is depth tested when the
    /// depth test is on.
    pub fn shader_mesh(&mut self, sh: &mut Shader, mesh: &mut Mesh) {
        let Some(i) = self.ensure_shader(sh) else {
            return;
        };
        let Some(v) = &self.shaders[i].translated.vertex else {
            eprintln!(
                "[Shader] {} has no vertex shader to draw a mesh with",
                sh.name
            );
            return;
        };
        if v.attributes != mesh.attrs {
            if sh.error.is_none() {
                let msg = format!(
                    "the mesh has attributes {:?}, the vertex shader reads {:?}",
                    mesh.attrs, v.attributes
                );
                eprintln!("[Shader] {}: {msg}", sh.name);
                sh.error = Some(msg);
            }
            return;
        }
        let count = mesh.vertex_count();
        if count == 0 {
            return;
        }
        if mesh.dirty || mesh.buf.is_none() {
            use wgpu::util::DeviceExt;
            mesh.buf = Some(self.gpu.device.create_buffer_init(
                &wgpu::util::BufferInitDescriptor {
                    label: Some("mesh"),
                    contents: bytemuck::cast_slice(&mesh.data),
                    usage: wgpu::BufferUsages::VERTEX,
                },
            ));
            mesh.dirty = false;
        }
        // GLSL wants matrices column by column; M4 is row by row
        let cols = |m: &M4| -> Vec<f32> {
            let mut out = Vec::with_capacity(16);
            for c in 0..4 {
                for r in 0..4 {
                    out.push(m.0[r * 4 + c]);
                }
            }
            out
        };
        let (mvp, mv, proj) = (cols(&self.mvp), cols(&self.t), cols(&self.proj));
        for name in ["transform", "transformMatrix"] {
            sh.set(name, &mvp);
        }
        for name in ["modelview", "modelviewMatrix"] {
            sh.set(name, &mv);
        }
        for name in ["projection", "projectionMatrix"] {
            sh.set(name, &proj);
        }
        // normalMatrix: the inverse transpose of the modelview's 3x3
        let m = &self.t.0;
        let a = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
        let det = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6])
            + a[2] * (a[3] * a[7] - a[4] * a[6]);
        if det.abs() > 1e-20 {
            let d = 1.0 / det;
            // inverse (row major), transposed, then written column by column:
            // the inverse's rows become columns of the transpose, so the
            // column-major transpose is the inverse in row-major order.
            let inv = [
                (a[4] * a[8] - a[5] * a[7]) * d,
                (a[2] * a[7] - a[1] * a[8]) * d,
                (a[1] * a[5] - a[2] * a[4]) * d,
                (a[5] * a[6] - a[3] * a[8]) * d,
                (a[0] * a[8] - a[2] * a[6]) * d,
                (a[2] * a[3] - a[0] * a[5]) * d,
                (a[3] * a[7] - a[4] * a[6]) * d,
                (a[1] * a[6] - a[0] * a[7]) * d,
                (a[0] * a[4] - a[1] * a[3]) * d,
            ];
            sh.set("normalMatrix", &inv);
        }
        let buf = mesh.buf.clone().unwrap();
        let blend = self.style.blend;
        let ci = self.custom_bind(i, sh, Some((buf, count)));
        if self.verts.is_empty() {
            // the frame needs a vertex buffer of its own to bind at all
            self.verts.push(Vertex {
                pos: [0.0; 4],
                uv: [0.0; 2],
                color: [0.0; 4],
            });
        }
        let depth = if !self.depth_test {
            DepthKind::Off
        } else if self.depth_write {
            DepthKind::On
        } else {
            DepthKind::TestOnly
        };
        self.passes.last_mut().unwrap().batches.push(Batch {
            tex: WHITE,
            blend,
            depth,
            start: 0,
            end: count,
            custom: Some(ci),
        });
    }
}
