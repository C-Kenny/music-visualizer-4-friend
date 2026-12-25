//! InstrumentLanes.pde: rough per-instrument levels and hits from frequency
//! ranges (kick, bass line, vocals, snare, hats), as analyzer.kick etc.
//! Each new audio block is split into its sustained part (the median of
//! the last few blocks) and its sudden part (what's new); hits are rises
//! well above a lane's usual rise.

use crate::fft::{MinimFft, Window};

const HIT_DEVIATIONS: f32 = 2.5;
const MINIMUM_HIT_RISE: f32 = 0.04;
const SECONDS_BETWEEN_HITS: f32 = 0.1;
const RISE_AVERAGING: f32 = 0.05;
const PEAK_RELEASE: f32 = 0.998;
const LOG_COMPRESSION: f32 = 10.0;
const TICK_SECONDS: f32 = 1.0 / 60.0;
const SUSTAIN_BLOCKS: usize = 15;
const KICK_SUDDEN_SHARE: f32 = 0.15;
const CONFIDENCE_AVERAGING: f32 = 0.03;
const WHOLE_LOW_HZ: f32 = 20.0;
const WHOLE_HIGH_HZ: f32 = 16000.0;

#[derive(Clone, Copy, PartialEq)]
enum Sound {
    Whole,
    Sustained,
    Sudden,
}

#[allow(dead_code)] // name and confidence are for the instrument lab scene
pub struct Lane {
    pub name: &'static str,
    low_hz: f32,
    high_hz: f32,
    /// 0..1
    pub level: f32,
    /// a new hit this tick
    pub hit: bool,
    /// seconds since the last hit
    pub since_hit: f32,
    /// 0..1, how sure the lane is that its instrument plays now
    pub confidence: f32,
    level_sound: Sound,
    hits_from_flux: bool,
    min_sudden_share: f32,
    confidence_sound: Sound,
    no_instrument_share: f32,
    full_confidence_share: f32,
    raw: f32,
    prev_raw: f32,
    rise_mean: f32,
    rise_spread: f32,
    peak: f32,
    evidence: f32,
}

impl Lane {
    fn new(name: &'static str, low_hz: f32, high_hz: f32, none: f32, full: f32) -> Lane {
        Lane {
            name,
            low_hz,
            high_hz,
            level: 0.0,
            hit: false,
            since_hit: 999.0,
            confidence: 0.0,
            level_sound: Sound::Whole,
            hits_from_flux: false,
            min_sudden_share: 0.0,
            confidence_sound: Sound::Whole,
            no_instrument_share: none,
            full_confidence_share: full,
            raw: 0.0,
            prev_raw: 0.0,
            rise_mean: 0.0,
            rise_spread: 0.0,
            peak: 0.0,
            evidence: 0.0,
        }
    }
}

pub struct Lanes {
    pub kick: Lane,
    pub bass_line: Lane,
    pub vocals: Lane,
    pub snare: Lane,
    pub hats: Lane,
    fft: Option<MinimFft>,
    size: usize,
    prev_fingerprint: f32,
    magnitude: Vec<f32>,
    prev_magnitude: Vec<f32>,
    sustained: Vec<f32>,
    sudden: Vec<f32>,
    recent: Vec<Vec<f32>>,
    recent_at: usize,
    whole: [f32; 3],
}

impl Lanes {
    pub fn new() -> Self {
        let mut kick = Lane::new("Kick", 40.0, 120.0, 0.09, 0.22);
        kick.min_sudden_share = KICK_SUDDEN_SHARE;
        kick.confidence_sound = Sound::Sudden;
        let mut bass_line = Lane::new("Bass", 40.0, 250.0, 0.11, 0.37);
        bass_line.level_sound = Sound::Sustained;
        bass_line.confidence_sound = Sound::Sustained;
        let vocals = Lane::new("Vocals / melody", 300.0, 2500.0, 0.31, 0.55);
        let mut snare = Lane::new("Snare / claps", 2000.0, 8000.0, 0.26, 0.43);
        snare.hits_from_flux = true;
        let mut hats = Lane::new("Hats / cymbals", 6000.0, 16000.0, 0.11, 0.35);
        hats.hits_from_flux = true;
        Lanes {
            kick,
            bass_line,
            vocals,
            snare,
            hats,
            fft: None,
            size: 0,
            prev_fingerprint: f32::NAN,
            magnitude: Vec::new(),
            prev_magnitude: Vec::new(),
            sustained: Vec::new(),
            sudden: Vec::new(),
            recent: Vec::new(),
            recent_at: 0,
            whole: [0.0; 3],
        }
    }

    fn sound(&self, s: Sound) -> &[f32] {
        match s {
            Sound::Whole => &self.magnitude,
            Sound::Sustained => &self.sustained,
            Sound::Sudden => &self.sudden,
        }
    }

    fn bins(&self, low: f32, high: f32, bin_hz: f32) -> (usize, usize) {
        let first = ((low / bin_hz).round() as usize).max(1);
        let last = (self.size / 2).min(first.max((high / bin_hz).round() as usize));
        (first, last)
    }

    fn band_sum(&self, low: f32, high: f32, bin_hz: f32, s: Sound) -> f32 {
        let (first, last) = self.bins(low, high, bin_hz);
        let v = self.sound(s);
        (first..=last).map(|b| v[b]).sum()
    }

