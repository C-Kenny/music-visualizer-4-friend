//! CosmicLatticeScene.pde (after Alex Grey's "Cosmic Lattice"): an
//! undulating pseudo-3D grid of little figures holding hands across a
//! glowing web, with a mandala behind and a shockwave on every beat.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Painter, Rgba};
use crate::input::Pad;

const MIN_ZOOM: f32 = 0.95;
const MAX_ZOOM: f32 = 3.2;
const CENTER_FOCUS_RADIUS: f32 = 300.0;
const FOCAL_LEN: f32 = 820.0;
const Z_AMP: f32 = 140.0;
const SHOCK_PUSH: f32 = 220.0;
const GRID_SPACING: f32 = 220.0;
const CHAKRA_HUES: [f32; 7] = [0.0, 25.0, 55.0, 120.0, 200.0, 260.0, 300.0];

#[derive(Clone, Copy, Default)]
struct Node {
    sx: f32,
    sy: f32,
    scale: f32,
    wx: f32,
    wy: f32,
    flash: f32,
    falloff: f32,
}

pub struct CosmicLatticeScene {
    zoom: f32,
    target_zoom: f32,
    drift: f32,
    target_drift: f32,
    hue: f32,
    target_hue: f32,
    style: usize,
    density: f32,
    target_density: f32,
    warp: f32,
    target_warp: f32,
    phase: f32,
    flow: f32,
    orbit: f32,
    mandala: f32,
    pulse_wave: f32,
    pulse_alpha: f32,
    bass: f32,
    mid: f32,
    high: f32,
    beat: f32,
    nodes: Vec<Node>,
    spectrum: Vec<f32>,
    size: (f32, f32),
}

fn hsb(h: f32, s: f32, b: f32, a: f32) -> Rgba {
    Rgba::hsb100(h.rem_euclid(360.0), s, b, a)
}

fn lerp_angle(a: f32, b: f32, t: f32) -> f32 {
    let diff = ((b - a + 540.0) % 360.0) - 180.0;
    (a + diff * t + 360.0) % 360.0
}

impl CosmicLatticeScene {
    pub fn new() -> Self {
        CosmicLatticeScene {
            zoom: 1.55,
            target_zoom: 1.55,
            drift: 0.0,
            target_drift: 0.0,
            hue: 210.0,
            target_hue: 210.0,
            style: 0,
            density: 1.0,
            target_density: 1.0,
            warp: 1.0,
            target_warp: 1.0,
            phase: 0.0,
            flow: 0.0,
            orbit: 0.0,
            mandala: 0.0,
            pulse_wave: -999.0,
            pulse_alpha: 0.0,
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            beat: 0.0,
            nodes: Vec::new(),
            spectrum: Vec::new(),
            size: (1280.0, 720.0),
        }
    }

