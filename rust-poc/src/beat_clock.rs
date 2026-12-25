//! Port of BeatClock.pde: finds the beat a listener would nod their head to.
//!
//! 1. Onset strength: spectral flux, mostly from the kick/bass range.
//! 2. Tempo: autocorrelation of the onsets over the last 8 s, scored as a
//!    comb (1x..4x the period), with a mild preference for ~120 BPM.
//! 3. Beat clock: beats fire on the PREDICTED time, so there is no
//!    detection lag and the grid survives a missing kick.
//! Until a tempo is found it fires on strong onsets.
//!
//! Kept line-for-line with the Java so scripts/beatbench results carry over.

use crate::fft::{MinimFft, Window};

const KICK_LOWEST_HZ: f64 = 30.0;
const KICK_HIGHEST_HZ: f64 = 180.0;
const BROAD_HIGHEST_HZ: f64 = 6000.0;
const HISTORY_SECONDS: f64 = 8.0;
const MINIMUM_HISTORY_SECONDS: f64 = 2.5;
const TEMPO_CHECK_SECONDS: f64 = 0.5;
const SLOWEST_BPM: f64 = 60.0;
const FASTEST_BPM: f64 = 200.0;
const PREFERENCE_WIDTH_OCTAVES: f64 = 1.0;
const SAME_TEMPO_FRACTION: f64 = 0.06;
const OCTAVE_RATIO_TOLERANCE: f64 = 0.08;
const TEMPO_REFINE_SHARE: f64 = 0.3;
const LOCKED_REFINE_SHARE: f64 = 0.2;
const PHASE_HISTORY_SECONDS: f64 = 4.0;
const PHASE_RECENCY_BEATS: f64 = 4.0;
const PERIOD_NUDGE_LIMIT: f64 = 0.02;
const FALLBACK_ONSET_DEVIATIONS: f64 = 1.5;
const FALLBACK_SECONDS_BETWEEN_ONSETS: f64 = 0.25;
const FALLBACK_WINDOW_SECONDS: f64 = 1.0;
const SILENCE_LEVEL: f64 = 0.002;
const LEVEL_SMOOTHING: f64 = 0.05;
const FLUX_AVERAGE_SMOOTHING: f64 = 0.01;
const LOG_COMPRESSION: f64 = 10.0;
const FINGERPRINT_SAMPLES: usize = 32;
const SAME_FINGERPRINT_SHARE: f64 = 1e-4;
const COMB_TEETH: i64 = 4;

pub struct BeatClock {
    broad_weight: f64,
    preferred_bpm: f64,
    tempo_switch_checks: i32,
    octave_switch_checks: i32,
    unlocked_switch_checks: i32,
    phase_correction: f64,
    max_correction_share: f64,
    period_correction: f64,
    analysis_lead_seconds: f64,

    sample_rate: f32,
    block_size: usize,
    block_seconds: f64,
    spectrum: Option<MinimFft>,
    previous_log_magnitude: Vec<f64>,
    kick_first_bin: usize,
    kick_last_bin: usize,
    broad_last_bin: usize,
    kick_flux_average: f64,
    broad_flux_average: f64,
    blocks_averaged: u64,
    smoothed_level: f64,

    onset_history: Vec<f64>,
    history_newest: i64,
    history_count: i64,
    newest_block_time: f64,
    previous_fingerprint: f64,

    beat_period_seconds: f64,
    pending_period_seconds: f64,
    pending_period_wins: i32,
    next_beat_time: f64,
    last_beat_time: f64,
    next_tempo_check_time: f64,
    beat_this_call: bool,

    confidence_smoothing: f64,
    lock_above: f64,
    unlock_below: f64,
    lock_after_checks: i32,
    unlock_after_checks: i32,
    phase_steady_limit_share: f64,
    tempo_agreement: f64,
    phase_steadiness: f64,
    confidence: f64,
    locked: bool,
    good_checks_in_a_row: i32,
    bad_checks_in_a_row: i32,
    tempo_change_count: i32,
    locked_since_seconds: f64,
    last_phase_error_share: f64,

    repeat_average_share: f64,
    averaged_repeat: Vec<f64>,
}

