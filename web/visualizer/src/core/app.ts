// What every scene can reach: the sound, the settings, the gamepad, the picture
// size and Processing's sketch functions. On the desktop these are global names;
// here they hang off one object. src/main.ts fills it in and runs the frames.
import type { AudioAnalyser } from './audio-analyser';
import type { Audio } from './audio';
import type { Config } from './config';
import type { Controller } from './controller';
import type { DropPredictor } from './drop-predictor';
import type { IScene } from './i-scene';
import type { ParamAutoPilot } from './param-auto-pilot';
import { SceneSwitcher } from './scene-switcher';
import type { SpatialAudio } from './spatial-audio';
import type { TempoLock } from './tempo-lock';
import {
  ADD,
  BASELINE,
  BLEND,
  CENTER,
  CORNER,
  DIFFERENCE,
  EXCLUSION,
  LEFT,
  MULTIPLY,
  PFont,
  PGraphics,
  PImage,
  PShape,
  REPLACE,
  SCREEN,
  SUBTRACT,
  SketchRandom,
} from '../processing/index';

const DESIGN_HEIGHT = 1080;
const HUD_FONT_SIZE = 15;
const HUD_LINE_HEIGHT = 18;
const HUD_PADDING = 14;
const HUD_MARGIN = 12;
const HUD_CORNER = 8;
/** Every panel is equally wide, so they never jump in size as values change. */
const HUD_TEXT_WIDTH = 460;
const HUD_FEWEST_ROWS = 6;

const BLEND_MODES: [name: string, mode: number][] = [
  ['BLEND', BLEND],
  ['ADD', ADD],
  ['SUBTRACT', SUBTRACT],
  ['EXCLUSION', EXCLUSION],
  ['DIFFERENCE', DIFFERENCE],
  ['MULTIPLY', MULTIPLY],
  ['SCREEN', SCREEN],
  ['REPLACE', REPLACE],
];

class App {
  width = 1280;
  height = 720;
  /** The main canvas: scenes use it for its colour helpers. */
  g = new PGraphics(this.width, this.height);
  sceneBuffer: PGraphics = null;
  monoFont = new PFont('Monospaced', 15);

  config: Config = null;
  audio: Audio = null;
  analyzer: AudioAnalyser = null;
  spatial: SpatialAudio = null;
  controller: Controller = null;
  tempoLock: TempoLock = null;
  dropPredictor: DropPredictor = null;
  paramAutoPilot: ParamAutoPilot = null;
  /** By number, as saved settings and hotkeys know them. Filled as scenes are first shown. */
  scenes: IScene[] = [];

  /** Milliseconds of real time not yet turned into 60 Hz logic ticks. */
  accumulator = 0;
  mouseX = 0;
  mouseY = 0;
  pmouseX = 0;
  pmouseY = 0;
  key = '';
  keyPressed = false;
  /** Song title from the desktop shell or the system's media player. */
  playingTitle: string | null = null;
  /** Panels and readouts on the picture. */
  showsHud = true;
  /** Set while a scene is shown inside another one, so it draws no readouts. */
  isProjecting = false;
  /** A mouse click that arrives as the space bar, for scenes that treat the two differently. */
  clickForwardedAsSpace = false;
  /** Bright flashes are being softened; scenes leave out their own flashing. */
  flashGuardOn = true;
  readonly sceneSwitcher = new SceneSwitcher();
  /** Shows another scene, on the next beat. */
  switchScene(id: number): void {
    this.sceneSwitcher.goOnBeat(id);
  }

  /** How the main canvas mixes colours, chosen with B in the original scene. */
  readonly modeNames = BLEND_MODES.map(([name]) => name);
  changeBlendMode(): void {
    this.config.CURRENT_BLEND_MODE_INDEX = (this.config.CURRENT_BLEND_MODE_INDEX + 1) % BLEND_MODES.length;
    this.g.blendMode(BLEND_MODES[this.config.CURRENT_BLEND_MODE_INDEX][1]);
  }
  changeFinRotation(): void {
    this.config.finRotationClockWise = !this.config.finRotationClockWise;
    this.config.canChangeFinDirection = false;
  }