    fn mandala_backdrop(&self, pg: &mut Painter, cx: f32, cy: f32, ts: f32) {
        let m = pg.width().min(pg.height());
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        let core = m * (0.08 + self.bass * 0.04);
        pg.fill(hsb(self.hue + 20.0, 40.0, 22.0 + self.bass * 18.0, 20.0));
        pg.ellipse(cx, cy, core * 8.0, core * 6.0);
        pg.fill(hsb(self.hue + 70.0, 35.0, 30.0 + self.high * 18.0, 12.0));
        pg.ellipse(
            cx + self.orbit.cos() * core * 0.8,
            cy + (self.orbit * 0.7).sin() * core * 0.5,
            core * 3.2,
            core * 2.4,
        );
        pg.no_fill();
        for ring in 0..4 {
            let petals = 6 + ring * 2;
            let r_out = m * (0.18 + ring as f32 * 0.11) * (1.0 + self.bass * 0.06);
            let r_in = r_out * 0.55;
            let rot =
                self.mandala * if ring % 2 == 0 { 1.0 } else { -1.0 } * (0.6 + ring as f32 * 0.15);
            pg.stroke(hsb(
                self.hue + ring as f32 * 35.0,
                45.0,
                55.0,
                8.0 + self.high * 8.0 - ring as f32 * 1.2,
            ));
            pg.stroke_weight((0.6 + ring as f32 * 0.2) * ts);
            let pts: Vec<(f32, f32)> = (0..=petals * 2)
                .map(|i| {
                    let a = TWO_PI * i as f32 / (petals * 2) as f32 + rot;
                    let r = if i % 2 == 0 { r_out } else { r_in };
                    (cx + a.cos() * r, cy + a.sin() * r)
                })
                .collect();
            pg.shape(&pts, true);
        }
        let spoke = m * 0.45;
        pg.stroke(hsb(self.hue + 180.0, 25.0, 40.0, 6.0 + self.high * 8.0));
        pg.stroke_weight(0.5 * ts);
        for i in 0..12 {
            let a = TWO_PI * i as f32 / 12.0 + self.mandala * 0.3;
            pg.line(cx, cy, cx + a.cos() * spoke, cy + a.sin() * spoke);
        }
        pg.blend_mode(Blend::Blend);
    }

    #[allow(clippy::too_many_arguments)]
    fn project(
        &self,
        col: i32,
        row: i32,
        off_x: f32,
        off_y: f32,
        gs: f32,
        breathe: f32,
        cx: f32,
        cy: f32,
    ) -> Node {
        let (c, r) = (col as f32, row as f32);
        let mut wx = off_x + c * gs + breathe * (self.phase + r * 0.5).sin();
        let mut wy = off_y + r * gs + breathe * (self.phase + c * 0.5).cos();
        wx += (self.orbit + r * 0.35 + c * 0.18).cos() * gs * 0.03 * self.high;
        wy += (self.orbit * 1.2 + c * 0.28).sin() * gs * 0.03 * self.high;
        let mut z =
            (self.phase * 1.6 + c * 0.42 + r * 0.31).sin() * Z_AMP * (0.6 + self.bass * 0.6);
        z += (self.phase * 1.1 - r * 0.27 + c * 0.16).cos() * Z_AMP * 0.4;
        let (dx, dy) = (wx - cx, wy - cy);
        let dc = (dx * dx + dy * dy).sqrt();
        let max_d = dist(0.0, 0.0, self.size.0 * 0.5, self.size.1 * 0.5) * 1.2;
        let falloff = 1.0 - constrain(dc / max_d, 0.0, 1.0);
        let mut flash = 0.0;
        if self.pulse_alpha > 0.01 {
            let pd = (dc - self.pulse_wave).abs();
            let band = gs * 0.6;
            if pd < band {
                let k = 1.0 - pd / band;
                z -= k * SHOCK_PUSH * self.pulse_alpha;
                flash = k * self.pulse_alpha;
            }
        }
        let scale = FOCAL_LEN / (FOCAL_LEN + z);
        Node {
            sx: cx + dx * scale,
            sy: cy + dy * scale,
            scale,
            wx,
            wy,
            flash,
            falloff,
        }
    }

    fn ring_hue(&self, d: f32, gs: f32) -> f32 {
        (self.hue + (d / gs) as i32 as f32 * 28.0 + self.flow * 12.0) % 360.0
    }