// The tempo accessors mirror BeatClock.pde for scenes ported later.
#[allow(dead_code)]
impl BeatClock {
    pub fn new(sample_rate: f32) -> Self {
        BeatClock {
            broad_weight: 1.0,
            preferred_bpm: 120.0,
            tempo_switch_checks: 3,
            octave_switch_checks: 8,
            unlocked_switch_checks: 3,
            phase_correction: 0.8,
            max_correction_share: 0.2,
            period_correction: 0.0,
            analysis_lead_seconds: 0.025,
            sample_rate,
            block_size: 0,
            block_seconds: 0.0,
            spectrum: None,
            previous_log_magnitude: Vec::new(),
            kick_first_bin: 0,
            kick_last_bin: 0,
            broad_last_bin: 0,
            kick_flux_average: 0.0,
            broad_flux_average: 0.0,
            blocks_averaged: 0,
            smoothed_level: 0.0,
            onset_history: Vec::new(),
            history_newest: -1,
            history_count: 0,
            newest_block_time: -1.0,
            previous_fingerprint: f64::NAN,
            beat_period_seconds: 0.0,
            pending_period_seconds: 0.0,
            pending_period_wins: 0,
            next_beat_time: -1.0,
            last_beat_time: -1.0,
            next_tempo_check_time: 0.0,
            beat_this_call: false,
            confidence_smoothing: 0.35,
            lock_above: 0.8,
            unlock_below: 0.5,
            lock_after_checks: 3,
            unlock_after_checks: 2,
            phase_steady_limit_share: 0.25,
            tempo_agreement: 0.0,
            phase_steadiness: 0.0,
            confidence: 0.0,
            locked: false,
            good_checks_in_a_row: 0,
            bad_checks_in_a_row: 0,
            tempo_change_count: 0,
            locked_since_seconds: -1.0,
            last_phase_error_share: 1.0,
            repeat_average_share: 0.25,
            averaged_repeat: Vec::new(),
        }
    }

    pub fn is_beat(&self) -> bool {
        self.beat_this_call
    }
    pub fn has_tempo(&self) -> bool {
        self.beat_period_seconds > 0.0
    }
    pub fn beats_per_minute(&self) -> f64 {
        if self.beat_period_seconds > 0.0 {
            60.0 / self.beat_period_seconds
        } else {
            0.0
        }
    }
    pub fn tempo_confidence(&self) -> f64 {
        self.confidence
    }
    pub fn is_locked(&self) -> bool {
        self.locked
    }
    pub fn tempo_changes(&self) -> i32 {
        self.tempo_change_count
    }
    pub fn beat_phase(&self, now: f64) -> f64 {
        if self.beat_period_seconds <= 0.0 || self.next_beat_time <= 0.0 {
            return 0.0;
        }
        let until = (self.next_beat_time - now).max(0.0);
        (1.0 - until / self.beat_period_seconds).clamp(0.0, 1.0)
    }

    /// Call once per logic tick with the latest audio block and the time now.
    /// The same block may arrive twice.
    pub fn update(&mut self, block: &[f32], now: f64) {
        self.beat_this_call = false;
        if block.len() < FINGERPRINT_SAMPLES {
            return;
        }
        if block.len() != self.block_size {
            self.set_up_for(block.len());
        }

        let silent = block.iter().all(|&s| s == 0.0);
        if silent {
            if self.newest_block_time >= 0.0 && now - self.newest_block_time > 0.5 {
                self.newest_block_time = -1.0;
                self.smoothed_level = 0.0;
                self.next_beat_time = -1.0;
                self.beat_period_seconds = 0.0;
                self.pending_period_seconds = 0.0;
                self.pending_period_wins = 0;
                self.history_count = 0;
                self.history_newest = -1;
                self.previous_fingerprint = f64::NAN;
                self.previous_log_magnitude
                    .iter_mut()
                    .for_each(|v| *v = 0.0);
                self.kick_flux_average = 0.0;
                self.broad_flux_average = 0.0;
                self.blocks_averaged = 0;
                self.tempo_agreement = 0.0;
                self.phase_steadiness = 0.0;
                self.confidence = 0.0;
                self.bad_checks_in_a_row = 0;
                self.unlock();
            }
            return;
        }
        let fingerprint = fingerprint_of(block);
        // NaN never compares <=, so the first block always counts (as in Java).
        if !((fingerprint - self.previous_fingerprint).abs()
            <= SAME_FINGERPRINT_SHARE * fingerprint.abs())
        {
            self.previous_fingerprint = fingerprint;
            self.add_block(block, now);
        }

        if now >= self.next_tempo_check_time {
            self.next_tempo_check_time = now + TEMPO_CHECK_SECONDS;
            self.check_tempo_and_phase(now);
        }

        if self.smoothed_level < SILENCE_LEVEL {
            return;
        }
        if self.beat_period_seconds > 0.0 {
            if self.next_beat_time > 0.0 && now >= self.next_beat_time {
                self.beat_this_call = true;
                self.last_beat_time = now;
                while self.next_beat_time <= now {
                    self.next_beat_time += self.beat_period_seconds;
                }
            }
        } else if self.start_up_onset_now(now) {
            self.beat_this_call = true;
            self.last_beat_time = now;
        }
    }