    /// One 60 Hz tick with the samples the analyser sees.
    pub fn update(&mut self, samples: &[f32], sample_rate: f32) {
        let mut new_block = false;
        if samples.len() >= 64 {
            if samples.len() != self.size {
                self.size = samples.len();
                let mut fft = MinimFft::new(self.size, sample_rate);
                fft.set_window(Window::Hann);
                self.fft = Some(fft);
                let bins = self.size / 2 + 1;
                self.magnitude = vec![0.0; bins];
                self.prev_magnitude = vec![0.0; bins];
                self.sustained = vec![0.0; bins];
                self.sudden = vec![0.0; bins];
                self.recent = vec![vec![0.0; bins]; SUSTAIN_BLOCKS];
                self.recent_at = 0;
            }
            let n = self.size;
            let fp =
                samples[0] + samples[n / 3] * 3.0 + samples[n / 2] * 5.0 + samples[n - 1] * 7.0;
            new_block = fp != self.prev_fingerprint;
            self.prev_fingerprint = fp;
            if new_block {
                self.split(samples, sample_rate);
            }
        }
        let bin_hz = if self.size > 0 {
            sample_rate / self.size as f32
        } else {
            0.0
        };
        if new_block {
            for (k, s) in [Sound::Whole, Sound::Sustained, Sound::Sudden]
                .into_iter()
                .enumerate()
            {
                self.whole[k] = self.band_sum(WHOLE_LOW_HZ, WHOLE_HIGH_HZ, bin_hz, s);
            }
        }
        for idx in 0..5 {
            let lane = self.lane(idx);
            lane.hit = false;
            lane.since_hit += TICK_SECONDS;
            if !new_block {
                continue;
            }
            let (low, high, level_sound, conf_sound) = {
                let l = self.lane(idx);
                (l.low_hz, l.high_hz, l.level_sound, l.confidence_sound)
            };
            let (first, last) = self.bins(low, high, bin_hz);
            let count = (last - first + 1) as f32;
            let sum: f32 = {
                let v = self.sound(level_sound);
                (first..=last).map(|b| v[b]).sum()
            };
            let raw = (1.0 + LOG_COMPRESSION * sum / count).ln();
            let flux: f32 = (first..=last)
                .map(|b| {
                    ((1.0 + LOG_COMPRESSION * self.magnitude[b]).ln()
                        - (1.0 + LOG_COMPRESSION * self.prev_magnitude[b]).ln())
                    .max(0.0)
                })
                .sum::<f32>()
                / count;
            let whole_in = self.band_sum(low, high, bin_hz, Sound::Whole);
            let sudden_in = self.band_sum(low, high, bin_hz, Sound::Sudden);
            let conf_in = self.band_sum(low, high, bin_hz, conf_sound);
            let whole_song = self.whole[conf_sound as usize];
            let lane = self.lane(idx);
            lane.raw = raw;
            let rise = if lane.hits_from_flux {
                flux
            } else {
                (lane.raw - lane.prev_raw).max(0.0)
            };
            lane.prev_raw = lane.raw;
            let mostly_sudden =
                lane.min_sudden_share <= 0.0 || sudden_in >= lane.min_sudden_share * whole_in;
            let hit = rise > MINIMUM_HIT_RISE
                && rise > lane.rise_mean + HIT_DEVIATIONS * lane.rise_spread
                && lane.since_hit >= SECONDS_BETWEEN_HITS
                && mostly_sudden;
            lane.rise_mean += (rise - lane.rise_mean) * RISE_AVERAGING;
            lane.rise_spread += ((rise - lane.rise_mean).abs() - lane.rise_spread) * RISE_AVERAGING;
            if hit {
                lane.hit = true;
                lane.since_hit = 0.0;
            }
            lane.peak = (lane.peak * PEAK_RELEASE).max(lane.raw);
            lane.level = if lane.peak > 0.0 {
                lane.raw / lane.peak
            } else {
                0.0
            };
            let share = if whole_song > 0.0 {
                conf_in / whole_song
            } else {
                0.0
            };
            lane.evidence += (share - lane.evidence) * CONFIDENCE_AVERAGING;
            let scale = lane.full_confidence_share - lane.no_instrument_share;
            lane.confidence = ((lane.evidence - lane.no_instrument_share) / scale).clamp(0.0, 1.0);
        }
    }

    fn lane(&mut self, i: usize) -> &mut Lane {
        match i {
            0 => &mut self.kick,
            1 => &mut self.bass_line,
            2 => &mut self.vocals,
            3 => &mut self.snare,
            _ => &mut self.hats,
        }
    }

    fn split(&mut self, samples: &[f32], sample_rate: f32) {
        let fft = self.fft.as_mut().unwrap();
        fft.forward(samples);
        let bins = self.magnitude.len();
        std::mem::swap(&mut self.prev_magnitude, &mut self.magnitude);
        for b in 0..bins {
            self.magnitude[b] = fft.get_band(b);
        }
        self.recent[self.recent_at].copy_from_slice(&self.magnitude);
        self.recent_at = (self.recent_at + 1) % SUSTAIN_BLOCKS;
        let bin_hz = sample_rate / self.size as f32;
        let highest = (bins - 1).min((WHOLE_HIGH_HZ / bin_hz).round() as usize);
        let mut mid = [0.0f32; SUSTAIN_BLOCKS];
        for b in 0..=highest {
            for (k, m) in mid.iter_mut().enumerate() {
                *m = self.recent[k][b];
            }
            mid.sort_by(|a, c| a.total_cmp(c));
            self.sustained[b] = self.magnitude[b].min(mid[SUSTAIN_BLOCKS / 2]);
            self.sudden[b] = self.magnitude[b] - self.sustained[b];
        }
    }
}
