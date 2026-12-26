import { lerp } from '../processing/index';

/**
 * TriggerEngine
 *
 * Smooths a float 0→1 when an input signal crosses a threshold, then eases
 * back to 0. Scenes poll getValue() each frame to drive large-scale effects.
 *
 * Two usage patterns:
 *   Level follower - call update(signal) every frame; value tracks when signal
 *                    exceeds threshold, decays when it drops below.
 *   One-shot pulse - call fire() directly (e.g. on a beat onset); value snaps
 *                    to 1 and decays at decayRate.
 *
 * Example:
 *   TriggerEngine zoom = new TriggerEngine(0.7, 0.06, 0.03);
 *   zoom.update(analyzer.bass);            // each frame
 *   tunnelSpeed += zoom.getValue() * 6;    // use result
 */
export class TriggerEngine {
  threshold = 0;
  riseRate = 0; // lerp rate toward 1 when input >= threshold  (0..1)
  decayRate = 0; // lerp rate toward 0 when input < threshold   (0..1)
  value = 0;

  constructor(threshold: number, riseRate: number, decayRate: number) {
    this.threshold = threshold;
    this.riseRate = riseRate;
    this.decayRate = decayRate;
  }

  // Call once per frame with the driving signal (expected range 0..1).
  update(input: number): void {
    const target = input >= this.threshold ? 1.0 : 0.0;
    const rate = target > this.value ? this.riseRate : this.decayRate;
    this.value = lerp(this.value, target, rate);
  }

  // Snap value to 1.0 immediately - will decay each subsequent frame.
  fire(): void {
    this.value = 1.0;
  }

  getValue(): number {
    return this.value;
  }
  reset(): void {
    this.value = 0;
  }
}