    fn set_up_for(&mut self, size: usize) {
        self.block_size = size;
        self.block_seconds = size as f64 / self.sample_rate as f64;
        let mut fft = MinimFft::new(size, self.sample_rate);
        fft.set_window(Window::Hann);
        self.spectrum = Some(fft);
        let bin_hz = self.sample_rate as f64 / size as f64;
        self.kick_first_bin = 1.max((KICK_LOWEST_HZ / bin_hz).round() as usize);
        self.kick_last_bin = self
            .kick_first_bin
            .max((KICK_HIGHEST_HZ / bin_hz).round() as usize);
        self.broad_last_bin = (size / 2).min((BROAD_HIGHEST_HZ / bin_hz).round() as usize);
        self.previous_log_magnitude = vec![0.0; self.broad_last_bin + 1];
        self.onset_history = vec![0.0; (HISTORY_SECONDS / self.block_seconds).ceil() as usize];
        self.history_newest = -1;
        self.history_count = 0;
        self.newest_block_time = -1.0;
    }

    fn add_block(&mut self, block: &[f32], now: f64) {
        if self.newest_block_time > 0.0 {
            let mut missing =
                ((now - self.newest_block_time) / self.block_seconds).round() as i64 - 1;
            if missing > self.onset_history.len() as i64 {
                missing = self.onset_history.len() as i64;
            }
            for _ in 0..missing.max(0) {
                self.push_onset(0.0);
            }
        }
        self.newest_block_time = now;

        let energy: f64 = block.iter().map(|&s| (s as f64) * (s as f64)).sum();
        let level = (energy / block.len() as f64).sqrt();
        self.smoothed_level += (level - self.smoothed_level) * LEVEL_SMOOTHING;

        let spectrum = self.spectrum.as_mut().expect("set up");
        spectrum.forward(block);
        let mut kick_flux = 0.0;
        let mut broad_flux = 0.0;
        for bin in 1..=self.broad_last_bin {
            let log_magnitude = (1.0 + LOG_COMPRESSION * spectrum.get_band(bin) as f64).ln();
            let rise = log_magnitude - self.previous_log_magnitude[bin];
            self.previous_log_magnitude[bin] = log_magnitude;
            if rise <= 0.0 {
                continue;
            }
            broad_flux += rise;
            if bin >= self.kick_first_bin && bin <= self.kick_last_bin {
                kick_flux += rise;
            }
        }
        kick_flux /= (self.kick_last_bin - self.kick_first_bin + 1) as f64;
        broad_flux /= self.broad_last_bin as f64;
        self.blocks_averaged += 1;
        let average_share = FLUX_AVERAGE_SMOOTHING.max(1.0 / self.blocks_averaged as f64);
        self.kick_flux_average += (kick_flux - self.kick_flux_average) * average_share;
        self.broad_flux_average += (broad_flux - self.broad_flux_average) * average_share;
        let tiny = 1e-9;
        let onset = kick_flux / (self.kick_flux_average + tiny)
            + self.broad_weight * broad_flux / (self.broad_flux_average + tiny);
        self.push_onset(onset);
    }

    fn push_onset(&mut self, value: f64) {
        let len = self.onset_history.len() as i64;
        self.history_newest = (self.history_newest + 1) % len;
        self.onset_history[self.history_newest as usize] = value;
        if self.history_count < len {
            self.history_count += 1;
        }
    }

