import { Audio, AudioBuffer } from './audio';
import { PI, TWO_PI, asin, constrain, cos, degrees, int, lerp, max, min, nf, round, sin, sqrt } from '../processing/index';

/**
 * SpatialAudio - detects "8D audio": tracks where in the stereo field the
 * sound currently sits and whether it is circling the listener's head.
 *
 * How it works, in plain words:
 *  1. Compare loudness of the left and right channels → "pan"
 *     (-1 hard left .. +1 hard right).
 *  2. Check which ear the sound ARRIVES at first. Sound from the left reaches
 *     the left channel a fraction of a millisecond before the right. This is
 *     the second pan clue, and it catches delay-based 8D mixes that the
 *     loudness check alone misses.
 *  3. Rhythm check: keep the last 25 seconds of pan in a ring buffer and ask
 *     "does this movement repeat itself?" by sliding the recent pan curve
 *     over its own past (autocorrelation). Real 8D audio sweeps in steady
 *     laps, so the curve matches itself one lap later (score near 1).
 *     Ordinary stereo wanders randomly and never matches (score near 0).
 *     The score, times how WIDE the pan actually sways, drives orbitStrength.
 *     Validated offline against real tracks: a true 8D mix scores ~0.8 for
 *     ~90% of its runtime; five ordinary tracks (live, slowed+reverb,
 *     city pop, OST, hardstyle) all stay at 0%.
 *  4. Full 360° angle - pan alone can't tell front from behind, but while
 *     orbiting, pan traces a sine wave and the DIRECTION pan is moving
 *     disambiguates: rising through center = crossing in front, falling
 *     through center = crossing behind.
 *
 * What scenes read (all smoothed, safe to read every frame):
 *   spatial.pan                -1 hard left .. +1 hard right
 *   spatial.azimuth            angle around the head in radians. 0 = front,
 *                              +HALF_PI = right, PI = behind, -HALF_PI = left.
 *                              Grows continuously lap after lap, so it can be
 *                              fed straight into rotate().
 *   spatial.angularVelocity    radians per logic frame the azimuth is moving
 *   spatial.orbitStrength      0..1 confidence the sound is truly circling.
 *                              Multiply your effect by this so normal stereo
 *                              tracks don't wobble. Needs the 25 s history to
 *                              fill before it can rise (intro is always calm).
 *   spatial.orbitPeriodSeconds seconds for one full lap (when orbiting)
 *   spatial.width              stereo width: 0 mono .. 1 fully decorrelated
 *
 * Updated once per 60 Hz logic tick from the main draw loop, right after
 * analyzer.update(). Gain-independent (works in FILE and DEVICE mode) because
 * every measure is a ratio between the two channels.
 */
export class SpatialAudio {
  // ── What scenes read ──────────────────────────────────────────────────────
  pan = 0;
  azimuth = 0;
  angularVelocity = 0;
  orbitStrength = 0;
  orbitPeriodSeconds = 0;
  width = 0;

  // ── Tuning ────────────────────────────────────────────────────────────────
  readonly LOGIC_FRAMES_PER_SECOND = 60.0; // update() runs on the fixed logic tick
  readonly QUIET_FLOOR = 0.0008; // both channels below this = silence
  readonly EAR_DELAY_MAX_SECONDS = 0.0009; // sound needs ~0.9 ms to cross a head
  readonly LOUDNESS_PAN_WEIGHT = 0.7; // trust loudness difference this much...
  readonly ARRIVAL_PAN_WEIGHT = 0.3; // ...and arrival-time difference this much
  readonly PAN_SMOOTHING = 0.12; // per-frame ease toward the raw reading
  readonly SAMPLE_STRIDE = 4; // analyse every 4th sample (plenty)
  readonly LAG_STRIDE = 2; // try every 2nd alignment offset

