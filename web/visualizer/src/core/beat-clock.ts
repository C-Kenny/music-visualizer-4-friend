import { FFT, hannWindow } from '../audio/fft';
import { int } from '../processing/math';

// BeatClock - finds the beat a listener would nod their head to.
//
// Minim's BeatDetect fires on any sudden jump in loudness, so a vocal or a
// synth stab counts as much as a kick, and compressed genres (hardstyle,
// dubstep) barely jump at all. People nod to a steady PULSE instead, and keep
// nodding through a quiet bar. So this works in three steps:
//
//   1. Onset strength: how much new energy each audio block brings, mostly
//      from the kick/bass range (spectral flux, log-compressed).
//   2. Tempo: the repeat time of that signal over the last few seconds
//      (autocorrelation, with a mild preference for ~120 BPM), held steady
//      until a different tempo wins several checks in a row.
//   3. Beat clock: the pulse train at that tempo that lines up best with the
//      recent onsets gives the phase; beats fire on the PREDICTED time, so
//      there is no detection lag and the grid survives a missing kick.
// Until a tempo is found (first seconds of a song) it fires on strong onsets.
//
// PLAIN JAVA ON PURPOSE: no Processing calls, `double` maths, no imports.
// scripts/beatbench compiles this exact file and scores it against reference
// beats, so every change can be measured. Keep it that way.
export class BeatClock {
  // Frequency ranges. The kick and bass carry the pulse in most music; the
  // broad range catches music without them (acoustic, a cappella).
  readonly KICK_LOWEST_HZ = 30;
  readonly KICK_HIGHEST_HZ = 180;
  readonly BROAD_HIGHEST_HZ = 6000;
  // How much the broad-range onsets count next to the kick-range onsets.
  broadWeight = 1.0;

  // Tempo search.
  readonly HISTORY_SECONDS = 8;
  readonly MINIMUM_HISTORY_SECONDS = 2.5;
  readonly TEMPO_CHECK_SECONDS = 0.5;
  readonly SLOWEST_BPM = 60;
  readonly FASTEST_BPM = 200;
  preferredBpm = 120;
  readonly PREFERENCE_WIDTH_OCTAVES = 1.0;
  // A new tempo within this fraction of the current one is the same tempo,
  // just refined; anything else must win this many checks in a row.
  readonly SAME_TEMPO_FRACTION = 0.06;
  tempoSwitchChecks = 3;
  // Switching to exactly double or half the tempo is the most visible jump
  // (every other flash vanishes, or doubles), so it needs more checks.
  // Keep this guard even if the disagreement itself breaks the lock.
  octaveSwitchChecks = 8; // four seconds of consistent evidence
  // While unlocked nobody trusts the grid yet, so a new tempo may take over
  // on its own schedule after a DJ transition.
  unlockedSwitchChecks = 3;
  readonly OCTAVE_RATIO_TOLERANCE = 0.08;
  readonly TEMPO_REFINE_SHARE = 0.3;
  readonly LOCKED_REFINE_SHARE = 0.2;

  // Phase search: recent beats count more than older ones.
  readonly PHASE_HISTORY_SECONDS = 4;
  readonly PHASE_RECENCY_BEATS = 4;
  // Share of a measured phase error corrected at each check (1 = jump).
  phaseCorrection = 0.8;
  // Largest phase error acted on per check, as a share of the period.
  maxCorrectionShare = 0.2;
  // Share of the same error used to nudge the tempo (a phase-locked loop):
  // beats that keep landing late mean the period is a bit short.
  periodCorrection = 0.0;
  readonly PERIOD_NUDGE_LIMIT = 0.02; // at most 2% per check
  // Onsets are measured when a block ENDS; the sound started earlier.
  // Extra lead time (seconds) on top of half a block.
  analysisLeadSeconds = 0.025;

  // Start-up fallback: an onset this many deviations above the recent mean.
  readonly FALLBACK_ONSET_DEVIATIONS = 1.5;
  readonly FALLBACK_SECONDS_BETWEEN_ONSETS = 0.25;
  readonly FALLBACK_WINDOW_SECONDS = 1.0;