    fn onset_ago(&self, age: f64) -> f64 {
        if age < 0.0 || age > (self.history_count - 1) as f64 {
            return 0.0;
        }
        let len = self.onset_history.len() as i64;
        let whole = age.floor() as i64;
        let part = age - whole as f64;
        let a = self.onset_history[((self.history_newest - whole + len) % len) as usize];
        if part == 0.0 || whole + 1 > self.history_count - 1 {
            return a;
        }
        let b = self.onset_history[((self.history_newest - whole - 1 + len) % len) as usize];
        a + (b - a) * part
    }

    fn check_tempo_and_phase(&mut self, now: f64) {
        if self.block_seconds <= 0.0
            || (self.history_count as f64) * self.block_seconds < MINIMUM_HISTORY_SECONDS
        {
            return;
        }
        if self.smoothed_level < SILENCE_LEVEL {
            self.pending_period_wins = 0;
            self.score_lock(0.0, 0.0, now);
            return;
        }
        let measured = self.strongest_period_seconds();
        if measured <= 0.0 {
            self.pending_period_wins = 0;
            self.score_lock(0.0, 0.0, now);
            return;
        }
        let changes_before = self.tempo_change_count;
        self.accept_tempo(measured);
        let agrees = (measured / self.beat_period_seconds - 1.0).abs() < SAME_TEMPO_FRACTION;
        if self.tempo_change_count != changes_before {
            self.unlock();
        }
        self.align_phase(now);
        let steadiness =
            (1.0 - self.last_phase_error_share / self.phase_steady_limit_share).max(0.0);
        self.score_lock(if agrees { 1.0 } else { 0.0 }, steadiness, now);
    }

    fn score_lock(&mut self, agreement: f64, steadiness: f64, now: f64) {
        self.tempo_agreement += (agreement - self.tempo_agreement) * self.confidence_smoothing;
        self.phase_steadiness += (steadiness - self.phase_steadiness) * self.confidence_smoothing;
        self.confidence = self.tempo_agreement * self.phase_steadiness;
        if self.confidence >= self.lock_above {
            self.good_checks_in_a_row += 1;
            self.bad_checks_in_a_row = 0;
        } else if self.confidence < self.unlock_below {
            self.bad_checks_in_a_row += 1;
            self.good_checks_in_a_row = 0;
        } else {
            self.good_checks_in_a_row = 0;
            self.bad_checks_in_a_row = 0;
        }
        if !self.locked && self.good_checks_in_a_row >= self.lock_after_checks {
            self.locked = true;
            self.locked_since_seconds = now;
        } else if self.locked && self.bad_checks_in_a_row >= self.unlock_after_checks {
            self.unlock();
        }
    }

    fn unlock(&mut self) {
        self.locked = false;
        self.good_checks_in_a_row = 0;
        self.locked_since_seconds = -1.0;
    }