    #[allow(clippy::too_many_arguments)]
    fn layer(
        &mut self,
        pg: &mut Painter,
        cx: f32,
        cy: f32,
        gs: f32,
        drift: f32,
        alpha_scale: f32,
        fig_scale: f32,
        emphasize: bool,
        ts: f32,
    ) {
        let (w, h) = (pg.width(), pg.height());
        let cols = (w / gs) as i32 + 4;
        let rows = (h / gs) as i32 + 4;
        let off_x = cx - (cols / 2) as f32 * gs + drift;
        let off_y = cy - (rows / 2) as f32 * gs;
        let breathe = (self.phase * 2.0).sin() * gs * (0.015 + self.bass * 0.055);
        let mut nodes = std::mem::take(&mut self.nodes);
        nodes.clear();
        for row in 0..rows {
            for col in 0..cols {
                nodes.push(self.project(col, row, off_x, off_y, gs, breathe, cx, cy));
            }
        }
        let at = |r: i32, c: i32| nodes[(r * cols + c) as usize];

        // Threads between neighbours, ending at the figures' hands.
        pg.blend_mode(Blend::Add);
        pg.no_fill();
        for row in 0..rows {
            for col in 0..cols {
                let a = at(row, col);
                if a.falloff < 0.05 {
                    continue;
                }
                let mut ta = (8.0 + self.mid * 18.0) * a.falloff * alpha_scale;
                if emphasize {
                    let focus =
                        1.0 - constrain(dist(a.sx, a.sy, cx, cy) / CENTER_FOCUS_RADIUS, 0.0, 1.0);
                    ta *= 1.0 + focus * 0.8;
                }
                let th = self.ring_hue(dist(a.wx, a.wy, cx, cy), gs);
                pg.stroke_weight(
                    (0.5 + self.mid * 0.8) * ts * alpha_scale * ((a.scale + 1.0) * 0.5),
                );
                if col + 1 < cols {
                    pg.stroke(hsb(th, 40.0 + self.high * 20.0, 30.0 + self.mid * 25.0, ta));
                    self.thread(pg, a, at(row, col + 1), alpha_scale, gs, fig_scale);
                }
                if row + 1 < rows {
                    pg.stroke(hsb(
                        th + 30.0,
                        40.0 + self.high * 20.0,
                        30.0 + self.mid * 25.0,
                        ta,
                    ));
                    self.thread(pg, a, at(row + 1, col), alpha_scale, gs, fig_scale);
                }
            }
        }

        pg.blend_mode(Blend::Blend);
        for row in 0..rows {
            for col in 0..cols {
                let n = at(row, col);
                if n.sx < -gs || n.sx > w + gs || n.sy < -gs || n.sy > h + gs || n.falloff < 0.05 {
                    continue;
                }
                let fig_h = gs * 0.55 * n.scale;
                let mut fa = n.falloff * alpha_scale;
                let mut boost = 1.0;
                if emphasize {
                    let focus =
                        1.0 - constrain(dist(n.sx, n.sy, cx, cy) / CENTER_FOCUS_RADIUS, 0.0, 1.0);
                    boost += focus * 0.9;
                    fa *= 1.0 + focus * 0.5;
                }
                let dw = dist(n.wx, n.wy, cx, cy);
                self.figure(pg, n, fig_h * fig_scale * boost, fa, dw, cx, cy, gs, ts);
            }
        }
        self.nodes = nodes;
    }

