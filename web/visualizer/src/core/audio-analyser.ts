import { app } from './app';
import { Audio } from './audio';
import { BeatClockDetect } from './beat-clock-detect';
import { InstrumentLane, InstrumentLanes } from './instrument-lanes';
import { PitchTracker } from './pitch-tracker';
import { lerp, sqrt } from '../processing/index';

/**
 * AudioAnalyser
 *
 * A centralized audio analysis service that runs once per frame.
 * Scenes should read from this instead of performing their own FFT calls.
 */
// Shortest gap between two rotation-direction flips: 20 s of logic ticks
// (ticks, not draws, so 144 fps doesn't flip 2.4x as often).
export const ROTATION_FLIP_COOLDOWN_TICKS = 1200;

export class AudioAnalyser {
  bass = 0; // Normalised 0..1 (low frequency energy)
  mid = 0; // Normalised 0..1
  high = 0; // Normalised 0..1
  master = 0; // Overall RMS level / amplitude
  accentPulse = 0;
  isBeat = false; // True on the frame a beat onset fires

  // ── Instruments (InstrumentLanes.pde) ─────────────────────────────────────
  // Each has .level (0..1), .hit (true on the tick a hit starts) and
  // .sinceHit (seconds). Approximate: frequency ranges, not true separation.
  lanes = new InstrumentLanes();
  kick: InstrumentLane = this.lanes.kick;
  bassLine: InstrumentLane = this.lanes.bassLine; // `bass` above is the older 0..1 band average
  vocals: InstrumentLane = this.lanes.vocals;
  snare: InstrumentLane = this.lanes.snare;
  hats: InstrumentLane = this.lanes.hats;
  instruments: InstrumentLane[] = this.lanes.all;

  // ── Pitch (PitchTracker.pde) ──────────────────────────────────────────────
  // pitch.hz / .midiNote / .confidence / .hasNote: the strongest note.
  // pitch.chroma[12]: how much of each note name (C first) is sounding.
  pitch = new PitchTracker(44100);

  // ── Beat position (BeatClock) ─────────────────────────────────────────────
  // beatPhase: 0 on the beat, rising to 1 just before the next. Lets a scene
  // swell INTO the beat, or ease out after it, instead of flash-and-decay.
  // Stays 0 until a tempo is found (hasTempo) or with MV_BEAT=classic.
  beatPhase = 0;
  bpm = 0;
  hasTempo = false;
  // Lock (BeatClock.pde): play along with the grid only while tempoLocked.
  // tempoConfidence 0..1 = how well recent onsets fit the grid; tempoChanges
  // +1 whenever a new tempo takes over (DJ transition): back off, re-listen;
  // secondsLocked = seconds since the lock last switched on (0 = unlocked).
  tempoConfidence = 0;
  tempoLocked = false;
  tempoChanges = 0;
  secondsLocked = 0;

  // Full spectrum of normalized averages for complex scenes
  spectrum!: Float32Array;

  // ── Global rotation direction ─────────────────────────────────────────────
  // +1 = clockwise, -1 = counter-clockwise.
  // Flips on a pre-scanned major drop (top-20 energy peaks in the song).
  // 20-second cooldown prevents rapid toggling.
  // Scenes multiply their rotation increment by analyzer.rotDir to respect this.
  rotDir = 1;
  smoothDropBass = 0; // slow-smoothed bass for drop sanity check
  lastRotFlipFrame = 0;

  constructor() {
    this.bass = 0;
    this.mid = 0;
    this.high = 0;
    this.master = 0;
    this.isBeat = false;
    this.spectrum = new Float32Array(48);
  }

  rmsOf(samples: Float32Array): number {
    if (samples == null || samples.length === 0) return 0;
    let sum = 0;
    for (const v of samples) sum += v * v;
    return sqrt(sum / samples.length);
  }

