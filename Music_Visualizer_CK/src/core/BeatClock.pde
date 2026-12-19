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
class BeatClock {
  // Frequency ranges. The kick and bass carry the pulse in most music; the
  // broad range catches music without them (acoustic, a cappella).
  final double KICK_LOWEST_HZ = 30;
  final double KICK_HIGHEST_HZ = 180;
  final double BROAD_HIGHEST_HZ = 6000;
  // How much the broad-range onsets count next to the kick-range onsets.
  double broadWeight = 1.0;

  // Tempo search.
  final double HISTORY_SECONDS = 8;
  final double MINIMUM_HISTORY_SECONDS = 2.5;
  final double TEMPO_CHECK_SECONDS = 0.5;
  final double SLOWEST_BPM = 60;
  final double FASTEST_BPM = 200;
  double preferredBpm = 120;
  final double PREFERENCE_WIDTH_OCTAVES = 1.0;
  // A new tempo within this fraction of the current one is the same tempo,
  // just refined; anything else must win this many checks in a row.
  final double SAME_TEMPO_FRACTION = 0.06;
  int tempoSwitchChecks = 3;
  // Switching to exactly double or half the tempo is the most visible jump
  // (every other flash vanishes, or doubles), so it needs more checks.
  // Keep this guard even if the disagreement itself breaks the lock.
  int octaveSwitchChecks = 8;  // four seconds of consistent evidence
  // While unlocked nobody trusts the grid yet, so a new tempo may take over
  // on its own schedule after a DJ transition.
  int unlockedSwitchChecks = 3;
  final double OCTAVE_RATIO_TOLERANCE = 0.08;
  final double TEMPO_REFINE_SHARE = 0.3;
  final double LOCKED_REFINE_SHARE = 0.2;

  // Phase search: recent beats count more than older ones.
  final double PHASE_HISTORY_SECONDS = 4;
  final double PHASE_RECENCY_BEATS = 4;
  // Share of a measured phase error corrected at each check (1 = jump).
  double phaseCorrection = 0.8;
  // Largest phase error acted on per check, as a share of the period.
  double maxCorrectionShare = 0.2;
  // Share of the same error used to nudge the tempo (a phase-locked loop):
  // beats that keep landing late mean the period is a bit short.
  double periodCorrection = 0.0;
  final double PERIOD_NUDGE_LIMIT = 0.02;   // at most 2% per check
  // Onsets are measured when a block ENDS; the sound started earlier.
  // Extra lead time (seconds) on top of half a block.
  double analysisLeadSeconds = 0.025;

  // Start-up fallback: an onset this many deviations above the recent mean.
  final double FALLBACK_ONSET_DEVIATIONS = 1.5;
  final double FALLBACK_SECONDS_BETWEEN_ONSETS = 0.25;
  final double FALLBACK_WINDOW_SECONDS = 1.0;

  // Below this loudness (RMS, smoothed) the music has stopped: no beats.
  final double SILENCE_LEVEL = 0.002;
  final double LEVEL_SMOOTHING = 0.05;
  final double FLUX_AVERAGE_SMOOTHING = 0.01;
  final double LOG_COMPRESSION = 10;
  final int FINGERPRINT_SAMPLES = 32;
  // Two fingerprints closer than this (share of their size) are the same block.
  final double SAME_FINGERPRINT_SHARE = 1e-4;

  // State.
  float sampleRate;
  int blockSize = 0;
  double blockSeconds = 0;
  ddf.minim.analysis.FFT spectrum;
  double[] previousLogMagnitude;
  int kickFirstBin, kickLastBin, broadLastBin;
  double kickFluxAverage = 0, broadFluxAverage = 0;
  long blocksAveraged = 0;
  double smoothedLevel = 0;

  double[] onsetHistory;   // ring buffer, one value per audio block
  int historyNewest = -1;  // index of the newest value
  int historyCount = 0;
  double newestBlockTime = -1;
  double previousFingerprint = Double.NaN;