    fn thread(
        &self,
        pg: &mut Painter,
        a: Node,
        b: Node,
        alpha_scale: f32,
        gs: f32,
        fig_scale: f32,
    ) {
        let (dx, dy) = (b.sx - a.sx, b.sy - a.sy);
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1.0 {
            return;
        }
        let (arm_a, arm_b) = (
            gs * 0.22 * fig_scale * a.scale,
            gs * 0.22 * fig_scale * b.scale,
        );
        let (ux, uy) = (dx / len, dy / len);
        let (x1, y1) = (a.sx + ux * arm_a, a.sy + uy * arm_a);
        let (x2, y2) = (b.sx - ux * arm_b, b.sy - uy * arm_b);
        let seg = dist(x1, y1, x2, y2);
        if seg < 1.0 {
            return;
        }
        let (nx, ny) = (-(y2 - y1) / seg, (x2 - x1) / seg);
        let mut pts = Vec::with_capacity(9);
        pts.push((x1, y1));
        for i in 1..=8 {
            let t = i as f32 / 8.0;
            let wave =
                (self.flow * self.warp + t * PI * 2.0 + seg * 0.02).sin() * seg * 0.03 * self.warp;
            pts.push((lerp(x1, x2, t) + nx * wave, lerp(y1, y2, t) + ny * wave));
        }
        pg.polyline(&pts);
        let base_t = (self.flow * (0.16 + self.mid * 0.08) + seg * 0.002) % 1.0;
        pg.push_style();
        pg.no_stroke();
        for g in 0..3 {
            let g = g as f32;
            let pt = (base_t - g * 0.06 + 1.0) % 1.0;
            let swerve = (self.flow * 2.2 * self.warp + seg * 0.02).sin() * seg * 0.02 * self.warp;
            let px = lerp(x1, x2, pt) + nx * swerve * (1.0 - g * 0.3);
            let py = lerp(y1, y2, pt) + ny * swerve * (1.0 - g * 0.3);
            let size = (6.0 + self.mid * 7.0) * (1.0 - g * 0.25);
            pg.fill(hsb(
                self.hue + seg * 0.08 + self.flow * 18.0,
                35.0 + self.high * 20.0,
                75.0 + self.mid * 20.0,
                (26.0 - g * 9.0) * alpha_scale,
            ));
            pg.ellipse(px, py, size, size);
        }
        pg.pop_style();
    }

    #[allow(clippy::too_many_arguments)]
    fn figure(
        &self,
        pg: &mut Painter,
        n: Node,
        h: f32,
        af: f32,
        dw: f32,
        cx: f32,
        cy: f32,
        gs: f32,
        ts: f32,
    ) {
        let half = h * 0.5;
        let fog = constrain((1.0 - n.falloff) * 0.8, 0.0, 0.7);
        let fh = lerp_angle(self.ring_hue(dw, gs), (self.hue + 200.0) % 360.0, fog);
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        let aura = h * (0.48 + self.bass * 0.22 + n.flash * 0.4);
        pg.fill(hsb(
            fh,
            35.0,
            45.0 + n.flash * 40.0,
            (4.0 + self.bass * 10.0 + self.high * 6.0 + n.flash * 22.0) * af,
        ));
        pg.ellipse(n.sx, n.sy, aura * 2.0, aura * 1.3);
        pg.blend_mode(Blend::Blend);
        match self.style {
            0 => self.round_buddy(pg, n, half, af, fh, cx, cy, ts),
            1 => self.star_buddy(pg, n, half, af, fh, cx, cy, dw, ts),
            _ => self.flower_buddy(pg, n, half, af, fh, cx, cy, dw, ts),
        }
        if self.style != 0 {
            self.chakras(pg, n, half, af);
        }
    }

    fn chakras(&self, pg: &mut Painter, n: Node, half: f32, af: f32) {
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        let (top, bottom) = (n.sy - half * 0.32, n.sy + half * 0.28);
        let len = self.spectrum.len();
        let per = (len / 7).max(1);
        for i in 0..7 {
            let y = lerp(bottom, top, i as f32 / 6.0);
            let (b0, b1) = (i * per, (i * per + per).min(len));
            let amp = if b1 > b0 {
                self.spectrum[b0..b1].iter().sum::<f32>() / (b1 - b0) as f32
            } else {
                0.3
            };
            let r = half * (0.025 + amp * 0.04);
            pg.fill(hsb(
                CHAKRA_HUES[i],
                75.0,
                95.0,
                (10.0 + amp * 22.0 + n.flash * 18.0) * af,
            ));
            pg.ellipse(n.sx, y, r * 2.0, r * 2.0);
        }
        pg.blend_mode(Blend::Blend);
    }