  // Below this loudness (RMS, smoothed) the music has stopped: no beats.
  readonly SILENCE_LEVEL = 0.002;
  readonly LEVEL_SMOOTHING = 0.05;
  readonly FLUX_AVERAGE_SMOOTHING = 0.01;
  readonly LOG_COMPRESSION = 10;
  readonly FINGERPRINT_SAMPLES = 32;
  // Two fingerprints closer than this (share of their size) are the same block.
  readonly SAME_FINGERPRINT_SHARE = 1e-4;

  // State.
  sampleRate = 0;
  blockSize = 0;
  blockSeconds = 0;
  spectrum!: FFT;
  previousLogMagnitude!: Float64Array;
  kickFirstBin = 0;
  kickLastBin = 0;
  broadLastBin = 0;
  kickFluxAverage = 0;
  broadFluxAverage = 0;
  blocksAveraged = 0;
  smoothedLevel = 0;

  onsetHistory!: Float64Array; // ring buffer, one value per audio block
  historyNewest = -1; // index of the newest value
  historyCount = 0;
  newestBlockTime = -1;
  previousFingerprint = NaN;

  beatPeriodSeconds = 0; // 0 = no tempo yet
  pendingPeriodSeconds = 0;
  pendingPeriodWins = 0;
  nextBeatTime = -1;
  lastBeatTime = -1;
  nextTempoCheckTime = 0;
  beatThisCall = false;

  // ── Lock: can a scene trust the grid? ─────────────────────────────────────
  // The clock always has a best guess, but a guess made from 2.5 s of music,
  // or in the middle of a DJ crossfade, is often wrong. Every tempo check
  // scores the grid on two things, each 0..1:
  //   tempo agreement   the newest tempo measurement matches the tempo in use;
  //   phase steadiness  the newest beat-position measurement lands where the
  //                     running grid already expected it (a wrong grid keeps
  //                     needing corrections; a right one barely moves).
  // Their smoothed product is the confidence. Measured on the tempo bench,
  // steadiness sorts good grids from bad ones best; "onsets bunch up on the
  // grid lines" (pulse contrast) scored worse and was left out.
  // Locked switches on after the confidence stays at or above lockAbove for
  // lockAfterChecks checks, and off only when it stays below unlockBelow for
  // unlockAfterChecks (two thresholds = no flicker), or at once when a
  // different tempo takes over (tempoChanges counts those).
  confidenceSmoothing = 0.35; // share of each check's score taken in
  lockAbove = 0.8;
  unlockBelow = 0.5;
  lockAfterChecks = 3; // 1.5 s of good checks
  unlockAfterChecks = 2; // 1 s of bad checks
  phaseSteadyLimitShare = 0.25; // phase error (share of a beat) that scores 0
  tempoAgreement = 0;
  phaseSteadiness = 0;
  confidence = 0;
  locked = false;
  goodChecksInARow = 0;
  badChecksInARow = 0;
  tempoChangeCount = 0;
  lockedSinceSeconds = -1;
  lastPhaseErrorShare = 1; // newest raw phase error, share of a beat (before any cap)
  lastMeasuredPeriod = 0; // newest raw tempo measurement (seconds per beat)

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  isBeat(): boolean {
    return this.beatThisCall;
  }
  hasTempo(): boolean {
    return this.beatPeriodSeconds > 0;
  }
  beatsPerMinute(): number {
    return this.beatPeriodSeconds > 0 ? 60 / this.beatPeriodSeconds : 0;
  }
  // 0..1: how well the recent onsets fit the current grid (0 without a tempo).
  tempoConfidence(): number {
    return this.confidence;
  }
  // True while the grid is trustworthy enough to play along with.
  isLocked(): boolean {
    return this.locked;
  }
  // +1 every time a different tempo takes over (the first one found too).
  tempoChanges(): number {
    return this.tempoChangeCount;
  }
  // Seconds since the lock last switched on (0 while unlocked).
  secondsLocked(nowSeconds: number): number {
    return this.locked ? Math.max(0, nowSeconds - this.lockedSinceSeconds) : 0;
  }