  double beatPeriodSeconds = 0;  // 0 = no tempo yet
  double pendingPeriodSeconds = 0;
  int pendingPeriodWins = 0;
  double nextBeatTime = -1;
  double lastBeatTime = -1;
  double nextTempoCheckTime = 0;
  boolean beatThisCall = false;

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
  double confidenceSmoothing = 0.35;    // share of each check's score taken in
  double lockAbove = 0.8;
  double unlockBelow = 0.5;
  int lockAfterChecks = 3;                     // 1.5 s of good checks
  int unlockAfterChecks = 2;                   // 1 s of bad checks
  double phaseSteadyLimitShare = 0.25;  // phase error (share of a beat) that scores 0
  double tempoAgreement = 0, phaseSteadiness = 0;
  double confidence = 0;
  boolean locked = false;
  int goodChecksInARow = 0, badChecksInARow = 0;
  int tempoChangeCount = 0;
  double lockedSinceSeconds = -1;
  double lastPhaseErrorShare = 1;   // newest raw phase error, share of a beat (before any cap)
  double lastMeasuredPeriod = 0;    // newest raw tempo measurement (seconds per beat)

  BeatClock(float sampleRate) {
    this.sampleRate = sampleRate;
  }

  boolean isBeat() { return beatThisCall; }
  boolean hasTempo() { return beatPeriodSeconds > 0; }
  double beatsPerMinute() { return beatPeriodSeconds > 0 ? 60 / beatPeriodSeconds : 0; }
  // 0..1: how well the recent onsets fit the current grid (0 without a tempo).
  double tempoConfidence() { return confidence; }
  // True while the grid is trustworthy enough to play along with.
  boolean isLocked() { return locked; }
  // +1 every time a different tempo takes over (the first one found too).
  int tempoChanges() { return tempoChangeCount; }
  // Seconds since the lock last switched on (0 while unlocked).
  double secondsLocked(double nowSeconds) { return locked ? Math.max(0, nowSeconds - lockedSinceSeconds) : 0; }

  // Call once per logic tick with the latest audio block and the time now
  // (seconds, any steady clock). The same block may arrive twice.
  void update(float[] block, double nowSeconds) {
    beatThisCall = false;
    if (block == null || block.length < FINGERPRINT_SAMPLES) return;
    if (block.length != blockSize) setUpFor(block.length);

    // Identical silent buffers bypass addBlock, so the smoothed level can
    // otherwise stay high forever and keep the last grid firing on pause.
    boolean silent = true;
    for (float sample : block) {
      if (sample != 0) { silent = false; break; }
    }
    if (silent) {
      if (newestBlockTime >= 0 && nowSeconds - newestBlockTime > 0.5) {
        newestBlockTime = -1;
        smoothedLevel = 0;
        nextBeatTime = -1;
        beatPeriodSeconds = pendingPeriodSeconds = 0;
        pendingPeriodWins = historyCount = 0;
        historyNewest = -1;
        previousFingerprint = Double.NaN;
        java.util.Arrays.fill(previousLogMagnitude, 0);
        kickFluxAverage = broadFluxAverage = 0;
        blocksAveraged = 0;
        tempoAgreement = phaseSteadiness = confidence = 0;
        badChecksInARow = 0;
        unlock();
      }
      return;
    }
    double fingerprint = fingerprintOf(block);
    if (!(Math.abs(fingerprint - previousFingerprint) <= SAME_FINGERPRINT_SHARE * Math.abs(fingerprint))) {
      previousFingerprint = fingerprint;
      addBlock(block, nowSeconds);
    }

    if (nowSeconds >= nextTempoCheckTime) {
      nextTempoCheckTime = nowSeconds + TEMPO_CHECK_SECONDS;
      checkTempoAndPhase(nowSeconds);
    }

    if (smoothedLevel < SILENCE_LEVEL) return;
    if (beatPeriodSeconds > 0) {
      if (nextBeatTime > 0 && nowSeconds >= nextBeatTime) {
        beatThisCall = true;
        lastBeatTime = nowSeconds;
        while (nextBeatTime <= nowSeconds) nextBeatTime += beatPeriodSeconds;
      }
    } else if (startUpOnsetNow(nowSeconds)) {
      beatThisCall = true;
      lastBeatTime = nowSeconds;
    }
  }

