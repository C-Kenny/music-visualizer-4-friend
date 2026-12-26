import { hannWindow } from '../audio/fft';
import { Audio } from './audio';
import { FFT, abs, constrain, int, log, max, min, nf, round } from '../processing/index';
import { arraycopy } from '../processing/java';

// InstrumentLanes - per-instrument loudness and hits, shared by every scene.
//
// Read them from the analyzer (computed once per 60 Hz logic tick):
//   analyzer.kick.level      0..1 loudness, scaled to the recent loudest
//   analyzer.kick.hit        true on the tick a new hit starts (like isBeat)
//   analyzer.kick.sinceHit   seconds since the last hit (for decays)
//   analyzer.kick.confidence 0..1 how sure the lane is that its instrument is
//                            playing right now (glow faintly when low)
// Lanes: kick, bassLine, vocals, snare, hats (also analyzer.instruments[]).
//
// Each lane listens to the frequency range where that instrument mostly
// lives. A finished mix cannot be split into real instruments live, so this
// is an approximation, and lanes bleed into each other (a bass note can look
// like a kick). Two cheap tricks cut the bleed:
//   - every frequency is split into its SUSTAINED part (what has been there
//     for the last third of a second: bass notes, voices, pads) and its
//     SUDDEN part (what just jumped above that: drum hits). The bass lane
//     listens to the sustained part, the kick only fires when its jump is
//     mostly sudden.
//   - snare and hats count how many frequencies jumped ("spectral flux")
//     instead of how much the whole range got louder, so a voice sliding
//     through the range does not look like a hit.
// Measured with the lane bench (scripts/lanebench/run.sh; numbers and what
// they mean in documentation/instrument_lanes_accuracy.md). BeatDebugScene
// (press /) shows exactly these values.

export const LANE_HIT_DEVIATIONS = 2.5; // rise this far above the lane's usual rise = hit
export const LANE_MINIMUM_HIT_RISE = 0.04;
export const LANE_SECONDS_BETWEEN_HITS = 0.1;
export const LANE_RISE_AVERAGING = 0.05;
export const LANE_PEAK_RELEASE = 0.998; // level scale relaxes slowly after a loud part
export const LANE_LOG_COMPRESSION = 10;
export const LANE_TICK_SECONDS = 1 / 60.0; // analysis runs on the 60 Hz logic tick
// Sustained part of a frequency = its middle value over this many blocks
// (15 blocks of 1024 samples = about a third of a second at 44.1 kHz).
export const LANE_SUSTAIN_BLOCKS = 15;
// Kick: a hit only counts if at least this share of the kick range's sound is
// sudden. Bass notes are mostly sustained, so they stop firing the kick.
export const LANE_KICK_SUDDEN_SHARE = 0.15;
// Confidence follows its evidence this fast per block (about a second to settle).
export const LANE_CONFIDENCE_AVERAGING = 0.03;
export const LANE_WHOLE_SPECTRUM_LOW_HZ = 20;
export const LANE_WHOLE_SPECTRUM_HIGH_HZ = 16000;

// Which part of the sound a lane measures.
export const LANE_SOUND_WHOLE = 0;
export const LANE_SOUND_SUSTAINED = 1;
export const LANE_SOUND_SUDDEN = 2;

export class InstrumentLane {
  name!: string;
  lowHz = 0;
  highHz = 0;
  level = 0; // 0..1
  hit = false; // a new hit this tick
  sinceHit = 999; // seconds since the last hit
  confidence = 0; // 0..1 how sure the lane is that its instrument plays now

  // How this lane listens (set by InstrumentLanes).
  levelSound = LANE_SOUND_WHOLE; // part of the sound .level follows
  hitsFromFlux = false; // hits from many frequencies jumping, not overall loudness
  minimumSuddenShareForHit = 0; // 0 = no check
  confidenceSound = LANE_SOUND_WHOLE; // part of the sound confidence compares
  // Confidence scale: the share of the song's sound in this lane's range when
  // the instrument is missing (reads 0) and when it clearly plays (reads 1).
  // Measured on the lane bench: typical share with the stem removed, and the
  // 90th percentile while the stem plays.
  noInstrumentShare = 0;
  fullConfidenceShare = 1;

  // Analysis state.
  rawLevel = 0;
  previousRawLevel = 0;
  riseMean = 0;
  riseSpread = 0;
  peak = 0;
  evidence = 0;

  constructor(name: string, lowHz: number, highHz: number) {
    this.name = name;
    this.lowHz = lowHz;
    this.highHz = highHz;
  }

  rangeLabel(): string {
    if (this.highHz < 1000) return int(this.lowHz) + '-' + int(this.highHz) + ' Hz';
    if (this.lowHz < 1000) return int(this.lowHz) + ' Hz - ' + nf(this.highHz / 1000, 0, 1) + ' kHz';
    return nf(this.lowHz / 1000, 0, 1) + '-' + nf(this.highHz / 1000, 0, 0) + ' kHz';
  }
}

