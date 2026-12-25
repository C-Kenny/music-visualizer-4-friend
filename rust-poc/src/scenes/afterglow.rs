//! AfterglowScene.pde: a ringed planet's horizon (data/shaders/afterglow.glsl).
//! Four ranges of ridges remember the spectrum at different depths in time;
//! bass bends starlight, snares send meteors, a bass surge launches a
//! gravity wave. LT+RT reveals the eye and its journey to the next world,
//! and visitors (sharks, mantas, a saucer, whales...) pass now and then.

use super::perf_shader::PerfShader;
use super::util::*;
use super::{Frame, Scene};
use crate::gfx::{Painter, Rgba};
use crate::hud::scene_hud;
use crate::input::Pad;

const CAST: [&str; 9] = [
    "Shark",
    "Manta",
    "Saucer",
    "Boat",
    "Whale",
    "Leviathan",
    "Astronaut",
    "Shuttle",
    "Tentacles",
];

pub struct AfterglowScene {
    base: PerfShader,
    ranges: Vec<f32>,
    meteor_age: f32,
    transit_age: f32,
    transit_wait: f32,
    flight: f32,
    solar_age: f32,
    low_floor: f32,
    meteor_seed: i32,
    previous_direction: f32,
    fly: bool,
    elapsed: f32,
    voyage: f32,
    cooldown: f32,
    trigger_hold: f32,
    charge: f32,
    blast: f32,
    beacon_age: f32,
    steer_x: f32,
    steer_y: f32,
    aim_x: f32,
    aim_y: f32,
    next_visit: f32,
    visit_age: f32,
    next_awakening: f32,
    last_x: f32,
    last_y: f32,
    last_a: f32,
    music_level: f32,
    cue_length: f32,
    realm: i32,
    destination: i32,
    visitor: i32,
    visit_count: i32,
    taps: i32,
    visits: i32,
    charging: bool,
    trigger_latch: bool,
    both_held: bool,
    first_eye: bool,
    auto_eye: bool,
    badge: String,
    interval: i32,
    selection: i32,
    preview_index: i32,
    preview_in: f32,
    idle_mix: f32,
    kick_light: f32,
    snare_light: f32,
    beat_age: f32,
    phrase: f32,
    last_stick_tick: i32,
    using_controller: bool,
    cue_bpm: f32,
    first_enter: bool,
    tick: i32,
}

impl AfterglowScene {
    pub fn new() -> Self {
        let mut knobs = vec![
            ("tilt", Param::new("Orbit tilt", -0.65, 0.65, 0.24)),
            ("altitude", Param::new("Eclipse height", 0.22, 0.53, 0.395)),
            ("relief", Param::new("Peak height", 0.0, 2.0, 1.0)),
            ("speed", Param::new("Speed", 0.0, 3.0, 1.0)),
            ("lens", Param::new("Zoom", 0.7, 1.45, 1.0)),
            (
                "rehearse",
                Param::new("Rehearsal interval (s, 0 off)", 0.0, 30.0, 0.0),
            ),
            (
                "visitor",
                Param::new("Visitor (0 cycle, 1-9 repeat)", 0.0, 9.0, 0.0),
            ),
            ("dive", Param::new("Eye duration (s)", 6.0, 26.0, 12.0)),
            (
                "anchors",
                Param::new("Fixed edge dots (0 off)", 0.0, 1.0, 0.0),
            ),
        ];
        // No wandering zoom or parameter drift. The shader adds musical
        // movement around the exact values chosen by the performer.
        for (_, k) in knobs.iter_mut() {
            k.drifts = false;
        }
        let mut s = AfterglowScene {
            base: PerfShader::new(
                "afterglow",
                include_str!("../../../Music_Visualizer_CK/data/shaders/afterglow.glsl"),
                "Bass bends starlight, snares send meteors, drops launch a gravity wave.",
                knobs,
                ["Gravity wave", "Edge-on rings", "Ice age"],
            ),
            ranges: vec![0.0; 4 * 48],
            meteor_age: 30.0,
            transit_age: 30.0,
            transit_wait: 94.0,
            flight: 0.0,
            solar_age: 30.0,
            low_floor: 0.0,
            meteor_seed: 0,
            previous_direction: 1.0,
            fly: false,
            elapsed: 0.0,
            voyage: 100.0,
            cooldown: 45.0,
            trigger_hold: 0.0,
            charge: 0.0,
            blast: 0.0,
            beacon_age: 100.0,
            steer_x: 0.0,
            steer_y: 0.0,
            aim_x: 0.0,
            aim_y: 0.0,
            next_visit: 7.0,
            visit_age: 100.0,
            next_awakening: 900.0,
            last_x: -5.0,
            last_y: -5.0,
            last_a: -5.0,
            music_level: 0.0,
            cue_length: 20.0,
            realm: 0,
            destination: 0,
            visitor: 0,
            visit_count: 0,
            taps: 0,
            visits: 0,
            charging: false,
            trigger_latch: false,
            both_held: false,
            first_eye: false,
            auto_eye: false,
            badge: String::new(),
            interval: 0,
            selection: 0,
            preview_index: -1,
            preview_in: 0.0,
            idle_mix: 0.0,
            kick_light: 0.0,
            snare_light: 0.0,
            beat_age: 2.0,
            phrase: 0.0,
            last_stick_tick: 0,
            using_controller: false,
            cue_bpm: 0.0,
            first_enter: true,
            tick: 0,
        };
        s.reset_sky();
        s
    }