  void setUpFor(int size) {
    blockSize = size;
    blockSeconds = size / (double) sampleRate;
    spectrum = new ddf.minim.analysis.FFT(size, sampleRate);
    spectrum.window(ddf.minim.analysis.FFT.HANN);
    double binHz = sampleRate / (double) size;
    kickFirstBin = Math.max(1, (int) Math.round(KICK_LOWEST_HZ / binHz));
    kickLastBin = Math.max(kickFirstBin, (int) Math.round(KICK_HIGHEST_HZ / binHz));
    broadLastBin = Math.min(size / 2, (int) Math.round(BROAD_HIGHEST_HZ / binHz));
    previousLogMagnitude = new double[broadLastBin + 1];
    onsetHistory = new double[(int) Math.ceil(HISTORY_SECONDS / blockSeconds)];
    historyNewest = -1;
    historyCount = 0;
    newestBlockTime = -1;
  }

  // Says whether this tick's block is new or the one already counted. Live
  // input runs through an automatic gain that changes every tick, so the SAME
  // block can come back slightly louder or quieter. Dividing by the block's
  // own size makes the fingerprint ignore loudness. (Comparing raw samples
  // counted every tick as a new block: 60 a second instead of 43, and every
  // tempo read about 0.7x too slow on live input.)
  double fingerprintOf(float[] block) {
    double sum = 0, size = 0;
    int step = block.length / FINGERPRINT_SAMPLES;
    for (int i = 0; i < FINGERPRINT_SAMPLES; i++) {
      double sample = block[i * step];
      sum += sample * (i + 1);
      size += Math.abs(sample) * (i + 1);
    }
    return size > 0 ? sum / size : 0;
  }

  void addBlock(float[] block, double nowSeconds) {
    // Blocks missed while the sketch stalled count as silence, so the
    // history keeps one value per block and tempo maths stays in step.
    if (newestBlockTime > 0) {
      long missing = Math.round((nowSeconds - newestBlockTime) / blockSeconds) - 1;
      if (missing > onsetHistory.length) missing = onsetHistory.length;
      for (long i = 0; i < missing; i++) pushOnset(0);
    }
    newestBlockTime = nowSeconds;

    double energy = 0;
    for (int i = 0; i < block.length; i++) energy += block[i] * block[i];
    double level = Math.sqrt(energy / block.length);
    smoothedLevel += (level - smoothedLevel) * LEVEL_SMOOTHING;

    spectrum.forward(block);
    double kickFlux = 0, broadFlux = 0;
    for (int bin = 1; bin <= broadLastBin; bin++) {
      double logMagnitude = Math.log(1 + LOG_COMPRESSION * spectrum.getBand(bin));
      double rise = logMagnitude - previousLogMagnitude[bin];
      previousLogMagnitude[bin] = logMagnitude;
      if (rise <= 0) continue;
      broadFlux += rise;
      if (bin >= kickFirstBin && bin <= kickLastBin) kickFlux += rise;
    }
    kickFlux /= (kickLastBin - kickFirstBin + 1);
    broadFlux /= broadLastBin;
    // Each range is measured against its own running average, so loud and
    // quiet songs (and the two ranges) compare fairly.
    // Start-up: a plain average of the blocks so far, until there are enough
    // for the slow running average. (Starting the running average at 0 made
    // the first ~2 s of onsets 10-100x too big; they ruled the tempo search
    // until they left the 8 s history, so every song took ~10 s to lock.)
    blocksAveraged++;
    double averageShare = Math.max(FLUX_AVERAGE_SMOOTHING, 1.0 / blocksAveraged);
    kickFluxAverage += (kickFlux - kickFluxAverage) * averageShare;
    broadFluxAverage += (broadFlux - broadFluxAverage) * averageShare;
    double tiny = 1e-9;
    pushOnset(kickFlux / (kickFluxAverage + tiny) + broadWeight * broadFlux / (broadFluxAverage + tiny));
  }