  // Rhythm check (orbit detection)
  readonly HISTORY_EVERY_N_FRAMES = 5; // store pan at 12 Hz...
  readonly HISTORY_SIZE = 300; // ...so 300 slots = 25 s of memory
  readonly RHYTHM_CHECK_EVERY_N_FRAMES = 15; // re-score 4× per second
  readonly LAP_MIN_SECONDS = 1.5; // faster than this = tremolo, not 8D
  readonly LAP_MAX_SECONDS = 15; // slower than this = just a long fade
  readonly RHYTHM_SCORE_FLOOR = 0.45; // self-match below this = not repeating
  readonly RHYTHM_SCORE_FULL = 0.7; // self-match above this = clearly laps
  readonly SWAY_FLOOR = 0.06; // pan must sway at least this much...
  readonly SWAY_FULL = 0.12; // ...and this much counts as full swing
  readonly ORBIT_FADE_IN = 0.02; // ~1 s ramp when an orbit is confirmed
  readonly ORBIT_FADE_OUT = 0.015; // slightly gentler release
  readonly AZIMUTH_EASE = 0.08; // how hard azimuth chases its target
  readonly PHASE_CORRECTION_GAIN = 0.02; // how hard the spinning phase is
  // nudged to stay matched to the
  // heard pan (bigger = twitchier)

  // ── Internal state ────────────────────────────────────────────────────────
  _previousPan = 0;
  _panVelocity = 0; // smoothed pan change per frame
  _panHistory: Float32Array = new Float32Array(this.HISTORY_SIZE); // ring buffer, 12 Hz
  _orderedPan: Float32Array = new Float32Array(this.HISTORY_SIZE); // scratch: oldest→newest
  _historyIndex = 0;
  _historyFilled = 0;
  _frameCounter = 0;
  _rhythmScore = 0; // 0..1 how well pan repeats itself
  _panSway = 0; // spread of pan over the history
  _orbitPhase = 0; // free-spinning phase of the lap

  update(audio: Audio): void {
    let haveSignal = false;
    if (audio != null) {
      const leftEar = audio.left();
      const rightEar = audio.right();
      if (leftEar != null && rightEar != null) {
        const sampleCount = min(leftEar.size(), rightEar.size());
        if (sampleCount >= 64) {
          haveSignal = this.measurePan(audio, leftEar, rightEar, sampleCount);
        }
      }
    }
    if (!haveSignal) {
      // Silence / no buffers: drift back to neutral, never snap.
      this._previousPan = this.pan;
      this.pan = lerp(this.pan, 0, 0.05);
      this._panVelocity *= 0.9;
      this.width = lerp(this.width, 0, 0.02);
    }

    // History + rhythm check run on EVERY tick (silence counts as pan 0 -
    // a long quiet break should erode the orbit, not freeze it).
    this._frameCounter++;
    if (this._frameCounter % this.HISTORY_EVERY_N_FRAMES === 0) {
      this._panHistory[this._historyIndex] = this.pan;
      this._historyIndex = (this._historyIndex + 1) % this.HISTORY_SIZE;
      this._historyFilled = min(this._historyFilled + 1, this.HISTORY_SIZE);
    }
    if (this._frameCounter % this.RHYTHM_CHECK_EVERY_N_FRAMES === 0 && this._historyFilled >= this.HISTORY_SIZE) {
      this.scoreRhythm();
    }

    // Confidence = "the pan repeats itself" × "the pan actually moves".
    const target =
      this.ramp(this._rhythmScore, this.RHYTHM_SCORE_FLOOR, this.RHYTHM_SCORE_FULL) *
      this.ramp(this._panSway, this.SWAY_FLOOR, this.SWAY_FULL);
    this.orbitStrength = lerp(this.orbitStrength, target, target > this.orbitStrength ? this.ORBIT_FADE_IN : this.ORBIT_FADE_OUT);

    // ── Angle around the head ────────────────────────────────────────────
    // While orbiting, the angle comes from a phase-locked spin: a phase that
    // turns at the song's lap rate on its own momentum, gently nudged so its
    // sine stays matched to the heard pan. The momentum is what keeps the
    // comet from wiggling - deriving the angle directly from pan + its
    // per-frame speed flaps between front and behind whenever the pan
    // pauses at the sides (measured: 13% of frames reversed direction;
    // phase-locked: 0.2%).
    let targetAngle: number;
    if (this.orbitStrength > 0.4 && this.orbitPeriodSeconds > 0) {
      this._orbitPhase += TWO_PI / (this.orbitPeriodSeconds * this.LOGIC_FRAMES_PER_SECOND);
      // Where SHOULD the pan be if our phase is right? sin(phase). Compare
      // with what we actually hear (scaled to ±1 by the recent sway) and
      // nudge the phase to close the gap.
      const swayPeak = max(this._panSway * 1.414, 0.05); // RMS → sine peak
      const heardPan = constrain(this.pan / swayPeak, -1, 1);
      const phaseNudge = (heardPan - sin(this._orbitPhase)) * cos(this._orbitPhase) * this.PHASE_CORRECTION_GAIN;
      this._orbitPhase += phaseNudge;
      targetAngle = this.wrapAngle(this._orbitPhase);
    } else {
      // No orbit - just place the sound in the front half, left to right.
      targetAngle = asin(constrain(this.pan, -1, 1));
      this._orbitPhase = this.azimuth; // stay synced for a clean handover when an orbit starts
    }
    // Always turn the SHORT way toward the target so laps accumulate smoothly
    // instead of snapping back through zero.
    const turn = this.wrapAngle(targetAngle - this.wrapAngle(this.azimuth));
    const step = turn * this.AZIMUTH_EASE;
    this.azimuth += step;
    this.angularVelocity = lerp(this.angularVelocity, step, 0.1);
  }

