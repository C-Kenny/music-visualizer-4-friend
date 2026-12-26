// The sound as scenes see it: the newest block of samples, its frequency bands
// and the beat. Port of the listening half of Audio.pde. Where the samples come
// from (a song, the microphone, another tab, the desktop shell) is the job of
// src/audio/audio-input.ts.
import { FFT } from '../audio/fft';
import { BeatClockDetect } from './beat-clock-detect';

const LOWEST_OCTAVE_HZ = 22;
const BANDS_PER_OCTAVE = 4;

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

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export interface StereoBlock {
  left: Float32Array;
  right: Float32Array;
}

/** What scenes call an AudioBuffer: samples, one by one or together. */
export class AudioBuffer {
  gain = 1;
  constructor(readonly samples: Float32Array) {}
  size(): number {
    return this.samples.length;
  }
  get(i: number): number {
    return (this.samples[i] ?? 0) * this.gain;
  }
  toArray(): Float32Array {
    return this.samples.map((sample) => sample * this.gain);
  }
  level(): number {
    let sum = 0;
    for (const sample of this.samples) sum += sample * sample;
    return Math.sqrt(sum / this.samples.length) * this.gain;
  }
}

/** The song being played, or null while listening live. Times in milliseconds. */
export interface SongPlayer {
  position(): number;
  length(): number;
  isPlaying(): boolean;
  sampleRate(): number;
  play(): void;
  pause(): void;
}

export interface AudioSetup {
  sampleRate: number;
  blockSize: number;
  /** Microphone, shared tab or system sound: unknown loudness, so the gain adjusts itself. */
  live: boolean;
  player?: SongPlayer | null;
}

export class Audio {
  readonly fft: FFT;
  readonly beat: BeatClockDetect;
  readonly player: SongPlayer | null;
  readonly isUsingDeviceInput: boolean;
  /** Listening volume, for scenes that make sound themselves. */
  volume = 1;
  idlePulseActive = false;
  deviceInputGain: number;
  manualGainLock = false;
  /** While a scene sets this, it is analysed in place of the music (Instrument Lab). */
  analysisOverride: AudioBuffer | null = null;
  analysisOverrideSampleRate: number;

  private readonly rate: number;
  private readonly blockSize: number;
  private readonly leftBuffer: AudioBuffer;
  private readonly rightBuffer: AudioBuffer;
  private readonly mixBuffer: AudioBuffer;
  private readonly bandPeaks: Float32Array;
  private earlierBlocks: StereoBlock[] = [];
  private skipped: number | null = null;
  private recentPeak = 0;
  private quiet = false;

  constructor({ sampleRate, blockSize, live, player = null }: AudioSetup) {
    this.rate = this.analysisOverrideSampleRate = sampleRate;
    this.blockSize = blockSize;
    this.isUsingDeviceInput = live;
    this.player = player;
    this.deviceInputGain = live ? STARTING_GAIN : 1;
    this.fft = new FFT(blockSize, sampleRate);
    this.fft.logAverages(LOWEST_OCTAVE_HZ, BANDS_PER_OCTAVE);
    this.beat = new BeatClockDetect(sampleRate);
    this.bandPeaks = new Float32Array(this.fft.avgSize());
    this.leftBuffer = new AudioBuffer(new Float32Array(blockSize));
    this.rightBuffer = new AudioBuffer(new Float32Array(blockSize));
    this.mixBuffer = new AudioBuffer(new Float32Array(blockSize));
  }

  /**
   * Every block that arrived since the last tick, oldest first; may be empty.
   * `skipped`: blocks lost before them (null = unknown, see BeatClock.update).
   */
  hear(blocks: StereoBlock[], skipped: number | null = null): void {
    this.earlierBlocks = blocks.slice(0, -1);
    this.skipped = skipped;
    const newest = blocks.at(-1);
    if (!newest) return;
    this.leftBuffer.samples.set(newest.left);
    this.rightBuffer.samples.set(newest.right);
    mixInto(this.mixBuffer.samples, newest);
  }

