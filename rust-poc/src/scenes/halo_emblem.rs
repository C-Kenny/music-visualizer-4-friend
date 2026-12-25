//! HaloEmblemScene.pde: the Original scene redrawn on the 70-unit trace of
//! core/Emblem.pde, so it reads as the emblem (grey field, four white
//! tips, red rotor) while keeping the Original scene's motion and controls.
//! The rotor's blades are sampled curves, so in rainbow mode each point
//! takes the hue of its angle around the rotor and the ring has no seams.

use super::original::{Plasma, PolarPlasma, TriggerEngine, Tunnel, global_dpad, global_keys};
use super::util::hex;
use super::{Frame, Scene};
use crate::analysis::Analysis;
use crate::config::{BLEND_MODE_NAMES, Config};
use crate::gfx::{Kind, Layer, Painter, Rgba};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;
use std::f32::consts::TAU;

/// Each white point's inner tip sits 4.57 units from the centre in the
/// source image, a small white triangle inside the red ring.
const TIP_FROM_CORNER_AT_REST: f32 = 39.57;
const TIP_MAX_MUSIC_PUSH: f32 = 2.5;
const TIP_SETTLE_RATE: f32 = 0.08;
const TIP_KEY_STEP: f32 = 1.0;
const TIP_KEY_LIMIT: f32 = 10.0;
const CURVE_SAMPLES: usize = 10;
const RAINBOW_SATURATION: f32 = 220.0;
const RAINBOW_DRIFT: f32 = 0.4;

pub struct HaloEmblemScene {
    cfg: Config,
    rng: Rng,
    dash_distance: f32,
    s1: f32,
    tunnel: Tunnel,
    plasma: Plasma,
    polar: PolarPlasma,
    bass_trigger: TriggerEngine,
    tunnel_twist: i32,
    background_mode: i32,
    tunnel_buf: Option<Layer>,
    tip_music_push: f32,
    tip_key_push: f32,
    rainbow_now: bool,
    fin_turn: f32,
    rainbow_offset: f32,
}

impl HaloEmblemScene {
    pub fn new(mut rng: Rng) -> Self {
        let _ = Noise::new(&mut rng); // keeps the RNG stream like the Original scene's
        let cfg = Config::default();
        let plasma = Plasma::new(cfg.plasma_size, &mut rng);
        HaloEmblemScene {
            cfg,
            rng,
            dash_distance: 0.0,
            s1: 0.0,
            tunnel: Tunnel::new(),
            plasma,
            polar: PolarPlasma::new(),
            bass_trigger: TriggerEngine::new(0.7, 0.06, 0.03),
            tunnel_twist: 0,
            background_mode: 4,
            tunnel_buf: None,
            tip_music_push: 0.0,
            tip_key_push: 0.0,
            rainbow_now: false,
            fin_turn: 0.0,
            rainbow_offset: 0.0,
        }
    }

    fn tip_push(&self) -> f32 {
        self.tip_music_push + self.tip_key_push
    }

    fn cycle_background_mode(&mut self, dir: i32) {
        self.background_mode = ((self.background_mode - 1 + dir + 5) % 5) + 1;
        let m = self.background_mode;
        self.cfg.background_enabled = m != 0;
        self.cfg.draw_tunnel = m == 2 || m == 5;
        self.cfg.draw_plasma = m == 3 || m == 5;
        self.cfg.draw_polar_plasma = m == 4 || m == 5;
    }

    /// The lower right point of the trace, mirrored by the caller. The push
    /// moves only the inner tip along the diagonal, in emblem units.
    fn draw_diamond(&self, pg: &mut Painter) {
        let unit = self.s1 / 70.0;
        let tip = (TIP_FROM_CORNER_AT_REST + self.tip_push()) * unit;
        let c = &self.cfg;
        let (dx, dy) = (c.diamond_width_offset, c.diamond_height_offset);
        pg.no_stroke();
        pg.quad(
            tip,
            tip,
            c.diamond_right_edge_x + dx,
            c.diamond_right_edge_y + dy,
            69.38 * unit,
            69.38 * unit,
            c.diamond_left_edge_x - dx,
            c.diamond_left_edge_y - dy,
        );
    }

    fn mirrored(&self, pg: &mut Painter, scale: f32, ink: Rgba, cases: [(f32, f32, f32, f32); 4]) {
        for (sx, sy, tx, ty) in cases {
            pg.push_matrix();
            pg.fill(ink);
            pg.scale(sx * scale, sy * scale);
            pg.translate(tx, ty);
            self.draw_diamond(pg);
            pg.pop_matrix();
        }
    }