  private readonly numbers = new SketchRandom();
  random(low: number, high?: number): number {
    return this.numbers.random(low, high);
  }
  randomGaussian(): number {
    return this.numbers.randomGaussian();
  }
  randomSeed(seed: number): void {
    this.numbers.randomSeed(seed);
  }
  noise(x: number, y?: number, z?: number): number {
    return this.numbers.noise(x, y, z);
  }
  noiseSeed(seed: number): void {
    this.numbers.noiseSeed(seed);
  }
  noiseDetail(octaves: number, falloff?: number): void {
    this.numbers.noiseDetail(octaves, falloff);
  }

  createGraphics(width: number, height: number, kind?: string): PGraphics {
    return new PGraphics(width, height, kind);
  }
  createImage(width: number, height: number, format: number): PImage {
    return new PImage(width, height, format);
  }
  createShape(kind?: number, ...given: number[]): PShape {
    return this.g.createShape(kind, ...given);
  }
  loadShape(path: string): PShape {
    return this.g.loadShape(path);
  }
  createFont(name: string, size: number): PFont {
    return new PFont(name, size);
  }
  bezierPoint(a: number, b: number, c: number, d: number, t: number): number {
    return this.g.bezierPoint(a, b, c, d, t);
  }

  /** 1 on a 1080-line picture and below, more on larger ones: for text and line sizes. */
  uiScale(): number {
    return Math.max(1, Math.min(this.width, this.height) / DESIGN_HEIGHT);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.g = new PGraphics(width, height);
  }

  /** The green panel in the top left corner. */
  sceneHUD(pg: PGraphics, title: string, lines: string[]): void {
    if (this.isProjecting || !this.showsHud) return;
    const scale = this.uiScale();
    pg.pushStyle();
    pg.textFont(this.monoFont);
    pg.textSize(HUD_FONT_SIZE * scale);
    pg.textAlign(LEFT, BASELINE);
    const textWidth = HUD_TEXT_WIDTH * scale;
    const rows = [`=== ${title.toUpperCase()} ===`, ...lines].flatMap((line) => wrap(pg, line, textWidth));
    const padding = HUD_PADDING * scale;
    const rowHeight = HUD_LINE_HEIGHT * scale;
    const left = HUD_MARGIN * scale;
    const top = HUD_MARGIN * scale;
    pg.rectMode(CORNER);
    pg.fill(0, 200);
    pg.stroke(0, 255, 0);
    pg.strokeWeight(2);
    pg.rect(left, top, textWidth + padding * 2, padding * 2 + Math.max(rows.length, HUD_FEWEST_ROWS) * rowHeight, HUD_CORNER);
    pg.fill(0, 255, 0);
    pg.noStroke();
    rows.forEach((row, i) => pg.text(row, left + padding, top + padding + rowHeight * (0.8 + i)));
    pg.popStyle();
  }

  drawSongNameOnScreen(pg: PGraphics, name: string, x: number, y: number): void {
    if (this.isProjecting || !this.showsHud) return;
    const scale = this.uiScale();
    pg.pushStyle();
    pg.textSize(24 * scale);
    pg.textAlign(CENTER);
    pg.fill(0);
    pg.text(name, x + 2, y + 2);
    pg.fill(255);
    pg.text(name, x, y);
    const below = this.config.SONG_TO_VISUALIZE;
    pg.textSize(11 * scale);
    pg.fill(0);
    pg.text(below, x + 1, y + 18 * scale + 1);
    pg.fill(180, 180, 180, 180);
    pg.text(below, x, y + 18 * scale);
    // No popStyle(): the desktop never had one, and scenes are drawn with what this leaves behind.
  }
}

/** Splits a line that is too wide, at spaces where it can. */
function wrap(pg: PGraphics, line: string, width: number): string[] {
  if (pg.textWidth(line) <= width) return [line];
  const rows: string[] = [];
  let row = '';
  for (const word of line.split(' ')) {
    const longer = row ? `${row} ${word}` : word;
    if (pg.textWidth(longer) <= width) row = longer;
    else {
      if (row) rows.push(row);
      row = word;
      while (pg.textWidth(row) > width && row.length > 1) {
        let fits = 1;
        while (pg.textWidth(row.slice(0, fits + 1)) <= width) fits++;
        rows.push(row.slice(0, fits));
        row = row.slice(fits);
      }
    }
  }
  if (row) rows.push(row);
  return rows;
}

export const app = new App();
