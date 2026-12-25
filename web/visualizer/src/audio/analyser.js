// What scenes read: bass / mid / high / master / isBeat / waveform.
// Port of the analysis half of Audio.pde plus AudioAnalyser.pde. Runs once per
// 60 Hz logic tick, in the same order as the desktop frame loop.
import { FFT } from './fft.js';
import { BeatClock } from './beat-clock.js';

const LOWEST_OCTAVE_HZ = 22;
const BANDS_PER_OCTAVE = 4;
const BASS_BANDS = [0, 5];
const MID_BANDS = [6, 15];
const HIGH_BANDS = [16, 41];

// Each band is shown relative to its own recent peak, which fades this much per tick.
const SONG_PEAK_FADE = 0.997;
const LIVE_PEAK_FADE = 0.99;
const SMALLEST_BAND_PEAK = 0.0001;

// Live input: automatic gain towards a steady peak.
const SILENCE_PEAK = 0.0005;
const GAIN_TARGET_PEAK = 0.85;
const GAIN_EASE = 0.2;
const RECENT_PEAK_FADE = 0.995;
const STARTING_GAIN = 8;
const LOWEST_GAIN = 1;
const HIGHEST_GAIN = 200;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function rootMeanSquare(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

export class Analyser {
  // live = microphone or shared tab audio (the desktop's DEVICE mode).
  constructor({ sampleRate, blockSize, live }) {
    this.live = live;
    this.sampleRate = sampleRate;
    this.blockSize = blockSize;
    this.fft = new FFT(blockSize, sampleRate);
    this.fft.logAverages(LOWEST_OCTAVE_HZ, BANDS_PER_OCTAVE);
    this.clock = new BeatClock(sampleRate);
    this.bandPeaks = new Float32Array(this.fft.averages.length);
    this.left = new Float32Array(blockSize);
    this.right = new Float32Array(blockSize);
    this.mix = new Float32Array(blockSize);
    this.waveform = new Float32Array(blockSize); // right channel, gain applied
    this.gain = live ? STARTING_GAIN : 1;
    this.gainIsManual = false;
    this.recentPeak = 0;
    this.quiet = false;
    this.bass = this.mid = this.high = this.master = 0;
    this.beatPhase = 0;
    this.isBeat = false;
  }

  get bpm() { return this.clock.beatsPerMinute; }
  get tempoLocked() { return this.clock.locked; }

  nudgeGain(factor) {
    this.gain = clamp(this.gain * factor, LOWEST_GAIN, HIGHEST_GAIN);
    this.gainIsManual = true;
  }

  useAutomaticGain() { this.gainIsManual = false; }

  // blocks: every new {left, right} since the last tick, oldest first; may be empty.
  // skipped: blocks lost before them (null = unknown, see BeatClock.update).
  tick({ blocks, skipped = null }, nowSeconds) {
    const newest = blocks.at(-1);
    for (let i = 0; i < blocks.length - 1; i++) {
      const earlier = new Float32Array(this.blockSize);
      this.mixInto(earlier, blocks[i], this.gain);
      this.clock.addEarlierBlock(earlier, nowSeconds - (blocks.length - 1 - i) * this.clock.blockSeconds, i === 0 ? skipped : 0);
    }
    if (newest) {
      this.left.set(newest.left);
      this.right.set(newest.right);
    }
    if (this.live) this.updateGain();
    const audible = this.quiet ? 0 : this.gain;
    if (newest || this.live) {
      this.mixInto(this.mix, this, audible);
      for (let i = 0; i < this.blockSize; i++) this.waveform[i] = this.right[i] * audible;
      this.fft.forward(this.mix);
    }

    const fade = this.live ? LIVE_PEAK_FADE : SONG_PEAK_FADE;
    for (let band = 0; band < this.bandPeaks.length; band++) {
      this.bandPeaks[band] = Math.max(this.bandPeaks[band] * fade, this.fft.averages[band]);
    }
    this.clock.update(this.mix, nowSeconds, blocks.length > 1 ? 0 : skipped);
    this.isBeat = this.clock.isBeat && !this.quiet;
    this.beatPhase = this.clock.beatPhase(nowSeconds);
    this.bass = this.averageOf(BASS_BANDS);
    this.mid = this.averageOf(MID_BANDS);
    this.high = this.averageOf(HIGH_BANDS);
    this.master = ((rootMeanSquare(this.left) + rootMeanSquare(this.right)) / 2) * audible;
  }

  mixInto(target, { left, right }, gain) {
    for (let i = 0; i < target.length; i++) target[i] = ((left[i] + right[i]) / 2) * gain;
  }

  updateGain() {
    let peak = 0;
    for (let i = 0; i < this.blockSize; i++) peak = Math.max(peak, Math.abs(this.left[i] + this.right[i]) / 2);
    this.quiet = peak < SILENCE_PEAK;
    if (this.quiet) return;
    this.recentPeak = Math.max(peak, this.recentPeak * RECENT_PEAK_FADE);
    if (!this.gainIsManual) this.gain += (GAIN_TARGET_PEAK / this.recentPeak - this.gain) * GAIN_EASE;
    this.gain = clamp(this.gain, LOWEST_GAIN, HIGHEST_GAIN);
  }

  averageOf([firstBand, lastBand]) {
    const last = Math.min(lastBand, this.bandPeaks.length - 1);
    let sum = 0;
    for (let band = firstBand; band <= last; band++) {
      if (this.bandPeaks[band] >= SMALLEST_BAND_PEAK) sum += clamp(this.fft.averages[band] / this.bandPeaks[band], 0, 1);
    }
    return sum / (last - firstBand + 1);
  }
}
