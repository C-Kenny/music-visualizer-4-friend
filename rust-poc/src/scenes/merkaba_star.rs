//! MerkabaStarScene.pde: the Stella Octangula, two tetrahedra in one cube,
//! drawn as glowing edges with sphere nodes, an optional octahedron and
//! great circles. Bass pulses the radius, the mids spin it, beats burst it.

use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Blend, Kind, Painter, Rgba};
use crate::input::Pad;

const TET_A: [[f32; 3]; 4] = [[1., 1., 1.], [1., -1., -1.], [-1., 1., -1.], [-1., -1., 1.]];
const TET_B: [[f32; 3]; 4] = [[-1., -1., -1.], [-1., 1., 1.], [1., -1., 1.], [1., 1., -1.]];
const TET_EDGES: [[usize; 2]; 6] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
const TET_FACES: [[usize; 3]; 4] = [[0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3]];
const OCT: [[f32; 3]; 6] = [
    [1., 0., 0.],
    [-1., 0., 0.],
    [0., 1., 0.],
    [0., -1., 0.],
    [0., 0., 1.],
    [0., 0., -1.],
];
const OCT_EDGES: [[usize; 2]; 12] = [
    [0, 2],
    [0, 3],
    [0, 4],
    [0, 5],
    [1, 2],
    [1, 3],
    [1, 4],
    [1, 5],
    [2, 4],
    [2, 5],
    [3, 4],
    [3, 5],
];
/// (x tumble, orbit, z roll) rates for each rotation path
const PATH_RATES: [[f32; 3]; 5] = [
    [0.0, 1.0, 0.0],
    [0.6, 1.0, 0.0],
    [0.0, 0.7, 0.6],
    [1.0, 0.0, 0.0],
    [0.4, 0.8, 0.5],
];
const PATH_SECONDS: f32 = 500.0 / 60.0;

pub struct MerkabaStarScene {
    s_bass: f32,
    s_mid: f32,
    s_high: f32,
    s_beat: f32,
    beat_expand: f32,
    azim: f32,
    elev: f32,
    dist: f32,
    target_dist: f32,
    rot_speed: f32,
    target_rot: f32,
    rot_x: f32,
    rot_z: f32,
    path: usize,
    path_waited: f32,
    color_mode: usize,
    show_faces: bool,
    geo_mode: usize,
    anim: f32,
}

impl MerkabaStarScene {
    pub fn new() -> Self {
        MerkabaStarScene {
            s_bass: 0.0,
            s_mid: 0.0,
            s_high: 0.0,
            s_beat: 0.0,
            beat_expand: 0.0,
            azim: 0.55,
            elev: 0.30,
            dist: 630.0,
            target_dist: 630.0,
            rot_speed: 0.004,
            target_rot: 0.004,
            rot_x: 0.0,
            rot_z: 0.0,
            path: 0,
            path_waited: 0.0,
            color_mode: 0,
            show_faces: false,
            geo_mode: 0,
            anim: 0.0,
        }
    }

    fn reset(&mut self) {
        self.azim = 0.55;
        self.elev = 0.30;
        self.target_dist = 630.0;
        self.target_rot = 0.004;
        self.rot_x = 0.0;
        self.rot_z = 0.0;
    }

    fn edge_color(&self, is_a: bool, idx: usize, bright: f32, alpha: f32) -> Rgba {
        let (br, al) = (bright.clamp(0.0, 1.0), alpha.clamp(0.0, 1.0));
        match self.color_mode {
            0 => {
                if is_a {
                    Rgba::rgba(
                        65.0,
                        185.0 + (br * 70.0).trunc(),
                        255.0,
                        (al * 218.0).trunc(),
                    )
                } else {
                    Rgba::rgba(90.0, 255.0, 230.0, (al * 200.0).trunc())
                }
            }
            1 => {
                let h =
                    (idx as f32 * 52.0 + if is_a { 0.0 } else { 30.0 } + self.anim * 0.35) % 360.0;
                hsba(h, 70.0, 52.0 + (br * 48.0).trunc(), (al * 215.0).trunc())
            }
            _ => {
                let g = 155.0 + (br * 100.0).trunc();
                if is_a {
                    Rgba::rgba(
                        g,
                        (g * 0.84).trunc(),
                        (g * 0.12).trunc(),
                        (al * 215.0).trunc(),
                    )
                } else {
                    Rgba::rgba(
                        (g * 0.88).trunc(),
                        (g * 0.70).trunc(),
                        12.0,
                        (al * 200.0).trunc(),
                    )
                }
            }
        }
    }

