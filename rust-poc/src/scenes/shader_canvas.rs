//! ShaderCanvas.pde: the shared plumbing for full-screen shader scenes.
//! Every shader gets u_resolution, u_time, u_bass, u_mid, u_high, u_beat
//! and one p_<id> per knob. A fragment shader costs per pixel, which is
//! a lot for a laptop's built-in graphics, so it draws into a smaller
//! picture and stretches it up: 100 / 75 / 50 / 35 % of full size, stepping
//! down when frames get slow and back up after a while of smooth frames.

use super::Frame;
use super::util::*;
use crate::gfx::{Layer, Painter, Rgba};
use crate::shader::Shader;

const STEPS: [f32; 4] = [1.0, 0.75, 0.5, 0.35];
const START_STEP: usize = 1;
const SLOW_FRAME_MS: f32 = 22.0;
const COMFORTABLE_FRAME_MS: f32 = 18.5;
const HITCH_FRAME_MS: f32 = 250.0;
const SLOW_BEFORE_DROP_MS: f64 = 1000.0;
const COMFORTABLE_BEFORE_RAISE_MS: f64 = 8000.0;
const RETRY_BIGGER_AFTER_MS: f64 = 60000.0;
const BEAT_FADE: f32 = 0.88;
const AUDIO_FOLLOW: f32 = 0.25;

pub struct ShaderCanvas {
    step: usize,
    low: [Option<Layer>; 4],
    cached_for: (u32, u32),
    pub smooth_bass: f32,
    pub smooth_mid: f32,
    pub smooth_high: f32,
    pub beat: f32,
    avg_frame_ms: f32,
    last_ms: Option<f64>,
    slow_since: Option<f64>,
    comfortable_since: Option<f64>,
    blocked_step: Option<usize>,
    blocked_until: f64,
    clock_start_ms: f64,
    /// a fixed step (headless pictures, or the user's choice)
    pub pinned: Option<usize>,
}

impl ShaderCanvas {
    pub fn new() -> Self {
        ShaderCanvas {
            step: START_STEP,
            low: [None, None, None, None],
            cached_for: (0, 0),
            smooth_bass: 0.0,
            smooth_mid: 0.0,
            smooth_high: 0.0,
            beat: 0.0,
            avg_frame_ms: 16.7,
            last_ms: None,
            slow_since: None,
            comfortable_since: None,
            blocked_step: None,
            blocked_until: 0.0,
            clock_start_ms: -1.0,
            pinned: None,
        }
    }

    /// Call on entering the scene: u_time starts again from 0.
    pub fn restart_clock(&mut self) {
        self.clock_start_ms = -1.0;
        self.last_ms = None;
        self.slow_since = None;
        self.comfortable_since = None;
    }

    pub fn current_scale(&self) -> f32 {
        STEPS[self.pinned.unwrap_or(self.step).min(STEPS.len() - 1)]
    }

    /// Follow the audio once per frame (before reading smooth_* in a scene).
    fn follow_audio(&mut self, f: &Frame) {
        let c = f.clock;
        self.smooth_bass = lerp(self.smooth_bass, f.audio.bass, c.ease(AUDIO_FOLLOW));
        self.smooth_mid = lerp(self.smooth_mid, f.audio.mid, c.ease(AUDIO_FOLLOW));
        self.smooth_high = lerp(self.smooth_high, f.audio.high, c.ease(AUDIO_FOLLOW));
        self.beat *= c.decay(BEAT_FADE);
        if f.beat_once() {
            self.beat = 1.0;
        }
    }

    fn adapt(&mut self, now: f64) {
        if let Some(last) = self.last_ms {
            let ms = (now - last) as f32;
            if ms < HITCH_FRAME_MS {
                self.avg_frame_ms = lerp(self.avg_frame_ms, ms, 0.05);
            }
        }
        self.last_ms = Some(now);
        if self.pinned.is_some() {
            return;
        }
        if self.avg_frame_ms > SLOW_FRAME_MS {
            self.comfortable_since = None;
            let since = *self.slow_since.get_or_insert(now);
            if now - since > SLOW_BEFORE_DROP_MS && self.step < STEPS.len() - 1 {
                self.blocked_step = Some(self.step);
                self.blocked_until = now + RETRY_BIGGER_AFTER_MS;
                self.step += 1;
                self.slow_since = None;
                self.avg_frame_ms = 16.7;
                println!(
                    "[ShaderCanvas] slow frames, drawing at {}%",
                    (self.current_scale() * 100.0) as i32
                );
            }
        } else {
            self.slow_since = None;
            if self.avg_frame_ms >= COMFORTABLE_FRAME_MS {
                self.comfortable_since = None;
                return;
            }
            let since = *self.comfortable_since.get_or_insert(now);
            let allowed = self.step == 0
                || self.blocked_step != Some(self.step - 1)
                || now > self.blocked_until;
            if now - since > COMFORTABLE_BEFORE_RAISE_MS && self.step > 0 && allowed {
                self.step -= 1;
                self.comfortable_since = None;
                println!(
                    "[ShaderCanvas] smooth, trying {}%",
                    (self.current_scale() * 100.0) as i32
                );
            }
        }
    }

    /// Draw the shader over the whole picture. `knobs` are (id, value).
    pub fn draw(&mut self, pg: &mut Painter, f: &Frame, sh: &mut Shader, knobs: &[(&str, f32)]) {
        let now = f.millis as f64;
        if self.clock_start_ms < 0.0 {
            self.clock_start_ms = now;
        }
        self.follow_audio(f);
        self.adapt(now);
        let scale = self.current_scale();
        sh.set1("u_time", ((now - self.clock_start_ms) / 1000.0) as f32);
        sh.set1("u_bass", self.smooth_bass);
        sh.set1("u_mid", self.smooth_mid);
        sh.set1("u_high", self.smooth_high);
        sh.set1("u_beat", self.beat);
        for (id, v) in knobs {
            sh.set1(&format!("p_{id}"), *v);
        }
        let (w, h) = (pg.width(), pg.height());
        let (pw, ph) = pg.pixel_size();
        pg.push_style();
        pg.no_stroke();
        pg.fill(Rgba::gray(255.0));
        if scale >= 0.999 {
            sh.set("u_resolution", &[pw, ph]);
            pg.shader_rect(sh, 0.0, 0.0, w, h);
            pg.pop_style();
            return;
        }
        let key = (pw as u32, ph as u32);
        if key != self.cached_for {
            self.low = [None, None, None, None];
            self.cached_for = key;
        }
        let s = self.pinned.unwrap_or(self.step).min(STEPS.len() - 1);
        let layer = self.low[s].get_or_insert_with(|| {
            Layer::new(
                ((pw * scale).round() as u32).max(2),
                ((ph * scale).round() as u32).max(2),
            )
        });
        let (lw, lh) = (layer.width as f32, layer.height as f32);
        sh.set("u_resolution", &[lw, lh]);
        pg.begin_layer(layer);
        pg.no_stroke();
        pg.fill(Rgba::gray(255.0));
        pg.shader_rect(sh, 0.0, 0.0, lw, lh);
        pg.end_layer();
        pg.draw_layer(layer, 0.0, 0.0, w, h);
        pg.pop_style();
    }
}