    fn strongest_period_seconds(&mut self) -> f64 {
        let count = self.history_count;
        let blocks_per_second = 1.0 / self.block_seconds;
        let shortest_lag = (blocks_per_second * 60.0 / FASTEST_BPM).ceil() as i64;
        let longest_lag = (blocks_per_second * 60.0 / SLOWEST_BPM).ceil() as i64;
        let mut widest_lag = COMB_TEETH * (longest_lag + 1) + COMB_TEETH;
        if widest_lag + 2 >= count {
            widest_lag = count - 3;
        }
        if longest_lag + 2 >= widest_lag {
            return 0.0;
        }

        let mut mean = 0.0;
        for age in 0..count {
            mean += self.onset_ago(age as f64);
        }
        mean /= count as f64;
        let centred: Vec<f64> = (0..count)
            .map(|age| self.onset_ago(age as f64) - mean)
            .collect();
        let zero_lag: f64 = centred.iter().map(|v| v * v).sum();
        if zero_lag <= 0.0 {
            return 0.0;
        }
        let mut repeat = vec![0.0; (widest_lag + 1) as usize];
        for lag in 1..=widest_lag {
            let mut sum = 0.0;
            let mut age = 0;
            while age + lag < count {
                sum += centred[age as usize] * centred[(age + lag) as usize];
                age += 1;
            }
            repeat[lag as usize] = sum / zero_lag * count as f64 / (count - lag) as f64;
        }
        if self.averaged_repeat.len() != repeat.len() {
            self.averaged_repeat = repeat;
        } else {
            for lag in 1..=widest_lag as usize {
                self.averaged_repeat[lag] +=
                    (repeat[lag] - self.averaged_repeat[lag]) * self.repeat_average_share;
            }
        }
        let avg = &self.averaged_repeat;

        let mut score = vec![0.0; (longest_lag + 2) as usize];
        let mut best_lag: i64 = -1;
        let mut lag = (shortest_lag - 1).max(1);
        while lag <= longest_lag + 1 {
            let mut comb = 0.0;
            for tooth in 1..=COMB_TEETH {
                let mut peak = -1e9;
                for wobble in (1 - tooth)..=(tooth - 1) {
                    let at = tooth * lag + wobble;
                    if at >= 1 && at <= widest_lag && avg[at as usize] > peak {
                        peak = avg[at as usize];
                    }
                }
                if peak > -1e9 {
                    comb += peak;
                }
            }
            let bpm = 60.0 / (lag as f64 * self.block_seconds);
            let octaves_away = (bpm / self.preferred_bpm).ln() / 2f64.ln();
            let preference = (-0.5 * octaves_away * octaves_away
                / (PREFERENCE_WIDTH_OCTAVES * PREFERENCE_WIDTH_OCTAVES))
                .exp();
            score[lag as usize] = preference * comb;
            if lag >= shortest_lag
                && lag <= longest_lag
                && (best_lag < 0 || score[lag as usize] > score[best_lag as usize])
            {
                best_lag = lag;
            }
            lag += 1;
        }
        if best_lag < 1 || score[best_lag as usize] <= 0.0 {
            return 0.0;
        }
        let left = avg[if best_lag - 1 < 1 {
            1
        } else {
            (best_lag - 1) as usize
        }];
        let middle = avg[best_lag as usize];
        let right = avg[(best_lag + 1) as usize];
        let curve = left - 2.0 * middle + right;
        let shift = if curve < 0.0 {
            0.5 * (left - right) / curve
        } else {
            0.0
        };
        let shift = shift.clamp(-0.5, 0.5);
        (best_lag as f64 + shift) * self.block_seconds
    }

    fn accept_tempo(&mut self, measured: f64) {
        if self.beat_period_seconds <= 0.0 {
            self.beat_period_seconds = measured;
            self.tempo_change_count += 1;
            return;
        }
        if (measured / self.beat_period_seconds - 1.0).abs() < SAME_TEMPO_FRACTION {
            let share = if self.locked {
                LOCKED_REFINE_SHARE
            } else {
                TEMPO_REFINE_SHARE
            };
            self.beat_period_seconds += (measured - self.beat_period_seconds) * share;
            self.pending_period_wins = 0;
            return;
        }
        if self.pending_period_wins > 0
            && (measured / self.pending_period_seconds - 1.0).abs() < SAME_TEMPO_FRACTION
        {
            self.pending_period_wins += 1;
        } else {
            self.pending_period_seconds = measured;
            self.pending_period_wins = 1;
        }
        let ratio = self.pending_period_seconds / self.beat_period_seconds;
        let octave_jump = (ratio - 2.0).abs() < 2.0 * OCTAVE_RATIO_TOLERANCE
            || (ratio - 0.5).abs() < 0.5 * OCTAVE_RATIO_TOLERANCE;
        let needed = if octave_jump {
            self.octave_switch_checks
        } else if self.locked {
            self.tempo_switch_checks
        } else {
            self.unlocked_switch_checks
        };
        if self.pending_period_wins >= needed {
            self.beat_period_seconds = self.pending_period_seconds;
            self.pending_period_wins = 0;
            self.tempo_change_count += 1;
        }
    }