  // Call once per logic tick with the latest audio block and the time now
  // (seconds, any steady clock). The same block may arrive twice.
  //
  // skippedBlocks: how many blocks were lost since the last one, when the caller
  // knows. Without it the count is guessed from the time gap, as on the desktop.
  // That guess is wrong at 48 kHz, the usual rate on phones: two ticks are 1.56
  // blocks, which rounds to "one was lost", and tempo reads about 0.78x.
  update(block: Float32Array, nowSeconds: number, skippedBlocks: number | null = null): void {
    this.beatThisCall = false;
    if (block == null || block.length < this.FINGERPRINT_SAMPLES) return;
    if (block.length !== this.blockSize) this.setUpFor(block.length);

    // Identical silent buffers bypass addBlock, so the smoothed level can
    // otherwise stay high forever and keep the last grid firing on pause.
    let silent = true;
    for (const sample of block) {
      if (sample !== 0) {
        silent = false;
        break;
      }
    }
    if (silent) {
      if (this.newestBlockTime >= 0 && nowSeconds - this.newestBlockTime > 0.5) {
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
      return;
    }
    const fingerprint = this.fingerprintOf(block);
    if (!(Math.abs(fingerprint - this.previousFingerprint) <= this.SAME_FINGERPRINT_SHARE * Math.abs(fingerprint))) {
      this.previousFingerprint = fingerprint;
      this.addBlock(block, nowSeconds, skippedBlocks);
    }

    if (nowSeconds >= this.nextTempoCheckTime) {
      this.nextTempoCheckTime = nowSeconds + this.TEMPO_CHECK_SECONDS;
      this.checkTempoAndPhase(nowSeconds);
    }

    if (this.smoothedLevel < this.SILENCE_LEVEL) return;
    if (this.beatPeriodSeconds > 0) {
      if (this.nextBeatTime > 0 && nowSeconds >= this.nextBeatTime) {
        this.beatThisCall = true;
        this.lastBeatTime = nowSeconds;
        while (this.nextBeatTime <= nowSeconds) this.nextBeatTime += this.beatPeriodSeconds;
      }
    } else if (this.startUpOnsetNow(nowSeconds)) {
      this.beatThisCall = true;
      this.lastBeatTime = nowSeconds;
    }
  }

  setUpFor(size: number): void {
    this.blockSize = size;
    this.blockSeconds = size / this.sampleRate;
    this.spectrum = new FFT(size, this.sampleRate);
    this.spectrum.window(hannWindow);
    const binHz = this.sampleRate / size;
    this.kickFirstBin = Math.max(1, Math.round(this.KICK_LOWEST_HZ / binHz) | 0);
    this.kickLastBin = Math.max(this.kickFirstBin, Math.round(this.KICK_HIGHEST_HZ / binHz) | 0);
    this.broadLastBin = Math.min(int(size / 2), Math.round(this.BROAD_HIGHEST_HZ / binHz) | 0);
    this.previousLogMagnitude = new Float64Array(this.broadLastBin + 1);
    this.onsetHistory = new Float64Array(int(Math.ceil(this.HISTORY_SECONDS / this.blockSeconds)));
    this.historyNewest = -1;
    this.historyCount = 0;
    this.newestBlockTime = -1;
  }

  // Says whether this tick's block is new or the one already counted. Live
  // input runs through an automatic gain that changes every tick, so the SAME
  // block can come back slightly louder or quieter. Dividing by the block's
  // own size makes the fingerprint ignore loudness. (Comparing raw samples
  // counted every tick as a new block: 60 a second instead of 43, and every
  // tempo read about 0.7x too slow on live input.)
  fingerprintOf(block: Float32Array): number {
    let sum = 0;
    let size = 0;
    const step = int(block.length / this.FINGERPRINT_SAMPLES);
    for (let i = 0; i < this.FINGERPRINT_SAMPLES; i++) {
      const sample = block[i * step];
      sum += sample * (i + 1);
      size += Math.abs(sample) * (i + 1);
    }
    return size > 0 ? sum / size : 0;
  }

  // Browser only: a block that arrived together with a newer one (a slow frame,
  // or a phone that renders audio in bursts).
  addEarlierBlock(block: Float32Array, blockTimeSeconds: number, skippedBlocks: number | null): void {
    if (block.length !== this.blockSize || block.every((sample) => sample === 0)) return;
    this.previousFingerprint = this.fingerprintOf(block);
    this.addBlock(block, blockTimeSeconds, skippedBlocks);
  }

  addBlock(block: Float32Array, nowSeconds: number, skippedBlocks: number | null): void {
    // Blocks missed while the sketch stalled count as silence, so the
    // history keeps one value per block and tempo maths stays in step.
    if (this.newestBlockTime > 0) {
      let missing = skippedBlocks ?? Math.round((nowSeconds - this.newestBlockTime) / this.blockSeconds) - 1;
      if (missing > this.onsetHistory.length) missing = this.onsetHistory.length;
      for (let i = 0; i < missing; i++) this.pushOnset(0);
    }
    this.newestBlockTime = nowSeconds;

    let energy = 0;
    for (let i = 0; i < block.length; i++) energy += block[i] * block[i];
    const level = Math.sqrt(energy / block.length);
    this.smoothedLevel += (level - this.smoothedLevel) * this.LEVEL_SMOOTHING;

    this.spectrum.forward(block);
    let kickFlux = 0;
    let broadFlux = 0;
    for (let bin = 1; bin <= this.broadLastBin; bin++) {
      const logMagnitude = Math.log(1 + this.LOG_COMPRESSION * this.spectrum.getBand(bin));
      const rise = logMagnitude - this.previousLogMagnitude[bin];
      this.previousLogMagnitude[bin] = logMagnitude;
      if (rise <= 0) continue;
      broadFlux += rise;
      if (bin >= this.kickFirstBin && bin <= this.kickLastBin) kickFlux += rise;
    }
    kickFlux /= this.kickLastBin - this.kickFirstBin + 1;
    broadFlux /= this.broadLastBin;
    // Each range is measured against its own running average, so loud and
    // quiet songs (and the two ranges) compare fairly.
    // Start-up: a plain average of the blocks so far, until there are enough
    // for the slow running average. (Starting the running average at 0 made
    // the first ~2 s of onsets 10-100x too big; they ruled the tempo search
    // until they left the 8 s history, so every song took ~10 s to lock.)
    this.blocksAveraged++;
    const averageShare = Math.max(this.FLUX_AVERAGE_SMOOTHING, 1.0 / this.blocksAveraged);
    this.kickFluxAverage += (kickFlux - this.kickFluxAverage) * averageShare;
    this.broadFluxAverage += (broadFlux - this.broadFluxAverage) * averageShare;
    const tiny = 1e-9;
    this.pushOnset(kickFlux / (this.kickFluxAverage + tiny) + (this.broadWeight * broadFlux) / (this.broadFluxAverage + tiny));
  }

  pushOnset(value: number): void {
    this.historyNewest = (this.historyNewest + 1) % this.onsetHistory.length;
    this.onsetHistory[this.historyNewest] = value;
    if (this.historyCount < this.onsetHistory.length) this.historyCount++;
  }

  // Onset value `age` blocks ago (0 = newest), with linear interpolation.
  onsetAgo(age: number): number {
    if (age < 0 || age > this.historyCount - 1) return 0;
    const whole = int(Math.floor(age));
    const part = age - whole;
    const a = this.onsetHistory[(this.historyNewest - whole + this.onsetHistory.length) % this.onsetHistory.length];
    if (part === 0 || whole + 1 > this.historyCount - 1) return a;
    const b = this.onsetHistory[(this.historyNewest - whole - 1 + this.onsetHistory.length) % this.onsetHistory.length];
    return a + (b - a) * part;
  }

  checkTempoAndPhase(nowSeconds: number): void {
    if (this.blockSeconds <= 0 || this.historyCount * this.blockSeconds < this.MINIMUM_HISTORY_SECONDS) return;
    if (this.smoothedLevel < this.SILENCE_LEVEL) {
      this.pendingPeriodWins = 0;
      this.scoreLock(0, 0, nowSeconds);
      return;
    }
    const measuredPeriod = this.strongestPeriodSeconds();
    this.lastMeasuredPeriod = measuredPeriod;
    if (measuredPeriod <= 0) {
      this.pendingPeriodWins = 0;
      this.scoreLock(0, 0, nowSeconds);
      return;
    }
    const changesBefore = this.tempoChangeCount;
    this.acceptTempo(measuredPeriod);
    const agrees = Math.abs(measuredPeriod / this.beatPeriodSeconds - 1) < this.SAME_TEMPO_FRACTION;
    if (this.tempoChangeCount !== changesBefore) this.unlock();
    this.alignPhase(nowSeconds);
    const steadiness = Math.max(0, 1 - this.lastPhaseErrorShare / this.phaseSteadyLimitShare);
    this.scoreLock(agrees ? 1 : 0, steadiness, nowSeconds);
  }

  scoreLock(agreement: number, steadiness: number, nowSeconds: number): void {
    this.tempoAgreement += (agreement - this.tempoAgreement) * this.confidenceSmoothing;
    this.phaseSteadiness += (steadiness - this.phaseSteadiness) * this.confidenceSmoothing;
    this.confidence = this.tempoAgreement * this.phaseSteadiness;
    if (this.confidence >= this.lockAbove) {
      this.goodChecksInARow++;
      this.badChecksInARow = 0;
    } else if (this.confidence < this.unlockBelow) {
      this.badChecksInARow++;
      this.goodChecksInARow = 0;
    } else {
      this.goodChecksInARow = 0;
      this.badChecksInARow = 0;
    }
    if (!this.locked && this.goodChecksInARow >= this.lockAfterChecks) {
      this.locked = true;
      this.lockedSinceSeconds = nowSeconds;
    } else if (this.locked && this.badChecksInARow >= this.unlockAfterChecks) {
      this.unlock();
    }
  }

  unlock(): void {
    this.locked = false;
    this.goodChecksInARow = 0;
    this.lockedSinceSeconds = -1;
  }

  // Autocorrelation of the onset history, averaged over recent checks so one
  // busy fill cannot swing the tempo. Each candidate period is scored as a
  // COMB: its repeat strength at 1x, 2x, 3x and 4x the period. The true beat
  // lines up with its own bars; a triplet or swing pattern (2/3 or 3/2 of
  // the beat) does not. A mild preference for preferredBpm breaks ties.
  readonly COMB_TEETH = 4;
  repeatAverageShare = 0.25;
  averagedRepeat!: Float64Array;

  strongestPeriodSeconds(): number {
    const count = this.historyCount;
    const blocksPerSecond = 1 / this.blockSeconds;
    const shortestLag = int(Math.ceil((blocksPerSecond * 60) / this.FASTEST_BPM)); // never above FASTEST_BPM
    const longestLag = int(Math.ceil((blocksPerSecond * 60) / this.SLOWEST_BPM));
    let widestLag = this.COMB_TEETH * (longestLag + 1) + this.COMB_TEETH;
    if (widestLag + 2 >= count) widestLag = count - 3;
    if (longestLag + 2 >= widestLag) return 0;

    let mean = 0;
    for (let age = 0; age < count; age++) mean += this.onsetAgo(age);
    mean /= count;
    const repeat: Float64Array = new Float64Array(widestLag + 1);
    let zeroLag = 0;
    for (let age = 0; age < count; age++) {
      const v = this.onsetAgo(age) - mean;
      zeroLag += v * v;
    }
    if (zeroLag <= 0) return 0;
    for (let lag = 1; lag <= widestLag; lag++) {
      let sum = 0;
      for (let age = 0; age + lag < count; age++) sum += (this.onsetAgo(age) - mean) * (this.onsetAgo(age + lag) - mean);
      repeat[lag] = ((sum / zeroLag) * count) / (count - lag);
    }
    if (this.averagedRepeat == null || this.averagedRepeat.length !== repeat.length) {
      this.averagedRepeat = repeat;
    } else {
      for (let lag = 1; lag <= widestLag; lag++)
        this.averagedRepeat[lag] += (repeat[lag] - this.averagedRepeat[lag]) * this.repeatAverageShare;
    }

    const score: Float64Array = new Float64Array(longestLag + 2);
    let bestLag = -1;
    for (let lag = Math.max(1, shortestLag - 1); lag <= longestLag + 1; lag++) {
      let comb = 0;
      for (let tooth = 1; tooth <= this.COMB_TEETH; tooth++) {
        // Tooth k may sit up to k-1 blocks off (period rounding adds up).
        let peak = -1e9;
        for (let wobble = 1 - tooth; wobble <= tooth - 1; wobble++) {
          const at = tooth * lag + wobble;
          if (at >= 1 && at <= widestLag && this.averagedRepeat[at] > peak) peak = this.averagedRepeat[at];
        }
        if (peak > -1e9) comb += peak;
      }
      const bpm = 60 / (lag * this.blockSeconds);
      const octavesAway = Math.log(bpm / this.preferredBpm) / Math.log(2);
      const preference = Math.exp((-0.5 * octavesAway * octavesAway) / (this.PREFERENCE_WIDTH_OCTAVES * this.PREFERENCE_WIDTH_OCTAVES));
      score[lag] = preference * comb;
      if (lag >= shortestLag && lag <= longestLag && (bestLag < 0 || score[lag] > score[bestLag])) bestLag = lag;
    }
    if (bestLag < 1 || score[bestLag] <= 0) return 0;
    // Parabola through the 1x repeat peak and its neighbours: sub-block precision.
    const left = this.averagedRepeat[bestLag - 1 < 1 ? 1 : bestLag - 1];
    const middle = this.averagedRepeat[bestLag];
    const right = this.averagedRepeat[bestLag + 1];
    const curve = left - 2 * middle + right;
    let shift = curve < 0 ? (0.5 * (left - right)) / curve : 0;
    if (shift > 0.5) shift = 0.5;
    if (shift < -0.5) shift = -0.5;
    return (bestLag + shift) * this.blockSeconds;
  }

  acceptTempo(measuredPeriod: number): void {
    if (this.beatPeriodSeconds <= 0) {
      this.beatPeriodSeconds = measuredPeriod;
      this.tempoChangeCount++;
      return;
    }
    if (Math.abs(measuredPeriod / this.beatPeriodSeconds - 1) < this.SAME_TEMPO_FRACTION) {
      this.beatPeriodSeconds +=
        (measuredPeriod - this.beatPeriodSeconds) * (this.locked ? this.LOCKED_REFINE_SHARE : this.TEMPO_REFINE_SHARE);
      this.pendingPeriodWins = 0;
      return;
    }
    if (this.pendingPeriodWins > 0 && Math.abs(measuredPeriod / this.pendingPeriodSeconds - 1) < this.SAME_TEMPO_FRACTION) {
      this.pendingPeriodWins++;
    } else {
      this.pendingPeriodSeconds = measuredPeriod;
      this.pendingPeriodWins = 1;
    }
    const ratio = this.pendingPeriodSeconds / this.beatPeriodSeconds;
    const octaveJump = Math.abs(ratio - 2) < 2 * this.OCTAVE_RATIO_TOLERANCE || Math.abs(ratio - 0.5) < 0.5 * this.OCTAVE_RATIO_TOLERANCE;
    const checksNeeded = octaveJump ? this.octaveSwitchChecks : this.locked ? this.tempoSwitchChecks : this.unlockedSwitchChecks;
    if (this.pendingPeriodWins >= checksNeeded) {
      this.beatPeriodSeconds = this.pendingPeriodSeconds;
      this.pendingPeriodWins = 0;
      this.tempoChangeCount++;
    }
  }

  // Slide a pulse train at the beat period over recent onsets; the best fit
  // says when the last beat happened, and so when the next one is due.
  alignPhase(nowSeconds: number): void {
    const periodBlocks = this.beatPeriodSeconds / this.blockSeconds;
    const beatsToCheck = int(Math.max(1, Math.floor(this.PHASE_HISTORY_SECONDS / this.beatPeriodSeconds)));
    let bestOffset = 0;
    let bestFit = -1;
    const offsetStep = 0.5;
    for (let offset = 0; offset < periodBlocks; offset += offsetStep) {
      let fit = 0;
      for (let beat = 0; beat < beatsToCheck; beat++) {
        const age = offset + beat * periodBlocks;
        if (age > this.historyCount - 1) break;
        fit += this.onsetAgo(age) * Math.exp(-beat / this.PHASE_RECENCY_BEATS);
      }
      if (fit > bestFit) {
        bestFit = fit;
        bestOffset = offset;
      }
    }
    this.lastPhaseErrorShare = 1;
    if (bestFit <= 0) return;
    const lead = this.blockSeconds * 0.5 + this.analysisLeadSeconds;
    const measuredBeat = this.newestBlockTime - bestOffset * this.blockSeconds - lead;
    let measuredNext = measuredBeat;
    while (measuredNext <= nowSeconds) measuredNext += this.beatPeriodSeconds;

    if (this.nextBeatTime <= 0) {
      this.nextBeatTime = measuredNext;
      return;
    }
    // A beat that fell due this very tick is left for update() to fire (this
    // check runs first; skipping it here dropped a beat now and then). Only
    // beats left stale by a quiet spell are moved on.
    const dueAllowance = this.beatPeriodSeconds * 0.5;
    while (this.nextBeatTime <= nowSeconds - dueAllowance) this.nextBeatTime += this.beatPeriodSeconds;
    let error = measuredNext - this.nextBeatTime;
    error -= this.beatPeriodSeconds * Math.round(error / this.beatPeriodSeconds); // nearest beat, +-half a period
    this.lastPhaseErrorShare = Math.abs(error) / this.beatPeriodSeconds;
    // An error near half a beat is ambiguous (early or late?); a big jump the
    // wrong way drops a beat, so each correction is capped.
    const correctionLimit = this.beatPeriodSeconds * this.maxCorrectionShare;
    error = Math.max(-correctionLimit, Math.min(correctionLimit, error));
    this.nextBeatTime += error * this.phaseCorrection;
    const nudge = error * this.periodCorrection;
    const nudgeLimit = this.beatPeriodSeconds * this.PERIOD_NUDGE_LIMIT;
    this.beatPeriodSeconds += Math.max(-nudgeLimit, Math.min(nudgeLimit, nudge));
    // Never two beats closer than half a period.
    if (this.lastBeatTime > 0 && this.nextBeatTime - this.lastBeatTime < this.beatPeriodSeconds * 0.5)
      this.nextBeatTime += this.beatPeriodSeconds;
  }

  startUpOnsetNow(nowSeconds: number): boolean {
    if (this.historyCount < 2 || nowSeconds !== this.newestBlockTime) return false;
    if (this.lastBeatTime > 0 && nowSeconds - this.lastBeatTime < this.FALLBACK_SECONDS_BETWEEN_ONSETS) return false;
    const window = Math.min(this.historyCount - 1, Math.round(this.FALLBACK_WINDOW_SECONDS / this.blockSeconds)) | 0;
    if (window < 4) return false;
    let mean = 0;
    let squares = 0;
    for (let age = 1; age <= window; age++) {
      const v = this.onsetAgo(age);
      mean += v;
      squares += v * v;
    }
    mean /= window;
    const deviation = Math.sqrt(Math.max(0, squares / window - mean * mean));
    return this.onsetAgo(0) > mean + this.FALLBACK_ONSET_DEVIATIONS * deviation;
  }
}
