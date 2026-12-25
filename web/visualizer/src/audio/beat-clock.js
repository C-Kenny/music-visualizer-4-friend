// BeatClock - finds the beat a listener would nod their head to.
//
// A line-for-line port of Music_Visualizer_CK/src/core/BeatClock.pde: read that
// file for the reasoning and the measurements behind every number. Change the
// .pde first (scripts/beatbench scores it), then bring the change here;
// tests/parity.sh fails when the two disagree.
import { FFT, hannWindow } from './fft.js';

const KICK_LOWEST_HZ = 30;
const KICK_HIGHEST_HZ = 180;
const BROAD_HIGHEST_HZ = 6000;
const BROAD_WEIGHT = 1.0;

const HISTORY_SECONDS = 8;
const MINIMUM_HISTORY_SECONDS = 2.5;
const TEMPO_CHECK_SECONDS = 0.5;
const SLOWEST_BPM = 60;
const FASTEST_BPM = 200;
const PREFERRED_BPM = 120;
const PREFERENCE_WIDTH_OCTAVES = 1.0;
const SAME_TEMPO_FRACTION = 0.06;
const TEMPO_SWITCH_CHECKS = 3;
const OCTAVE_SWITCH_CHECKS = 8;
const UNLOCKED_SWITCH_CHECKS = 3;
const OCTAVE_RATIO_TOLERANCE = 0.08;
const TEMPO_REFINE_SHARE = 0.3;
const LOCKED_REFINE_SHARE = 0.2;
const COMB_TEETH = 4;
const REPEAT_AVERAGE_SHARE = 0.25;

const PHASE_HISTORY_SECONDS = 4;
const PHASE_RECENCY_BEATS = 4;
const PHASE_OFFSET_STEP_BLOCKS = 0.5;
const PHASE_CORRECTION = 0.8;
const MAX_CORRECTION_SHARE = 0.2;
const ANALYSIS_LEAD_SECONDS = 0.025;

const FALLBACK_ONSET_DEVIATIONS = 1.5;
const FALLBACK_SECONDS_BETWEEN_ONSETS = 0.25;
const FALLBACK_WINDOW_SECONDS = 1.0;

const SILENCE_LEVEL = 0.002;
const SILENT_SECONDS_BEFORE_RESET = 0.5;
const LEVEL_SMOOTHING = 0.05;
const FLUX_AVERAGE_SMOOTHING = 0.01;
const LOG_COMPRESSION = 10;
const FINGERPRINT_SAMPLES = 32;
const SAME_FINGERPRINT_SHARE = 1e-4;

const CONFIDENCE_SMOOTHING = 0.35;
const LOCK_ABOVE = 0.8;
const UNLOCK_BELOW = 0.5;
const LOCK_AFTER_CHECKS = 3;
const UNLOCK_AFTER_CHECKS = 2;
const PHASE_STEADY_LIMIT_SHARE = 0.25;