    #[allow(clippy::too_many_arguments)]
    fn round_buddy(
        &self,
        pg: &mut Painter,
        n: Node,
        half: f32,
        af: f32,
        fh: f32,
        cx: f32,
        cy: f32,
        ts: f32,
    ) {
        let alpha = (55.0 + self.high * 25.0) * af;
        let (x, y) = (n.sx, n.sy);
        let (body_r, head_r) = (half * 0.35, half * 0.22);
        let (head_y, body_y) = (y - half * 0.25, y + half * 0.15);
        pg.stroke(hsb(fh, 50.0, 75.0 + n.flash * 25.0, alpha));
        pg.stroke_weight((0.8 + self.high * 0.4) * ts * n.scale);
        pg.no_fill();
        pg.ellipse(x, body_y, body_r * 2.0, body_r * 1.8);
        pg.ellipse(x, head_y, head_r * 2.0, head_r * 2.0);
        let arm = (self.phase * 2.0 + dist(n.wx, n.wy, cx, cy) * 0.01).sin() * 0.4;
        let arm_len = half * 0.22;
        let (lax, lay) = (x - body_r * 0.85, body_y - body_r * 0.3);
        pg.line(
            lax,
            lay,
            lax - arm.cos() * arm_len,
            lay - (arm + 0.8).sin() * arm_len,
        );
        let (rax, ray) = (x + body_r * 0.85, body_y - body_r * 0.3);
        pg.line(
            rax,
            ray,
            rax + (-arm).cos() * arm_len,
            ray - (-arm + 0.8).sin() * arm_len,
        );
        let (leg_y, leg_w) = (body_y + body_r * 0.7, half * 0.12);
        pg.line(x - leg_w, leg_y, x - leg_w, leg_y + half * 0.15);
        pg.line(x + leg_w, leg_y, x + leg_w, leg_y + half * 0.15);
        self.face(pg, x, head_y, head_r, fh, alpha, cx, cy, ts, n.scale);
    }

    #[allow(clippy::too_many_arguments)]
    fn star_buddy(
        &self,
        pg: &mut Painter,
        n: Node,
        half: f32,
        af: f32,
        fh: f32,
        cx: f32,
        cy: f32,
        dw: f32,
        ts: f32,
    ) {
        let alpha = (45.0 + self.high * 30.0) * af;
        let star = half * 0.4;
        let rot = self.phase + dw * 0.003;
        pg.stroke(hsb(fh, 55.0, 70.0 + n.flash * 30.0, alpha));
        pg.stroke_weight((0.7 + self.mid * 0.4) * ts * n.scale);
        pg.no_fill();
        let pts: Vec<(f32, f32)> = (0..=10)
            .map(|i| {
                let a = TWO_PI * i as f32 / 10.0 + rot;
                let r = if i % 2 == 0 { star } else { star * 0.45 };
                (n.sx + a.cos() * r, n.sy + a.sin() * r)
            })
            .collect();
        pg.shape(&pts, true);
        self.face(pg, n.sx, n.sy, star * 0.35, fh, alpha, cx, cy, ts, n.scale);
    }

    #[allow(clippy::too_many_arguments)]
    fn flower_buddy(
        &self,
        pg: &mut Painter,
        n: Node,
        half: f32,
        af: f32,
        fh: f32,
        cx: f32,
        cy: f32,
        dw: f32,
        ts: f32,
    ) {
        let (petal_r, centre_r) = (half * 0.3, half * 0.22);
        let rot = self.phase * 1.1 + dw * 0.004 + self.mid * 1.2;
        pg.blend_mode(Blend::Add);
        pg.no_stroke();
        for i in 0..6 {
            let a = TWO_PI * i as f32 / 6.0 + rot;
            let intensity = self.spectrum.get(i * 6).copied().unwrap_or(0.5);
            pg.fill(hsb(
                fh + i as f32 * 60.0,
                65.0,
                60.0 + intensity * 30.0,
                (12.0 + intensity * 26.0 + self.high * 10.0 + n.flash * 22.0) * af,
            ));
            pg.ellipse(
                n.sx + a.cos() * petal_r,
                n.sy + a.sin() * petal_r,
                centre_r * 1.4,
                centre_r * 1.4,
            );
        }
        pg.blend_mode(Blend::Blend);
        let alpha = (50.0 + self.high * 25.0) * af;
        pg.fill(hsb(fh, 30.0, 18.0, alpha * 0.5));
        pg.ellipse(n.sx, n.sy, centre_r * 2.0, centre_r * 2.0);
        self.face(pg, n.sx, n.sy, centre_r, fh, alpha, cx, cy, ts, n.scale);
    }