  void pushOnset(double value) {
    historyNewest = (historyNewest + 1) % onsetHistory.length;
    onsetHistory[historyNewest] = value;
    if (historyCount < onsetHistory.length) historyCount++;
  }

  // Onset value `age` blocks ago (0 = newest), with linear interpolation.
  double onsetAgo(double age) {
    if (age < 0 || age > historyCount - 1) return 0;
    int whole = (int) Math.floor(age);
    double part = age - whole;
    double a = onsetHistory[(historyNewest - whole + onsetHistory.length) % onsetHistory.length];
    if (part == 0 || whole + 1 > historyCount - 1) return a;
    double b = onsetHistory[(historyNewest - whole - 1 + onsetHistory.length) % onsetHistory.length];
    return a + (b - a) * part;
  }

  void checkTempoAndPhase(double nowSeconds) {
    if (blockSeconds <= 0 || historyCount * blockSeconds < MINIMUM_HISTORY_SECONDS) return;
    if (smoothedLevel < SILENCE_LEVEL) { pendingPeriodWins = 0; scoreLock(0, 0, nowSeconds); return; }
    double measuredPeriod = strongestPeriodSeconds();
    lastMeasuredPeriod = measuredPeriod;
    if (measuredPeriod <= 0) { pendingPeriodWins = 0; scoreLock(0, 0, nowSeconds); return; }
    int changesBefore = tempoChangeCount;
    acceptTempo(measuredPeriod);
    boolean agrees = Math.abs(measuredPeriod / beatPeriodSeconds - 1) < SAME_TEMPO_FRACTION;
    if (tempoChangeCount != changesBefore) unlock();
    alignPhase(nowSeconds);
    double steadiness = Math.max(0, 1 - lastPhaseErrorShare / phaseSteadyLimitShare);
    scoreLock(agrees ? 1 : 0, steadiness, nowSeconds);
  }

  void scoreLock(double agreement, double steadiness, double nowSeconds) {
    tempoAgreement += (agreement - tempoAgreement) * confidenceSmoothing;
    phaseSteadiness += (steadiness - phaseSteadiness) * confidenceSmoothing;
    confidence = tempoAgreement * phaseSteadiness;
    if (confidence >= lockAbove) { goodChecksInARow++; badChecksInARow = 0; }
    else if (confidence < unlockBelow) { badChecksInARow++; goodChecksInARow = 0; }
    else { goodChecksInARow = 0; badChecksInARow = 0; }
    if (!locked && goodChecksInARow >= lockAfterChecks) {
      locked = true;
      lockedSinceSeconds = nowSeconds;
    } else if (locked && badChecksInARow >= unlockAfterChecks) {
      unlock();
    }
  }

  void unlock() {
    locked = false;
    goodChecksInARow = 0;
    lockedSinceSeconds = -1;
  }

  // Autocorrelation of the onset history, averaged over recent checks so one
  // busy fill cannot swing the tempo. Each candidate period is scored as a
  // COMB: its repeat strength at 1x, 2x, 3x and 4x the period. The true beat
  // lines up with its own bars; a triplet or swing pattern (2/3 or 3/2 of
  // the beat) does not. A mild preference for preferredBpm breaks ties.
  final int COMB_TEETH = 4;
  double repeatAverageShare = 0.25;
  double[] averagedRepeat;