export class BeatClock {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.blockSize = 0;
    this.blockSeconds = 0;
    this.kickFluxAverage = 0;
    this.broadFluxAverage = 0;
    this.blocksAveraged = 0;
    this.smoothedLevel = 0;
    this.historyNewest = -1;
    this.historyCount = 0;
    this.newestBlockTime = -1;
    this.previousFingerprint = NaN;
    this.beatPeriodSeconds = 0; // 0 = no tempo yet
    this.pendingPeriodSeconds = 0;
    this.pendingPeriodWins = 0;
    this.nextBeatTime = -1;
    this.lastBeatTime = -1;
    this.nextTempoCheckTime = 0;
    this.isBeat = false;
    this.tempoAgreement = 0;
    this.phaseSteadiness = 0;
    this.confidence = 0;
    this.locked = false;
    this.goodChecksInARow = 0;
    this.badChecksInARow = 0;
    this.tempoChangeCount = 0;
    this.lastPhaseErrorShare = 1;
    this.averagedRepeat = null;
  }

  get hasTempo() { return this.beatPeriodSeconds > 0; }
  get beatsPerMinute() { return this.hasTempo ? 60 / this.beatPeriodSeconds : 0; }

  // 0 on a beat, rising to 1 just before the next.
  beatPhase(nowSeconds) {
    if (!this.hasTempo || this.nextBeatTime <= 0) return 0;
    const phase = 1 - Math.max(0, this.nextBeatTime - nowSeconds) / this.beatPeriodSeconds;
    return Math.max(0, Math.min(1, phase));
  }

  // Browser only: a block that arrived together with a newer one (a slow frame,
  // or a phone that renders audio in bursts).
  addEarlierBlock(block, blockTimeSeconds, skippedBlocks) {
    if (block.length !== this.blockSize || block.every((sample) => sample === 0)) return;
    this.previousFingerprint = this.fingerprintOf(block);
    this.addBlock(block, blockTimeSeconds, skippedBlocks);
  }

  // Once per logic tick, with the latest block. The same block may come twice.
  //
  // skippedBlocks: how many blocks were lost since the last one, when the caller
  // knows. Without it the count is guessed from the time gap, as in the .pde.
  // That guess is wrong at 48 kHz, the usual rate on phones: two ticks are 1.56
  // blocks, which rounds to "one was lost", and tempo reads about 0.78x.
  update(block, nowSeconds, skippedBlocks = null) {
    this.isBeat = false;
    if (!block || block.length < FINGERPRINT_SAMPLES) return;
    if (block.length !== this.blockSize) this.setUpFor(block.length);

    if (block.every((sample) => sample === 0)) {
      if (this.newestBlockTime >= 0 && nowSeconds - this.newestBlockTime > SILENT_SECONDS_BEFORE_RESET) this.forgetSong();
      return;
    }
    const fingerprint = this.fingerprintOf(block);
    const sameBlock = Math.abs(fingerprint - this.previousFingerprint) <= SAME_FINGERPRINT_SHARE * Math.abs(fingerprint);
    if (!sameBlock) {
      this.previousFingerprint = fingerprint;
      this.addBlock(block, nowSeconds, skippedBlocks);
    }

    if (nowSeconds >= this.nextTempoCheckTime) {
      this.nextTempoCheckTime = nowSeconds + TEMPO_CHECK_SECONDS;
      this.checkTempoAndPhase(nowSeconds);
    }

    if (this.smoothedLevel < SILENCE_LEVEL) return;
    if (this.beatPeriodSeconds > 0) {
      if (this.nextBeatTime > 0 && nowSeconds >= this.nextBeatTime) {
        this.isBeat = true;
        this.lastBeatTime = nowSeconds;
        while (this.nextBeatTime <= nowSeconds) this.nextBeatTime += this.beatPeriodSeconds;
      }
    } else if (this.startUpOnsetNow(nowSeconds)) {
      this.isBeat = true;
      this.lastBeatTime = nowSeconds;
    }
  }

  forgetSong() {
    this.newestBlockTime = -1;
    this.smoothedLevel = 0;
    this.nextBeatTime = -1;
    this.beatPeriodSeconds = this.pendingPeriodSeconds = 0;
    this.pendingPeriodWins = this.historyCount = 0;
    this.historyNewest = -1;
    this.previousFingerprint = NaN;
    this.previousLogMagnitude.fill(0);
    this.kickFluxAverage = this.broadFluxAverage = 0;
    this.blocksAveraged = 0;
    this.tempoAgreement = this.phaseSteadiness = this.confidence = 0;
    this.badChecksInARow = 0;
    this.unlock();
  }

  setUpFor(size) {
    this.blockSize = size;
    this.blockSeconds = size / this.sampleRate;
    this.spectrum = new FFT(size, this.sampleRate, hannWindow(size));
    const binHz = this.sampleRate / size;
    this.kickFirstBin = Math.max(1, Math.round(KICK_LOWEST_HZ / binHz));
    this.kickLastBin = Math.max(this.kickFirstBin, Math.round(KICK_HIGHEST_HZ / binHz));
    this.broadLastBin = Math.min(size / 2, Math.round(BROAD_HIGHEST_HZ / binHz));
    this.previousLogMagnitude = new Float64Array(this.broadLastBin + 1);
    this.onsetHistory = new Float64Array(Math.ceil(HISTORY_SECONDS / this.blockSeconds));
    this.historyNewest = -1;
    this.historyCount = 0;
    this.newestBlockTime = -1;
  }

  // Ignores loudness, so a block that only changed gain is still the same block.
  fingerprintOf(block) {
    let sum = 0;
    let size = 0;
    const step = Math.floor(block.length / FINGERPRINT_SAMPLES);
    for (let i = 0; i < FINGERPRINT_SAMPLES; i++) {
      const sample = block[i * step];
      sum += sample * (i + 1);
      size += Math.abs(sample) * (i + 1);
    }
    return size > 0 ? sum / size : 0;
  }

  addBlock(block, nowSeconds, skippedBlocks) {
    if (this.newestBlockTime > 0) {
      const missing = skippedBlocks ?? Math.round((nowSeconds - this.newestBlockTime) / this.blockSeconds) - 1;
      for (let i = 0; i < Math.min(missing, this.onsetHistory.length); i++) this.pushOnset(0);
    }
    this.newestBlockTime = nowSeconds;

    let energy = 0;
    for (let i = 0; i < block.length; i++) energy += block[i] * block[i];
    this.smoothedLevel += (Math.sqrt(energy / block.length) - this.smoothedLevel) * LEVEL_SMOOTHING;

    this.spectrum.forward(block);
    let kickFlux = 0;
    let broadFlux = 0;
    for (let bin = 1; bin <= this.broadLastBin; bin++) {
      const logMagnitude = Math.log(1 + LOG_COMPRESSION * this.spectrum.spectrum[bin]);
      const rise = logMagnitude - this.previousLogMagnitude[bin];
      this.previousLogMagnitude[bin] = logMagnitude;
      if (rise <= 0) continue;
      broadFlux += rise;
      if (bin >= this.kickFirstBin && bin <= this.kickLastBin) kickFlux += rise;
    }
    kickFlux /= this.kickLastBin - this.kickFirstBin + 1;
    broadFlux /= this.broadLastBin;
    this.blocksAveraged++;
    const averageShare = Math.max(FLUX_AVERAGE_SMOOTHING, 1 / this.blocksAveraged);
    this.kickFluxAverage += (kickFlux - this.kickFluxAverage) * averageShare;
    this.broadFluxAverage += (broadFlux - this.broadFluxAverage) * averageShare;
    const tiny = 1e-9;
    this.pushOnset(kickFlux / (this.kickFluxAverage + tiny) + (BROAD_WEIGHT * broadFlux) / (this.broadFluxAverage + tiny));
  }

  pushOnset(value) {
    this.historyNewest = (this.historyNewest + 1) % this.onsetHistory.length;
    this.onsetHistory[this.historyNewest] = value;
    if (this.historyCount < this.onsetHistory.length) this.historyCount++;
  }

  // Onset value `age` blocks ago (0 = newest), with linear interpolation.
  onsetAgo(age) {
    if (age < 0 || age > this.historyCount - 1) return 0;
    const length = this.onsetHistory.length;
    const whole = Math.floor(age);
    const part = age - whole;
    const newer = this.onsetHistory[(this.historyNewest - whole + length) % length];
    if (part === 0 || whole + 1 > this.historyCount - 1) return newer;
    const older = this.onsetHistory[(this.historyNewest - whole - 1 + length) % length];
    return newer + (older - newer) * part;
  }

  checkTempoAndPhase(nowSeconds) {
    if (this.blockSeconds <= 0 || this.historyCount * this.blockSeconds < MINIMUM_HISTORY_SECONDS) return;
    const measuredPeriod = this.smoothedLevel < SILENCE_LEVEL ? 0 : this.strongestPeriodSeconds();
    if (measuredPeriod <= 0) {
      this.pendingPeriodWins = 0;
      this.scoreLock(0, 0);
      return;
    }
    const changesBefore = this.tempoChangeCount;
    this.acceptTempo(measuredPeriod);
    const agrees = Math.abs(measuredPeriod / this.beatPeriodSeconds - 1) < SAME_TEMPO_FRACTION;
    if (this.tempoChangeCount !== changesBefore) this.unlock();
    this.alignPhase(nowSeconds);
    this.scoreLock(agrees ? 1 : 0, Math.max(0, 1 - this.lastPhaseErrorShare / PHASE_STEADY_LIMIT_SHARE));
  }

  scoreLock(agreement, steadiness) {
    this.tempoAgreement += (agreement - this.tempoAgreement) * CONFIDENCE_SMOOTHING;
    this.phaseSteadiness += (steadiness - this.phaseSteadiness) * CONFIDENCE_SMOOTHING;
    this.confidence = this.tempoAgreement * this.phaseSteadiness;
    if (this.confidence >= LOCK_ABOVE) {
      this.goodChecksInARow++;
      this.badChecksInARow = 0;
    } else if (this.confidence < UNLOCK_BELOW) {
      this.badChecksInARow++;
      this.goodChecksInARow = 0;
    } else {
      this.goodChecksInARow = 0;
      this.badChecksInARow = 0;
    }
    if (!this.locked && this.goodChecksInARow >= LOCK_AFTER_CHECKS) this.locked = true;
    else if (this.locked && this.badChecksInARow >= UNLOCK_AFTER_CHECKS) this.unlock();
  }

  unlock() {
    this.locked = false;
    this.goodChecksInARow = 0;
  }

  // Autocorrelation of the onset history, scored as a comb at 1x to 4x the period.
  strongestPeriodSeconds() {
    const count = this.historyCount;
    const blocksPerSecond = 1 / this.blockSeconds;
    const shortestLag = Math.ceil((blocksPerSecond * 60) / FASTEST_BPM);
    const longestLag = Math.ceil((blocksPerSecond * 60) / SLOWEST_BPM);
    let widestLag = COMB_TEETH * (longestLag + 1) + COMB_TEETH;
    if (widestLag + 2 >= count) widestLag = count - 3;
    if (longestLag + 2 >= widestLag) return 0;

    const centred = new Float64Array(count);
    let mean = 0;
    for (let age = 0; age < count; age++) mean += this.onsetAgo(age);
    mean /= count;
    let zeroLag = 0;
    for (let age = 0; age < count; age++) {
      centred[age] = this.onsetAgo(age) - mean;
      zeroLag += centred[age] * centred[age];
    }
    if (zeroLag <= 0) return 0;
    const repeat = new Float64Array(widestLag + 1);
    for (let lag = 1; lag <= widestLag; lag++) {
      let sum = 0;
      for (let age = 0; age + lag < count; age++) sum += centred[age] * centred[age + lag];
      repeat[lag] = ((sum / zeroLag) * count) / (count - lag);
    }
    if (!this.averagedRepeat || this.averagedRepeat.length !== repeat.length) {
      this.averagedRepeat = repeat;
    } else {
      for (let lag = 1; lag <= widestLag; lag++) {
        this.averagedRepeat[lag] += (repeat[lag] - this.averagedRepeat[lag]) * REPEAT_AVERAGE_SHARE;
      }
    }

    const averaged = this.averagedRepeat;
    const score = new Float64Array(longestLag + 2);
    let bestLag = -1;
    for (let lag = Math.max(1, shortestLag - 1); lag <= longestLag + 1; lag++) {
      let comb = 0;
      for (let tooth = 1; tooth <= COMB_TEETH; tooth++) {
        let peak = -1e9;
        for (let wobble = 1 - tooth; wobble <= tooth - 1; wobble++) {
          const at = tooth * lag + wobble;
          if (at >= 1 && at <= widestLag && averaged[at] > peak) peak = averaged[at];
        }
        if (peak > -1e9) comb += peak;
      }
      const octavesAway = Math.log(60 / (lag * this.blockSeconds) / PREFERRED_BPM) / Math.log(2);
      score[lag] = comb * Math.exp((-0.5 * octavesAway * octavesAway) / (PREFERENCE_WIDTH_OCTAVES * PREFERENCE_WIDTH_OCTAVES));
      if (lag >= shortestLag && lag <= longestLag && (bestLag < 0 || score[lag] > score[bestLag])) bestLag = lag;
    }
    if (bestLag < 1 || score[bestLag] <= 0) return 0;
    const left = averaged[Math.max(1, bestLag - 1)];
    const middle = averaged[bestLag];
    const right = averaged[bestLag + 1];
    const curve = left - 2 * middle + right;
    const shift = curve < 0 ? (0.5 * (left - right)) / curve : 0;
    return (bestLag + Math.max(-0.5, Math.min(0.5, shift))) * this.blockSeconds;
  }

  acceptTempo(measuredPeriod) {
    if (this.beatPeriodSeconds <= 0) {
      this.beatPeriodSeconds = measuredPeriod;
      this.tempoChangeCount++;
      return;
    }
    if (Math.abs(measuredPeriod / this.beatPeriodSeconds - 1) < SAME_TEMPO_FRACTION) {
      this.beatPeriodSeconds += (measuredPeriod - this.beatPeriodSeconds) * (this.locked ? LOCKED_REFINE_SHARE : TEMPO_REFINE_SHARE);
      this.pendingPeriodWins = 0;
      return;
    }
    if (this.pendingPeriodWins > 0 && Math.abs(measuredPeriod / this.pendingPeriodSeconds - 1) < SAME_TEMPO_FRACTION) {
      this.pendingPeriodWins++;
    } else {
      this.pendingPeriodSeconds = measuredPeriod;
      this.pendingPeriodWins = 1;
    }
    const ratio = this.pendingPeriodSeconds / this.beatPeriodSeconds;
    const octaveJump = Math.abs(ratio - 2) < 2 * OCTAVE_RATIO_TOLERANCE || Math.abs(ratio - 0.5) < 0.5 * OCTAVE_RATIO_TOLERANCE;
    const checksNeeded = octaveJump ? OCTAVE_SWITCH_CHECKS : this.locked ? TEMPO_SWITCH_CHECKS : UNLOCKED_SWITCH_CHECKS;
    if (this.pendingPeriodWins >= checksNeeded) {
      this.beatPeriodSeconds = this.pendingPeriodSeconds;
      this.pendingPeriodWins = 0;
      this.tempoChangeCount++;
    }
  }

  // Slide a pulse train at the beat period over recent onsets; the best fit
  // says when the last beat happened, and so when the next one is due.
  alignPhase(nowSeconds) {
    const period = this.beatPeriodSeconds;
    const periodBlocks = period / this.blockSeconds;
    const beatsToCheck = Math.max(1, Math.floor(PHASE_HISTORY_SECONDS / period));
    let bestOffset = 0;
    let bestFit = -1;
    for (let offset = 0; offset < periodBlocks; offset += PHASE_OFFSET_STEP_BLOCKS) {
      let fit = 0;
      for (let beat = 0; beat < beatsToCheck; beat++) {
        const age = offset + beat * periodBlocks;
        if (age > this.historyCount - 1) break;
        fit += this.onsetAgo(age) * Math.exp(-beat / PHASE_RECENCY_BEATS);
      }
      if (fit > bestFit) {
        bestFit = fit;
        bestOffset = offset;
      }
    }
    this.lastPhaseErrorShare = 1;
    if (bestFit <= 0) return;
    const lead = this.blockSeconds * 0.5 + ANALYSIS_LEAD_SECONDS;
    let measuredNext = this.newestBlockTime - bestOffset * this.blockSeconds - lead;
    while (measuredNext <= nowSeconds) measuredNext += period;

    if (this.nextBeatTime <= 0) {
      this.nextBeatTime = measuredNext;
      return;
    }
    while (this.nextBeatTime <= nowSeconds - period * 0.5) this.nextBeatTime += period;
    let error = measuredNext - this.nextBeatTime;
    error -= period * Math.round(error / period);
    this.lastPhaseErrorShare = Math.abs(error) / period;
    const correctionLimit = period * MAX_CORRECTION_SHARE;
    error = Math.max(-correctionLimit, Math.min(correctionLimit, error));
    this.nextBeatTime += error * PHASE_CORRECTION;
    if (this.lastBeatTime > 0 && this.nextBeatTime - this.lastBeatTime < period * 0.5) this.nextBeatTime += period;
  }

  startUpOnsetNow(nowSeconds) {
    if (this.historyCount < 2 || nowSeconds !== this.newestBlockTime) return false;
    if (this.lastBeatTime > 0 && nowSeconds - this.lastBeatTime < FALLBACK_SECONDS_BETWEEN_ONSETS) return false;
    const window = Math.min(this.historyCount - 1, Math.round(FALLBACK_WINDOW_SECONDS / this.blockSeconds));
    if (window < 4) return false;
    let mean = 0;
    let squares = 0;
    for (let age = 1; age <= window; age++) {
      const value = this.onsetAgo(age);
      mean += value;
      squares += value * value;
    }
    mean /= window;
    const deviation = Math.sqrt(Math.max(0, squares / window - mean * mean));
    return this.onsetAgo(0) > mean + FALLBACK_ONSET_DEVIATIONS * deviation;
  }
}