    /// Pupils look toward the centre: the hive mind.
    #[allow(clippy::too_many_arguments)]
    fn face(
        &self,
        pg: &mut Painter,
        x: f32,
        y: f32,
        r: f32,
        fh: f32,
        alpha: f32,
        cx: f32,
        cy: f32,
        ts: f32,
        ns: f32,
    ) {
        let (sp, ey, er) = (r * 0.35, y - r * 0.15, r * 0.18);
        let (gdx, gdy) = (cx - x, cy - y);
        let gl = (gdx * gdx + gdy * gdy).sqrt().max(1.0);
        let (gx, gy) = (gdx / gl, gdy / gl);
        let shift = er * 0.45;
        pg.no_stroke();
        pg.fill(hsb(0.0, 0.0, 92.0, alpha * 0.8));
        pg.ellipse(x - sp, ey, er * 2.2, er * 2.2);
        pg.ellipse(x + sp, ey, er * 2.2, er * 2.2);
        pg.fill(hsb(0.0, 0.0, 5.0, alpha));
        pg.ellipse(x - sp + gx * shift, ey + gy * shift, er * 1.2, er * 1.2);
        pg.ellipse(x + sp + gx * shift, ey + gy * shift, er * 1.2, er * 1.2);
        pg.no_fill();
        pg.stroke(hsb(fh, 45.0, 70.0, alpha * 0.8));
        pg.stroke_weight(0.5 * ts * ns);
        let sw = r * 0.5;
        pg.arc(x, y + r * 0.2, sw, sw * 0.6, 0.2, PI - 0.2);
    }

    fn reset(&mut self) {
        self.target_zoom = 1.55;
        self.target_drift = 0.0;
        self.target_hue = 210.0;
        self.target_density = 1.0;
        self.target_warp = 1.0;
        self.style = 0;
    }
}

impl Scene for CosmicLatticeScene {
    fn name(&self) -> &'static str {
        "CosmicLatticeScene"
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        let a = f.audio;
        self.size = (pg.width(), pg.height());
        self.spectrum.clone_from(&a.spectrum);
        self.bass = lerp(self.bass, a.bass, c.ease(0.10));
        self.mid = lerp(self.mid, a.mid, c.ease(0.10));
        self.high = lerp(self.high, a.high, c.ease(0.10));
        if a.is_beat && c.new_tick() {
            self.beat = 1.0;
            self.pulse_wave = 0.0;
            self.pulse_alpha = 1.0;
        }
        self.beat = lerp(self.beat, 0.0, c.ease(0.06));
        self.pulse_wave += c.step_at60(5.0 + self.bass * 8.0);
        self.pulse_alpha = lerp(self.pulse_alpha, 0.0, c.ease(0.02));
        self.zoom = lerp(self.zoom, self.target_zoom, c.ease(0.04));
        self.drift = lerp(self.drift, self.target_drift, c.ease(0.03));
        self.hue = lerp_angle(self.hue, self.target_hue, c.ease(0.03));
        self.density = lerp(self.density, self.target_density, c.ease(0.07));
        self.warp = lerp(self.warp, self.target_warp, c.ease(0.08));
        self.phase += c.step_at60(0.005 + self.mid * 0.018 + self.bass * 0.006);
        self.flow += c.step_at60(0.02 + self.mid * 0.05);
        self.orbit += c.step_at60(0.004 + self.high * 0.01);
        self.mandala += c.step_at60(0.0018 + self.bass * 0.006);