    fn knob(&self, i: usize) -> f32 {
        self.base.knob(i)
    }

    fn clear_rehearsal(&mut self) {
        for (_, k) in self.base.knobs.iter_mut().skip(5) {
            k.reset();
        }
        self.interval = 0;
        self.selection = 0;
        self.preview_index = -1;
        self.preview_in = 0.0;
    }

    fn rehearse_visitors(&mut self, dt: f32) {
        let seconds = self.knob(5).round() as i32;
        let pick = self.knob(6).round() as i32;
        if seconds == 0 {
            if self.interval != 0 {
                self.visit_age = 100.0;
                self.next_visit = 7.0;
                self.preview_index = -1;
            }
            self.interval = 0;
            return;
        }
        if self.interval != seconds || self.selection != pick {
            self.preview_in = 0.0;
        }
        self.interval = seconds;
        self.selection = pick;
        if self.voyage < 20.0 {
            self.preview_in = 0.0;
            return;
        }
        self.preview_in -= dt;
        if self.preview_in <= 0.0 {
            self.preview_index = if self.selection == 0 {
                (self.preview_index + 1) % CAST.len() as i32
            } else {
                self.selection - 1
            };
            self.visitor_cue(self.preview_index);
            // Centre the pass even at one-second intervals. Long intervals
            // show the entire approach and departure at natural speed.
            self.visit_age = (8.5 - self.interval as f32 * 0.5).max(0.0);
            self.preview_in = self.interval as f32;
            self.badge = format!(
                "{} every {}s   {} {}",
                if self.selection == 0 {
                    "Cycle"
                } else {
                    "Repeat"
                },
                self.interval,
                self.preview_index + 1,
                CAST[self.preview_index as usize]
            );
        }
    }

    fn reset_voyage(&mut self) {
        self.clear_rehearsal();
        self.voyage = 100.0;
        self.visit_age = 100.0;
        self.beacon_age = 100.0;
        self.trigger_hold = 0.0;
        self.charge = 0.0;
        self.blast = 0.0;
        self.steer_x = 0.0;
        self.steer_y = 0.0;
        self.aim_x = 0.0;
        self.aim_y = 0.0;
        self.charging = false;
        self.trigger_latch = false;
        self.both_held = false;
        self.first_eye = false;
        self.last_x = -5.0;
        self.last_y = -5.0;
        self.last_a = -5.0;
        self.taps = 0;
        self.realm = 0;
        self.destination = 0;
        self.cooldown = 45.0;
        self.next_visit = 7.0;
        self.next_awakening = 900.0;
        self.auto_eye = false;
    }

