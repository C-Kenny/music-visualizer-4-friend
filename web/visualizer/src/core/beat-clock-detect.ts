// The beat clock as scenes ask for it (audio.beat), with the time filled in.
// See beat-clock.ts for how the beat is found.
import { nanoTime } from '../processing/java';
import { BeatClock } from './beat-clock';
import { frameClock } from './frame-clock';

const NANOS_PER_SECOND = 1e9;

export class BeatClockDetect {
  readonly clock: BeatClock;
  private readonly startNanos = nanoTime();

  constructor(sampleRate: number) {
    this.clock = new BeatClock(sampleRate);
  }

  /** `skippedBlocks`: sound lost since the last call, when the caller knows (see BeatClock.update). */
  detect(block: Float32Array, skippedBlocks: number | null = null): void {
    this.clock.update(block, this.secondsSinceStart(), skippedBlocks);
  }
  /** A block that arrived together with a newer one, `blocksAgo` before it. */
  catchUp(block: Float32Array, blocksAgo: number, skippedBlocks: number | null): void {
    this.clock.addEarlierBlock(block, this.secondsSinceStart() - blocksAgo * this.clock.blockSeconds, skippedBlocks);
  }

  isOnset(): boolean {
    return this.clock.isBeat();
  }
  beatsPerMinute(): number {
    return this.clock.beatsPerMinute();
  }
  hasTempo(): boolean {
    return this.clock.hasTempo();
  }
  tempoConfidence(): number {
    return this.clock.tempoConfidence();
  }
  isLocked(): boolean {
    return this.clock.isLocked();
  }
  tempoChanges(): number {
    return this.clock.tempoChanges();
  }
  secondsLocked(): number {
    return this.clock.secondsLocked(this.secondsSinceStart());
  }

  /** Test mode uses pretend time, so beats land identically in every run. */
  secondsSinceStart(): number {
    return frameClock.isFixed() ? frameClock.pretendTickSeconds() : (nanoTime() - this.startNanos) / NANOS_PER_SECOND;
  }
  /** Time until the predicted next beat (0 when there is no tempo yet). */
  secondsUntilNextBeat(): number {
    if (!this.clock.hasTempo() || this.clock.nextBeatTime <= 0) return 0;
    return Math.max(0, this.clock.nextBeatTime - this.secondsSinceStart());
  }
  /** 0 on a beat, rising to 1 just before the next. */
  beatPhase(): number {
    if (!this.clock.hasTempo() || this.clock.nextBeatTime <= 0) return 0;
    return Math.max(0, Math.min(1, 1 - this.secondsUntilNextBeat() / this.clock.beatPeriodSeconds));
  }
}
