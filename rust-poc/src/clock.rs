//! FrameClock.pde: lets the scene move by elapsed time, so it looks the same
//! at 60, 144 or 240 frames per second. Numbers stay "per frame at 60 fps".

pub const TUNED_AT_FPS: f32 = 60.0;
pub const LOGIC_TICK_MS: f64 = 16.666667;
const LONGEST_FRAME_SECONDS: f32 = 1.0 / 15.0;

pub struct FrameClock {
    pub frame_seconds: f32,
    pub scene_seconds: f32,
    pub first_frame_of_tick: bool,
    last_tick_seen: i32,
    last_frame: Option<f64>,
}

impl FrameClock {
    pub fn new() -> Self {
        FrameClock {
            frame_seconds: 1.0 / TUNED_AT_FPS,
            scene_seconds: 0.0,
            first_frame_of_tick: true,
            last_tick_seen: -1,
            last_frame: None,
        }
    }

    /// Called right before the scene draws. `now` = seconds on a steady clock.
    pub fn begin_scene_frame(&mut self, logical_frame_count: i32, now: f64) {
        self.first_frame_of_tick =
            logical_frame_count != self.last_tick_seen && logical_frame_count > 0;
        self.last_tick_seen = logical_frame_count;
        self.frame_seconds = match self.last_frame {
            None => 1.0 / TUNED_AT_FPS,
            Some(prev) => ((now - prev) as f32).clamp(0.0, LONGEST_FRAME_SECONDS),
        };
        self.last_frame = Some(now);
        self.scene_seconds += self.frame_seconds;
    }

    pub fn frames_at_60(&self) -> f32 {
        self.frame_seconds * TUNED_AT_FPS
    }
    /// x += step_at60(s): as far per second as x += s did per 60 fps frame.
    pub fn step_at60(&self, per_frame: f32) -> f32 {
        per_frame * self.frames_at_60()
    }
    /// frameCount stand-in: 60 per second at any frame rate.
    pub fn animation_frames(&self) -> f32 {
        self.scene_seconds * TUNED_AT_FPS
    }
    pub fn new_tick(&self) -> bool {
        self.first_frame_of_tick
    }
    /// lerp(x, target, ease(k)): the same share of the gap per second as
    /// lerp(x, target, k) closed per 60 fps frame.
    pub fn ease(&self, per_frame: f32) -> f32 {
        1.0 - (1.0 - per_frame.clamp(0.0, 1.0)).powf(self.frames_at_60())
    }
    /// x *= decay(k): shrink as much per second as x *= k per 60 fps frame.
    pub fn decay(&self, per_frame: f32) -> f32 {
        per_frame.max(0.0).powf(self.frames_at_60())
    }
    /// A random shove that adds up like the 60 fps one (random walk).
    #[allow(dead_code)] // for the scenes still to port
    pub fn jitter_at60(&self, per_frame: f32) -> f32 {
        per_frame * self.frames_at_60().sqrt()
    }
    /// chance(p): as often per second as random(1) < p per 60 fps frame.
    #[allow(dead_code)] // for the scenes still to port
    pub fn chance(&self, rng: &mut crate::rng::Rng, per_frame: f32) -> bool {
        let p = 1.0 - (1.0 - per_frame.clamp(0.0, 1.0)).powf(self.frames_at_60());
        rng.next_f32() < p
    }
}