  /** Once per 60 Hz logic tick, before detectBeat(). */
  forward(): void {
    if (this.isUsingDeviceInput && !this.analysisOverride) this.adjustGain();
    this.fft.forward(this.analysisSamples());
    const fade = this.isUsingDeviceInput ? LIVE_PEAK_FADE : SONG_PEAK_FADE;
    for (let band = 0; band < this.bandPeaks.length; band++) {
      this.bandPeaks[band] = Math.max(this.bandPeaks[band] * fade, this.fft.getAvg(band));
    }
  }

  detectBeat(): void {
    if (this.analysisOverride) {
      this.beat.detect(this.analysisSamples());
      return;
    }
    const loudness = this.isUsingDeviceInput ? this.deviceInputGain : 1;
    this.earlierBlocks.forEach((block, i) => {
      const mixed = mixInto(new Float32Array(this.blockSize), block);
      for (let at = 0; at < mixed.length; at++) mixed[at] *= loudness;
      this.beat.catchUp(mixed, this.earlierBlocks.length - i, i === 0 ? this.skipped : 0);
    });
    this.beat.detect(this.analysisSamples(), this.earlierBlocks.length > 0 ? 0 : this.skipped);
  }

  private adjustGain(): void {
    let peak = 0;
    for (const sample of this.mixBuffer.samples) peak = Math.max(peak, Math.abs(sample));
    this.quiet = peak < SILENCE_PEAK;
    if (!this.quiet) {
      this.recentPeak = Math.max(peak, this.recentPeak * RECENT_PEAK_FADE);
      if (!this.manualGainLock) this.deviceInputGain += (GAIN_TARGET_PEAK / this.recentPeak - this.deviceInputGain) * GAIN_EASE;
      this.deviceInputGain = clamp(this.deviceInputGain, LOWEST_GAIN, HIGHEST_GAIN);
    }
    this.mixBuffer.gain = this.quiet ? 0 : this.deviceInputGain;
  }

  nudgeDeviceGain(factor: number): void {
    this.deviceInputGain = clamp(this.deviceInputGain * factor, LOWEST_GAIN, HIGHEST_GAIN);
    this.manualGainLock = true;
  }
  unlockDeviceGain(): void {
    this.manualGainLock = false;
  }

  /** Live input, but nothing is playing. */
  liveQuiet(): boolean {
    return this.isUsingDeviceInput && !this.analysisOverride && this.quiet;
  }
  isDeviceInput(): boolean {
    return this.isUsingDeviceInput;
  }

  left(): AudioBuffer {
    return this.analysisOverride ?? this.leftBuffer;
  }
  right(): AudioBuffer {
    return this.analysisOverride ?? this.rightBuffer;
  }
  mix(): AudioBuffer {
    return this.analysisOverride ?? this.mixBuffer;
  }
  bufferSize(): number {
    return this.blockSize;
  }
  leftSample(i: number): number {
    return this.left().get(i) * (this.isUsingDeviceInput ? this.deviceInputGain : 1);
  }
  rightSample(i: number): number {
    return this.right().get(i) * (this.isUsingDeviceInput ? this.deviceInputGain : 1);
  }
  analysisSamples(): Float32Array {
    return this.mix().toArray();
  }
  sampleRate(): number {
    return this.rate;
  }
  analysisSampleRate(): number {
    return this.analysisOverride ? this.analysisOverrideSampleRate : this.rate;
  }

  normalisedAvg(band: number): number {
    return this.bandPeaks[band] < SMALLEST_BAND_PEAK ? 0 : clamp(this.fft.getAvg(band) / this.bandPeaks[band], 0, 1);
  }
  getPosition(): number {
    return this.player?.position() ?? 0;
  }
  getLength(): number {
    return this.player?.length() ?? 0;
  }
}

function mixInto(target: Float32Array, { left, right }: StereoBlock): Float32Array {
  for (let i = 0; i < target.length; i++) target[i] = (left[i] + right[i]) / 2;
  return target;
}
