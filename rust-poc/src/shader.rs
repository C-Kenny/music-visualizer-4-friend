//! Processing's PShader on wgpu: loads the sketch's GLSL fragment shaders
//! (data/shaders/*.glsl, written for desktop OpenGL 2 style GLSL) and turns
//! them into Vulkan-style GLSL 450 that wgpu compiles:
//!
//! - `uniform float x;` and friends go into one std140 block; values are set
//!   by name, as with shader.set(), and laid out on the CPU.
//! - `uniform sampler2D t;` becomes a texture + sampler pair, and
//!   texture2D(t, uv) a lookup that samples the painter's textures.
//! - `varying` inputs come from our quad: vertTexCoord and vertColor.
//! - gl_FragColor is the output; it is premultiplied on the way out, as the
//!   painter blends premultiplied colours.
//! - y: the GL shaders expect y up (gl_FragCoord from the bottom left,
//!   texture t = 0 at the bottom), wgpu has y down. The translation flips
//!   gl_FragCoord.y and texture lookups, so the shaders run unchanged.

use anyhow::{Result, anyhow, bail};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum UType {
    Float,
    Int,
    Bool,
    Vec2,
    Vec3,
    Vec4,
    IVec2,
    IVec3,
    IVec4,
    Mat3,
    Mat4,
}