    fn draw_diamonds(&self, pg: &mut Painter) {
        let s = self.s1;
        self.mirrored(
            pg,
            1.0,
            hex(0xDDDBDC),
            [
                (-1.0, 1.0, -s, 0.0),
                (1.0, 1.0, 0.0, 0.0),
                (-1.0, -1.0, -s, -s),
                (1.0, -1.0, 0.0, -s),
            ],
        );
    }

    fn draw_inner_diamonds(&self, pg: &mut Painter) {
        let s = self.s1;
        self.mirrored(
            pg,
            0.5,
            Rgba::rgb(0.0, 0.0, 0.0),
            [
                (1.0, 1.0, 0.0, 0.0),
                (-1.0, 1.0, -s, 0.0),
                (-1.0, -1.0, -s, -s),
                (1.0, -1.0, 0.0, -s),
            ],
        );
    }

    /// One rotor point; in rainbow mode its hue follows its angle around
    /// the rotor (the fin's turn plus its own angle from straight up).
    fn rotor_vertex(&self, pg: &mut Painter, x: f32, y: f32) {
        if self.rainbow_now {
            let around = self.fin_turn + x.atan2(-y);
            let hue = (around.to_degrees() + self.rainbow_offset).rem_euclid(360.0);
            let c = Rgba::hsb(hue, RAINBOW_SATURATION, 255.0, 255.0);
            if self.cfg.appear_hand_drawn {
                pg.fill(c);
            } else {
                pg.stroke(c);
            }
        }
        pg.vertex(x, y);
    }

