//! Audio.forward() + AudioAnalyser.update() from the Java app, for the parts
//! the Original scene reads: band levels normalised against each band's
//! recent peak (bass / mid / high), overall level (master) and the beat.
//! Live input keeps the Java automatic gain, so a quiet monitor stream
//! still drives the visuals.

use crate::audio_io::{Block, rms};
use crate::beat_clock::BeatClock;
use crate::fft::MinimFft;

const BANDS_PER_OCTAVE: usize = 4; // Config.bandsPerOctave
const MIN_BANDWIDTH: f32 = 22.0; // fft.logAverages(22, ...)
const SILENCE_PEAK_THRESHOLD: f32 = 0.0005;

pub struct Analysis {
    fft: MinimFft,
    band_max: Vec<f32>,
    beat: BeatClock,
    live: bool,
    sample_rate: f32,
    block_size: usize,
    // live input
    pub device_gain: f32,
    recent_peak: f32,
    silent_ticks: u32,
    scaled: Vec<f32>,
    // what scenes read
    pub bass: f32,
    pub mid: f32,
    pub high: f32,
    pub master: f32,
    pub is_beat: bool,
    pub bpm: f32,
    pub tempo_locked: bool,
    /// 0..1, how well recent onsets fit the grid (analyzer.tempoConfidence)
    pub tempo_confidence: f32,
    /// +1 on every new tempo, e.g. a DJ transition (analyzer.tempoChanges)
    pub tempo_changes: i32,
    pub has_tempo: bool,
    /// 0 on the beat, rising to 1 just before the next (0 without a tempo).
    pub beat_phase: f32,
    /// analyzer.rotDir: +1 clockwise. Java flips it on predicted drops
    /// (DropPredictor, not ported yet), so here it stays +1.
    pub rot_dir: f32,
    pub spectrum: Vec<f32>,
    /// analyzer.kick / .bassLine / .vocals / .snare / .hats
    pub lanes: crate::lanes::Lanes,
    pub block: Block,
    beat_fired: bool,
}

impl Analysis {
    pub fn new(sample_rate: f32, block_size: usize, live: bool) -> Self {
        let mut fft = MinimFft::new(block_size, sample_rate);
        fft.log_averages(MIN_BANDWIDTH, BANDS_PER_OCTAVE);
        let bands = fft.avg_size();
        Analysis {
            fft,
            band_max: vec![0.0; bands],
            beat: BeatClock::new(sample_rate),
            live,
            sample_rate,
            block_size,
            device_gain: 1.0,
            recent_peak: 0.0,
            silent_ticks: 0,
            scaled: vec![0.0; block_size],
            bass: 0.0,
            mid: 0.0,
            high: 0.0,
            master: 0.0,
            is_beat: false,
            bpm: 0.0,
            tempo_locked: false,
            tempo_confidence: 0.0,
            tempo_changes: 0,
            has_tempo: false,
            beat_phase: 0.0,
            rot_dir: 1.0,
            spectrum: vec![0.0; 48],
            lanes: crate::lanes::Lanes::new(),
            block: Block {
                left: vec![0.0; block_size],
                right: vec![0.0; block_size],
                mix: vec![0.0; block_size],
                new_blocks: Vec::new(),
            },
            beat_fired: false,
        }
    }

    /// Audio.liveQuiet(): live input with no signal this tick.
    pub fn live_quiet(&self) -> bool {
        self.live && self.silent_ticks > 0
    }