export class InstrumentLanes {
  readonly kick = new InstrumentLane('Kick', 40, 120);
  readonly bassLine = new InstrumentLane('Bass', 40, 250);
  readonly vocals = new InstrumentLane('Vocals / melody', 300, 2500);
  readonly snare = new InstrumentLane('Snare / claps', 2000, 8000);
  readonly hats = new InstrumentLane('Hats / cymbals', 6000, 16000);
  readonly all: InstrumentLane[] = [this.kick, this.bassLine, this.vocals, this.snare, this.hats];

  spectrum!: FFT;
  spectrumSize = 0;
  previousFingerprint = NaN;
  // The block analysed on this tick, for other analysers that also want each
  // block once (PitchTracker). Null when no new block arrived.
  newSamples: Float32Array = null;

  // Per frequency bin: this block's loudness, the last blocks' loudness, and
  // the sustained / sudden split.
  magnitude!: Float32Array;
  previousMagnitude!: Float32Array;
  sustained!: Float32Array;
  sudden!: Float32Array;
  middleScratch!: Float32Array;
  recentMagnitudes!: Float32Array[];
  recentAt = 0;
  // The whole song's sound this block, per part (whole, sustained, sudden).
  readonly wholeSongBySound: Float32Array = new Float32Array(3);

  constructor() {
    this.kick.minimumSuddenShareForHit = LANE_KICK_SUDDEN_SHARE;
    this.kick.confidenceSound = LANE_SOUND_SUDDEN;
    this.bassLine.levelSound = LANE_SOUND_SUSTAINED;
    this.bassLine.confidenceSound = LANE_SOUND_SUSTAINED;
    this.snare.hitsFromFlux = true;
    this.hats.hitsFromFlux = true;
    this.setConfidenceScale(this.kick, 0.09, 0.22);
    this.setConfidenceScale(this.bassLine, 0.11, 0.37);
    this.setConfidenceScale(this.vocals, 0.31, 0.55);
    this.setConfidenceScale(this.snare, 0.26, 0.43);
    this.setConfidenceScale(this.hats, 0.11, 0.35);
  }

  setConfidenceScale(lane: InstrumentLane, noInstrumentShare: number, fullConfidenceShare: number): void {
    lane.noInstrumentShare = noInstrumentShare;
    lane.fullConfidenceShare = fullConfidenceShare;
  }

  update(audio: Audio): void {
    const samples = audio.analysisSamples();
    let newBlock = false;
    this.newSamples = null;
    if (samples != null && samples.length >= 64) {
      if (samples.length !== this.spectrumSize) {
        this.spectrumSize = samples.length;
        this.spectrum = new FFT(this.spectrumSize, audio.analysisSampleRate());
        this.spectrum.window(hannWindow);
        this.allocateBins(int(this.spectrumSize / 2) + 1);
      }
      // The same audio block can arrive on two ticks; analyse each block once.
      const fingerprint =
        samples[0] + samples[int(this.spectrumSize / 3)] * 3 + samples[int(this.spectrumSize / 2)] * 5 + samples[this.spectrumSize - 1] * 7;
      newBlock = fingerprint !== this.previousFingerprint;
      this.previousFingerprint = fingerprint;
      if (newBlock) {
        this.spectrum.forward(samples);
        this.newSamples = samples;
        this.splitSustainedAndSudden(audio.analysisSampleRate() / this.spectrumSize);
      }
    }
    const binHz = this.spectrumSize > 0 ? audio.analysisSampleRate() / this.spectrumSize : 0;
    if (newBlock) {
      for (let sound = LANE_SOUND_WHOLE; sound <= LANE_SOUND_SUDDEN; sound++) {
        this.wholeSongBySound[sound] = this.bandSum(LANE_WHOLE_SPECTRUM_LOW_HZ, LANE_WHOLE_SPECTRUM_HIGH_HZ, binHz, this.soundOf(sound));
      }
    }
    for (const lane of this.all) {
      lane.hit = false;
      lane.sinceHit += LANE_TICK_SECONDS;
      if (!newBlock) continue; // keep last block's level
      lane.rawLevel = this.bandLevel(lane, binHz, this.soundOf(lane.levelSound));
      const rise = lane.hitsFromFlux ? this.bandFlux(lane, binHz) : max(0, lane.rawLevel - lane.previousRawLevel);
      lane.previousRawLevel = lane.rawLevel;
      const hit =
        rise > LANE_MINIMUM_HIT_RISE &&
        rise > lane.riseMean + LANE_HIT_DEVIATIONS * lane.riseSpread &&
        lane.sinceHit >= LANE_SECONDS_BETWEEN_HITS &&
        this.mostlySudden(lane, binHz);
      lane.riseMean += (rise - lane.riseMean) * LANE_RISE_AVERAGING;
      lane.riseSpread += (abs(rise - lane.riseMean) - lane.riseSpread) * LANE_RISE_AVERAGING;
      if (hit) {
        lane.hit = true;
        lane.sinceHit = 0;
      }
      lane.peak = max(lane.peak * LANE_PEAK_RELEASE, lane.rawLevel);
      lane.level = lane.peak > 0 ? lane.rawLevel / lane.peak : 0;
      this.updateConfidence(lane, binHz, this.wholeSongBySound[lane.confidenceSound]);
    }
  }