    #[allow(clippy::too_many_arguments)]
    fn quadratic(&self, pg: &mut Painter, x0: f32, y0: f32, cx: f32, cy: f32, x1: f32, y1: f32) {
        for k in 1..=CURVE_SAMPLES {
            let t = k as f32 / CURVE_SAMPLES as f32;
            let u = 1.0 - t;
            self.rotor_vertex(
                pg,
                u * u * x0 + 2.0 * u * t * cx + t * t * x1,
                u * u * y0 + 2.0 * u * t * cy + t * t * y1,
            );
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn cubic(&self, pg: &mut Painter, p: [f32; 8]) {
        for k in 1..=CURVE_SAMPLES {
            let t = k as f32 / CURVE_SAMPLES as f32;
            let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            self.rotor_vertex(
                pg,
                a * p[0] + b * p[2] + c * p[4] + d * p[6],
                a * p[1] + b * p[3] + c * p[5] + d * p[7],
            );
        }
    }

    /// The rotor split at its valleys, so each fin can change colour and the
    /// count can vary smoothly from its eight-blade pose.
    fn draw_fins(&mut self, pg: &mut Painter, fins: f32, clockwise: bool, af: f32) {
        let s = self.s1;
        pg.push_style();
        pg.push_matrix();
        pg.translate(s / 2.0, s / 2.0);
        pg.scale(s / 70.0, s / 70.0);
        pg.rotate((af - 1.0).to_radians() / 2.0);
        let pitch = TAU / fins;
        let lift = (self.cfg.bezier_y_offset + 50.0) * 0.06;
        self.rainbow_now = self.cfg.rainbow_fins;
        self.rainbow_offset = af * RAINBOW_DRIFT + self.cfg.global_redness * 60.0;
        if self.cfg.appear_hand_drawn {
            pg.no_stroke();
            if !self.rainbow_now {
                pg.fill(hex(0x9B3232));
            }
        } else {
            pg.no_fill();
            pg.stroke_weight(0.32);
            if !self.rainbow_now {
                pg.stroke(hex(0x9B3232));
            }
        }
        let count = fins.ceil().max(0.0) as i32;
        for i in 0..count {
            // The last blade grows into the remaining arc.
            let fraction = (fins - i as f32).min(1.0);
            let half = pitch * fraction / 2.0;
            let (vx, vy) = (20.0 * half.sin(), -20.0 * half.cos());
            let (rx, ry) = (14.08 * half.sin(), -14.08 * half.cos());
            let stretch = vx / 7.654;
            let angle = i as f32 * pitch - (1.0 - fraction) * pitch / 2.0;
            self.fin_turn = if clockwise { -angle } else { angle };
            let l = |v: f32| vy + (v + lift - vy) * fraction;
            pg.push_matrix();
            pg.rotate(self.fin_turn);
            pg.begin_shape(Kind::Polygon);
            self.rotor_vertex(pg, -vx, vy);
            self.quadratic(
                pg,
                -vx,
                vy,
                -6.12 * stretch,
                l(-27.2),
                -11.46 * stretch,
                l(-29.96),
            );
            self.cubic(
                pg,
                [
                    -11.46 * stretch,
                    l(-29.96),
                    -4.87 * stretch,
                    l(-29.72),
                    3.43 * stretch,
                    l(-22.42),
                    vx,
                    vy,
                ],
            );
            self.rotor_vertex(pg, rx, ry);
            // the rim's end tangents meet on the vertical axis
            self.quadratic(pg, rx, ry, 0.0, -14.08 / half.cos(), -rx, ry);
            pg.end_shape(true);
            pg.pop_matrix();
        }
        pg.pop_matrix();
        pg.pop_style();
    }

    fn change_dashed_line_speed(&mut self, amount: f32) {
        let c = &mut self.cfg;
        if c.dash_line_speed > c.dash_line_speed_limit {
            c.dash_line_speed_increasing = false;
        } else if c.dash_line_speed < -c.dash_line_speed_limit {
            c.dash_line_speed_increasing = true;
        }
        c.dash_line_speed += if c.dash_line_speed_increasing {
            amount
        } else {
            -amount
        };
    }

    fn change_plasma_flow(&mut self, amount: i32) {
        if self.rng.range(0.0, 10.0) > 6.0 && self.cfg.can_change_plasma_flow {
            let m = self.cfg.plasma_size / 2 - 1;
            if self.cfg.plasma_incrementing {
                self.cfg.plasma_seed = (self.cfg.plasma_seed + amount.abs()) % m;
            } else {
                self.cfg.plasma_seed = (self.cfg.plasma_seed - amount) % m;
            }
        }
    }

    fn split_frequency_into_log_bands(&mut self, a: &Analysis) {
        if a.bass > 0.9 {
            self.cfg.fin_redness_angry = true;
            if 3.0 > self.rng.range(1.0, 10.0) {
                self.cfg.change_blend_mode();
            }
            self.change_dashed_line_speed(0.2);
        }
        if self.cfg.can_change_fin_direction && a.high > 0.1 {
            self.cfg.change_fin_rotation();
        }
        if a.master > 0.05 {
            self.change_plasma_flow(1);
            self.change_dashed_line_speed(0.1);
            if self.rng.random(1.0) < 0.05 {
                self.cfg.plasma_incrementing = !self.cfg.plasma_incrementing;
            }
        }
        if self.cfg.draw_tunnel {
            self.bass_trigger.update(a.bass);
            self.cfg.tunnel_zoom_increment += (self.bass_trigger.value() * 6.0) as i32;
        }
        self.tunnel_twist = 0;
    }
}

impl Scene for HaloEmblemScene {
    fn name(&self) -> &'static str {
        "HaloEmblemScene"
    }

    fn on_enter(&mut self) {
        self.cfg.background_enabled = true;
        self.cfg.current_blend_mode_index = 0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        self.cfg.logical_frame_count = f.logical_frame_count;
        let (w, h) = (pg.width(), pg.height());
        let s = w.min(h);
        self.s1 = s;
        let (ox, oy) = ((w - s) / 2.0, (h - s) / 2.0);
        self.cfg.diamond_right_edge_x = s * (65.0 / 70.0);
        self.cfg.diamond_left_edge_x = s * (50.8 / 70.0);
        self.cfg.diamond_right_edge_y = s * (50.8 / 70.0);
        self.cfg.diamond_left_edge_y = s * (65.0 / 70.0);
        // elapsed-time easing, so the tips move the same at 60 and 144 Hz
        self.tip_music_push = super::util::lerp(
            self.tip_music_push,
            f.audio.mid * TIP_MAX_MUSIC_PUSH,
            f.clock.ease(TIP_SETTLE_RATE),
        );
        pg.no_stroke();
        if self.cfg.background_enabled {
            pg.background(Rgba::gray(0.0));
            pg.push_style();
            pg.no_stroke();
            pg.fill(hex(0x636162));
            pg.rect(ox, oy, s, s);
            pg.pop_style();
        }
        if self.cfg.draw_tunnel {
            let sq = (s as u32).max(1);
            if self
                .tunnel_buf
                .as_ref()
                .map(|b| b.width != sq)
                .unwrap_or(true)
            {
                self.tunnel_buf = Some(Layer::new(sq, sq));
            }
            let layer = self.tunnel_buf.as_mut().unwrap();
            self.tunnel.draw(
                pg,
                layer,
                self.cfg.tunnel_zoom_increment,
                self.tunnel_twist,
                self.cfg.logical_frame_count,
            );
            pg.draw_layer(
                self.tunnel_buf.as_ref().unwrap(),
                ox,
                oy,
                sq as f32,
                sq as f32,
            );
        }
        pg.push_matrix();
        pg.translate(ox, oy);
        let ms = f.millis;
        if ms > self.cfg.last_fin_check + 10_000 {
            self.cfg.can_change_fin_direction = true;
            self.cfg.last_fin_check = ms;
        }
        if ms > self.cfg.last_plasma_check + 10_000 {
            self.cfg.can_change_plasma_flow = true;
            self.cfg.plasma_incrementing = !self.cfg.plasma_incrementing;
            self.cfg.last_plasma_check = ms;
        }
        if f.clock.new_tick() {
            self.split_frequency_into_log_bands(f.audio);
        }
        if f.beat_once() {
            self.cfg.tunnel_zoom_increment = (self.cfg.tunnel_zoom_increment + 3) % 10000;
        }
        if self.cfg.draw_plasma {
            pg.push_matrix();
            pg.translate(-ox, -oy);
            let (seed, size) = (self.cfg.plasma_seed, self.cfg.plasma_size);
            self.plasma.draw(pg, seed, size, f.clock);
            pg.pop_matrix();
        }
        if self.cfg.draw_polar_plasma {
            pg.push_matrix();
            pg.translate(-ox, -oy);
            self.polar.draw(pg, self.cfg.logical_frame_count);
            pg.pop_matrix();
        }
        let af = f.clock.animation_frames();
        if self.cfg.draw_waveform {
            let (r, g, b) = ((af % 255.0) / 10.0, (af % 255.0) - 75.0, af % 255.0);
            let n = f.audio.buffer_size();
            pg.push_style();
            pg.stroke_weight((s / 360.0).max(1.0));
            pg.stroke_cap_round();
            pg.stroke(Rgba::rgba(r, g, b, 160.0));
            if n > 1 {
                let pts: Vec<(f32, f32)> = (0..n)
                    .map(|i| {
                        (
                            i as f32 / n as f32 * s,
                            s / 2.0 + f.audio.right_sample(i) * self.cfg.wave_multiplier,
                        )
                    })
                    .collect();
                pg.polyline(&pts);
            }
            pg.pop_style();
        }
        if self.cfg.draw_diamonds {
            self.draw_diamonds(pg);
            if self.cfg.draw_inner_diamonds {
                for (tx, ty) in [
                    (0.0, 0.0),
                    (0.0, s / 2.0),
                    (s / 2.0, 0.0),
                    (s / 2.0, s / 2.0),
                ] {
                    pg.push_matrix();
                    pg.translate(tx, ty);
                    self.draw_inner_diamonds(pg);
                    pg.pop_matrix();
                }
            }
        }
        if self.cfg.fin_redness >= 255 {
            self.cfg.fin_redness_angry = false;
        } else if self.cfg.fin_redness <= 0 {
            self.cfg.fin_redness_angry = true;
        }
        if self.cfg.animated {
            let up = self.cfg.fin_redness_angry;
            if f.clock.new_tick() {
                self.cfg.fin_redness += if up { 1 } else { -1 };
            }
            self.cfg.fins += f.clock.step_at60(if up { 0.02 } else { -0.02 });
        }
        if self.cfg.draw_fins {
            let (fins, cw) = (self.cfg.fins, self.cfg.fin_rotation_clockwise);
            self.draw_fins(pg, fins, cw, af);
        }
        self.dash_distance += f.clock.step_at60(0.2 * self.cfg.dash_line_speed);
        if self.dash_distance.abs() >= 10000.0 {
            self.dash_distance = 0.0;
        }
        if f.show_hud {
            draw_song_name(pg, f.song_name, f.song_path, s / 2.0, s - 5.0, f.ui_scale);
        }
        if let Some((pos, len)) = f.position {
            if len > 0.0 {
                let x = (pos / len) as f32 * s;
                pg.push_style();
                pg.stroke(Rgba::rgb(252.0, 4.0, 243.0));
                pg.line(x, s, x, s * 0.975);
                pg.pop_style();
            }
        }
        pg.pop_matrix();
        // pillarbox: black over anything the plasma drew outside the square
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::gray(0.0));
        if ox > 0.0 {
            pg.rect(0.0, 0.0, ox, h);
            pg.rect(ox + s, 0.0, w - ox - s, h);
        }
        if oy > 0.0 {
            pg.rect(0.0, 0.0, w, oy);
            pg.rect(0.0, oy + s, w, h - oy - s);
        }
        pg.pop_style();
        if f.show_hud {
            scene_hud(
                pg,
                "Halo Emblem",
                &[
                    format!(
                        "fins: {:.1}  blend: {}",
                        self.cfg.fins, BLEND_MODE_NAMES[self.cfg.current_blend_mode_index]
                    ),
                    "w waveform  x stacking  f fins  b blend  A rainbow  Y flip".to_string(),
                ],
                f.ui_scale,
            );
        }
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        let map = |v: f32, a: f32, b: f32, c2: f32, d: f32| c2 + (d - c2) * ((v - a) / (b - a));
        let cfg = &mut self.cfg;
        cfg.bezier_y_offset = map(
            c.ly,
            0.0,
            h,
            cfg.min_bezier_y_offset,
            cfg.max_bezier_y_offset,
        );
        cfg.wave_multiplier = map(c.ry, 0.0, h, 10.0, 300.0);
        cfg.diamond_width_offset = map(c.rx, 0.0, w, -120.0, 120.0);
        cfg.diamond_height_offset = map(c.ry, 0.0, h, -120.0, 120.0);
        cfg.tunnel_zoom_increment += (-2.0 - c.lt * 8.0) as i32;
        if c.a.pressed {
            cfg.rainbow_fins = !cfg.rainbow_fins;
        }
        if c.b.pressed {
            cfg.change_blend_mode();
        }
        if c.x.pressed || c.left_stick.pressed {
            cfg.background_enabled = !cfg.background_enabled;
        }
        if c.y.pressed {
            cfg.fin_rotation_clockwise = !cfg.fin_rotation_clockwise;
        }
        if c.right_stick.pressed {
            cfg.draw_inner_diamonds = !cfg.draw_inner_diamonds;
        }
        if c.dpad_right.pressed {
            self.cycle_background_mode(1);
        }
        if c.dpad_left.pressed {
            self.cycle_background_mode(-1);
        }
        // Java's global shortcuts for the backgrounds, which this scene reads
        global_dpad(&mut self.cfg, c);
    }

