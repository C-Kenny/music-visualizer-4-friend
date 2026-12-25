//! Minim's FFT, as far as the visualizer uses it: forward transform of one
//! audio block, magnitude spectrum (getBand) and logarithmic averages
//! (logAverages / getAvg / avgSize). Same band edges and the same
//! unnormalised magnitudes, so thresholds tuned in Java carry over.

use rustfft::{Fft, FftPlanner, num_complex::Complex32};
use std::sync::Arc;

#[derive(Clone, Copy, PartialEq)]
pub enum Window {
    Rectangular,
    Hann,
}

pub struct MinimFft {
    time_size: usize,
    sample_rate: f32,
    fft: Arc<dyn Fft<f32>>,
    scratch: Vec<Complex32>,
    work: Vec<Complex32>,
    window: Window,
    window_table: Vec<f32>,
    spectrum: Vec<f32>,
    // log averages
    octaves: usize,
    avg_per_octave: usize,
    averages: Vec<f32>,
}

impl MinimFft {
    pub fn new(time_size: usize, sample_rate: f32) -> Self {
        let mut planner = FftPlanner::new();
        let fft = planner.plan_fft_forward(time_size);
        let scratch = vec![Complex32::default(); fft.get_inplace_scratch_len()];
        MinimFft {
            time_size,
            sample_rate,
            fft,
            scratch,
            work: vec![Complex32::default(); time_size],
            window: Window::Rectangular,
            window_table: vec![1.0; time_size],
            spectrum: vec![0.0; time_size / 2 + 1],
            octaves: 0,
            avg_per_octave: 0,
            averages: Vec::new(),
        }
    }

    pub fn set_window(&mut self, window: Window) {
        self.window = window;
        let n = self.time_size;
        self.window_table = (0..n)
            .map(|i| match window {
                Window::Rectangular => 1.0,
                // Minim's HannWindow: 0.5 * (1 - cos(2*PI*i / (n-1)))
                Window::Hann => {
                    0.5 * (1.0 - (std::f32::consts::TAU * i as f32 / (n as f32 - 1.0)).cos())
                }
            })
            .collect();
    }

    /// Minim's logAverages(minBandwidth, bandsPerOctave).
    pub fn log_averages(&mut self, min_bandwidth: f32, bands_per_octave: usize) {
        let mut nyq = self.sample_rate / 2.0;
        self.octaves = 1;
        loop {
            nyq /= 2.0;
            if nyq > min_bandwidth {
                self.octaves += 1;
            } else {
                break;
            }
        }
        self.avg_per_octave = bands_per_octave;
        self.averages = vec![0.0; self.octaves * bands_per_octave];
    }

    pub fn avg_size(&self) -> usize {
        self.averages.len()
    }
    pub fn get_avg(&self, i: usize) -> f32 {
        self.averages.get(i).copied().unwrap_or(0.0)
    }
    pub fn get_band(&self, i: usize) -> f32 {
        self.spectrum.get(i).copied().unwrap_or(0.0)
    }

    /// Forward transform of one block (shorter blocks are zero padded).
    pub fn forward(&mut self, samples: &[f32]) {
        for i in 0..self.time_size {
            let s = samples.get(i).copied().unwrap_or(0.0);
            self.work[i] = Complex32::new(s * self.window_table[i], 0.0);
        }
        self.fft
            .process_with_scratch(&mut self.work, &mut self.scratch);
        for i in 0..self.spectrum.len() {
            self.spectrum[i] = self.work[i].norm();
        }
        self.fill_averages();
    }

    fn band_width(&self) -> f32 {
        (2.0 / self.time_size as f32) * (self.sample_rate / 2.0)
    }

    fn freq_to_index(&self, freq: f32) -> usize {
        let bw = self.band_width();
        if freq < bw / 2.0 {
            return 0;
        }
        if freq > self.sample_rate / 2.0 - bw / 2.0 {
            return self.spectrum.len() - 1;
        }
        let fraction = freq / self.sample_rate;
        // Java Math.round(float) = floor(x + 0.5)
        ((self.time_size as f32 * fraction) + 0.5).floor() as usize
    }

    fn calc_avg(&self, low: f32, high: f32) -> f32 {
        let lo = self.freq_to_index(low);
        let hi = self.freq_to_index(high).min(self.spectrum.len() - 1);
        if hi < lo {
            return 0.0;
        }
        let sum: f32 = self.spectrum[lo..=hi].iter().sum();
        sum / (hi - lo + 1) as f32
    }

    fn fill_averages(&mut self) {
        if self.averages.is_empty() {
            return;
        }
        let half = self.sample_rate / 2.0;
        for i in 0..self.octaves {
            let low = if i == 0 {
                0.0
            } else {
                half / 2f32.powi((self.octaves - i) as i32)
            };
            let high = half / 2f32.powi((self.octaves - i - 1) as i32);
            let step = (high - low) / self.avg_per_octave as f32;
            let mut f = low;
            for j in 0..self.avg_per_octave {
                let v = self.calc_avg(f, f + step);
                self.averages[j + i * self.avg_per_octave] = v;
                f += step;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn log_average_count_matches_minim() {
        let mut f = MinimFft::new(1024, 44100.0);
        f.log_averages(22.0, 4);
        assert_eq!(f.avg_size(), 40); // 10 octaves at 44.1 kHz
        let mut g = MinimFft::new(1024, 48000.0);
        g.log_averages(22.0, 4);
        assert_eq!(g.avg_size(), 44);
    }

    #[test]
    fn sine_lands_in_the_right_band() {
        let sr = 44100.0;
        let mut f = MinimFft::new(1024, sr);
        f.log_averages(22.0, 4);
        let tone: Vec<f32> = (0..1024)
            .map(|i| (std::f32::consts::TAU * 86.13 * i as f32 / sr).sin())
            .collect();
        f.forward(&tone);
        // 86 Hz is bin 2; it must dominate bin 40 (1.7 kHz)
        assert!(f.get_band(2) > 100.0 * f.get_band(40).max(1e-6));
        // bass bands (0..5) carry the energy, high bands don't
        let bass: f32 = (0..6).map(|i| f.get_avg(i)).sum();
        let high: f32 = (16..40).map(|i| f.get_avg(i)).sum();
        assert!(bass > high);
    }
}
