//! PrismCodexScene.pde: three rings of light nodes (6, 10, 14), each
//! driven by a band of the spectrum and joined by beams, over a shader
//! backdrop that answers the kick, snare, hats and vocals. Every 16 beats
//! the nodes fly into a figure (a letter, a shape or a constellation) and
//! a new song's title is spelled out once. Typing mode (Enter) spells a
//! word, and a few words do more: CLOCK, TIME, BPM, COUNTDOWN, MIDNIGHT,
//! MORSE <word>, a shape's or a constellation's name.

use super::shader_canvas::ShaderCanvas;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Image, Painter, Rgba, put_argb};
use crate::hud::{draw_song_name, scene_hud};
use crate::input::Pad;
use crate::rng::Rng;
use crate::shader::Shader;

const LETTER_EVERY_BEATS: i32 = 16;
const LETTER_HOLD_BEATS: i32 = 8;
const LETTER_GLIDE: f32 = 0.06;
const LETTER_HEIGHT: f32 = 0.62;
const NODE_COUNTS: [usize; 3] = [6, 10, 14];
const NODE_TOTAL: usize = 30;
const INNER_NODES: usize = 16;
const FRAMED_LETTER_TO_RADIUS: f32 = 1.3;
const LETTER_TO_LETTER_GLIDE: f32 = 0.12;
const SPELL_BEATS_PER_LETTER: i32 = 2;
const SPELL_MOST_LETTERS: usize = 24;

const LETTERS: [&str; 26] = [
    "0,6 2,0 4,6|1,3 3,3",
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3|3,3 4,4 4,5 3,6 0,6",
    "4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5",
    "0,0 0,6 3,6 4,5 4,1 3,0 0,0",
    "4,0 0,0 0,6 4,6|0,3 3,3",
    "4,0 0,0 0,6|0,3 3,3",
    "4,1 3,0 1,0 0,1 0,5 1,6 3,6 4,5 4,3 2,3",
    "0,0 0,6|4,0 4,6|0,3 4,3",
    "1,0 3,0|2,0 2,6|1,6 3,6",
    "1,0 4,0|3,0 3,5 2,6 1,6 0,5",
    "0,0 0,6|4,0 0,4|1,3 4,6",
    "0,0 0,6 4,6",
    "0,6 0,0 2,3 4,0 4,6",
    "0,6 0,0 4,6 4,0",
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0",
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3",
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2,4 4,6",
    "0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6",
    "4,1 3,0 1,0 0,1 0,2 1,3 3,3 4,4 4,5 3,6 1,6 0,5",
    "0,0 4,0|2,0 2,6",
    "0,0 0,5 1,6 3,6 4,5 4,0",
    "0,0 2,6 4,0",
    "0,0 1,6 2,3 3,6 4,0",
    "0,0 4,6|4,0 0,6",
    "0,0 2,3 4,0|2,3 2,6",
    "0,0 4,0 0,6 4,6",
];
const SHAPE_NAMES: [&str; 9] = [
    "Heart",
    "Star",
    "Infinity",
    "Note",
    "Lightning",
    "Star of David",
    "Pi",
    "Sine",
    "Spiral",
];
const SHAPES: [&str; 9] = [
    "3,6 0.6,3.4 0,2 0.3,0.8 1.2,0.1 2.2,0.2 3,1.2 3.8,0.2 4.8,0.1 5.7,0.8 6,2 5.4,3.4 3,6",
    "3,0 4.88,5.79 -0.04,2.21 6.04,2.21 1.12,5.79 3,0",
    "6,3 5.70,4.25 4.87,4.56 3.67,3.69 2.33,2.31 1.13,1.44 0.30,1.75 0,3 0.30,4.25 1.13,4.56 2.33,3.69 3.67,2.31 4.87,1.44 5.70,1.75 6,3",
    "1.8,6 0.6,6 0,5.3 0.4,4.6 1.6,4.6 2.2,5.3 1.8,6|2.2,5.3 2.2,0 4,1.4 4,2.6",
    "3.6,0 1,3.4 2.6,3.4 1.6,6 5,2.3 3.3,2.3 4.6,0 3.6,0",
    "3,0 5.60,4.50 0.40,4.50 3,0|3,6 0.40,1.50 5.60,1.50 3,6",
    "0,2 0.6,1 5,1|1.6,1 1.6,4.2 1,5|3.7,1 3.7,4.4 4.3,5 5,4.4",
    "0,2 0.5,1 1,0.3 1.5,0 2,0.3 2.5,1 3,2 3.5,3 4,3.7 4.5,4 5,3.7 5.5,3 6,2",
    "3,3 3.5,3 3.5,2.5 2.5,2.5 2.5,3.5 4,3.5 4,2 2,2 2,4 4.5,4 4.5,1.5 1.5,1.5 1.5,4.5 5,4.5",
];
const CONSTELLATION_NAMES: [&str; 8] = [
    "Big Dipper",
    "Orion",
    "Cassiopeia",
    "Southern Cross",
    "Cygnus",
    "Leo",
    "Lyra",
    "Delphinus",
];
const CONSTELLATION_STARS: [&[f32]; 8] = [
    &[
        11.06, 61.75, 11.03, 56.38, 11.90, 53.69, 12.26, 57.03, 12.90, 55.96, 13.40, 54.93, 13.79,
        49.31,
    ],
    &[
        5.92, 7.41, 5.42, 6.35, 5.59, 9.93, 5.68, -1.94, 5.60, -1.20, 5.53, -0.30, 5.80, -9.67,
        5.24, -8.20,
    ],
    &[
        0.15, 59.15, 0.68, 56.54, 0.95, 60.72, 1.43, 60.24, 1.91, 63.67,
    ],
    &[
        12.44, -63.10, 12.80, -59.69, 12.52, -57.11, 12.25, -58.75, 12.36, -60.40,
    ],
    &[
        20.69, 45.28, 20.37, 40.26, 20.77, 33.97, 19.75, 45.13, 19.51, 27.96,
    ],
    &[
        10.14, 11.97, 10.12, 16.76, 10.33, 19.84, 10.28, 23.42, 9.88, 26.01, 9.76, 23.77, 11.24,
        20.52, 11.82, 14.57, 11.24, 15.43,
    ],
    &[
        18.62, 38.78, 18.75, 37.61, 18.83, 33.36, 18.98, 32.69, 18.91, 36.90,
    ],
    &[
        20.55, 11.30, 20.63, 14.60, 20.66, 15.91, 20.78, 16.12, 20.72, 15.07,
    ],
];
const CONSTELLATION_LINES: [&[usize]; 8] = [
    &[0, 1, 1, 2, 2, 3, 3, 0, 3, 4, 4, 5, 5, 6],
    &[2, 0, 2, 1, 0, 3, 1, 5, 5, 4, 4, 3, 3, 6, 5, 7],
    &[0, 1, 1, 2, 2, 3, 3, 4],
    &[2, 0, 1, 3],
    &[0, 1, 1, 4, 3, 1, 1, 2],
    &[0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 2, 6, 6, 7, 7, 8, 8, 0, 6, 8],
    &[0, 1, 1, 2, 2, 3, 3, 4, 4, 1],
    &[0, 1, 1, 2, 2, 3, 3, 4, 4, 1],
];
const DIGITS: [&str; 10] = [
    "1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0",
    "1,1 2,0 2,6|0.5,6 3.5,6",
    "0,1 1,0 3,0 4,1 4,2 0,6 4,6",
    "0,0 4,0 2,3 3,3 4,4 4,5 3,6 0,6",
    "3,6 3,0 0,4 4,4",
    "4,0 0,0 0,3 3,3 4,4 4,5 3,6 0,6",
    "4,0 2,0 0,2 0,5 1,6 3,6 4,5 4,4 3,3 0,3",
    "0,0 4,0 1,6",
    "1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3 1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3",
    "0,6 2,6 4,4 4,1 3,0 1,0 0,1 0,2 1,3 4,3",
];
const MORSE: [&str; 26] = [
    ".-", "-...", "-.-.", "-..", ".", "..-.", "--.", "....", "..", ".---", "-.-", ".-..", "--",
    "-.", "---", ".--.", "--.-", ".-.", "...", "-", "..-", "...-", ".--", "-..-", "-.--", "--..",
];

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Letter,
    Constellation,
    Shape,
}