    fn reveal_eye(&mut self, bpm: f32) {
        if self.voyage < 20.0 {
            return;
        }
        self.voyage = 0.0;
        self.beacon_age = 0.0;
        self.cooldown = 135.0;
        // One journey lasts 40 beats when a reliable musical tempo is available.
        self.cue_length = if bpm > 0.0 {
            (2400.0 / bpm).clamp(16.0, 26.0)
        } else {
            20.0
        };
        if self.interval > 0 {
            self.cue_length = self.knob(7);
        }
        self.first_eye = true;
        self.destination = self.realm;
    }

    fn next_world(&mut self) {
        if self.voyage < 20.0 {
            return;
        }
        self.first_eye = false;
        self.destination = (self.realm + 1) % 7;
        self.cue_length = 2.6;
        self.voyage = 0.0;
    }

    fn visitor_cue(&mut self, kind: i32) {
        self.visitor = kind;
        self.visit_age = 0.0;
        self.next_visit = 69.0 + 9.0 * (self.visit_count % 5) as f32;
    }

    fn tick_voyage(&mut self, dt: f32) {
        self.elapsed += dt;
        if !self.using_controller && (self.charging || self.both_held) {
            self.charging = false;
            self.both_held = false;
            self.trigger_latch = false;
            self.trigger_hold = 0.0;
            self.charge = 0.0;
            self.aim_x = 0.0;
            self.aim_y = 0.0;
        }
        self.cooldown = (self.cooldown - dt).max(0.0);
        if self.both_held && !self.trigger_latch {
            self.trigger_hold += dt;
            if self.trigger_hold >= 0.75 {
                self.reveal_eye(self.cue_bpm);
                self.trigger_latch = true;
            }
        }
        if self.charging {
            self.charge = (self.charge + dt * 0.65).min(1.0);
        }
        if self.base.pulse_age >= 2.0 {
            self.blast = 0.0;
        }
        if self.voyage < 20.0 {
            self.voyage += dt * 20.0 / self.cue_length;
            if self.voyage >= 10.0 {
                self.realm = self.destination;
            }
            if self.voyage >= 20.0 {
                self.aim_x = 0.0;
                self.aim_y = 0.0;
                self.next_visit = 4.0;
            }
        }
        if !self.using_controller {
            self.aim_x = 0.0;
            self.aim_y = 0.0;
        }
        let follow = 1.0 - (-4.0 * dt).exp();
        self.steer_x = lerp(self.steer_x, self.aim_x, follow);
        self.steer_y = lerp(self.steer_y, self.aim_y, follow);
        self.beacon_age = (self.beacon_age + dt).min(100.0);
        self.next_awakening -= dt;
        if self.next_awakening <= 0.0 {
            self.beacon_age = 0.0;
            self.next_awakening = 1180.0;
        }
        self.visit_age = (self.visit_age + dt).min(100.0);
        self.rehearse_visitors(dt);
        if self.interval == 0 && self.voyage >= 20.0 {
            self.next_visit -= dt;
            if self.next_visit <= 0.0 {
                self.visit_count += 1;
                // Odd visits are sharks. Longer sets get rarer encounters.
                let v = self.visit_count;
                let kind = if v % 40 == 0 {
                    5
                } else if v % 20 == 0 {
                    8
                } else if v % 10 == 0 {
                    4
                } else if v % 6 == 0 {
                    3
                } else if v % 4 == 0 {
                    2
                } else if v % 2 == 0 {
                    1
                } else {
                    0
                };
                self.visitor_cue(kind);
            }
        }
        let p = &mut self.base.program;
        p.set(
            "journey",
            &[
                self.voyage.min(20.0),
                self.realm as f32,
                if self.first_eye { 1.0 } else { 0.0 },
                self.elapsed,
            ],
        );
        p.set(
            "helm",
            &[self.steer_x, self.steer_y, self.charge, self.blast],
        );
        p.set(
            "encounter",
            &[
                self.visitor as f32,
                self.visit_age,
                self.beacon_age,
                self.music_level,
            ],
        );
    }

