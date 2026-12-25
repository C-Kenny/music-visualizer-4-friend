//! ParamAutoPilot.pde: once nobody has touched a key, the mouse or the
//! controller for 30 seconds, the scene's knobs (Scene::knobs) drift
//! slowly round where they were left, with small kicks on beats, so a
//! scene carries itself at a venue. Any input fades the drift out at once.
//! `:` turns it off and on.

use crate::input::Pad;
use crate::noise::Noise;
use crate::rng::Rng;
use crate::scenes::util::Param;

const IDLE_SECONDS: f32 = 30.0;
const FADE_IN_SECONDS: f32 = 4.0;
const FADE_OUT_LERP: f32 = 0.25;
const WANDER_SPAN: f32 = 0.30;
const WANDER_CYCLES_PER_MINUTE: f32 = 2.5;
const FOLLOW_LERP: f32 = 0.02;
const BEAT_KICK_SPAN: f32 = 0.10;
const BEAT_KICK_DECAY: f32 = 0.90;
const STICK_MOVE_PX: f32 = 6.0;
const TRIGGER_MOVE: f32 = 0.05;

pub struct AutoPilot {
    pub enabled: bool,
    pub last_activity: i32,
    strength: f32,
    noise_time: f32,
    centre: Vec<f32>,
    seed: Vec<f32>,
    kick: Vec<f32>,
    captured_scene: Option<usize>,
    next_kick: usize,
    prev: [f32; 6],
    noise: Noise,
    rng: Rng,
}

impl AutoPilot {
    pub fn new(rng: &mut Rng) -> Self {
        AutoPilot {
            enabled: true,
            last_activity: 0,
            strength: 0.0,
            noise_time: 0.0,
            centre: Vec::new(),
            seed: Vec::new(),
            kick: Vec::new(),
            captured_scene: None,
            next_kick: 0,
            prev: [0.0; 6],
            noise: Noise::new(rng),
            rng: Rng::new(rng.next_u64()),
        }
    }

    /// A key, a click or a controller touch: hands off the knobs.
    pub fn note_activity(&mut self, logical_frame: i32) {
        self.last_activity = logical_frame;
    }

    pub fn toggle(&mut self, logical_frame: i32) {
        self.enabled = !self.enabled;
        if !self.enabled {
            self.strength = 0.0;
        }
        self.last_activity = logical_frame;
    }

    fn pad_touched(&mut self, c: Option<&Pad>) -> bool {
        let Some(c) = c else { return false };
        let now = [c.lx, c.ly, c.rx, c.ry, c.lt, c.rt];
        let moved = (0..4).any(|i| (now[i] - self.prev[i]).abs() > STICK_MOVE_PX)
            || (4..6).any(|i| (now[i] - self.prev[i]).abs() > TRIGGER_MOVE);
        self.prev = now;
        let held = [
            &c.a,
            &c.b,
            &c.x,
            &c.y,
            &c.lb,
            &c.rb,
            &c.back,
            &c.start,
            &c.dpad_up,
            &c.dpad_down,
            &c.dpad_left,
            &c.dpad_right,
            &c.left_stick,
            &c.right_stick,
        ]
        .iter()
        .any(|b| b.held);
        moved || held
    }

    /// One 60 Hz tick (not while live input is quiet).
    #[allow(clippy::too_many_arguments)]
    pub fn tick(
        &mut self,
        pad: Option<&Pad>,
        logical_frame: i32,
        scene: usize,
        knobs: Vec<&mut Param>,
        master: f32,
        is_beat: bool,
    ) {
        if !self.enabled {
            return;
        }
        if pad.is_some_and(|p| p.connected) && self.pad_touched(pad) {
            self.note_activity(logical_frame);
        }
        let idle = (logical_frame - self.last_activity) as f32 > IDLE_SECONDS * 60.0;
        if idle {
            self.strength = (self.strength + 1.0 / (FADE_IN_SECONDS * 60.0)).min(1.0);
        } else {
            self.strength += (0.0 - self.strength) * FADE_OUT_LERP;
            if self.strength < 0.01 {
                self.strength = 0.0;
                self.captured_scene = None;
                return;
            }
        }
        if knobs.is_empty() {
            self.captured_scene = None;
            return;
        }
        if self.captured_scene != Some(scene) || self.centre.len() != knobs.len() {
            self.centre = knobs.iter().map(|k| k.norm()).collect();
            self.seed = (0..knobs.len()).map(|i| i as f32 * 37.7 + 5.13).collect();
            self.kick = vec![0.0; knobs.len()];
            self.captured_scene = Some(scene);
        }
        let push = master.clamp(0.0, 1.0);
        self.noise_time += (WANDER_CYCLES_PER_MINUTE / 3600.0) * (0.4 + push);
        if is_beat {
            let i = self.next_kick % knobs.len();
            let sign = if self.rng.next_f32() < 0.5 { -1.0 } else { 1.0 };
            self.kick[i] += BEAT_KICK_SPAN * sign;
            self.next_kick += 1;
        }
        for (i, k) in knobs.into_iter().enumerate() {
            if !k.drifts {
                continue;
            }
            let wander =
                (self.noise.noise2(self.seed[i], self.noise_time) * 2.0 - 1.0) * WANDER_SPAN;
            let target = (self.centre[i] + wander + self.kick[i]).clamp(0.0, 1.0);
            let n = k.norm();
            k.set_norm(n + (target - n) * FOLLOW_LERP * self.strength);
            self.kick[i] *= BEAT_KICK_DECAY;
        }
    }

    #[allow(dead_code)] // the HUD line comes with the status overlay
    pub fn hud_line(&self) -> Option<String> {
        (self.enabled && self.strength > 0.01).then(|| {
            format!(
                "PILOT drifting {:03}%",
                (self.strength * 100.0).round() as i32
            )
        })
    }
}