    fn align_phase(&mut self, now: f64) {
        let period_blocks = self.beat_period_seconds / self.block_seconds;
        let beats_to_check = (PHASE_HISTORY_SECONDS / self.beat_period_seconds)
            .floor()
            .max(1.0) as i64;
        let mut best_offset = 0.0;
        let mut best_fit = -1.0;
        let mut offset = 0.0;
        while offset < period_blocks {
            let mut fit = 0.0;
            for beat in 0..beats_to_check {
                let age = offset + beat as f64 * period_blocks;
                if age > (self.history_count - 1) as f64 {
                    break;
                }
                fit += self.onset_ago(age) * (-(beat as f64) / PHASE_RECENCY_BEATS).exp();
            }
            if fit > best_fit {
                best_fit = fit;
                best_offset = offset;
            }
            offset += 0.5;
        }
        self.last_phase_error_share = 1.0;
        if best_fit <= 0.0 {
            return;
        }
        let lead = self.block_seconds * 0.5 + self.analysis_lead_seconds;
        let measured_beat = self.newest_block_time - best_offset * self.block_seconds - lead;
        let mut measured_next = measured_beat;
        while measured_next <= now {
            measured_next += self.beat_period_seconds;
        }

        if self.next_beat_time <= 0.0 {
            self.next_beat_time = measured_next;
            return;
        }
        let due_allowance = self.beat_period_seconds * 0.5;
        while self.next_beat_time <= now - due_allowance {
            self.next_beat_time += self.beat_period_seconds;
        }
        let mut error = measured_next - self.next_beat_time;
        // Java Math.round(double) = floor(x + 0.5)
        error -= self.beat_period_seconds * (error / self.beat_period_seconds + 0.5).floor();
        self.last_phase_error_share = error.abs() / self.beat_period_seconds;
        let limit = self.beat_period_seconds * self.max_correction_share;
        let error = error.clamp(-limit, limit);
        self.next_beat_time += error * self.phase_correction;
        let nudge = error * self.period_correction;
        let nudge_limit = self.beat_period_seconds * PERIOD_NUDGE_LIMIT;
        self.beat_period_seconds += nudge.clamp(-nudge_limit, nudge_limit);
        if self.last_beat_time > 0.0
            && self.next_beat_time - self.last_beat_time < self.beat_period_seconds * 0.5
        {
            self.next_beat_time += self.beat_period_seconds;
        }
    }

    fn start_up_onset_now(&self, now: f64) -> bool {
        if self.history_count < 2 || now != self.newest_block_time {
            return false;
        }
        if self.last_beat_time > 0.0 && now - self.last_beat_time < FALLBACK_SECONDS_BETWEEN_ONSETS
        {
            return false;
        }
        let window = ((self.history_count - 1) as f64)
            .min((FALLBACK_WINDOW_SECONDS / self.block_seconds).round())
            as i64;
        if window < 4 {
            return false;
        }
        let mut mean = 0.0;
        let mut squares = 0.0;
        for age in 1..=window {
            let v = self.onset_ago(age as f64);
            mean += v;
            squares += v * v;
        }
        mean /= window as f64;
        let deviation = (squares / window as f64 - mean * mean).max(0.0).sqrt();
        self.onset_ago(0.0) > mean + FALLBACK_ONSET_DEVIATIONS * deviation
    }
}

fn fingerprint_of(block: &[f32]) -> f64 {
    let mut sum = 0.0;
    let mut size = 0.0;
    let step = block.len() / FINGERPRINT_SAMPLES;
    for i in 0..FINGERPRINT_SAMPLES {
        let s = block[i * step] as f64;
        sum += s * (i + 1) as f64;
        size += s.abs() * (i + 1) as f64;
    }
    if size > 0.0 { sum / size } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A click track at 120 BPM: the clock should find ~120 BPM and lock.
    #[test]
    fn finds_120_bpm_click_track() {
        let sr = 44100.0f32;
        let block = 1024usize;
        let mut clock = BeatClock::new(sr);
        let mut rng = crate::rng::Rng::new(7);
        let total_blocks = (12.0 * sr as f64 / block as f64) as usize;
        let mut beats = 0;
        for b in 0..total_blocks {
            let samples: Vec<f32> = (0..block)
                .map(|i| {
                    let t = (b * block + i) as f64 / sr as f64;
                    let into_beat = t % 0.5;
                    let kick = (-into_beat * 30.0).exp()
                        * (std::f64::consts::TAU * 60.0 * into_beat).sin();
                    (kick * 0.8) as f32 + rng.range(-0.01, 0.01)
                })
                .collect();
            let now = ((b + 1) * block) as f64 / sr as f64;
            clock.update(&samples, now);
            if clock.is_beat() && now > 6.0 {
                beats += 1;
            }
        }
        let bpm = clock.beats_per_minute();
        assert!((bpm - 120.0).abs() < 3.0, "bpm {bpm}");
        // 6 s at 120 BPM = 12 beats
        assert!((10..=14).contains(&beats), "beats {beats}");
        assert!(clock.is_locked());
    }
}