    fn reset_sky(&mut self) {
        self.reset_voyage();
        self.fly = false;
        self.meteor_age = 30.0;
        self.solar_age = 30.0;
        self.transit_age = 30.0;
        self.transit_wait = 94.0;
    }

    fn shower(&mut self) {
        self.meteor_age = 0.0;
        self.meteor_seed = (self.meteor_seed + 1) % 97;
    }

    fn transit(&mut self) {
        self.transit_age = 0.0;
        self.transit_wait = 173.0;
        self.shower();
    }

    /// onAudioTick(): runs on the 60 Hz analysis clock, even when frames
    /// are skipped, so the camera stays independent of the frame rate.
    fn audio_tick(&mut self, f: &Frame) {
        let a = f.audio;
        let now_tick = f.logical_frame_count;
        let free = match f.autopilot_last_activity {
            Some(last) => {
                now_tick - self.last_stick_tick.max(last) >= 300
                    && self.interval == 0
                    && !self.fly
                    && self.voyage >= 20.0
            }
            None => false,
        };
        self.idle_mix = lerp(
            self.idle_mix,
            if free { 1.0 } else { 0.0 },
            if free { 0.014 } else { 0.085 },
        );
        self.beat_age = (self.beat_age + 1.0 / 60.0).min(2.0);
        self.kick_light *= 0.87;
        self.snare_light *= 0.90;
        if (a.is_beat || a.lanes.kick.hit) && self.beat_age > 0.22 {
            self.beat_age = 0.0;
            self.kick_light = 1.0;
        }
        if a.lanes.snare.hit {
            self.snare_light = 1.0;
        }
        let tempo = if a.bpm > 0.0 {
            a.bpm.clamp(70.0, 160.0)
        } else {
            108.0
        };
        self.phrase += TWO_PI * tempo / (60.0 * 60.0 * 32.0);
        // Cascade at analysis rate so the distant ridges keep older notes.
        for i in (0..self.ranges.len()).rev() {
            let target = if i < 48 {
                a.spectrum.get(i).copied().unwrap_or(0.0).clamp(0.0, 1.0)
            } else {
                self.ranges[i - 48]
            };
            self.ranges[i] = lerp(self.ranges[i], target, if i < 48 { 0.15 } else { 0.035 });
        }
        // A bass-onset surge (Java also uses the shared drop cue here,
        // which waits for the drop predictor).
        let surge = a.lanes.kick.hit && a.bass > 0.68f32.max(self.low_floor + 0.32);
        let turned = self.previous_direction != a.rot_dir;
        if turned || (surge && self.solar_age > 9.0) {
            self.solar_age = 0.0;
        }
        self.music_level = lerp(self.music_level, a.master.clamp(0.0, 1.0), 0.035);
        if self.idle_mix > 0.8
            && self.interval == 0
            && self.auto_eye
            && self.cooldown <= 0.0
            && (turned || (surge && self.low_floor < 0.32 && a.bass > 0.85))
        {
            self.reveal_eye(a.bpm);
        }
        self.previous_direction = a.rot_dir;
        self.low_floor = lerp(self.low_floor, a.bass, 0.025);
        if a.lanes.snare.hit && self.meteor_age > 2.6 {
            self.shower();
        }
    }
}