  allocateBins(bins: number): void {
    this.magnitude = new Float32Array(bins);
    this.previousMagnitude = new Float32Array(bins);
    this.sustained = new Float32Array(bins);
    this.sudden = new Float32Array(bins);
    this.middleScratch = new Float32Array(LANE_SUSTAIN_BLOCKS);
    this.recentMagnitudes = Array.from({ length: LANE_SUSTAIN_BLOCKS }, () => new Float32Array(bins));
    this.recentAt = 0;
  }

  // Sustained = the middle value of each bin over the last blocks (a drum hit
  // lasts too short to move it); sudden = whatever is above that right now.
  splitSustainedAndSudden(binHz: number): void {
    const bins = this.magnitude.length;
    arraycopy(this.magnitude, 0, this.previousMagnitude, 0, bins);
    for (let bin = 0; bin < bins; bin++) this.magnitude[bin] = this.spectrum.getBand(bin);
    arraycopy(this.magnitude, 0, this.recentMagnitudes[this.recentAt], 0, bins);
    this.recentAt = (this.recentAt + 1) % LANE_SUSTAIN_BLOCKS;
    // No lane listens above the whole-spectrum top, so skip sorting those bins.
    const highestUsedBin = min(bins - 1, round(LANE_WHOLE_SPECTRUM_HIGH_HZ / binHz));
    for (let bin = 0; bin <= highestUsedBin; bin++) {
      for (let block = 0; block < LANE_SUSTAIN_BLOCKS; block++) this.middleScratch[block] = this.recentMagnitudes[block][bin];
      this.middleScratch.sort();
      this.sustained[bin] = min(this.magnitude[bin], this.middleScratch[int(LANE_SUSTAIN_BLOCKS / 2)]);
      this.sudden[bin] = this.magnitude[bin] - this.sustained[bin];
    }
  }

  soundOf(sound: number): Float32Array {
    if (sound === LANE_SOUND_SUSTAINED) return this.sustained;
    if (sound === LANE_SOUND_SUDDEN) return this.sudden;
    return this.magnitude;
  }

  mostlySudden(lane: InstrumentLane, binHz: number): boolean {
    if (lane.minimumSuddenShareForHit <= 0) return true;
    const whole = this.bandSum(lane.lowHz, lane.highHz, binHz, this.magnitude);
    return this.bandSum(lane.lowHz, lane.highHz, binHz, this.sudden) >= lane.minimumSuddenShareForHit * whole;
  }

  // Confidence: what share of the song's sound sits in this lane's range
  // right now (for kick only the sudden part, for bass only the sustained
  // part), smoothed, and scaled so a clearly playing instrument reads 1.
  updateConfidence(lane: InstrumentLane, binHz: number, wholeSong: number): void {
    const share = wholeSong > 0 ? this.bandSum(lane.lowHz, lane.highHz, binHz, this.soundOf(lane.confidenceSound)) / wholeSong : 0;
    lane.evidence += (share - lane.evidence) * LANE_CONFIDENCE_AVERAGING;
    const scale = lane.fullConfidenceShare - lane.noInstrumentShare;
    lane.confidence = constrain((lane.evidence - lane.noInstrumentShare) / scale, 0, 1);
  }

  firstBin(lane: InstrumentLane, binHz: number): number {
    return max(1, round(lane.lowHz / binHz));
  }

  lastBin(lane: InstrumentLane, binHz: number): number {
    return min(int(this.spectrumSize / 2), max(this.firstBin(lane, binHz), round(lane.highHz / binHz)));
  }

  bandSum(lowHz: number, highHz: number, binHz: number, sound: Float32Array): number {
    const first = max(1, round(lowHz / binHz));
    const last = min(int(this.spectrumSize / 2), max(first, round(highHz / binHz)));
    let sum = 0;
    for (let bin = first; bin <= last; bin++) sum += sound[bin];
    return sum;
  }

  // Average loudness of the lane's frequency range, log-compressed.
  bandLevel(lane: InstrumentLane, binHz: number, sound: Float32Array): number {
    const first = this.firstBin(lane, binHz);
    const last = this.lastBin(lane, binHz);
    let sum = 0;
    for (let bin = first; bin <= last; bin++) sum += sound[bin];
    return log(1 + (LANE_LOG_COMPRESSION * sum) / (last - first + 1));
  }

  // Spectral flux: average jump of each frequency since the last block
  // (log-compressed, only jumps up count).
  bandFlux(lane: InstrumentLane, binHz: number): number {
    const first = this.firstBin(lane, binHz);
    const last = this.lastBin(lane, binHz);
    let sum = 0;
    for (let bin = first; bin <= last; bin++) {
      sum += max(0, log(1 + LANE_LOG_COMPRESSION * this.magnitude[bin]) - log(1 + LANE_LOG_COMPRESSION * this.previousMagnitude[bin]));
    }
    return sum / (last - first + 1);
  }
}