    /// One 60 Hz logic tick: audio.forward(), audio.detectBeat(), analyzer.update().
    pub fn tick(&mut self, block: Block, now_seconds: f64) {
        self.block = block;
        if self.live {
            let n = self.block.mix.len();
            if self.scaled.len() != n {
                self.scaled = vec![0.0; n];
            }
            let mut peak = 0.0f32;
            for (i, &v) in self.block.mix.iter().enumerate() {
                self.scaled[i] = v;
                peak = peak.max(v.abs());
            }
            if peak < SILENCE_PEAK_THRESHOLD {
                self.silent_ticks += 1;
            } else {
                self.silent_ticks = 0;
            }
            if self.live_quiet() {
                self.scaled.iter_mut().for_each(|v| *v = 0.0);
                self.fft.forward(&self.scaled);
            } else {
                // AGC: aim the recent peak at ~0.85, clamped to 1x..200x.
                self.recent_peak = peak.max(self.recent_peak * 0.995);
                if self.recent_peak > 0.0005 {
                    let target = 0.85 / self.recent_peak;
                    self.device_gain += (target - self.device_gain) * 0.2;
                }
                self.device_gain = self.device_gain.clamp(1.0, 200.0);
                for v in self.scaled.iter_mut() {
                    *v *= self.device_gain;
                }
                self.fft.forward(&self.scaled);
            }
        } else {
            self.fft.forward(&self.block.mix);
        }
        if self.live {
            self.lanes.update(&self.scaled, self.sample_rate);
        } else {
            self.lanes.update(&self.block.mix, self.sample_rate);
        }
        self.feed_beat_clock(now_seconds);
        // updateBandMax: faster decay for quiet live sources.
        let decay = if self.live { 0.99 } else { 0.997 };
        for i in 0..self.fft.avg_size() {
            self.band_max[i] = (self.band_max[i] * decay).max(self.fft.get_avg(i));
        }

        self.is_beat = self.beat_fired && !self.live_quiet();
        self.bpm = self.beat.beats_per_minute() as f32;
        self.tempo_locked = self.beat.is_locked();
        self.tempo_confidence = self.beat.tempo_confidence() as f32;
        self.tempo_changes = self.beat.tempo_changes();
        self.has_tempo = self.beat.has_tempo();
        self.beat_phase = if self.has_tempo {
            self.beat.beat_phase(now_seconds) as f32
        } else {
            0.0
        };

        // Bands 0-5 bass, 6-15 mid, 16-41 high (AudioAnalyser).
        let (mut b, mut m, mut h) = (0.0, 0.0, 0.0);
        let (mut bc, mut mc, mut hc) = (0, 0, 0);
        for i in 0..self.fft.avg_size() {
            let v = self.normalised_avg(i);
            if i < self.spectrum.len() {
                self.spectrum[i] = v;
            }
            match i {
                0..=5 => {
                    b += v;
                    bc += 1;
                }
                6..=15 => {
                    m += v;
                    mc += 1;
                }
                16..=41 => {
                    h += v;
                    hc += 1;
                }
                _ => {}
            }
        }
        self.bass = if bc > 0 { b / bc as f32 } else { 0.0 };
        self.mid = if mc > 0 { m / mc as f32 } else { 0.0 };
        self.high = if hc > 0 { h / hc as f32 } else { 0.0 };

        let level = (rms(&self.block.left) + rms(&self.block.right)) / 2.0;
        self.master = if self.live {
            level * self.device_gain
        } else {
            level
        };
        if self.live_quiet() {
            self.master = 0.0;
        }
    }

    /// Java hands the beat clock the newest block once per tick. Here every
    /// block that completed since the last tick goes in, each at the time it
    /// completed, so bursty audio servers (PipeWire, PulseAudio) don't drop
    /// blocks and skew the tempo. Without new blocks, the newest block is
    /// offered again (the clock ignores repeats), which also lets it fire
    /// predicted beats between blocks.
    fn feed_beat_clock(&mut self, now: f64) {
        let block_seconds = self.block_size as f64 / self.sample_rate as f64;
        let blocks = std::mem::take(&mut self.block.new_blocks);
        let gain = if self.live { self.device_gain } else { 1.0 };
        let quiet = self.live_quiet();
        let mut beat = false;
        let n = blocks.len();
        for (k, b) in blocks.into_iter().enumerate() {
            let at = now - (n - 1 - k) as f64 * block_seconds;
            let samples: Vec<f32> = if quiet {
                vec![0.0; b.len()]
            } else {
                b.iter().map(|v| v * gain).collect()
            };
            self.beat.update(&samples, at);
            beat |= self.beat.is_beat();
        }
        if n == 0 {
            let samples: Vec<f32> = if self.live {
                self.scaled.clone()
            } else {
                self.block.mix.clone()
            };
            self.beat.update(&samples, now);
            beat = self.beat.is_beat();
        }
        self.beat_fired = beat;
    }

    fn normalised_avg(&self, band: usize) -> f32 {
        let raw = self.fft.get_avg(band);
        if self.band_max[band] < 0.0001 {
            return 0.0;
        }
        (raw / self.band_max[band]).clamp(0.0, 1.0)
    }

    /// audio.rightSample(i): live input is gain scaled so waveforms pop.
    pub fn right_sample(&self, i: usize) -> f32 {
        let v = self.block.right.get(i).copied().unwrap_or(0.0);
        if self.live { v * self.device_gain } else { v }
    }

    /// audio.leftSample(i)
    #[allow(dead_code)] // for the scenes still to port
    pub fn left_sample(&self, i: usize) -> f32 {
        let v = self.block.left.get(i).copied().unwrap_or(0.0);
        if self.live { v * self.device_gain } else { v }
    }

    /// audio.fft.getAvg(i) / avgSize(): raw log-averaged FFT bands.
    pub fn fft_avg(&self, i: usize) -> f32 {
        if i < self.fft.avg_size() {
            self.fft.get_avg(i)
        } else {
            0.0
        }
    }
    pub fn fft_avg_size(&self) -> usize {
        self.fft.avg_size()
    }
    /// audio.normalisedAvg(i): band i against its recent peak, 0..1.
    #[allow(dead_code)] // for the scenes still to port
    pub fn norm_avg(&self, i: usize) -> f32 {
        if i < self.fft.avg_size() {
            self.normalised_avg(i)
        } else {
            0.0
        }
    }

    pub fn buffer_size(&self) -> usize {
        self.block.right.len()
    }
}