        let ts = f.ui_scale;
        let gs = GRID_SPACING * self.zoom / self.density;
        pg.background(Rgba::rgb(2.0, 2.0, 8.0));
        let (cx, cy) = (pg.width() * 0.5 + self.drift, pg.height() * 0.5);
        pg.push_style();
        self.mandala_backdrop(pg, cx, cy, ts);
        let d = self.drift;
        self.layer(pg, cx, cy, gs * 1.7, d * 0.35, 0.32, 0.6, false, ts);
        self.layer(pg, cx, cy, gs, d, 1.0, 1.0, true, ts);
        self.layer(pg, cx, cy, gs * 0.72, d * 1.55, 0.55, 1.35, false, ts);
        pg.pop_style();

        let white = |a: f32| Rgba::rgba(255.0, 255.0, 255.0, a);
        pg.text_v(
            "Cosmic Lattice",
            18.0 * ts,
            14.0 * ts,
            16.0 * ts,
            0,
            1,
            white(150.0),
        );
        let style = ["round buddy", "star buddy", "flower buddy"][self.style];
        pg.text_v(
            &format!("style: {style}"),
            18.0 * ts,
            36.0 * ts,
            10.0 * ts,
            0,
            1,
            white(70.0),
        );
        pg.text_v(
            &format!("density: {:.2}  warp: {:.2}", self.density, self.warp),
            18.0 * ts,
            50.0 * ts,
            10.0 * ts,
            0,
            1,
            white(70.0),
        );
        pg.text_v(
            "[ ] style   -/= density   ,/. warp",
            pg.width() - 14.0 * ts,
            14.0 * ts,
            10.0 * ts,
            2,
            1,
            white(60.0),
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        self.target_zoom = lerp(MIN_ZOOM, MAX_ZOOM, 1.0 - c.ly / h);
        let lx = stick(c.lx, w);
        if lx.abs() > 0.08 {
            self.target_drift += lx * 3.0;
        }
        let rx = stick(c.rx, w);
        if rx.abs() > 0.08 {
            self.target_hue = (self.target_hue + rx * 2.0 + 360.0) % 360.0;
        }
        self.target_warp = lerp(0.55, 2.3, 1.0 - c.ry / h);
        self.target_density = constrain(0.75 + c.rt * 0.9 - c.lt * 0.45, 0.65, 1.9);
        if c.lb.pressed {
            self.style = (self.style + 2) % 3;
        }
        if c.rb.pressed {
            self.style = (self.style + 1) % 3;
        }
        if c.a.pressed {
            self.reset();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            '[' => self.style = (self.style + 2) % 3,
            ']' => self.style = (self.style + 1) % 3,
            '-' => self.target_density = (self.target_density - 0.08).max(0.65),
            '=' => self.target_density = (self.target_density + 0.08).min(1.9),
            ',' => self.target_warp = (self.target_warp - 0.1).max(0.55),
            '.' => self.target_warp = (self.target_warp + 0.1).min(2.3),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Cosmic Lattice ===",
            "  (after Alex Grey)",
            "",
            "Undulating 3D grid of figures",
            "holding hands across a web.",
            "",
            "Three figure styles:",
            "  0: round buddy",
            "  1: star buddy",
            "  2: flower buddy",
            "",
            "Beats fire a shockwave ring",
            "that punches nodes forward.",
            "Pupils gaze to center.",
            "Chakra column pulses to",
            "the audio spectrum.",
            "",
            "Audio mapping:",
            "  Bass \u{2192} lattice breathing",
            "  Mid  \u{2192} thread turbulence",
            "  High \u{2192} orbital shimmer",
            "  Beat \u{2192} shockwave ring",
        ]
        .map(String::from)
        .to_vec()
    }
}