  update(audio: Audio): void {
    if (audio == null || audio.fft == null) return;

    // The main sketch should have called audio.forward() and
    // audio.beat.detect() before calling this.

    // When TempoLock is locked, the metronome grid is authoritative - onsets
    // are ignored to keep visual sync stable on tracks where Minim's onset
    // detector drifts (four-on-the-floor, dense kicks).
    if (app.tempoLock != null && app.tempoLock.isLocked()) {
      this.isBeat = app.tempoLock.gridBeatThisFrame();
    } else {
      this.isBeat = audio.beat.isOnset();
    }
    if (audio.beat instanceof BeatClockDetect) {
      const clock = audio.beat as BeatClockDetect;
      this.hasTempo = clock.hasTempo();
      this.bpm = clock.beatsPerMinute();
      this.beatPhase = clock.beatPhase();
      this.tempoConfidence = clock.tempoConfidence();
      this.tempoLocked = clock.isLocked();
      this.tempoChanges = clock.tempoChanges();
      this.secondsLocked = clock.secondsLocked();
    } else {
      this.hasTempo = false;
      this.bpm = 0;
      this.beatPhase = 0;
      this.tempoConfidence = 0;
      this.tempoLocked = false;
      this.secondsLocked = 0;
    }
    if (audio.liveQuiet()) this.isBeat = false;
    this.lanes.update(audio);
    // Avoid double accents from off-beat kicks once a reliable grid exists.
    const onGrid = this.tempoLocked || (app.tempoLock != null && app.tempoLock.isLocked());
    const accent = onGrid ? this.isBeat : this.kick.hit;
    this.accentPulse = !audio.liveQuiet() && accent ? 1 : this.accentPulse * 0.85;
    if (this.lanes.newSamples != null) {
      const sampleRate = audio.analysisSampleRate();
      if (sampleRate > 0 && sampleRate !== this.pitch.sampleRate) this.pitch = new PitchTracker(sampleRate);
      this.pitch.update(this.lanes.newSamples);
    }

    // Accumulate normalised averages from the Audio class.
    // Audio.normalisedAvg() already handles peak tracking for us.
    let bSum = 0;
    let mSum = 0;
    let hSum = 0;
    let bCount = 0;
    let mCount = 0;
    let hCount = 0;

    const totalBands = audio.fft.avgSize();

    // Divide the first 42 bands into 3 logical sectors
    for (let i = 0; i < totalBands; i++) {
      const val = audio.normalisedAvg(i);
      if (i < this.spectrum.length) this.spectrum[i] = val;

      if (i >= 0 && i <= 5) {
        bSum += val;
        bCount++;
      } else if (i >= 6 && i <= 15) {
        mSum += val;
        mCount++;
      } else if (i >= 16 && i <= 41) {
        hSum += val;
        hCount++;
      }
    }

    this.bass = bCount > 0 ? bSum / bCount : 0;
    this.mid = mCount > 0 ? mSum / mCount : 0;
    this.high = hCount > 0 ? hSum / hCount : 0;

    // Master amplitude
    const L = audio.left();
    const R = audio.right();
    const lv = L != null ? L.level() : 0;
    const rv = R != null ? R.level() : 0;
    this.master = (lv + rv) / 2.0;
    if (audio.isDeviceInput() && audio.analysisOverride == null) this.master *= audio.deviceInputGain;

    if (audio.liveQuiet()) this.master = 0;

    // ── Rotation direction flip ───────────────────────────────────────────
    // Same pattern as HourglassScene: pre-scanned major drop + bass sanity +
    // 20-second cooldown (1200 frames at 60 fps).
    this.smoothDropBass = lerp(this.smoothDropBass, this.bass, 0.04);
    if (app.dropPredictor != null && app.dropPredictor.isReady && audio.player != null) {
      const dropFactor = app.dropPredictor.majorImminentDropFactor(audio.player.position(), 4.0);
      const cooldownOk = app.config.logicalFrameCount - this.lastRotFlipFrame > ROTATION_FLIP_COOLDOWN_TICKS;
      const shouldFlip = dropFactor > 0.5 && this.smoothDropBass > 0.25 && cooldownOk;
      if (shouldFlip) {
        this.rotDir = -this.rotDir;
        this.lastRotFlipFrame = app.config.logicalFrameCount;
      }
    }
  }
}
