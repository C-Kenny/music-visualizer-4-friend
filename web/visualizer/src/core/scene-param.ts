import { constrain, lerp } from '../processing/index';

/**
 * SceneParam - one named, bounded, live-tweakable knob a scene exposes.
 *
 * The param IS the source of truth: a scene holds SceneParam fields and reads
 * `param.value` in drawScene(). Controller, keyboard, and the web UI all drive
 * the SAME object through one router (see applyParamNorm / paramNudge in the
 * main sketch), so adding a knob once makes it reachable from every input.
 *
 * A scene opts in by overriding IScene.getParams() (a default method, so
 * existing scenes need no changes). See ParamRouter.pde for the input plumbing.
 *
 * Conventions:
 *   id - stable lowercase key, used over the wire + for keyboard cycling
 *   label - short human text for HUD / web slider
 *   value - current, always within [min,max]
 *   norm - value expressed as 0..1 (what sliders and stick axes speak)
 */
export class SceneParam {
  id!: string;
  label!: string;
  min = 0;
  max = 0;
  value = 0;
  deflt = 0;
  // false: ParamAutoPilot leaves this knob alone (for knobs whose drift
  // would change the picture too much, e.g. the MilkDrop live effects).
  drifts = true;

  constructor(id: string, label: string, min: number, max: number, value: number) {
    this.id = id;
    this.label = label;
    this.min = min;
    this.max = max;
    this.deflt = value;
    this.value = constrain(value, min, max);
  }

  // Absolute set, clamped to range.
  set(v: number): void {
    this.value = constrain(v, this.min, this.max);
  }

  // Set from a 0..1 normalized position (sliders, stick axes).
  setNorm(t: number): void {
    this.value = lerp(this.min, this.max, constrain(t, 0, 1));
  }

  // Current value as 0..1 within [min,max] (for slider position / readout).
  norm(): number {
    return this.max === this.min ? 0 : (this.value - this.min) / (this.max - this.min);
  }

  // Relative nudge by a fraction of the full range (keyboard / d-pad steps).
  nudgeNorm(dt: number): void {
    this.setNorm(this.norm() + dt);
  }

  reset(): void {
    this.value = this.deflt;
  }
}