impl Scene for AfterglowScene {
    fn name(&self) -> &'static str {
        "AfterglowScene"
    }

    fn knobs(&mut self) -> Vec<&mut Param> {
        self.base.params()
    }

    fn on_enter(&mut self) {
        self.base.on_enter();
        self.ranges.iter_mut().for_each(|v| *v = 0.0);
        self.meteor_seed = 0;
        self.low_floor = 0.0;
        self.flight = 0.0;
        self.idle_mix = 0.0;
        self.kick_light = 0.0;
        self.snare_light = 0.0;
        self.phrase = 0.0;
        self.beat_age = 2.0;
        self.last_stick_tick = 0;
        self.reset_sky();
        self.elapsed = 0.0;
        self.music_level = 0.0;
        self.visit_count = 0;
        self.visits += 1;
        if self.visits % 100 == 0 {
            self.visitor_cue(6);
        }
        self.first_enter = true;
    }

    fn on_exit(&mut self) {
        self.clear_rehearsal();
    }

    fn draw(&mut self, pg: &mut Painter, f: &Frame) {
        self.using_controller = f.using_controller;
        self.cue_bpm = f.audio.bpm;
        self.tick = f.logical_frame_count;
        if self.first_enter {
            self.first_enter = false;
            self.last_stick_tick = f.logical_frame_count;
            self.previous_direction = f.audio.rot_dir;
        }
        if f.clock.new_tick() {
            self.audio_tick(f);
        }
        let dt = self.base.begin(f);
        self.tick_voyage(dt);
        let calm = 1.0; // headache-free mode is not ported
        self.transit_wait -= dt;
        if self.transit_wait <= 0.0 {
            self.transit();
        }
        self.transit_age = (self.transit_age + dt).min(30.0);
        self.meteor_age = (self.meteor_age + dt).min(30.0);
        self.solar_age = (self.solar_age + dt).min(30.0);
        self.flight = lerp(
            self.flight,
            if self.fly { 1.0 } else { 0.0 },
            1.0 - (-1.3 * dt).exp(),
        );
        let p = &mut self.base.program;
        p.set(
            "music",
            &[
                self.kick_light * calm,
                self.snare_light * calm,
                self.beat_age,
                self.phrase,
            ],
        );
        p.set1(
            "solo",
            self.idle_mix * calm * (self.music_level * 9.0).clamp(0.0, 1.0),
        );
        p.set("ridge", &self.ranges);
        p.set(
            "sky",
            &[
                self.meteor_age,
                self.meteor_seed as f32,
                self.transit_age,
                self.flight,
            ],
        );
        p.set1("shockAge", self.solar_age);
        self.base.finish(pg, f);

        // Fixed edge dots, on the full picture so adaptive resolution, tilt
        // and camera moves cannot shift them.
        let opacity = self.knob(8);
        if opacity > 0.0 {
            let (w, h) = (pg.width(), pg.height());
            let unit = w.min(h);
            let d = (unit * 0.009).max(5.0);
            pg.push_style();
            pg.stroke_weight((d * 0.23).max(1.0));
            pg.stroke(Rgba::rgba(9.0, 16.0, 25.0, 230.0 * opacity));
            pg.fill(Rgba::rgba(204.0, 222.0, 232.0, 255.0 * opacity));
            for i in 0..5 {
                let y = h * (0.18 + 0.16 * i as f32);
                let inset = unit * 0.037;
                pg.ellipse(inset, y, d, d);
                pg.ellipse(w - inset, y, d, d);
            }
            pg.pop_style();
        }
        if self.interval > 0 && f.show_hud {
            scene_hud(
                pg,
                "Afterglow rehearsal",
                &[
                    self.badge.clone(),
                    ", . select   ; finish   $ eye".to_string(),
                ],
                f.ui_scale,
            );
        }
    }

    fn apply_controller(&mut self, c: &Pad, w: f32, h: f32) {
        // Held, stationary sticks still count as playing.
        if (c.lx - w * 0.5).abs() > w * 0.06
            || (c.ly - h * 0.5).abs() > h * 0.06
            || (c.rx - w * 0.5).abs() > w * 0.06
            || (c.ry - h * 0.5).abs() > h * 0.06
            || c.lt > 0.15
            || c.rt > 0.15
        {
            self.last_stick_tick = self.tick;
        }
        self.both_held = c.lt > 0.7 && c.rt > 0.7;
        if !self.both_held {
            self.trigger_hold = 0.0;
            self.trigger_latch = false;
        }
        if self.charging && (!c.a.held || c.a.released) {
            self.blast = self.charge;
            self.charge = 0.0;
            self.base.pulse_age = 0.0;
            self.charging = false;
        }
        if c.left_stick.held
            && !c.lb.held
            && (c.a.pressed || c.b.pressed || c.x.pressed || c.y.pressed)
        {
            if c.a.pressed {
                self.shower();
            }
            if c.b.pressed {
                self.transit();
            }
            if c.x.pressed {
                self.fly = !self.fly;
            }
            if c.y.pressed {
                self.handle_key('x', w);
            }
            return;
        }
        if c.a.pressed {
            self.charging = true;
            self.charge = 0.0;
            self.taps = if self.elapsed - self.last_a < 0.42 {
                self.taps + 1
            } else {
                1
            };
            self.last_a = self.elapsed;
            if self.taps == 3 {
                self.visitor_cue(5);
                self.taps = 0;
            }
        }
        if self.both_held || self.voyage < 20.0 {
            self.aim_x = ((c.rx + c.lx) / w - 1.0).clamp(-1.0, 1.0);
            self.aim_y = (1.0 - (c.ry + c.ly) / h).clamp(-1.0, 1.0);
            if c.b.pressed {
                self.base.reverse = !self.base.reverse;
            }
            return;
        }
        if !c.lb.held && c.x.pressed {
            if self.elapsed - self.last_x < 0.38 {
                self.beacon_age = 0.0;
            }
            self.last_x = self.elapsed;
        }
        if !c.lb.held && c.y.pressed {
            if self.elapsed - self.last_y < 0.38 {
                self.next_world();
            }
            self.last_y = self.elapsed;
        }
        let before = self.base.pulse_age;
        self.base.apply_controller(c, w, h);
        if c.a.pressed {
            self.base.pulse_age = before; // discharge on release
        }
    }

    fn claims_key(&self, k: char) -> bool {
        self.base.claims_key(k)
            || (self.interval > 0 && (k == ',' || k == '.'))
            || "!@#a$%^&*();W".contains(k)
    }

    fn handle_key(&mut self, k: char, _w: f32) {
        self.base.handle_key(k);
        match k {
            'W' => {
                let v = if self.knob(8) > 0.0 { 0.0 } else { 1.0 };
                self.base.knobs[8].1.set(v);
            }
            ';' => {
                let v = if self.knob(5).round() == 0.0 {
                    5.0
                } else {
                    0.0
                };
                self.base.knobs[5].1.set(v);
            }
            ',' | '.' => {
                if self.interval > 0 {
                    let n = CAST.len() as i32;
                    let step = if k == '.' { 1 } else { -1 };
                    let index = (self.preview_index.max(0) + n + step) % n;
                    self.base.knobs[6].1.set((index + 1) as f32);
                    self.preview_in = 0.0;
                }
            }
            'a' => self.base.pulse_age = 0.0,
            '!' => self.shower(),
            '@' => self.transit(),
            '#' => self.fly = !self.fly,
            '$' => self.reveal_eye(self.cue_bpm),
            '%' => self.next_world(),
            '^' => self.beacon_age = 0.0,
            '&' => self.visitor_cue(0),
            '*' => self.visitor_cue(5),
            '(' => self.auto_eye = !self.auto_eye,
            ')' => self.visitor_cue(7),
            'x' => self.reset_sky(),
            _ => {}
        }
    }

    fn code_lines(&self) -> Vec<String> {
        let mut g = self.base.code_lines();
        g.push("! Meteors   @ Moon transit   # Side drift   W Edge dots".into());
        g.push(format!(
            "$ Eye   % World   ^ Spires   & Shark   ( Auto eye {}",
            if self.auto_eye { "on" } else { "off" }
        ));
        g
    }
}
