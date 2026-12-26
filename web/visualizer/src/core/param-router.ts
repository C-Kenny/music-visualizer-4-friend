import { app } from './app';
import { Controller } from './controller';
import { SceneParam } from './scene-param';
import { abs, constrain } from '../processing/index';

/**
 * ParamRouter - the single spine connecting every input source (controller,
 * keyboard, web UI) to the active scene's SceneParam knobs.
 *
 * Scenes opt in by overriding IScene.getParams(). Everything here no-ops
 * gracefully for scenes that don't, so it's safe to call unconditionally.
 *
 *   activeParams() - knobs of the current scene (or empty)
 *   setParamNorm(id, t) - web slider / absolute 0..1 set
 *   routeParamsToSticks(c, p) - reusable default controller mapping
 *   handleParamKey(k) - keyboard select + nudge HELPER (a scene's
 *                                    own handleKey may call it; not global, so
 *                                    it never steals reserved global keys)
 */

export let selectedParamIndex = 0; // which knob keyboard nudging points at

export function activeParams(): SceneParam[] {
  if (app.scenes == null) return new Array<SceneParam>(0).fill(null);
  const p = app.scenes[app.config.STATE].getParams();
  return p == null ? new Array<SceneParam>(0).fill(null) : p;
}

// Set a knob by id from a normalized 0..1 position. Returns true if it existed.
export function setParamNorm(id: string, t: number): boolean {
  if (app.paramAutoPilot != null) app.paramAutoPilot.noteActivity(); // web slider = human driving
  for (const p of activeParams()) {
    if (p.id === id) {
      p.setNorm(t);
      return true;
    }
  }
  return false;
}

// Set a knob by id to an absolute value. Returns true if it existed.
export function setParamValue(id: string, v: number): boolean {
  if (app.paramAutoPilot != null) app.paramAutoPilot.noteActivity();
  for (const p of activeParams()) {
    if (p.id === id) {
      p.set(v);
      return true;
    }
  }
  return false;
}

/**
 * Reusable default controller mapping a scene can call from applyController():
 * left stick X/Y + right stick X/Y drive the first four knobs; triggers nudge
 * the 5th; A resets all. Gives a scene full generic control with one line.
 * Deadzoned so a centred stick doesn't drift the knobs.
 */

export function routeParamsToSticks(c: Controller, p: SceneParam[], resetOnA: boolean = true): void {
  if (p == null || p.length === 0) return;
  const lx = (c.lx - app.width * 0.5) / (app.width * 0.5);
  const ly = (c.ly - app.height * 0.5) / (app.height * 0.5);
  const rx = (c.rx - app.width * 0.5) / (app.width * 0.5);
  const ry = (c.ry - app.height * 0.5) / (app.height * 0.5);
  const dz = 0.12;
  if (p.length > 0 && abs(lx) > dz) p[0].nudgeNorm(lx * 0.02);
  if (p.length > 1 && abs(ly) > dz) p[1].nudgeNorm(-ly * 0.02);
  if (p.length > 2 && abs(rx) > dz) p[2].nudgeNorm(rx * 0.02);
  if (p.length > 3 && abs(ry) > dz) p[3].nudgeNorm(-ry * 0.02);
  if (p.length > 4) {
    if (c.lt > 0.15) p[4].nudgeNorm(-0.02 * c.lt);
    if (c.rt > 0.15) p[4].nudgeNorm(0.02 * c.rt);
  }
  if (resetOnA && c.aJustPressed) for (const q of p) q.reset();
}

/**
 * Keyboard knob helper for scenes that want it - call from the scene's own
 * handleKey(char). NOT wired globally (the obvious keys [ ] - = \ are already
 * taken by setlist / gain / line-break). Returns true if the key was consumed.
 *   < >  select previous / next knob      (any of , . too)
 *   - +  nudge selected knob down / up    (5% of range)
 */
export function handleParamKey(k: string): boolean {
  const ps = activeParams();
  if (ps.length === 0) return false;
  selectedParamIndex = constrain(selectedParamIndex, 0, ps.length - 1);
  switch (k) {
    case '<':
    case ',':
      selectedParamIndex = (selectedParamIndex + ps.length - 1) % ps.length;
      return true;
    case '>':
    case '.':
      selectedParamIndex = (selectedParamIndex + 1) % ps.length;
      return true;
    case '-':
      ps[selectedParamIndex].nudgeNorm(-0.05);
      return true;
    case '+':
      ps[selectedParamIndex].nudgeNorm(0.05);
      return true;
  }
  return false;
}
