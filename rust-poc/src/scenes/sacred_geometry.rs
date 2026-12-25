//! SacredGeometryScene.pde: Flower of Life, Metatron's Cube, Seed of Life
//! and a tube torus, breathing with the bands.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::hud::scene_hud;
use crate::input::Pad;

pub struct SacredGeometryScene {
    rotation: f32,
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    kind: usize,
    spin: Param,
    scale: Param,
    hue: Param,
    depth: Param,
    selected: usize,
    anim: f32,
}

impl SacredGeometryScene {
    pub fn new() -> Self {
        SacredGeometryScene {
            rotation: 0.0,
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            kind: 0,
            spin: Param::new("Rotation Speed", -2.0, 2.0, 1.0),
            scale: Param::new("Pattern Scale", 0.5, 2.0, 1.0),
            hue: Param::new("Hue Shift", 0.0, 360.0, 0.0),
            depth: Param::new("Detail", 1.0, 4.0, 3.0),
            selected: 0,
            anim: 0.0,
        }
    }

    /// Self-similar: a centre circle and six petals, each with its own
    /// half-size flower. The inner levels fade in with mids and bass.
    fn flower(&self, pg: &mut Painter, cx: f32, cy: f32, r: f32, depth: i32) {
        if depth <= 0 || r < 5.0 {
            return;
        }
        let alpha = match depth {
            3 => 180.0,
            2 => 30.0 + self.s_mid * 170.0,
            _ => self.s_bass * 140.0,
        };
        if alpha < 4.0 {
            return;
        }
        let hue = (180.0 + (3 - depth) as f32 * 50.0 + self.anim * 0.2 + self.hue.value) % 360.0;
        pg.stroke(Rgba::hsb(hue, 210.0, 255.0, alpha));
        pg.ellipse(cx, cy, r * 2.0, r * 2.0);
        for i in 0..6 {
            let a = TWO_PI * i as f32 / 6.0;
            let (px, py) = (cx + a.cos() * r, cy + a.sin() * r);
            pg.ellipse(px, py, r * 2.0, r * 2.0);
            self.flower(pg, px, py, r * 0.5, depth - 1);
        }
    }

    fn metatron(&self, pg: &mut Painter, r: f32) {
        let mut c = vec![(0.0f32, 0.0f32)];
        for ring in [1.0, 2.0] {
            for i in 0..6 {
                let a = TWO_PI * i as f32 / 6.0;
                c.push((a.cos() * r * ring, a.sin() * r * ring));
            }
        }
        pg.stroke(Rgba::hsb(
            (60.0 + self.hue.value) % 360.0,
            255.0,
            255.0,
            100.0,
        ));
        for i in 0..c.len() {
            for j in i + 1..c.len() {
                pg.line(c[i].0, c[i].1, c[j].0, c[j].1);
            }
        }
        for (i, p) in c.iter().enumerate() {
            let size = if i == 0 { r * 0.8 } else { r * 0.6 };
            pg.stroke(Rgba::hsb(
                (200.0 + self.hue.value) % 360.0,
                255.0,
                255.0,
                200.0,
            ));
            pg.ellipse(p.0, p.1, size, size);
        }
    }

    fn seed(&self, pg: &mut Painter, r: f32) {
        pg.stroke(Rgba::hsb(
            (180.0 + self.hue.value) % 360.0,
            255.0,
            255.0,
            200.0,
        ));
        pg.ellipse(0.0, 0.0, r * 2.0, r * 2.0);
        for i in 0..6 {
            let a = TWO_PI * i as f32 / 6.0;
            pg.stroke(Rgba::hsb(
                (180.0 + i as f32 * 15.0 + self.hue.value) % 360.0,
                255.0,
                255.0,
                180.0,
            ));
            pg.ellipse(a.cos() * r, a.sin() * r, r * 2.0, r * 2.0);
        }
    }

    fn torus(&self, pg: &mut Painter, r: f32, detail: i32) {
        pg.stroke_weight(1.0 + self.s_high * 1.5);
        for i in 0..detail {
            let a = TWO_PI * i as f32 / detail as f32;
            pg.stroke(Rgba::hsb(
                (180.0 + i as f32 * (180.0 / detail as f32) + self.anim + self.hue.value) % 360.0,
                255.0,
                255.0,
                120.0,
            ));
            pg.ellipse(a.cos() * r * 0.5, a.sin() * r * 0.5, r * 1.5, r * 1.5);
        }
    }
}

impl Scene for SacredGeometryScene {
    fn name(&self) -> &'static str {
        "SacredGeometryScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        vec![
            &mut self.spin,
            &mut self.scale,
            &mut self.hue,
            &mut self.depth,
        ]
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        pg.background(Rgba::rgb(5.0, 5.0, 10.0));
        let e = f.clock.ease(0.1);
        self.s_bass = lerp(self.s_bass, f.audio.bass, e);
        self.s_mid = lerp(self.s_mid, f.audio.mid, e);
        self.s_high = lerp(self.s_high, f.audio.high, e);
        self.anim = f.clock.animation_frames();
        self.rotation += f
            .clock
            .step_at60(f.audio.rot_dir * (0.005 + self.s_mid * 0.02) * self.spin.value);

        pg.push_style();
        pg.push_matrix();
        pg.translate(pg.width() / 2.0, pg.height() / 2.0);
        pg.rotate(self.rotation);
        pg.no_fill();
        pg.stroke_weight(1.5 + self.s_high * 2.5);
        let sc = self.scale.value;
        match self.kind {
            0 => {
                let r = (80.0 + self.s_bass * 30.0) * sc;
                self.flower(pg, 0.0, 0.0, r, self.depth.value.round() as i32);
            }
            1 => self.metatron(pg, (120.0 + self.s_bass * 60.0) * sc),
            2 => self.seed(pg, (150.0 + self.s_bass * 80.0) * sc),
            _ => {
                let detail = 12
                    + (self.s_mid * 20.0) as i32
                    + ((self.depth.value - 3.0) * 4.0).round() as i32;
                self.torus(pg, (100.0 + self.s_bass * 50.0) * sc, detail.max(4));
            }
        }
        pg.pop_matrix();
        pg.pop_style();

        let name = [
            "Flower of Life",
            "Metatron's Cube",
            "Seed of Life",
            "Tube Torus",
        ][self.kind];
        scene_hud(
            pg,
            "Sacred Geometry",
            &[
                format!("Type: {name}"),
                "A (controller) or SPACE to cycle".into(),
                format!(
                    "spin {:.2}  scale {:.2}  hue {:.0}  detail {}",
                    self.spin.value,
                    self.scale.value,
                    self.hue.value,
                    self.depth.value.round()
                ),
            ],
            f.ui_scale,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if c.a.pressed {
            self.kind = (self.kind + 1) % 4;
        }
        // A already cycles the type, so no reset-on-A here.
        route_sticks(
            c,
            w,
            h,
            &mut [
                &mut self.spin,
                &mut self.scale,
                &mut self.hue,
                &mut self.depth,
            ],
            false,
        );
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if k == ' ' {
            self.kind = (self.kind + 1) % 4;
            return;
        }
        param_key(
            &mut [
                &mut self.spin,
                &mut self.scale,
                &mut self.hue,
                &mut self.depth,
            ],
            &mut self.selected,
            k,
        );
    }

    fn on_enter(&mut self) {
        self.rotation = 0.0;
    }

    fn code_lines(&self) -> Vec<String> {
        vec![
            "Procedural Sacred Geometry".into(),
            "Hexagonal tiling + Metatron graph".into(),
        ]
    }
}