  double strongestPeriodSeconds() {
    int count = historyCount;
    double blocksPerSecond = 1 / blockSeconds;
    int shortestLag = (int) Math.ceil(blocksPerSecond * 60 / FASTEST_BPM);   // never above FASTEST_BPM
    int longestLag = (int) Math.ceil(blocksPerSecond * 60 / SLOWEST_BPM);
    int widestLag = COMB_TEETH * (longestLag + 1) + COMB_TEETH;
    if (widestLag + 2 >= count) widestLag = count - 3;
    if (longestLag + 2 >= widestLag) return 0;

    double mean = 0;
    for (int age = 0; age < count; age++) mean += onsetAgo(age);
    mean /= count;
    double[] repeat = new double[widestLag + 1];
    double zeroLag = 0;
    for (int age = 0; age < count; age++) { double v = onsetAgo(age) - mean; zeroLag += v * v; }
    if (zeroLag <= 0) return 0;
    for (int lag = 1; lag <= widestLag; lag++) {
      double sum = 0;
      for (int age = 0; age + lag < count; age++) sum += (onsetAgo(age) - mean) * (onsetAgo(age + lag) - mean);
      repeat[lag] = sum / zeroLag * count / (count - lag);
    }
    if (averagedRepeat == null || averagedRepeat.length != repeat.length) {
      averagedRepeat = repeat;
    } else {
      for (int lag = 1; lag <= widestLag; lag++) averagedRepeat[lag] += (repeat[lag] - averagedRepeat[lag]) * repeatAverageShare;
    }

    double[] score = new double[longestLag + 2];
    int bestLag = -1;
    for (int lag = Math.max(1, shortestLag - 1); lag <= longestLag + 1; lag++) {
      double comb = 0;
      for (int tooth = 1; tooth <= COMB_TEETH; tooth++) {
        // Tooth k may sit up to k-1 blocks off (period rounding adds up).
        double peak = -1e9;
        for (int wobble = 1 - tooth; wobble <= tooth - 1; wobble++) {
          int at = tooth * lag + wobble;
          if (at >= 1 && at <= widestLag && averagedRepeat[at] > peak) peak = averagedRepeat[at];
        }
        if (peak > -1e9) comb += peak;
      }
      double bpm = 60 / (lag * blockSeconds);
      double octavesAway = Math.log(bpm / preferredBpm) / Math.log(2);
      double preference = Math.exp(-0.5 * octavesAway * octavesAway / (PREFERENCE_WIDTH_OCTAVES * PREFERENCE_WIDTH_OCTAVES));
      score[lag] = preference * comb;
      if (lag >= shortestLag && lag <= longestLag && (bestLag < 0 || score[lag] > score[bestLag])) bestLag = lag;
    }
    if (bestLag < 1 || score[bestLag] <= 0) return 0;
    // Parabola through the 1x repeat peak and its neighbours: sub-block precision.
    double left = averagedRepeat[bestLag - 1 < 1 ? 1 : bestLag - 1], middle = averagedRepeat[bestLag], right = averagedRepeat[bestLag + 1];
    double curve = left - 2 * middle + right;
    double shift = curve < 0 ? 0.5 * (left - right) / curve : 0;
    if (shift > 0.5) shift = 0.5;
    if (shift < -0.5) shift = -0.5;
    return (bestLag + shift) * blockSeconds;
  }

  void acceptTempo(double measuredPeriod) {
    if (beatPeriodSeconds <= 0) {
      beatPeriodSeconds = measuredPeriod;
      tempoChangeCount++;
      return;
    }
    if (Math.abs(measuredPeriod / beatPeriodSeconds - 1) < SAME_TEMPO_FRACTION) {
      beatPeriodSeconds += (measuredPeriod - beatPeriodSeconds) * (locked ? LOCKED_REFINE_SHARE : TEMPO_REFINE_SHARE);
      pendingPeriodWins = 0;
      return;
    }
    if (pendingPeriodWins > 0 && Math.abs(measuredPeriod / pendingPeriodSeconds - 1) < SAME_TEMPO_FRACTION) {
      pendingPeriodWins++;
    } else {
      pendingPeriodSeconds = measuredPeriod;
      pendingPeriodWins = 1;
    }
    double ratio = pendingPeriodSeconds / beatPeriodSeconds;
    boolean octaveJump = Math.abs(ratio - 2) < 2 * OCTAVE_RATIO_TOLERANCE || Math.abs(ratio - 0.5) < 0.5 * OCTAVE_RATIO_TOLERANCE;
    int checksNeeded = octaveJump ? octaveSwitchChecks : (locked ? tempoSwitchChecks : unlockedSwitchChecks);
    if (pendingPeriodWins >= checksNeeded) {
      beatPeriodSeconds = pendingPeriodSeconds;
      pendingPeriodWins = 0;
      tempoChangeCount++;
    }
  }