  // Reads one logic tick of audio and refreshes pan / width.
  // Returns false when the buffers are too quiet to trust.
  measurePan(audio: Audio, leftEar: AudioBuffer, rightEar: AudioBuffer, sampleCount: number): boolean {
    // 1. Loudness per ear
    let leftEnergy = 0;
    let rightEnergy = 0;
    let counted = 0;
    for (let i = 0; i < sampleCount; i += this.SAMPLE_STRIDE) {
      const l = leftEar.get(i);
      const r = rightEar.get(i);
      leftEnergy += l * l;
      rightEnergy += r * r;
      counted++;
    }
    const leftLoudness = sqrt(leftEnergy / counted);
    const rightLoudness = sqrt(rightEnergy / counted);
    if (leftLoudness + rightLoudness < this.QUIET_FLOOR) return false;

    const loudnessPan = (rightLoudness - leftLoudness) / (rightLoudness + leftLoudness);

    // 2. Arrival-time pan: slide the two channels past each other a few
    // samples at a time and find the offset where they line up best. If the
    // right channel is a delayed copy of the left, the sound hit the left
    // ear first.
    const sampleRate = audio.sampleRate();
    const maxLag = max(4, int(sampleRate * this.EAR_DELAY_MAX_SECONDS));
    let bestMatch = -2;
    let bestLag = 0;
    for (let lag = -maxLag; lag <= maxLag; lag += this.LAG_STRIDE) {
      let sum = 0;
      const startIndex = max(0, -lag);
      const endIndex = min(sampleCount, sampleCount - lag);
      let pairs = 0;
      for (let i = startIndex; i < endIndex; i += this.SAMPLE_STRIDE) {
        sum += leftEar.get(i) * rightEar.get(i + lag);
        pairs++;
      }
      const match = pairs > 0 ? sum / pairs : 0;
      if (match > bestMatch) {
        bestMatch = match;
        bestLag = lag;
      }
    }
    // Positive best lag = right channel lags behind = sound is on the left.
    const arrivalPan = constrain(-bestLag / maxLag, -1, 1);

    // How alike the channels are at their best alignment. Identical channels
    // (mono) score 1 → width 0. Unrelated channels score ~0 → width 1.
    const similarity = bestMatch / max(leftLoudness * rightLoudness, 0.000001);
    this.width = lerp(this.width, constrain(1 - similarity, 0, 1), 0.1);

    // 3. Combine the two pan clues and smooth
    const rawPan = constrain(loudnessPan * this.LOUDNESS_PAN_WEIGHT + arrivalPan * this.ARRIVAL_PAN_WEIGHT, -1, 1);
    this._previousPan = this.pan;
    this.pan = lerp(this.pan, rawPan, this.PAN_SMOOTHING);
    this._panVelocity = lerp(this._panVelocity, this.pan - this._previousPan, 0.1);
    return true;
  }