impl UType {
    fn parse(s: &str) -> Option<UType> {
        Some(match s {
            "float" => UType::Float,
            "int" => UType::Int,
            "bool" => UType::Bool,
            "vec2" => UType::Vec2,
            "vec3" => UType::Vec3,
            "vec4" => UType::Vec4,
            "ivec2" => UType::IVec2,
            "ivec3" => UType::IVec3,
            "ivec4" => UType::IVec4,
            "mat3" => UType::Mat3,
            "mat4" => UType::Mat4,
            _ => return None,
        })
    }
    /// (size, alignment) in bytes, std140, for one element
    fn size_align(self) -> (usize, usize) {
        match self {
            UType::Float | UType::Int | UType::Bool => (4, 4),
            UType::Vec2 | UType::IVec2 => (8, 8),
            UType::Vec3 | UType::IVec3 => (12, 16),
            UType::Vec4 | UType::IVec4 => (16, 16),
            UType::Mat3 => (48, 16),
            UType::Mat4 => (64, 16),
        }
    }
    fn is_int(self) -> bool {
        matches!(
            self,
            UType::Int | UType::Bool | UType::IVec2 | UType::IVec3 | UType::IVec4
        )
    }
    fn components(self) -> usize {
        match self {
            UType::Float | UType::Int | UType::Bool => 1,
            UType::Vec2 | UType::IVec2 => 2,
            UType::Vec3 | UType::IVec3 => 3,
            UType::Vec4 | UType::IVec4 => 4,
            UType::Mat3 => 9,
            UType::Mat4 => 16,
        }
    }
    /// the type inside the std140 block (bools are ints there)
    fn block_name(self) -> &'static str {
        match self {
            UType::Float => "float",
            UType::Int | UType::Bool => "int",
            UType::Vec2 => "vec2",
            UType::Vec3 => "vec3",
            UType::Vec4 => "vec4",
            UType::IVec2 => "ivec2",
            UType::IVec3 => "ivec3",
            UType::IVec4 => "ivec4",
            UType::Mat3 => "mat3",
            UType::Mat4 => "mat4",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Uniform {
    pub name: String,
    pub ty: UType,
    /// 0 = not an array
    pub count: usize,
    pub offset: usize,
    /// `uniform float x = 0.85;` (a GLSL 1.20 default)
    pub default: Vec<f32>,
}

/// A shader translated to GLSL 450, with its uniform layout.
#[derive(Debug)]
pub struct Translated {
    pub source: String,
    pub uniforms: Vec<Uniform>,
    pub block_size: usize,
    /// sampler names, in binding order (texture at 1 + 2i, sampler at 2 + 2i)
    pub samplers: Vec<String>,
    /// lines added before the shader's own first line
    pub header_lines: usize,
    /// the shader's own vertex stage, when it has one
    pub vertex: Option<VertexStage>,
}

/// A vertex shader translated to GLSL 450.
#[derive(Debug)]
pub struct VertexStage {
    pub source: String,
    /// attribute names and component counts, in location order
    pub attributes: Vec<(String, usize)>,
    pub header_lines: usize,
}

impl Translated {
    /// A compiler message in the shader's own terms: its line numbers and
    /// names (gl_FragColor, main) rather than the translation's.
    pub fn explain(&self, msg: &str) -> String {
        let msg = msg
            .replace("_vm_frag", "gl_FragColor")
            .replace("_vm_main", "main")
            .replace("_vm_fc", "gl_FragCoord");
        let mut out = String::new();
        for line in msg.lines() {
            let mut l = line.to_string();
            if let Some(p) = l.find("glsl:") {
                let rest = &l[p + 5..];
                let n: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                if let Ok(v) = n.parse::<usize>() {
                    let fixed = v.saturating_sub(self.header_lines);
                    l = format!("{}line {}{}", &l[..p], fixed, &rest[n.len()..]);
                }
            } else {
                // the "11 │ code" gutter
                let t = l.trim_start();
                let n: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
                if !n.is_empty() && t[n.len()..].trim_start().starts_with('\u{2502}') {
                    if let Ok(v) = n.parse::<usize>() {
                        let fixed = v.saturating_sub(self.header_lines).to_string();
                        l = l.replacen(&n, &format!("{fixed:>w$}", w = n.len()), 1);
                    }
                }
            }
            out.push_str(&l);
            out.push('\n');
        }
        out.trim_end().to_string()
    }
}

/// The block's name for the target height, used to flip y.
pub const FLIP_UNIFORM: &str = "_vm_target_h";

fn is_ident(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Replace whole-word `from` (not part of a longer name) with `to`.
fn replace_word(src: &str, from: &str, to: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let b = src.as_bytes();
    let mut i = 0;
    while i < src.len() {
        if src[i..].starts_with(from) {
            let before = i == 0 || !is_ident(b[i - 1] as char);
            let j = i + from.len();
            let after = j >= src.len() || !is_ident(b[j] as char);
            if before && after {
                out.push_str(to);
                i = j;
                continue;
            }
        }
        let ch = src[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Strip // and /* */ comments (keeps newlines, so error lines still match).
fn strip_comments(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '/' && chars.peek() == Some(&'/') {
            for c2 in chars.by_ref() {
                if c2 == '\n' {
                    out.push('\n');
                    break;
                }
            }
        } else if c == '/' && chars.peek() == Some(&'*') {
            chars.next();
            let mut prev = ' ';
            for c2 in chars.by_ref() {
                if c2 == '\n' {
                    out.push('\n');
                }
                if prev == '*' && c2 == '/' {
                    break;
                }
                prev = c2;
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Rewrite every `name(args)` call: `f` gets the argument list's text.
fn rewrite_calls(src: &str, name: &str, f: &dyn Fn(&[String]) -> String) -> Result<String> {
    let mut out = String::new();
    let mut rest = src;
    loop {
        let Some(pos) = find_word_call(rest, name) else {
            out.push_str(rest);
            return Ok(out);
        };
        out.push_str(&rest[..pos]);
        let open = pos + rest[pos..].find('(').unwrap();
        let mut depth = 0;
        let mut args = Vec::new();
        let mut cur = String::new();
        let mut end = None;
        for (k, ch) in rest[open..].char_indices() {
            match ch {
                '(' => {
                    depth += 1;
                    if depth > 1 {
                        cur.push(ch);
                    }
                }
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        args.push(cur.trim().to_string());
                        end = Some(open + k + 1);
                        break;
                    }
                    cur.push(ch);
                }
                ',' if depth == 1 => {
                    args.push(cur.trim().to_string());
                    cur.clear();
                }
                _ => cur.push(ch),
            }
        }
        let end = end.ok_or_else(|| anyhow!("unclosed {name}("))?;
        // nested calls inside the arguments
        let args: Vec<String> = args
            .iter()
            .map(|a| rewrite_calls(a, name, f))
            .collect::<Result<_>>()?;
        out.push_str(&f(&args));
        rest = &rest[end..];
    }
}

fn find_word_call(s: &str, name: &str) -> Option<usize> {
    let b = s.as_bytes();
    let mut from = 0;
    while let Some(p) = s[from..].find(name) {
        let i = from + p;
        let before = i == 0 || !is_ident(b[i - 1] as char);
        let mut j = i + name.len();
        while j < s.len() && (b[j] == b' ' || b[j] == b'\t') {
            j += 1;
        }
        if before
            && j < s.len()
            && b[j] == b'('
            && (i + name.len() == j || !is_ident(b[i + name.len()] as char))
        {
            return Some(i);
        }
        from = i + name.len();
    }
    None
}

/// Translate one Processing fragment shader.
/// What one stage declares: its uniforms, samplers, varyings and (vertex
/// shaders) attributes, and its body with those lines blanked out.
struct Scan {
    uniforms: Vec<Uniform>,
    samplers: Vec<String>,
    varyings: Vec<(String, String)>,
    attributes: Vec<(String, String)>,
    body: String,
}

/// "vec3 a, b" -> [("vec3","a"), ("vec3","b")]
fn typed_names(rest: &str) -> Vec<(String, String)> {
    let rest = rest.trim_end_matches(';').trim();
    let mut parts = rest
        .split_whitespace()
        .filter(|w| !matches!(*w, "lowp" | "mediump" | "highp"));
    let ty = parts.next().unwrap_or("").to_string();
    let names: String = parts.collect::<Vec<_>>().join(" ");
    names
        .split(',')
        .map(|n| n.trim())
        .filter(|n| !n.is_empty())
        .map(|n| (ty.clone(), n.to_string()))
        .collect()
}

/// "10", "PARTS" or "MOST_BONES * 3": products and sums of plain numbers
/// and #define constants.
fn array_size(expr: &str, defines: &HashMap<String, String>) -> Option<usize> {
    let term = |t: &str| -> Option<usize> {
        let t = t.trim();
        t.parse()
            .ok()
            .or_else(|| defines.get(t).and_then(|v| v.trim().parse().ok()))
    };
    let mut total = 0;
    for sum in expr.split('+') {
        let mut product = 1;
        for f in sum.split('*') {
            product *= term(f)?;
        }
        total += product;
    }
    Some(total)
}

fn scan(src: &str) -> Result<Scan> {
    let src = strip_comments(src);
    // one declaration per line: "uniform float a; uniform float b;"
    let src: String = src
        .lines()
        .flat_map(|l| {
            let t = l.trim_start();
            if (t.starts_with("uniform ")
                || t.starts_with("varying ")
                || t.starts_with("attribute "))
                && t.matches(';').count() > 1
            {
                t.split_inclusive(';')
                    .map(|p| p.trim().to_string())
                    .collect::<Vec<_>>()
            } else {
                vec![l.to_string()]
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    let mut uniforms: Vec<Uniform> = Vec::new();
    let mut samplers: Vec<String> = Vec::new();
    let mut varyings: Vec<(String, String)> = Vec::new();
    let mut attributes: Vec<(String, String)> = Vec::new();
    let mut body = String::new();
    let mut skip_es = false;
    // "#define PARTS 10": array sizes may name such a constant
    let mut defines: HashMap<String, String> = HashMap::new();
    for line in src.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("#define ") {
            let mut w = rest.split_whitespace();
            if let (Some(n), Some(v)) = (w.next(), w.next()) {
                defines.insert(n.to_string(), v.to_string());
            }
        }
        // #ifdef GL_ES ... #endif only holds precision lines
        if t.starts_with("#ifdef GL_ES") {
            skip_es = true;
            body.push('\n');
            continue;
        }
        if skip_es {
            if t.starts_with("#endif") {
                skip_es = false;
            }
            body.push('\n');
            continue;
        }
        if t.starts_with("precision ")
            || t.starts_with("#version")
            || t.starts_with("#extension")
            || t.starts_with("#define PROCESSING_")
        {
            body.push('\n');
            continue;
        }
        if let Some(rest) = t.strip_prefix("uniform ") {
            // uniform TYPE a, b[3];   (possibly with "lowp" etc.)
            let rest = rest.trim_end_matches(';').trim();
            let mut parts = rest
                .split_whitespace()
                .filter(|w| !matches!(*w, "lowp" | "mediump" | "highp"));
            let ty = parts.next().unwrap_or("");
            let names: String = parts.collect::<Vec<_>>().join(" ");
            for decl in names.split(',') {
                let (decl, default) = match decl.split_once('=') {
                    Some((d, v)) => {
                        let v = v
                            .trim()
                            .trim_start_matches(ty)
                            .trim_matches(|c| c == '(' || c == ')');
                        let vals: Vec<f32> =
                            v.split(',').filter_map(|x| x.trim().parse().ok()).collect();
                        (d.trim(), vals)
                    }
                    None => (decl.trim(), Vec::new()),
                };
                if decl.is_empty() {
                    continue;
                }
                if ty == "sampler2D" {
                    samplers.push(decl.to_string());
                    continue;
                }
                let uty =
                    UType::parse(ty).ok_or_else(|| anyhow!("unsupported uniform type {ty}"))?;
                let (name, count) = match decl.find('[') {
                    Some(b) => {
                        let n: usize = array_size(decl[b + 1..decl.len() - 1].trim(), &defines)
                            .ok_or_else(|| anyhow!("array size of {decl} isn't a number"))?;
                        (decl[..b].trim().to_string(), n)
                    }
                    None => (decl.to_string(), 0),
                };
                uniforms.push(Uniform {
                    name,
                    ty: uty,
                    count,
                    offset: 0,
                    default,
                });
            }
            body.push('\n');
            continue;
        }
        if let Some(rest) = t.strip_prefix("varying ") {
            varyings.extend(typed_names(rest));
            body.push('\n');
            continue;
        }
        if let Some(rest) = t.strip_prefix("attribute ") {
            attributes.extend(typed_names(rest));
            body.push('\n');
            continue;
        }
        body.push_str(line);
        body.push('\n');
    }
    Ok(Scan {
        uniforms,
        samplers,
        varyings,
        attributes,
        body,
    })
}

/// A fragment shader alone: drawn on the painter's own quads, with the
/// varyings Processing's texture shaders get (vertTexCoord, vertColor).
#[cfg_attr(not(test), allow(dead_code))]
pub fn translate(src: &str) -> Result<Translated> {
    translate_stages(src, None)
}

/// A fragment shader, and optionally the vertex shader that feeds it
/// (loadShader(frag, vert)). Both stages share one uniform block.
pub fn translate_stages(frag: &str, vert: Option<&str>) -> Result<Translated> {
    let f = scan(frag)?;
    let v = match vert {
        Some(src) => Some(scan(src)?),
        None => None,
    };
    let mut uniforms: Vec<Uniform> = Vec::new();
    let mut samplers: Vec<String> = Vec::new();
    for u in v
        .iter()
        .flat_map(|v| v.uniforms.iter())
        .chain(f.uniforms.iter())
    {
        match uniforms.iter().find(|x| x.name == u.name) {
            Some(x) if x.ty != u.ty || x.count != u.count => {
                bail!("uniform {} has two types", u.name)
            }
            Some(_) => {}
            None => uniforms.push(u.clone()),
        }
    }
    for sm in v
        .iter()
        .flat_map(|v| v.samplers.iter())
        .chain(f.samplers.iter())
    {
        if !samplers.contains(sm) {
            samplers.push(sm.clone());
        }
    }
    let varyings = f.varyings;
    let mut body = f.body;
    // per sampler: 1 when its picture's rows run bottom up (see TexRef)
    for sm in &samplers {
        uniforms.push(Uniform {
            name: format!("_vm_fy_{sm}"),
            ty: UType::Float,
            count: 0,
            offset: 0,
            default: vec![1.0],
        });
    }
    uniforms.push(Uniform {
        name: FLIP_UNIFORM.into(),
        ty: UType::Float,
        count: 0,
        offset: 0,
        default: Vec::new(),
    });
    // std140 layout
    let mut off = 0usize;
    for u in uniforms.iter_mut() {
        let (size, align) = u.ty.size_align();
        if u.count > 0 {
            let stride = size.div_ceil(16) * 16;
            off = off.div_ceil(16) * 16;
            u.offset = off;
            off += stride * u.count;
        } else {
            off = off.div_ceil(align) * align;
            u.offset = off;
            off += size;
        }
    }
    let block_size = off.div_ceil(16).max(1) * 16;

    // texture lookups: texture2D(s, uv) -> sampled with t flipped
    let sampler_names = samplers.clone();
    let tex_call = |args: &[String]| -> String {
        let s = args.first().cloned().unwrap_or_default();
        let uv = args.get(1).cloned().unwrap_or_else(|| "vec2(0.0)".into());
        if sampler_names.contains(&s) {
            format!(
                "_vm_unpremul(texture(sampler2D(_vm_t_{s}, _vm_s_{s}), _vm_flip({uv}, _vm_fy_{s})))"
            )
        } else {
            format!("texture({})", args.join(", "))
        }
    };
    body = rewrite_calls(&body, "texture2D", &tex_call)?;
    body = rewrite_calls(&body, "texture", &tex_call)?;
    body = replace_word(&body, "gl_FragColor", "_vm_frag");
    body = replace_word(&body, "gl_FragCoord", "_vm_fc");
    if find_word_call(&body, "main").is_none() {
        bail!("no main()");
    }
    body = replace_word(&body, "main", "_vm_main");

    let mut block = String::from("layout(set = 0, binding = 0, std140) uniform _VmUniforms {\n");
    for u in &uniforms {
        if u.count > 0 {
            block.push_str(&format!(
                "    {} {}[{}];\n",
                u.ty.block_name(),
                u.name,
                u.count
            ));
        } else {
            block.push_str(&format!("    {} {};\n", u.ty.block_name(), u.name));
        }
    }
    block.push_str("};\n");
    for (i, s) in samplers.iter().enumerate() {
        block.push_str(&format!(
            "layout(set = 0, binding = {}) uniform texture2D _vm_t_{s};\nlayout(set = 0, binding = {}) uniform sampler _vm_s_{s};\n",
            1 + 2 * i,
            2 + 2 * i
        ));
    }
    let mut out = String::from("#version 450\n");
    out.push_str(&block);
    for (ty, name) in &varyings {
        let loc = match &v {
            Some(v) => v
                .varyings
                .iter()
                .position(|(_, n)| n == name)
                .ok_or_else(|| anyhow!("varying {name} isn't written by the vertex shader"))?,
            None => match name.as_str() {
                "vertTexCoord" => 0,
                "vertColor" => 1,
                other => bail!("unknown varying {other}"),
            },
        };
        out.push_str(&format!("layout(location = {loc}) in {ty} {name};\n"));
    }
    out.push_str("layout(location = 0) out vec4 _vm_out;\n");
    out.push_str("vec4 _vm_frag = vec4(0.0);\nvec4 _vm_fc;\n");
    out.push_str(
        "vec2 _vm_flip(vec2 uv, float f) { return vec2(uv.x, mix(uv.y, 1.0 - uv.y, f)); }\nvec4 _vm_unpremul(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }\n",
    );
    let header_lines = out.lines().count();
    out.push_str(&body);
    out.push_str(&format!(
        "\nvoid main() {{\n    _vm_fc = vec4(gl_FragCoord.x, {FLIP_UNIFORM} - gl_FragCoord.y, gl_FragCoord.z, gl_FragCoord.w);\n    _vm_main();\n    vec4 c = clamp(_vm_frag, 0.0, 1.0);\n    _vm_out = vec4(c.rgb * c.a, c.a);\n}}\n"
    ));
    let vertex = match v {
        None => None,
        Some(v) => {
            let mut vs = String::from("#version 450\n");
            vs.push_str(&block);
            let mut attributes = Vec::new();
            for (i, (ty, name)) in v.attributes.iter().enumerate() {
                let comps = match ty.as_str() {
                    "float" => 1,
                    "vec2" => 2,
                    "vec3" => 3,
                    "vec4" => 4,
                    other => bail!("unsupported attribute type {other}"),
                };
                vs.push_str(&format!("layout(location = {i}) in {ty} {name};\n"));
                attributes.push((name.clone(), comps));
            }
            for (i, (ty, name)) in v.varyings.iter().enumerate() {
                vs.push_str(&format!("layout(location = {i}) out {ty} {name};\n"));
            }
            let header_lines = vs.lines().count();
            vs.push_str(&v.body);
            Some(VertexStage {
                source: vs,
                attributes,
                header_lines,
            })
        }
    };
    Ok(Translated {
        source: out,
        uniforms,
        block_size,
        samplers,
        header_lines,
        vertex,
    })
}

/// A sketch shader (PShader): its source, the values set on it by name
/// and the textures its sampler2Ds read. Compiled on first draw.
pub struct Shader {
    pub name: String,
    source: String,
    vertex_source: Option<String>,
    translated: Option<std::sync::Arc<Translated>>,
    pub values: Values,
    pub(crate) textures: HashMap<String, crate::gfx::TexRef>,
    pub(crate) gpu: Option<usize>,
    pub error: Option<String>,
}

impl Shader {
    pub fn new(name: &str, source: &str) -> Self {
        Shader {
            name: name.to_string(),
            source: source.to_string(),
            vertex_source: None,
            translated: None,
            values: Values::default(),
            textures: HashMap::new(),
            gpu: None,
            error: None,
        }
    }
    /// loadShader(frag, vert): a shader with its own vertex stage, drawn
    /// on a Mesh with `Painter::shader_mesh`.
    pub fn with_vertex(name: &str, frag: &str, vert: &str) -> Self {
        let mut s = Shader::new(name, frag);
        s.vertex_source = Some(vert.to_string());
        s
    }
    pub(crate) fn translated(&mut self) -> Result<std::sync::Arc<Translated>> {
        if let Some(t) = &self.translated {
            return Ok(t.clone());
        }
        let t = std::sync::Arc::new(translate_stages(
            &self.source,
            self.vertex_source.as_deref(),
        )?);
        self.translated = Some(t.clone());
        Ok(t)
    }
    /// shader.set(name, ...)
    pub fn set(&mut self, name: &str, v: &[f32]) {
        self.values.set(name, v);
    }
    pub fn set1(&mut self, name: &str, v: f32) {
        self.values.set(name, &[v]);
    }
    /// shader.set(name, PImage / PGraphics)
    pub fn set_texture(&mut self, name: &str, t: crate::gfx::TexRef) {
        self.textures.insert(name.to_string(), t);
    }
}

/// Values set on a shader by name (shader.set()).
#[derive(Default, Clone)]
pub struct Values {
    pub map: HashMap<String, Vec<f32>>,
}

impl Values {
    pub fn set(&mut self, name: &str, v: &[f32]) {
        match self.map.get_mut(name) {
            Some(e) => {
                e.clear();
                e.extend_from_slice(v);
            }
            None => {
                self.map.insert(name.to_string(), v.to_vec());
            }
        }
    }
}

/// The std140 bytes for the given values (unset uniforms stay 0).
pub fn pack(t: &Translated, values: &Values, target_h: f32) -> Vec<u8> {
    let mut buf = vec![0u8; t.block_size];
    let mut put = |off: usize, is_int: bool, v: f32| {
        let bytes = if is_int {
            (v as i32).to_le_bytes()
        } else {
            v.to_le_bytes()
        };
        buf[off..off + 4].copy_from_slice(&bytes);
    };
    for u in &t.uniforms {
        if u.name == FLIP_UNIFORM {
            put(u.offset, false, target_h);
            continue;
        }
        let vals = match values.map.get(&u.name) {
            Some(v) => v,
            None if !u.default.is_empty() => &u.default,
            None => continue,
        };
        let comps = u.ty.components();
        let elems = u.count.max(1);
        let (size, _) = u.ty.size_align();
        let stride = if u.count > 0 {
            size.div_ceil(16) * 16
        } else {
            size
        };
        for e in 0..elems {
            let base = u.offset + e * stride;
            for c in 0..comps {
                let Some(&v) = vals.get(e * comps + c) else {
                    break;
                };
                // matrices: columns of vec4 (mat3 columns are padded)
                let off = match u.ty {
                    UType::Mat3 => base + (c / 3) * 16 + (c % 3) * 4,
                    _ => base + c * 4,
                };
                put(off, u.ty.is_int(), v);
            }
        }
    }
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_the_tunnel_shader() {
        let src = include_str!("../../Music_Visualizer_CK/data/shaders/tunnel.glsl");
        let t = translate(src).unwrap();
        assert!(t.uniforms.iter().any(|u| u.name == "u_travel"));
        let module = naga::front::glsl::Frontend::default().parse(
            &naga::front::glsl::Options::from(naga::ShaderStage::Fragment),
            &t.source,
        );
        assert!(module.is_ok(), "{:?}\n{}", module.err(), t.source);
    }

    /// Every fragment shader the sketch ships, through translation, the GLSL
    /// parser and naga's validator. Prints which ones fail.
    #[test]
    fn sketch_shaders_compile() {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../Music_Visualizer_CK/data");
        let mut files = Vec::new();
        for dir in [root.to_string(), format!("{root}/shaders")] {
            for e in std::fs::read_dir(&dir).unwrap().flatten() {
                let p = e.path();
                let name = p.file_name().unwrap().to_string_lossy().to_string();
                let frag =
                    name.ends_with(".glsl") && !name.contains("vert") || name.ends_with(".frag");
                if frag {
                    files.push(p);
                }
            }
        }
        files.sort();
        let mut failed = Vec::new();
        for p in &files {
            let src = std::fs::read_to_string(p).unwrap();
            let r = translate(&src).and_then(|t| {
                let m = naga::front::glsl::Frontend::default()
                    .parse(
                        &naga::front::glsl::Options::from(naga::ShaderStage::Fragment),
                        &t.source,
                    )
                    .map_err(|e| anyhow!("{}", e.emit_to_string(&t.source)))?;
                naga::valid::Validator::new(Default::default(), naga::valid::Capabilities::all())
                    .validate(&m)
                    .map_err(|e| anyhow!("{}", e.emit_to_string(&t.source)))?;
                Ok(())
            });
            if let Err(e) = r {
                failed.push(format!("{}: {e}", p.display()));
            }
        }
        for f in &failed {
            eprintln!("--- {f}");
        }
        eprintln!(
            "{} of {} shaders compile",
            files.len() - failed.len(),
            files.len()
        );
    }

    #[test]
    fn std140_arrays_use_16_byte_strides() {
        let t = translate("uniform float a; uniform float b[3]; uniform vec2 c;\nvoid main(){gl_FragColor=vec4(a);}").unwrap();
        let off: Vec<usize> = t.uniforms.iter().map(|u| u.offset).collect();
        assert_eq!(&off[..3], &[0, 16, 64]);
    }

    /// The sketch's vertex + fragment pairs (loadShader(frag, vert)), both
    /// stages through the GLSL parser and naga's validator.
    #[test]
    fn vertex_shader_pairs_compile() {
        let d = concat!(env!("CARGO_MANIFEST_DIR"), "/../Music_Visualizer_CK/data/");
        let pairs = [
            ("shaders/astra_gem.frag", "shaders/astra_gem.vert"),
            ("meridian/metal.frag", "meridian/metal.vert"),
            ("maze_prism.glsl", "maze_prism.vert"),
            (
                "shaders/reef_world_frag.glsl",
                "shaders/reef_world_vert.glsl",
            ),
            (
                "shaders/reef_surface_frag.glsl",
                "shaders/reef_surface_vert.glsl",
            ),
            ("circuitmaze/board.frag", "circuitmaze/mesh.vert"),
            ("circuitmaze/parts.frag", "circuitmaze/mesh.vert"),
            ("circuitmaze/trace.frag", "circuitmaze/trace.vert"),
            ("circuitmaze/led.frag", "circuitmaze/led.vert"),
            ("circuitmaze/lamp.frag", "circuitmaze/mesh.vert"),
            (
                "ghostband/shaders/stage.frag",
                "ghostband/shaders/stage.vert",
            ),
            (
                "ghostband/shaders/beams.frag",
                "ghostband/shaders/beams.vert",
            ),
            (
                "ghostband/shaders/ghost.frag",
                "ghostband/shaders/ghost.vert",
            ),
        ];
        let mut failed = Vec::new();
        for (f, v) in pairs {
            let fs = std::fs::read_to_string(format!("{d}{f}")).unwrap();
            let vs = std::fs::read_to_string(format!("{d}{v}")).unwrap();
            let t = match translate_stages(&fs, Some(&vs)) {
                Ok(t) => t,
                Err(e) => {
                    failed.push(format!("{f}: {e}"));
                    continue;
                }
            };
            let vt = t.vertex.as_ref().unwrap();
            for (stage, src, what) in [
                (naga::ShaderStage::Fragment, &t.source, f),
                (naga::ShaderStage::Vertex, &vt.source, v),
            ] {
                let m = naga::front::glsl::Frontend::default()
                    .parse(&naga::front::glsl::Options::from(stage), src);
                match m {
                    Err(e) => failed.push(format!("{what}: {}", e.emit_to_string(src))),
                    Ok(m) => {
                        if let Err(e) = naga::valid::Validator::new(
                            naga::valid::ValidationFlags::all(),
                            naga::valid::Capabilities::empty(),
                        )
                        .validate(&m)
                        {
                            failed.push(format!("{what}: {}", e.emit_to_string(src)));
                        }
                    }
                }
            }
        }
        for f in &failed {
            eprintln!("{f}");
        }
        assert!(failed.is_empty(), "{} stages failed", failed.len());
    }
}