fn smooth_step(e0: f32, e1: f32, x: f32) -> f32 {
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// node index (ring-major) -> (ring, index in ring)
fn ring_of(node: usize) -> (usize, usize) {
    if node < 6 {
        (0, node)
    } else if node < 16 {
        (1, node - 6)
    } else {
        (2, node - 16)
    }
}

pub struct PrismCodexScene {
    spin: f32,
    beat_glow: f32,
    beat_flash: f32,
    bass_pulse: f32,
    spin_kick: f32,
    ring_dir: f32,
    hue_shift: f32,
    trigger_hue: f32,
    trigger_density: f32,
    burst: f32,
    beat_counter: i32,
    lattice_drift: f32,
    spin_speed: f32,
    drift_speed: f32,
    node: [[(f32, f32); 14]; 3],
    framed: bool,
    point_count: usize,
    outer_radius: f32,
    kind: Kind,
    name: String,
    edges: Vec<(usize, usize)>,
    letter_index: i32,
    wanted: bool,
    beats_left: i32,
    beats_since: i32,
    amount: f32,
    lx: [f32; NODE_TOTAL],
    ly: [f32; NODE_TOTAL],
    node_for_point: [usize; NODE_TOTAL],
    node_letter: [(f32, f32); NODE_TOTAL],
    spelling: String,
    spelled_word: String,
    last_spelled: String,
    next_fallback_beat: f32,
    missing_title_until: f32,
    last_shape: i32,
    last_constellation: i32,
    stage: ShaderCanvas,
    light: Shader,
    glow: Image,
    kick_light: f32,
    edge_light: f32,
    dust_light: f32,
    warmth: f32,
    rotation: f32,
    travel: f32,
    arrival: f32,
    signal: f32,
    dial: bool,
    previous_second: i32,
    drop_digit: i32,
    second_of_day: f32,
    next_glyph: f32,
    timed: Vec<char>,
    timed_index: usize,
    morse: Vec<u8>,
    morse_start: f32,
    composing: bool,
    draft: String,
    secs: f32,
    song: String,
    show_hud: bool,
    tempo_locked: bool,
    bpm: f32,
    rng: Rng,
}

impl PrismCodexScene {
    pub fn new(rng: &mut Rng) -> Self {
        let mut glow = Image::new(96, 96);
        for y in 0..96 {
            for x in 0..96 {
                let d = ((x as f32 - 47.5) / 48.0).powi(2) + ((y as f32 - 47.5) / 48.0).powi(2);
                let a =
                    (255.0 * (0.65 * (-16.0 * d).exp() + 0.35 * (-5.0 * d).exp())).round() as u32;
                put_argb(&mut glow.data, y * 96 + x, (a.min(255) << 24) | 0xffffff);
            }
        }
        glow.touch();
        PrismCodexScene {
            spin: 0.0,
            beat_glow: 0.0,
            beat_flash: 0.0,
            bass_pulse: 0.0,
            spin_kick: 0.0,
            ring_dir: 1.0,
            hue_shift: 0.0,
            trigger_hue: 0.0,
            trigger_density: 0.0,
            burst: 0.0,
            beat_counter: 0,
            lattice_drift: 0.0,
            spin_speed: 0.0025,
            drift_speed: 0.35,
            node: [[(0.0, 0.0); 14]; 3],
            framed: false,
            point_count: NODE_TOTAL,
            outer_radius: 0.0,
            kind: Kind::Shape,
            name: String::new(),
            edges: Vec::new(),
            letter_index: -1,
            wanted: false,
            beats_left: 0,
            beats_since: 0,
            amount: 0.0,
            lx: [0.0; NODE_TOTAL],
            ly: [0.0; NODE_TOTAL],
            node_for_point: [0; NODE_TOTAL],
            node_letter: [(0.0, 0.0); NODE_TOTAL],
            spelling: String::new(),
            spelled_word: String::new(),
            last_spelled: String::new(),
            next_fallback_beat: 0.0,
            missing_title_until: 0.0,
            last_shape: -1,
            last_constellation: -1,
            stage: ShaderCanvas::new(),
            light: Shader::new(
                "prism_codex.glsl",
                include_str!("../../../Music_Visualizer_CK/data/shaders/prism_codex.glsl"),
            ),
            glow,
            kick_light: 0.0,
            edge_light: 0.0,
            dust_light: 0.0,
            warmth: 0.0,
            rotation: 0.0,
            travel: 0.0,
            arrival: 0.0,
            signal: 0.0,
            dial: false,
            previous_second: -1,
            drop_digit: 0,
            second_of_day: 0.0,
            next_glyph: 0.0,
            timed: Vec::new(),
            timed_index: 0,
            morse: Vec::new(),
            morse_start: 0.0,
            composing: false,
            draft: String::new(),
            secs: 0.0,
            song: String::new(),
            show_hud: true,
            tempo_locked: false,
            bpm: 0.0,
            rng: Rng::new(rng.next_u64()),
        }
    }

    fn flare(&mut self, pg: &mut Painter, x: f32, y: f32, side: f32, hue: f32, strength: f32) {
        let tint = Rgba::rgba(110.0 + hue * 100.0, 195.0 + hue * 30.0, 255.0, strength);
        pg.image_tinted(
            &mut self.glow,
            x - side / 2.0,
            y - side / 2.0,
            side,
            side,
            tint,
        );
    }

    fn pick(&mut self, n: usize, not: i32) -> usize {
        loop {
            let k = self.rng.random(n as f32) as usize % n;
            if n <= 1 || k as i32 != not {
                return k;
            }
        }
    }

    fn start_letter(&mut self) {
        self.spelling.clear();
        self.kind = match self.kind {
            Kind::Letter => Kind::Constellation,
            Kind::Constellation => Kind::Shape,
            Kind::Shape => Kind::Letter,
        };
        let framed = !self.framed;
        match self.kind {
            Kind::Letter => {
                let next = self.pick(LETTERS.len(), self.letter_index);
                self.show_letter(next, framed, LETTER_HOLD_BEATS);
            }
            Kind::Shape => {
                let s = self.pick(SHAPES.len(), self.last_shape);
                self.last_shape = s as i32;
                self.show_figure(
                    Kind::Shape,
                    SHAPE_NAMES[s],
                    Some(SHAPES[s]),
                    None,
                    framed,
                    LETTER_HOLD_BEATS,
                );
            }
            Kind::Constellation => {
                let c = self.pick(CONSTELLATION_NAMES.len(), self.last_constellation);
                self.last_constellation = c as i32;
                self.show_figure(
                    Kind::Constellation,
                    CONSTELLATION_NAMES[c],
                    None,
                    Some(c),
                    framed,
                    LETTER_HOLD_BEATS,
                );
            }
        }
    }

    fn show_letter(&mut self, index: usize, framed: bool, hold: i32) {
        let index = index.min(25);
        self.letter_index = index as i32;
        let name = ((b'A' + index as u8) as char).to_string();
        self.show_figure(
            Kind::Letter,
            &name,
            Some(LETTERS[index]),
            None,
            framed,
            hold,
        );
    }

    fn show_figure(
        &mut self,
        kind: Kind,
        name: &str,
        strokes: Option<&str>,
        constellation: Option<usize>,
        framed: bool,
        hold: i32,
    ) {
        let was_showing = self.amount > 0.02;
        self.arrival = 0.0;
        self.kind = kind;
        self.name = name.to_string();
        self.framed = framed;
        match constellation {
            Some(c) => self.layout_constellation(c),
            None => {
                self.point_count = if name == ":" {
                    2
                } else if framed {
                    INNER_NODES
                } else {
                    NODE_TOTAL
                };
                self.layout_letter(strokes.unwrap_or(""));
                if name == ":" {
                    self.ly[0] = -0.2;
                    self.ly[1] = 0.2;
                }
            }
        }
        self.match_nodes();
        if !was_showing {
            let mut k = 0;
            for ring in 0..3 {
                for i in 0..NODE_COUNTS[ring] {
                    self.node_letter[k] = self.node[ring][i];
                    k += 1;
                }
            }
        }
        self.wanted = true;
        self.beats_left = hold;
        self.next_fallback_beat = self.secs + 1.25;
        self.beats_since = 0;
    }

    fn song_word(&self) -> String {
        if !self.show_hud {
            return String::new();
        }
        let name = &self.song;
        if name.is_empty() || name.starts_with("Live Audio") || name.starts_with("No audio") {
            return String::new();
        }
        let lower = name.to_lowercase();
        let mut base = name.as_str();
        for ext in [".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aiff", ".aif"] {
            if lower.ends_with(ext) {
                base = &name[..name.len() - ext.len()];
                break;
            }
        }
        let up: String = base
            .to_uppercase()
            .chars()
            .map(|c| if c.is_ascii_uppercase() { c } else { ' ' })
            .collect();
        let word = up.split_whitespace().collect::<Vec<_>>().join(" ");
        if word.len() > SPELL_MOST_LETTERS {
            word[..SPELL_MOST_LETTERS].trim().to_string()
        } else {
            word
        }
    }

    fn start_spelling(&mut self) {
        let word = self.song_word();
        if word.is_empty() {
            self.missing_title_until = self.secs + 2.0;
            return;
        }
        self.cancel_secret();
        self.missing_title_until = 0.0;
        self.spelled_word = word.clone();
        self.spelling = word.clone();
        self.last_spelled = word;
        self.spell_next();
    }

    fn spell_next(&mut self) {
        let mut extra = 0;
        while self.spelling.starts_with(' ') {
            self.spelling.remove(0);
            extra += 1;
        }
        if self.spelling.is_empty() {
            self.wanted = false;
            return;
        }
        let c = self.spelling.remove(0);
        if extra > 0 && self.wanted {
            self.beats_left += extra;
            self.spelling.insert(0, c);
            return;
        }
        self.show_letter((c as u8 - b'A') as usize, true, SPELL_BEATS_PER_LETTER);
    }

    fn layout_letter(&mut self, glyph: &str) {
        self.edges.clear();
        let corners: Vec<Vec<(f32, f32)>> = glyph
            .split('|')
            .map(|stroke| {
                stroke
                    .split_whitespace()
                    .map(|p| {
                        let mut it = p.split(',').map(|v| v.parse::<f32>().unwrap_or(0.0));
                        (it.next().unwrap_or(0.0), it.next().unwrap_or(0.0))
                    })
                    .collect()
            })
            .collect();
        let corner_count: usize = corners.iter().map(|c| c.len()).sum();
        let mut pieces: Vec<Vec<usize>> = corners
            .iter()
            .map(|c| vec![1; c.len().saturating_sub(1)])
            .collect();
        for _ in corner_count..self.point_count {
            let (mut bs, mut bk, mut best) = (0, 0, -1.0f32);
            for (si, xy) in corners.iter().enumerate() {
                for k in 0..pieces[si].len() {
                    let piece =
                        dist(xy[k].0, xy[k].1, xy[k + 1].0, xy[k + 1].1) / pieces[si][k] as f32;
                    if piece > best {
                        best = piece;
                        bs = si;
                        bk = k;
                    }
                }
            }
            if best >= 0.0 {
                pieces[bs][bk] += 1;
            }
        }
        let mut n = 0;
        for (si, xy) in corners.iter().enumerate() {
            if n >= self.point_count || xy.is_empty() {
                break;
            }
            let first = n;
            self.lx[n] = xy[0].0;
            self.ly[n] = xy[0].1;
            n += 1;
            for k in 0..pieces[si].len() {
                let parts = pieces[si][k];
                for part in 1..=parts {
                    if n >= self.point_count {
                        break;
                    }
                    let t = part as f32 / parts as f32;
                    self.lx[n] = lerp(xy[k].0, xy[k + 1].0, t);
                    self.ly[n] = lerp(xy[k].1, xy[k + 1].1, t);
                    n += 1;
                }
            }
            for i in first..n.saturating_sub(1) {
                self.edges.push((i, i + 1));
            }
        }
        while n < self.point_count && n > 0 {
            self.lx[n] = self.lx[n - 1];
            self.ly[n] = self.ly[n - 1];
            n += 1;
        }
        self.fit();
    }

    fn fit(&mut self) {
        let (mut l, mut r, mut t, mut b) = (f32::MAX, -f32::MAX, f32::MAX, -f32::MAX);
        for i in 0..self.point_count {
            l = l.min(self.lx[i]);
            r = r.max(self.lx[i]);
            t = t.min(self.ly[i]);
            b = b.max(self.ly[i]);
        }
        let size = (b - t).max((r - l) * 1.5).max(0.001);
        let (mx, my) = ((l + r) / 2.0, (t + b) / 2.0);
        for i in 0..self.point_count {
            self.lx[i] = (self.lx[i] - mx) / size;
            self.ly[i] = (self.ly[i] - my) / size;
        }
    }

    fn layout_constellation(&mut self, which: usize) {
        let stars = CONSTELLATION_STARS[which];
        let count = stars.len() / 2;
        let (mut ra, mut dec) = (0.0, 0.0);
        for i in 0..count {
            ra += stars[i * 2] / count as f32;
            dec += stars[i * 2 + 1] / count as f32;
        }
        let squeeze = (dec as f32).to_radians().cos();
        self.point_count = count;
        self.edges.clear();
        for i in 0..count {
            self.lx[i] = -(stars[i * 2] - ra) * 15.0 * squeeze;
            self.ly[i] = -(stars[i * 2 + 1] - dec);
        }
        let lines = CONSTELLATION_LINES[which];
        for p in lines.chunks(2) {
            if p.len() == 2 {
                self.edges.push((p[0], p[1]));
            }
        }
        self.fit();
    }

    fn match_nodes(&mut self) {
        let count = self.point_count;
        let mut nodes: Vec<(usize, f32)> = Vec::with_capacity(count);
        let mut k = 0;
        'outer: for ring in 0..3 {
            for i in 0..NODE_COUNTS[ring] {
                if k >= count {
                    break 'outer;
                }
                let (x, y) = self.node[ring][i];
                nodes.push((k, y.atan2(x)));
                k += 1;
            }
        }
        let mut points: Vec<(usize, f32)> = (0..count)
            .map(|j| (j, self.ly[j].atan2(self.lx[j])))
            .collect();
        nodes.sort_by(|a, b| a.1.total_cmp(&b.1));
        points.sort_by(|a, b| a.1.total_cmp(&b.1));
        for r in 0..count.min(nodes.len()) {
            self.node_for_point[points[r].0] = nodes[r].0;
        }
    }

    fn cancel_secret(&mut self) {
        self.dial = false;
        self.timed.clear();
        self.morse.clear();
        self.drop_digit = 0;
        self.signal = 0.0;
        self.wanted = false;
        self.beats_since = 0;
    }

    fn secret_active(&self) -> bool {
        self.dial || !self.timed.is_empty() || !self.morse.is_empty() || self.drop_digit != 0
    }

    fn start_digits(&mut self, v: &str) {
        self.timed = v.chars().collect();
        self.timed_index = 0;
        self.next_glyph = self.secs;
    }

    fn show_digit(&mut self, c: char) {
        let glyph = if c == ':' {
            "0,0|0,3"
        } else {
            DIGITS[(c as u8 - b'0') as usize % 10]
        };
        self.show_figure(Kind::Shape, &c.to_string(), Some(glyph), None, true, 1);
    }

    fn encode_morse(word: &str) -> Vec<u8> {
        let mut bits = Vec::new();
        for c in word.chars() {
            if c == ' ' {
                bits.extend_from_slice(b"0000");
                continue;
            }
            if !c.is_ascii_uppercase() {
                continue;
            }
            for d in MORSE[(c as u8 - b'A') as usize].chars() {
                bits.extend_from_slice(if d == '.' { b"10" } else { b"1110" });
            }
            bits.extend_from_slice(b"00");
        }
        bits
    }

    fn submit(&mut self, word: &str) {
        match word {
            "CLOCK" => self.dial = true,
            "TIME" => {
                use chrono::Timelike;
                let now = chrono::Local::now();
                self.start_digits(&format!("{:02}:{:02}", now.hour(), now.minute()));
            }
            "BPM" if self.tempo_locked => {
                let b = self.bpm.round() as i32;
                self.start_digits(&b.to_string());
            }
            "COUNTDOWN" => self.start_digits("321"),
            "MIDNIGHT" => self.start_digits("00:00"),
            w if w.starts_with("MORSE ") => {
                self.morse = Self::encode_morse(&w[6..]);
                self.morse_start = self.secs;
            }
            w => {
                if let Some(i) = SHAPE_NAMES.iter().position(|n| n.eq_ignore_ascii_case(w)) {
                    self.show_figure(
                        Kind::Shape,
                        SHAPE_NAMES[i],
                        Some(SHAPES[i]),
                        None,
                        true,
                        LETTER_HOLD_BEATS,
                    );
                    return;
                }
                if let Some(i) = CONSTELLATION_NAMES
                    .iter()
                    .position(|n| n.eq_ignore_ascii_case(w))
                {
                    self.show_figure(
                        Kind::Constellation,
                        CONSTELLATION_NAMES[i],
                        None,
                        Some(i),
                        true,
                        LETTER_HOLD_BEATS,
                    );
                    return;
                }
                self.spelling = w.to_string();
                self.spell_next();
            }
        }
    }

    fn update_secrets(&mut self, headless: bool) {
        let now = self.secs;
        if !headless {
            use chrono::Timelike;
            let local = chrono::Local::now();
            let seconds = local.num_seconds_from_midnight() as i32;
            self.second_of_day = seconds as f32 + local.nanosecond().min(999_999_999) as f32 * 1e-9;
            if self.previous_second >= 86399
                && seconds == 0
                && !self.composing
                && !self.secret_active()
                && self.spelling.is_empty()
            {
                self.start_digits("00:00");
            }
            self.previous_second = seconds;
        }
        if self.composing || self.dial {
            return;
        }
        if !self.morse.is_empty() {
            let unit = ((now - self.morse_start) / 0.15) as usize;
            if unit >= self.morse.len() {
                self.cancel_secret();
            } else {
                let on = if self.morse[unit] == b'1' { 1.0 } else { 0.0 };
                self.signal = lerp(self.signal, on, 0.5);
            }
            return;
        }
        if !self.timed.is_empty() && now >= self.next_glyph {
            if self.timed_index == self.timed.len() {
                let s: String = self.timed.iter().collect();
                let celebrate = s == "00:00" || s == "321";
                self.cancel_secret();
                if celebrate {
                    self.burst = 1.0;
                    self.travel = 0.0;
                }
            } else {
                let c = self.timed[self.timed_index];
                self.timed_index += 1;
                self.show_digit(c);
                self.next_glyph = now + 1.0;
            }
        }
        // The drop countdown needs Java's drop predictor, not ported yet.
    }

    fn hand(&mut self, pg: &mut Painter, turns: f32, len: f32, weight: f32, ink: Rgba) {
        let a = turns * TWO_PI - HALF_PI;
        let (x, y) = (len * a.cos(), len * a.sin());
        pg.stroke(ink);
        pg.stroke_weight(weight);
        pg.line(0.0, 0.0, x, y);
        self.flare(pg, x, y, weight * 13.0, 1.0, 210.0);
        pg.no_stroke();
        pg.fill(ink);
        pg.ellipse(x, y, weight * 2.0, weight * 2.0);
    }

    fn draw_dial(&mut self, pg: &mut Painter) {
        let radius = pg.width().min(pg.height()) * 0.36;
        let unit = (radius / 200.0).max(1.1);
        pg.no_fill();
        pg.stroke(Rgba::rgba(162.0, 215.0, 255.0, 140.0));
        pg.stroke_weight((unit * 1.1).max(1.5));
        pg.ellipse(0.0, 0.0, 2.0 * radius, 2.0 * radius);
        pg.no_stroke();
        for i in 0..12 {
            let a = TWO_PI * i as f32 / 12.0;
            let (x, y) = (a.cos() * radius, a.sin() * radius);
            let size = unit * if i % 3 == 0 { 5.0 } else { 3.0 };
            self.flare(pg, x, y, size * 10.0, 0.4, 150.0 + self.beat_glow * 80.0);
            pg.fill(Rgba::rgb(225.0, 243.0, 255.0));
            pg.ellipse(x, y, size, size);
        }
        let sod = self.second_of_day;
        self.hand(
            pg,
            sod / 43200.0,
            radius * 0.51,
            4.0 * unit,
            Rgba::rgb(255.0, 220.0, 172.0),
        );
        self.hand(
            pg,
            (sod % 3600.0) / 3600.0,
            radius * 0.83,
            2.6 * unit,
            Rgba::rgb(228.0, 246.0, 255.0),
        );
        self.hand(
            pg,
            (sod % 60.0) / 60.0,
            radius * 0.95,
            1.55 * unit,
            Rgba::rgb(120.0, 219.0, 255.0),
        );
    }

    fn preview_draft(&mut self) {
        self.spelling.clear();
        self.spelled_word.clear();
        let p = self.draft.trim().to_string();
        match p.chars().last() {
            None => self.wanted = false,
            Some(c) => self.show_letter((c as u8 - b'A') as usize, true, SPELL_BEATS_PER_LETTER),
        }
    }

    fn letter_beat(&mut self) {
        if (self.composing && self.spelled_word.is_empty()) || self.secret_active() {
            return;
        }
        if self.wanted {
            self.beats_left -= 1;
            if self.beats_left > 0 {
                return;
            }
            if !self.spelling.is_empty() {
                self.spell_next();
            } else {
                self.wanted = false;
                self.spelled_word.clear();
                if self.composing {
                    self.preview_draft();
                }
            }
        } else {
            self.beats_since += 1;
            if self.beats_since >= LETTER_EVERY_BEATS && self.amount < 0.02 {
                let word = self.song_word();
                if !word.is_empty() && word != self.last_spelled {
                    self.start_spelling();
                } else if self.tempo_locked && self.beat_counter % 5 == 0 {
                    let b = self.bpm.round() as i32;
                    self.start_digits(&b.to_string());
                } else {
                    self.start_letter();
                }
            }
        }
    }

    fn band_energy(spec: &[f32], start: f32, end: f32) -> f32 {
        let n = spec.len();
        let s = ((n as f32 * start) as usize).min(n - 1);
        let e = ((n as f32 * end) as usize).clamp(s + 1, n);
        let total: f32 = spec[s..e].iter().sum();
        (total / (e - s).max(1) as f32 * 14.0).clamp(0.0, 14.0)
    }

    fn backdrop(&mut self, pg: &mut Painter, f: &Frame) {
        let c = f.clock;
        self.kick_light *= c.decay(0.91);
        self.edge_light *= c.decay(0.84);
        self.dust_light *= c.decay(0.88);
        if c.new_tick() {
            let l = &f.audio.lanes;
            if l.kick.hit {
                self.kick_light = 1.0;
                self.travel = 0.0;
            }
            if l.snare.hit {
                self.edge_light = 1.0;
            }
            if l.hats.hit {
                self.dust_light = 1.0;
            }
        }
        self.warmth = lerp(self.warmth, f.audio.lanes.vocals.level, c.ease(0.025));
        self.rotation += c.step_at60(0.0018 + self.spin_speed * 0.32 + self.trigger_hue * 0.003);
        self.travel += c.step_at60(0.033);
        self.arrival += c.frame_seconds;
        pg.background(Rgba::rgb(1.0, 3.0, 8.0));
        self.light.set(
            "u_music",
            &[
                self.kick_light,
                self.edge_light,
                self.dust_light,
                self.warmth,
            ],
        );
        self.light.set(
            "u_lens",
            &[
                self.rotation,
                smooth_step(0.0, 1.0, self.amount),
                self.lattice_drift,
                self.signal,
            ],
        );
        self.stage.draw(pg, f, &mut self.light, &[]);
    }

    #[allow(clippy::too_many_arguments)]
    fn beam(
        &mut self,
        pg: &mut Painter,
        a: (f32, f32),
        b: (f32, f32),
        e1: f32,
        e2: f32,
        ring: usize,
        fade: f32,
    ) {
        if fade < 0.01 {
            return;
        }
        let sim = 1.0 - ((e1 - e2).abs() / 8.0).min(1.0);
        let alpha = (42.0 + sim * 84.0 + self.beat_glow * 28.0 + self.edge_light * 44.0) * fade;
        let weight = (pg.height() * 0.00135).max(1.5) + (e1 + e2) * 0.16 + self.beat_flash * 1.6;
        let hue = (200.0 + ring as f32 * 35.0 + self.hue_shift * 0.6) % 360.0;
        pg.stroke(hsba(hue, 55.0 - self.beat_flash * 35.0, 100.0, alpha));
        pg.stroke_weight(weight);
        pg.line(a.0, a.1, b.0, b.1);
        let along = self.travel * 2.0 - ring as f32;
        if (0.0..1.0).contains(&along) {
            let h = pg.height();
            self.flare(
                pg,
                lerp(a.0, b.0, along),
                lerp(a.1, b.1, along),
                h * 0.036,
                ring as f32 * 0.6,
                140.0 * fade,
            );
        }
    }

    fn lattice(&mut self, pg: &mut Painter, energies: [f32; 3], anim: f32, glide: f32) {
        let m = pg.width().min(pg.height());
        let base = m * 0.13;
        for ring in 0..3 {
            let e = energies[ring];
            let mut r = base
                * (ring + 1) as f32
                * (1.0
                    + e * 0.05
                    + self.beat_glow * 0.04
                    + self.bass_pulse * 0.18
                    + self.burst * 0.25);
            if ring == 2 {
                r = r.min(m * 0.45);
                self.outer_radius = r;
            }
            let rr = self.spin * self.ring_dir * if ring % 2 == 0 { 1.0 } else { -1.35 }
                + ring as f32 * PI / 7.0;
            pg.no_fill();
            let framing = self.framed && ring == 2;
            let rf = ring as f32;
            pg.stroke(Rgba::rgba(
                106.0 + rf * 50.0,
                152.0 + rf * 35.0,
                230.0 + rf * 10.0,
                if framing {
                    150.0
                } else {
                    132.0 * (1.0 - 0.7 * smooth_step(0.0, 1.0, self.amount))
                },
            ));
            pg.stroke_weight((pg.height() * 0.0017).max(1.6) + e * 0.23);
            pg.ellipse(0.0, 0.0, r * 2.0, r * 2.0);
            for i in 0..NODE_COUNTS[ring] {
                let a = rr + TWO_PI * i as f32 / NODE_COUNTS[ring] as f32;
                let wob = (anim * 0.02 + i as f32 + rf * 0.7).sin() * (8.0 + e * 1.8);
                self.node[ring][i] = (a.cos() * (r + wob), a.sin() * (r + wob));
            }
        }
        let shown = smooth_step(0.0, 1.0, self.amount);
        if shown > 0.001 && self.point_count > 0 {
            let size = if self.framed {
                self.outer_radius * FRAMED_LETTER_TO_RADIUS
            } else {
                m * LETTER_HEIGHT * (1.0 + self.bass_pulse * 0.04 + self.beat_glow * 0.03)
            };
            for j in 0..self.point_count {
                let node = self.node_for_point[j];
                let (ring, i) = ring_of(node);
                let nl = &mut self.node_letter[node];
                nl.0 = lerp(nl.0, self.lx[j] * size, glide);
                nl.1 = lerp(nl.1, self.ly[j] * size, glide);
                let p = self.node[ring][i];
                self.node[ring][i] = (lerp(p.0, nl.0, shown), lerp(p.1, nl.1, shown));
            }
        }
        let extra = (self.trigger_density * 3.0 + self.burst * 2.0) as usize;
        for ring in 0..2 {
            let next = NODE_COUNTS[ring + 1];
            for i in 0..NODE_COUNTS[ring] {
                for k in 0..=1 + extra {
                    let t = (i + k) % next;
                    let (a, b) = (self.node[ring][i], self.node[ring + 1][t]);
                    self.beam(
                        pg,
                        a,
                        b,
                        energies[ring],
                        energies[ring + 1],
                        ring,
                        1.0 - shown,
                    );
                }
            }
        }
        if shown > 0.001 {
            self.letter_beams(pg, shown);
        }
        let scale = m / 1080.0;
        let landed = if self.wanted {
            (-((self.arrival - 0.34) / 0.12).powi(2)).exp()
        } else {
            0.0
        };
        pg.no_stroke();
        for ring in 0..3 {
            for i in 0..NODE_COUNTS[ring] {
                let (x, y) = self.node[ring][i];
                let it = (energies[ring] * 0.09 + self.beat_glow * 0.38 + landed * 0.65).min(1.0);
                let d = (scale * (6.4 + it * 2.5)).max(2.4);
                self.flare(
                    pg,
                    x,
                    y,
                    d * (9.0 + it * 5.0),
                    ring as f32 * 0.4,
                    132.0 + it * 105.0,
                );
                pg.fill(Rgba::rgb(230.0 + 20.0 * it, 248.0, 255.0));
                pg.ellipse(x, y, d, d);
            }
        }
    }

    fn letter_beams(&mut self, pg: &mut Painter, shown: f32) {
        let n = self.edges.len();
        for e in 0..n {
            let (fa, fb) = self.edges[e];
            let (a, b) = (self.node_for_point[fa], self.node_for_point[fb]);
            let ((ra, ia), (rb, ib)) = (ring_of(a), ring_of(b));
            let (pa, pb) = (self.node[ra][ia], self.node[rb][ib]);
            let weight = (pg.height() * 0.0028).max(2.4) + self.edge_light * 0.85;
            pg.stroke_weight(weight * 3.5);
            pg.stroke(Rgba::rgba(125.0, 194.0, 255.0, 36.0 * shown));
            pg.line(pa.0, pa.1, pb.0, pb.1);
            pg.stroke_weight(weight);
            pg.stroke(hsba(
                (190.0 + self.hue_shift * 0.6) % 360.0,
                24.0 - self.beat_flash * 17.0,
                100.0,
                (240.0 + self.beat_glow * 15.0) * shown,
            ));
            pg.line(pa.0, pa.1, pb.0, pb.1);
            let along = self.travel * n as f32 - e as f32;
            if (0.0..1.0).contains(&along) {
                let h = pg.height();
                self.flare(
                    pg,
                    lerp(pa.0, pb.0, along),
                    lerp(pa.1, pb.1, along),
                    h * 0.07,
                    1.0,
                    220.0 * shown,
                );
            }
        }
    }
}