  // Does the recent pan movement repeat itself? Compare the 25 s pan curve
  // against itself shifted by every plausible lap time; the best match
  // becomes _rhythmScore and its shift becomes the lap estimate.
  scoreRhythm(): void {
    // Unroll the ring buffer oldest→newest and remove the average so a
    // sound parked off-center doesn't look like movement.
    let mean = 0;
    for (let i = 0; i < this.HISTORY_SIZE; i++) {
      this._orderedPan[i] = this._panHistory[(this._historyIndex + i) % this.HISTORY_SIZE];
      mean += this._orderedPan[i];
    }
    mean /= this.HISTORY_SIZE;
    let energy = 0;
    for (let i = 0; i < this.HISTORY_SIZE; i++) {
      this._orderedPan[i] -= mean;
      energy += this._orderedPan[i] * this._orderedPan[i];
    }
    this._panSway = sqrt(energy / this.HISTORY_SIZE);
    if (this._panSway < this.SWAY_FLOOR * 0.5) {
      this._rhythmScore = 0;
      return;
    }

    const historyRate = this.LOGIC_FRAMES_PER_SECOND / this.HISTORY_EVERY_N_FRAMES; // 12 Hz
    const lagMin = int(this.LAP_MIN_SECONDS * historyRate);
    const lagMax = int(this.LAP_MAX_SECONDS * historyRate);
    let bestScore = 0;
    let bestLag = 0;
    for (let lag = lagMin; lag < lagMax; lag += 2) {
      let dot = 0;
      let energyA = 0;
      let energyB = 0;
      const overlap = this.HISTORY_SIZE - lag;
      for (let i = 0; i < overlap; i++) {
        const a = this._orderedPan[i];
        const b = this._orderedPan[i + lag];
        dot += a * b;
        energyA += a * a;
        energyB += b * b;
      }
      const score = dot / max(sqrt(energyA * energyB), 0.000001);
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }
    this._rhythmScore = bestScore;
    if (bestLag > 0 && bestScore > this.RHYTHM_SCORE_FLOOR) {
      const lapSeconds = bestLag / historyRate;
      this.orbitPeriodSeconds = this.orbitPeriodSeconds <= 0 ? lapSeconds : lerp(this.orbitPeriodSeconds, lapSeconds, 0.2);
    }
  }

  // 0 below lo, 1 above hi, straight line in between.
  ramp(x: number, lo: number, hi: number): number {
    return constrain((x - lo) / (hi - lo), 0, 1);
  }

  // Fold any angle into -PI..PI.
  wrapAngle(a: number): number {
    while (a > PI) a -= TWO_PI;
    while (a < -PI) a += TWO_PI;
    return a;
  }

  // One-line readout for scene HUDs.
  debugLine(): string {
    if (this.orbitStrength < 0.05) {
      return '8D: flat  pan ' + nf(this.pan, 1, 2);
    }
    return (
      '8D: orbit ' +
      round(this.orbitStrength * 100) +
      '%  lap ' +
      nf(this.orbitPeriodSeconds, 1, 1) +
      's  angle ' +
      round(degrees(this.wrapAngle(this.azimuth))) +
      '°'
    );
  }
}