    // w would otherwise reach the global shortcuts, and z the drop
    // choreographer: claim both, as in Java.
    fn claims_key(&self, k: char) -> bool {
        matches!(k, 'w' | 'W' | 'z')
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        let cfg = &mut self.cfg;
        match k {
            'd' | 'D' => {
                let dir = if k == 'd' { -1.0 } else { 1.0 };
                self.tip_key_push = (self.tip_key_push + dir * TIP_KEY_STEP)
                    .clamp(-TIP_FROM_CORNER_AT_REST + 35.0, TIP_KEY_LIMIT);
            }
            'r' => {
                cfg.diamond_right_edge_x += 20.0;
                cfg.diamond_left_edge_x -= 20.0;
            }
            'R' => {
                cfg.diamond_right_edge_x -= 20.0;
                cfg.diamond_left_edge_x += 20.0;
            }
            'f' => cfg.draw_fins = !cfg.draw_fins,
            'F' => cfg.rainbow_fins = !cfg.rainbow_fins,
            'w' | 'W' => cfg.draw_waveform = !cfg.draw_waveform,
            'x' | 'X' => cfg.background_enabled = !cfg.background_enabled,
            'z' | 'Z' => cfg.draw_inner_diamonds = !cfg.draw_inner_diamonds,
            'y' | 'Y' => cfg.fin_rotation_clockwise = !cfg.fin_rotation_clockwise,
            'b' | 'B' => cfg.change_blend_mode(),
            _ => {}
        }
        global_keys(&mut self.cfg, k);
    }

    fn mouse_clicked(&mut self) {
        self.cfg.animated = !self.cfg.animated;
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "=== Halo Emblem (vector) ===".into(),
            "// Logic: logarithmic FFT bands -> diamond depth & fin rotation".into(),
            "dist = sin(t) * amplitude".into(),
            "rotation = config.logicalFrameCount * speed + bass_energy".into(),
        ]
    }
}