impl Scene for PrismCodexScene {
    fn name(&self) -> &'static str {
        "PrismCodexScene"
    }

    fn on_enter(&mut self) {
        self.cancel_secret();
        self.previous_second = -1;
        self.missing_title_until = 0.0;
        self.stage.restart_clock();
        self.wanted = false;
        self.amount = 0.0;
        self.beats_since = 0;
        self.spelling.clear();
        self.spelled_word.clear();
    }

    fn on_exit(&mut self) {
        self.cancel_secret();
        self.composing = false;
        self.draft.clear();
    }

    fn claims_key(&self, k: char) -> bool {
        "xXyY".contains(k)
    }

    fn compose_key(&mut self, k: char) -> bool {
        if k == '\n' || k == '\r' {
            if self.dial {
                self.cancel_secret();
                return true;
            }
            self.cancel_secret();
            self.composing = !self.composing;
            self.spelling.clear();
            self.spelled_word.clear();
            self.wanted = false;
            let word = self.draft.trim().to_string();
            if !self.composing && !word.is_empty() {
                self.submit(&word);
            }
            self.draft.clear();
            return true;
        }
        if !self.composing {
            return false;
        }
        if k == '\u{1b}' || k == '\t' {
            self.composing = false;
            self.draft.clear();
            self.spelling.clear();
            self.spelled_word.clear();
            self.wanted = false;
            return false; // Esc still blacks out
        }
        if k == '\u{8}' {
            if self.draft.is_empty() {
                return true;
            }
            self.draft.pop();
        } else {
            let k = k.to_ascii_uppercase();
            if self.draft.len() >= SPELL_MOST_LETTERS {
                return true;
            }
            if k.is_ascii_uppercase()
                || (k == ' ' && !self.draft.is_empty() && !self.draft.ends_with(' '))
            {
                self.draft.push(k);
            } else {
                return true;
            }
        }
        self.preview_draft();
        true
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        let (c, a) = (f.clock, f.audio);
        self.secs = c.scene_seconds;
        self.song = f.song_name.to_string();
        self.show_hud = f.show_hud;
        self.tempo_locked = a.tempo_locked;
        self.bpm = a.bpm;
        self.update_secrets(f.headless);
        if f.beat_once() {
            self.beat_glow = 1.0;
            self.beat_flash = 1.0;
            self.spin_kick = 1.0;
            self.beat_counter += 1;
            self.letter_beat();
            self.next_fallback_beat = self.secs + 1.25;
            if self.beat_counter % 4 == 0 {
                self.ring_dir = -self.ring_dir;
                self.burst = 1.0;
            }
        }
        if self.wanted && self.secs >= self.next_fallback_beat {
            self.letter_beat();
            self.next_fallback_beat = self.secs + 0.65;
        }
        self.beat_glow *= c.decay(0.92);
        self.beat_flash *= c.decay(0.78);
        self.spin_kick *= c.decay(0.90);
        self.burst *= c.decay(0.94);
        self.amount = lerp(
            self.amount,
            if self.wanted { 1.0 } else { 0.0 },
            c.ease(LETTER_GLIDE),
        );
        self.bass_pulse = lerp(self.bass_pulse, a.bass, c.ease(0.18));
        self.hue_shift += c.step_at60(0.4 + a.high * 1.5 + self.trigger_hue * 3.0);
        self.spin +=
            c.step_at60(self.spin_speed * (1.0 + self.spin_kick * 4.0 + self.bass_pulse * 0.8));
        self.lattice_drift += c.step_at60(self.drift_speed);
        let low = Self::band_energy(&a.spectrum, 0.00, 0.18);
        let mid = Self::band_energy(&a.spectrum, 0.18, 0.52);
        let high = Self::band_energy(&a.spectrum, 0.52, 1.00);
        let master = (low + mid + high) / 3.0;
        self.backdrop(pg, f);
        pg.push_style();
        pg.push_matrix();
        pg.translate(pg.width() / 2.0, pg.height() / 2.0);
        if self.dial {
            self.draw_dial(pg);
        } else {
            let glide = c.ease(LETTER_TO_LETTER_GLIDE);
            self.lattice(pg, [low, mid, high], c.animation_frames(), glide);
        }
        pg.pop_matrix();
        pg.pop_style();
        if !f.show_hud {
            return;
        }
        if !self.composing && !self.secret_active() {
            let third = if self.secs < self.missing_title_until {
                "No track title available".to_string()
            } else if !self.spelled_word.is_empty() && self.wanted {
                format!("spelling {}", self.spelled_word)
            } else if self.wanted {
                format!(
                    "{}{}{} for {} beats",
                    if self.kind == Kind::Letter {
                        "letter "
                    } else {
                        ""
                    },
                    self.name,
                    if self.framed {
                        " in the ring"
                    } else if self.kind == Kind::Constellation {
                        ""
                    } else {
                        " from every node"
                    },
                    self.beats_left
                )
            } else {
                format!(
                    "next letter in {} beats   X: next figure   Y: spell title",
                    (LETTER_EVERY_BEATS - self.beats_since).max(0)
                )
            };
            scene_hud(
                pg,
                "Prism Codex",
                &[
                    format!(
                        "low / mid / high: {} / {} / {}",
                        nf(low, 2),
                        nf(mid, 2),
                        nf(high, 2)
                    ),
                    format!(
                        "master: {}  beat glow: {}",
                        nf(master, 2),
                        nf(self.beat_glow, 2)
                    ),
                    third,
                ],
                f.ui_scale,
            );
        }
        let (w, h) = (pg.width(), pg.height());
        draw_song_name(pg, f.song_name, f.song_path, w / 2.0, h - 5.0, f.ui_scale);
    }

    fn apply_controller(&mut self, c: &Pad, _w: f32, h: f32) {
        let ly = map(c.ly, 0.0, h, -1.0, 1.0);
        self.spin_speed = map(ly, -1.0, 1.0, 0.010, 0.0003);
        let ry = map(c.ry, 0.0, h, -1.0, 1.0);
        self.drift_speed = map(ry, -1.0, 1.0, 2.0, 0.05);
        self.trigger_hue = lerp(self.trigger_hue, c.lt, 0.15);
        self.trigger_density = lerp(self.trigger_density, c.rt, 0.15);
        if c.a.pressed {
            self.beat_glow = 1.0;
            self.beat_flash = 1.0;
            self.burst = 1.0;
        }
        if c.b.pressed {
            self.ring_dir = -self.ring_dir;
        }
        if !c.lb.held && !self.composing && c.x.pressed {
            self.handle_key('x', 0.0);
        }
        if !c.lb.held && c.y.pressed {
            self.start_spelling();
        }
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        if self.composing {
            return;
        }
        if k == 'y' || k == 'Y' {
            self.start_spelling();
        }
        if k == 'x' || k == 'X' {
            self.cancel_secret();
            self.spelled_word.clear();
            self.start_letter();
        }
    }

    fn code_lines(&self) -> Vec<String> {
        [
            "=== Prism Codex ===",
            "",
            "// Three orbit rings, each driven by a different frequency range",
            "ring_radius = base_radius * (1 + band_energy * 0.18 + beat_glow * 0.05)",
            "node_angle  = time + ring_index_offset + node_index * TWO_PI / node_count",
            "",
            "// Each node projects beams to nearby nodes on the next ring",
            "beam_alpha  = 40 + 140 * similarity(low_energy, high_energy)",
            "beam_weight = 1 + 2.5 * combined_energy",
            "",
            "// Light shafts drift across the star field",
            "glow = exp(-distance * falloff)",
            "",
            "// Beat onset lights the orbital lines",
            "beat_glow *= 0.92 between beats",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(s: &mut PrismCodexScene, word: &str) {
        assert!(s.compose_key('\n'));
        for c in word.chars() {
            assert!(s.compose_key(c));
        }
        assert!(s.compose_key('\n'));
    }

    #[test]
    fn typing_mode_words() {
        let mut s = PrismCodexScene::new(&mut Rng::new(7));
        typed(&mut s, "clock");
        assert!(s.dial, "CLOCK shows the dial");
        assert!(s.compose_key('\n'), "Enter closes the dial");
        assert!(!s.dial);
        typed(&mut s, "countdown");
        assert_eq!(s.timed.iter().collect::<String>(), "321");
        typed(&mut s, "morse sos");
        assert_eq!(&s.morse[..12], b"101010001110");
        typed(&mut s, "heart");
        assert!(s.wanted && s.name == "Heart");
        typed(&mut s, "hi");
        assert!(s.wanted && s.name == "H" && s.spelling == "I");
        // Esc leaves typing mode without eating the key
        assert!(s.compose_key('\n'));
        assert!(!s.compose_key('\u{1b}'));
        assert!(!s.composing);
    }
}