  // Slide a pulse train at the beat period over recent onsets; the best fit
  // says when the last beat happened, and so when the next one is due.
  void alignPhase(double nowSeconds) {
    double periodBlocks = beatPeriodSeconds / blockSeconds;
    int beatsToCheck = (int) Math.max(1, Math.floor(PHASE_HISTORY_SECONDS / beatPeriodSeconds));
    double bestOffset = 0, bestFit = -1;
    double offsetStep = 0.5;
    for (double offset = 0; offset < periodBlocks; offset += offsetStep) {
      double fit = 0;
      for (int beat = 0; beat < beatsToCheck; beat++) {
        double age = offset + beat * periodBlocks;
        if (age > historyCount - 1) break;
        fit += onsetAgo(age) * Math.exp(-beat / PHASE_RECENCY_BEATS);
      }
      if (fit > bestFit) { bestFit = fit; bestOffset = offset; }
    }
    lastPhaseErrorShare = 1;
    if (bestFit <= 0) return;
    double lead = blockSeconds * 0.5 + analysisLeadSeconds;
    double measuredBeat = newestBlockTime - bestOffset * blockSeconds - lead;
    double measuredNext = measuredBeat;
    while (measuredNext <= nowSeconds) measuredNext += beatPeriodSeconds;

    if (nextBeatTime <= 0) {
      nextBeatTime = measuredNext;
      return;
    }
    // A beat that fell due this very tick is left for update() to fire (this
    // check runs first; skipping it here dropped a beat now and then). Only
    // beats left stale by a quiet spell are moved on.
    double dueAllowance = beatPeriodSeconds * 0.5;
    while (nextBeatTime <= nowSeconds - dueAllowance) nextBeatTime += beatPeriodSeconds;
    double error = measuredNext - nextBeatTime;
    error -= beatPeriodSeconds * Math.round(error / beatPeriodSeconds);  // nearest beat, +-half a period
    lastPhaseErrorShare = Math.abs(error) / beatPeriodSeconds;
    // An error near half a beat is ambiguous (early or late?); a big jump the
    // wrong way drops a beat, so each correction is capped.
    double correctionLimit = beatPeriodSeconds * maxCorrectionShare;
    error = Math.max(-correctionLimit, Math.min(correctionLimit, error));
    nextBeatTime += error * phaseCorrection;
    double nudge = error * periodCorrection;
    double nudgeLimit = beatPeriodSeconds * PERIOD_NUDGE_LIMIT;
    beatPeriodSeconds += Math.max(-nudgeLimit, Math.min(nudgeLimit, nudge));
    // Never two beats closer than half a period.
    if (lastBeatTime > 0 && nextBeatTime - lastBeatTime < beatPeriodSeconds * 0.5) nextBeatTime += beatPeriodSeconds;
  }

  boolean startUpOnsetNow(double nowSeconds) {
    if (historyCount < 2 || nowSeconds != newestBlockTime) return false;
    if (lastBeatTime > 0 && nowSeconds - lastBeatTime < FALLBACK_SECONDS_BETWEEN_ONSETS) return false;
    int window = (int) Math.min(historyCount - 1, Math.round(FALLBACK_WINDOW_SECONDS / blockSeconds));
    if (window < 4) return false;
    double mean = 0, squares = 0;
    for (int age = 1; age <= window; age++) { double v = onsetAgo(age); mean += v; squares += v * v; }
    mean /= window;
    double deviation = Math.sqrt(Math.max(0, squares / window - mean * mean));
    return onsetAgo(0) > mean + FALLBACK_ONSET_DEVIATIONS * deviation;
  }
}