    fn face_color(&self, is_a: bool, idx: usize, bright: f32, alpha: f32) -> Rgba {
        let (br, al) = (bright.clamp(0.0, 1.0), alpha.clamp(0.0, 1.0));
        let a = (al * 255.0).trunc();
        match self.color_mode {
            0 => {
                if is_a {
                    Rgba::rgba(40.0, 100.0 + (br * 100.0).trunc(), 200.0, a)
                } else {
                    Rgba::rgba(50.0, 170.0 + (br * 85.0).trunc(), 170.0, a)
                }
            }
            1 => {
                let h =
                    (idx as f32 * 52.0 + if is_a { 0.0 } else { 30.0 } + self.anim * 0.35) % 360.0;
                hsba(h, 65.0, 40.0 + (br * 35.0).trunc(), a)
            }
            _ => {
                let g = 100.0 + (br * 90.0).trunc();
                Rgba::rgba(g, (g * 0.84).trunc(), 12.0, a)
            }
        }
    }

    fn vertex_color(&self, is_a: bool, bright: f32, alpha: f32) -> Rgba {
        let (br, al) = (bright.clamp(0.0, 1.0), alpha.clamp(0.0, 1.0));
        let a = (al * 255.0).trunc();
        match self.color_mode {
            0 => {
                if is_a {
                    Rgba::rgba(110.0, 200.0 + (br * 55.0).trunc(), 255.0, a)
                } else {
                    Rgba::rgba(130.0, 255.0, 240.0, a)
                }
            }
            1 => {
                let h = if is_a { 210.0 } else { 130.0 } + self.anim * 0.5;
                hsba(h % 360.0, 60.0, 72.0 + (br * 28.0).trunc(), a)
            }
            _ => {
                let g = 210.0 + (br * 45.0).trunc();
                Rgba::rgba(g, (g * 0.85).trunc(), 60.0, a)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn tet_edges(
        &self,
        pg: &mut Painter,
        v: &[[f32; 3]; 4],
        sr: f32,
        glow: f32,
        is_a: bool,
        weight: f32,
        alpha: f32,
    ) {
        pg.stroke_weight(weight);
        pg.no_fill();
        for e in TET_EDGES {
            pg.stroke(self.edge_color(is_a, e[0] + e[1], glow, alpha));
            let (a, b) = (v[e[0]], v[e[1]]);
            pg.line3(
                a[0] * sr,
                a[1] * sr,
                a[2] * sr,
                b[0] * sr,
                b[1] * sr,
                b[2] * sr,
            );
        }
    }

    fn great_circles(&self, pg: &mut Painter, r: f32, glow: f32, ts: f32, scale: f32) {
        pg.no_fill();
        let segs = 96;
        let base_a = (0.35 + self.s_mid * 0.30 + self.s_beat * 0.20).clamp(0.0, 1.0) * scale;
        let weight = ts * (0.85 + self.s_high * 0.55) * scale;
        let circle = |pg: &mut Painter, plane: usize| {
            pg.begin_shape(Kind::Polygon);
            for i in 0..=segs {
                let a = TWO_PI * i as f32 / segs as f32;
                let (c, s) = (a.cos() * r, a.sin() * r);
                match plane {
                    0 => pg.vertex3(c, s, 0.0),
                    1 => pg.vertex3(c, 0.0, s),
                    _ => pg.vertex3(0.0, c, s),
                }
            }
            pg.end_shape(true);
        };
        for (w, gk, ak) in [(weight * 3.5, 0.55, base_a * 0.18), (weight, 0.68, base_a)] {
            pg.stroke_weight(w);
            for (plane, (is_a, idx)) in [(true, 10), (false, 11), (true, 12)]
                .into_iter()
                .enumerate()
            {
                pg.stroke(self.edge_color(is_a, idx, glow * gk * scale, ak));
                circle(pg, plane);
            }
        }
    }
}

impl Scene for MerkabaStarScene {
    fn name(&self) -> &'static str {
        "MerkabaStarScene"
    }

    fn on_enter(&mut self) {
        self.azim = 0.55;
        self.elev = 0.30;
        self.beat_expand = 0.0;
        self.rot_x = 0.0;
        self.rot_z = 0.0;
        self.path = 0;
        self.path_waited = 0.0;
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.anim = c.animation_frames();
        self.s_bass = lerp(self.s_bass, a.bass, c.ease(0.07));
        self.s_mid = lerp(self.s_mid, a.mid, c.ease(0.07));
        self.s_high = lerp(self.s_high, a.high, c.ease(0.07));
        if a.is_beat && c.new_tick() {
            self.s_beat = 1.0;
            self.beat_expand = 1.0;
        }
        self.s_beat = lerp(self.s_beat, 0.0, c.ease(0.07));
        self.beat_expand = lerp(self.beat_expand, 0.0, c.ease(0.11));
        self.dist = lerp(self.dist, self.target_dist, c.ease(0.06));
        self.rot_speed = lerp(self.rot_speed, self.target_rot, c.ease(0.05));
        let spd = c.step_at60(a.rot_dir * self.rot_speed * (1.0 + self.s_mid * 2.0));
        let pr = PATH_RATES[self.path];
        self.azim += spd * pr[1];
        self.rot_x += spd * pr[0];
        self.rot_z += spd * pr[2];
        self.path_waited += c.frame_seconds;
        if self.path_waited >= PATH_SECONDS {
            self.path_waited %= PATH_SECONDS;
            self.path = (self.path + 1) % 5;
        }

        let r = 165.0 * (1.0 + self.s_bass * 0.16 + self.s_beat * 0.24 + self.beat_expand * 0.10);
        let sr = r / 3f32.sqrt();
        let glow = 0.5 + self.s_bass * 0.55 + self.s_beat * 0.55 + self.s_high * 0.35;
        let ts = f.ui_scale;

        pg.background(Rgba::rgb(3.0, 5.0, 16.0));
        pg.push_style();
        pg.begin_3d();
        let (ex, ey, ez) = (
            self.dist * self.elev.cos() * self.azim.sin(),
            self.dist * self.elev.sin(),
            self.dist * self.elev.cos() * self.azim.cos(),
        );
        pg.camera(ex, ey, ez, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0);
        pg.perspective(PI / 3.5, pg.width() / pg.height(), 5.0, 5000.0);
        pg.rotate_x(self.rot_x);
        pg.rotate_z(self.rot_z);
        pg.blend_mode(Blend::Add);
        pg.no_fill();
        self.tet_edges(pg, &TET_A, sr, glow, true, 10.0, 0.10);
        self.tet_edges(pg, &TET_B, sr, glow, false, 10.0, 0.10);
        let core_w = 1.6 + self.s_high * 0.7;
        self.tet_edges(pg, &TET_A, sr, glow, true, core_w, 0.88);
        self.tet_edges(pg, &TET_B, sr, glow, false, core_w, 0.88);
        if self.s_high > 0.35 {
            let h = self.s_high;
            self.tet_edges(pg, &TET_A, sr, h, true, 0.6, h * 0.28);
            self.tet_edges(pg, &TET_B, sr, h, false, 0.6, h * 0.28);
        }
        if self.geo_mode >= 1 {
            pg.stroke_weight(ts * 0.65);
            for e in OCT_EDGES {
                pg.stroke(self.edge_color(true, e[0] + e[1] + 20, glow * 0.45, 0.40));
                let (p, q) = (OCT[e[0]], OCT[e[1]]);
                pg.line3(
                    p[0] * sr,
                    p[1] * sr,
                    p[2] * sr,
                    q[0] * sr,
                    q[1] * sr,
                    q[2] * sr,
                );
            }
        }
        let gc = [0.35, 0.62, 1.0][self.geo_mode];
        self.great_circles(pg, r, glow, ts, gc);

        let vr = (8.0 + self.s_beat * 14.0 + self.beat_expand * 10.0) * ts;
        pg.no_stroke();
        for (tet, is_a) in [(&TET_A, true), (&TET_B, false)] {
            for v in tet.iter() {
                pg.fill(self.vertex_color(is_a, glow, 0.85));
                pg.push_matrix();
                pg.translate3(v[0] * sr, v[1] * sr, v[2] * sr);
                pg.sphere(vr);
                pg.pop_matrix();
            }
        }
        if self.show_faces {
            for (tet, is_a) in [(&TET_A, true), (&TET_B, false)] {
                for (fi, face) in TET_FACES.iter().enumerate() {
                    pg.fill(self.face_color(is_a, fi, glow * 0.5, 0.10 + self.s_beat * 0.07));
                    pg.begin_shape(Kind::Triangles);
                    for &k in face {
                        pg.vertex3(tet[k][0] * sr, tet[k][1] * sr, tet[k][2] * sr);
                    }
                    pg.end_shape(false);
                }
            }
        }
        pg.blend_mode(Blend::Blend);
        pg.end_3d();
        pg.pop_style();

        if !f.show_hud {
            return;
        }
        let modes = ["Blue/Cyan", "Rainbow", "Gold"];
        let geos = ["Merkaba", "+Octahedron", "+Circles"];
        let white = |a: f32| Rgba::rgba(255.0, 255.0, 255.0, a);
        pg.text_v(
            "Merkaba / Stella Octangula",
            16.0 * ts,
            12.0 * ts,
            18.0 * ts,
            0,
            1,
            white(165.0 + (self.s_beat * 90.0).trunc()),
        );
        pg.text_v(
            &format!(
                "Colour: {}  |  Geo: {}{}",
                modes[self.color_mode],
                geos[self.geo_mode],
                if self.show_faces { "  |  faces" } else { "" }
            ),
            16.0 * ts,
            36.0 * ts,
            9.0 * ts,
            0,
            1,
            white(85.0),
        );
        pg.text_v(
            "A faces   B colour   [ ] geo   R reset   scroll zoom",
            16.0 * ts,
            48.0 * ts,
            9.0 * ts,
            0,
            1,
            white(85.0),
        );
        let h = pg.height();
        audio_bars(
            pg,
            ts,
            (16.0 * ts, h - 30.0 * ts, 7.0 * ts, 22.0 * ts, 11.0 * ts),
            [self.s_bass, self.s_mid, self.s_high],
            [
                Rgba::rgb(0.0, 190.0, 255.0),
                Rgba::rgb(0.0, 255.0, 130.0),
                Rgba::rgb(255.0, 90.0, 255.0),
            ],
            Rgba::rgba(35.0, 35.0, 35.0, 160.0),
            75.0,
        );
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        if c.a.pressed {
            self.show_faces = !self.show_faces;
        }
        if c.b.pressed {
            self.color_mode = (self.color_mode + 1) % 3;
        }
        if c.lb.pressed {
            self.geo_mode = (self.geo_mode + 2) % 3;
        }
        if c.rb.pressed {
            self.geo_mode = (self.geo_mode + 1) % 3;
        }
        if c.x.pressed {
            self.reset();
        }
        if c.y.pressed {
            self.s_beat = 1.0;
        }
        let ly = stick(c.ly, h);
        if ly.abs() > 0.08 {
            self.target_dist = constrain(self.target_dist + ly * 14.0, 180.0, 1500.0);
        }
        let (rx, ry) = (stick(c.rx, w), stick(c.ry, h));
        if rx.abs() > 0.08 {
            self.azim += rx * 0.032;
        }
        if ry.abs() > 0.08 {
            self.elev = constrain(self.elev + ry * 0.026, -HALF_PI * 0.88, HALF_PI * 0.88);
        }
        if c.lt > 0.15 {
            self.target_rot = lerp(self.target_rot, 0.0003, 0.08);
        }
        if c.rt > 0.15 {
            self.target_rot = lerp(self.target_rot, 0.026, 0.08);
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        match k {
            'f' | 'F' => self.show_faces = !self.show_faces,
            'c' | 'C' => self.color_mode = (self.color_mode + 1) % 3,
            'r' | 'R' => self.reset(),
            '[' => self.geo_mode = (self.geo_mode + 2) % 3,
            ']' => self.geo_mode = (self.geo_mode + 1) % 3,
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Merkaba / Stella Octangula ===",
            "",
            "Two tetrahedra in a common cube:",
            "  A: (1,1,1)(1,-1,-1)(-1,1,-1)(-1,-1,1)",
            "  B: (-1,-1,-1)(-1,1,1)(1,-1,1)(1,1,-1)",
            "  A\u{2229}B = regular octahedron",
            "",
            "Bass  \u{2192} circumradius pulse",
            "Mid   \u{2192} rotation speed",
            "High  \u{2192} edge brightness",
            "Beat  \u{2192} vertex expansion burst",
            "",
            "A faces  B colour  [ ] geo",
            "RStick orbit   LT/RT speed",
            "R reset   scroll zoom",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}
