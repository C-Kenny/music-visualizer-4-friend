// The first scene: the emblem with spinning fins, four diamonds and a waveform.
// Port of Music_Visualizer_CK/src/scenes/OriginalScene.pde. Everything is drawn
// on a 1080-unit square, the size the desktop scene was tuned at, and scaled to
// the screen, so a phone shows the same proportions as the stage.
import * as THREE from '../../vendor/three.module.min.js';
import { noise } from '../core/random.js';
import { Backgrounds } from '../render/backgrounds.js';
import { FullScreenPass } from '../render/full-screen-pass.js';
import { BLEND_MODES, ShapeBatch } from '../render/shape-batch.js';
import { SKETCH_STYLES, SketchLines } from '../render/sketch-lines.js';

const SIDE = 1080;
const CENTRE = SIDE / 2;
const FIELD_GREY = 200;
const WHITE = [255, 255, 255];
const NEAR_BLACK = [7, 7, 7];
const DIAMOND_RED = [255, 76, 52];
const FIN_PINK = [247, 9, 143, 100];
const PROGRESS_PINK = [252, 4, 243];
const RING_PURPLE = [204, 39, 242];
const RING_RADIUS = 110;

const CLOSEST_DIAMOND = SIDE * 0.1;
const FARTHEST_DIAMOND = SIDE * 0.3;
const DIAMOND_STEP = 1920 * 0.02; // the desktop steps by 2% of a 1920 window

const FIN_SCALE = 1.75;
const FIN_X = -20;
const FIN_CURVES = [
  [-36, -126, -36, -126, 32, -118, 68, -52],
  [-36, -126, -36, -126, -10, -88, -22, -52],
  [-22, -52, -22, -52, 20, -74, 68, -52],
];
const FIN_GROWTH_PER_FRAME = 0.02;
const REDDEST = 255;

const REST = { finOffset: -50, waveHeight: 50, diamondWidth: 0, diamondHeight: 0 };
const FIN_OFFSET_RANGE = [-140, 40];
const WAVE_HEIGHT_RANGE = [10, 300];
const DIAMOND_OFFSET_RANGE = [-120, 120];
const RETURN_TO_REST = 0.12; // share of the gap closed per tick after a finger lifts

const SECONDS_BETWEEN_DIRECTION_CHANGES = 10;
const PLASMA_SEEDS = 63;
const TUNNEL_WRAP = 10000;

export const BACKGROUNDS = ['clear', 'tunnel', 'plasma', 'polar'];

// Maps a stick from -1..1 onto a range.
const between = (stick, [low, high]) => low + ((stick + 1) / 2) * (high - low);

// Hue in degrees, saturation and brightness 0..1, to 0..255 RGB.
function hueToRgb(hue, saturation, brightness) {
  const channel = (offset) => {
    const k = (offset + hue / 60) % 6;
    return 255 * brightness * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)));
  };
  return [channel(5), channel(3), channel(1)];
}

const BASE_PICTURE = `
precision highp float;
precision highp sampler2D;
uniform sampler2D picture;
uniform float grey;
uniform bool usePicture;
in vec2 vUv;
out vec4 outColour;
void main() { outColour = vec4(usePicture ? texture(picture, vUv).rgb : vec3(grey / 255.0), 1.0); }`;

export class OriginalScene {
  title = 'Mandala';

  constructor() {
    this.options = {
      background: 'clear',
      trails: false, // keep the last picture instead of clearing (X)
      fins: true,
      rainbowFins: false,
      waveform: true,
      diamonds: true,
      innerDiamonds: false,
      handDrawn: true, // filled fins (H)
      sketchLines: false,
      sketchStyle: 0,
      animated: true,
      blendMode: 0,
      blendOnDrops: false,
      epilepsyMode: false, // EPILEPSY_MODE_ON: intense, never still
    };
    this.stick = { ...REST };
    this.diamondDistance = SIDE * 0.07;
    this.diamondsMoveOut = true;
    this.fins = 8;
    this.redness = 1;
    this.rednessRises = true;
    this.clockwise = false;
    this.mayFlipFins = true;
    this.mayFlowPlasma = false;
    this.plasmaForward = true;
    this.plasmaSeed = 0;
    this.plasmaFlow = 0;
    this.tunnelZoom = 400;
    this.tunnelPush = 0;
    this.nextDirectionCheck = SECONDS_BETWEEN_DIRECTION_CHANGES;
    this.songProgress = null;

    this.shapes = new ShapeBatch(SIDE, { fillVertices: 6000, strokeVertices: 40000 });
    this.backgrounds = new Backgrounds();
    this.base = new FullScreenPass(BASE_PICTURE, { picture: null, grey: FIELD_GREY, usePicture: false });
    this.scene = new THREE.Scene();
    this.scene.add(this.base.mesh, ...this.shapes.meshes);
  }

  get blendName() { return BLEND_MODES[this.options.blendMode]; }
  nextBlendMode() { this.options.blendMode = (this.options.blendMode + 1) % BLEND_MODES.length; }
  nextSketchStyle() { this.options.sketchStyle = (this.options.sketchStyle + 1) % SKETCH_STYLES.length; }
  flipFins() { this.clockwise = !this.clockwise; }

  stepBackground(direction) {
    const at = BACKGROUNDS.indexOf(this.options.background);
    this.options.background = BACKGROUNDS[(at + direction + BACKGROUNDS.length) % BACKGROUNDS.length];
  }

  toggleBackground(name) { this.options.background = this.options.background === name ? 'clear' : name; }

  nudgeDiamonds(outward) { this.diamondDistance += outward ? DIAMOND_STEP : -DIAMOND_STEP; }

  // ── Input, once per logic tick ────────────────────────────────────────────
  applyGamepad(pad) {
    this.pushSticks({ x: pad.lx, y: pad.ly }, { x: pad.rx, y: pad.ry });
    this.tunnelZoom += Math.trunc(-2 - pad.lt * 8);
    const { options } = this;
    if (pad.justPressed('a')) options.rainbowFins = !options.rainbowFins;
    if (pad.justPressed('b')) this.nextBlendMode();
    if (pad.justPressed('x') || pad.justPressed('leftStick')) options.trails = !options.trails;
    if (pad.justPressed('y')) this.flipFins();
    if (pad.justPressed('rightStick')) options.innerDiamonds = !options.innerDiamonds;
    if (pad.justPressed('dpadRight')) this.stepBackground(1);
    if (pad.justPressed('dpadLeft')) this.stepBackground(-1);
    if (pad.justPressed('dpadUp')) this.toggleBackground('tunnel');
    if (pad.justPressed('dpadDown')) options.background = 'clear';
  }

  applyTouch({ left, right }) {
    this.pushSticks(left, right);
    const settle = (name) => { this.stick[name] += (REST[name] - this.stick[name]) * RETURN_TO_REST; };
    if (!left) settle('finOffset');
    if (!right) ['waveHeight', 'diamondWidth', 'diamondHeight'].forEach(settle);
  }

  pushSticks(left, right) {
    if (left) this.stick.finOffset = between(left.y, FIN_OFFSET_RANGE);
    if (!right) return;
    this.stick.waveHeight = between(right.y, WAVE_HEIGHT_RANGE);
    this.stick.diamondWidth = between(right.x, DIAMOND_OFFSET_RANGE);
    this.stick.diamondHeight = between(right.y, DIAMOND_OFFSET_RANGE);
  }

  // ── Audio reactions, once per logic tick (splitFrequencyIntoLogBands) ─────
  tick(audio, sceneSeconds) {
    if (sceneSeconds > this.nextDirectionCheck) {
      this.nextDirectionCheck = sceneSeconds + SECONDS_BETWEEN_DIRECTION_CHANGES;
      this.mayFlipFins = true;
      this.mayFlowPlasma = true;
      this.plasmaForward = !this.plasmaForward;
    }
    if (audio.bass > 0.9) {
      this.rednessRises = true;
      if (this.options.blendOnDrops && 3 > 1 + Math.random() * 9) this.nextBlendMode();
    }
    if (audio.mid > 0.8) this.nudgeDiamonds(this.diamondsMoveOut);
    if (this.mayFlipFins && audio.high > 0.1) {
      this.flipFins();
      this.mayFlipFins = false;
    }
    if (audio.master > 0.05) {
      if (Math.random() > 0.6 && this.mayFlowPlasma) this.plasmaSeed = (this.plasmaSeed + (this.plasmaForward ? 1 : -1)) % PLASMA_SEEDS;
      if (Math.random() < 0.05) this.plasmaForward = !this.plasmaForward;
    }
    if (this.options.background === 'tunnel') {
      const bassHolds = audio.bass >= 0.7;
      this.tunnelPush += ((bassHolds ? 1 : 0) - this.tunnelPush) * (bassHolds ? 0.06 : 0.03);
      this.tunnelZoom += Math.trunc(this.tunnelPush * 6);
    }
    if (audio.isBeat) this.tunnelZoom = (this.tunnelZoom + 3) % TUNNEL_WRAP;

    if (this.diamondDistance >= FARTHEST_DIAMOND) this.diamondsMoveOut = false;
    else if (this.diamondDistance <= CLOSEST_DIAMOND) this.diamondsMoveOut = true;

    if (this.redness >= REDDEST) this.rednessRises = false;
    else if (this.redness <= 0) this.rednessRises = true;
    if (this.options.animated) this.redness += this.rednessRises ? 1 : -1;
  }

  // ── Drawing, once per screen refresh ──────────────────────────────────────
  draw(picture, audio, clock) {
    const { options, shapes } = this;
    if (options.animated) this.fins += clock.stepAt60(this.rednessRises ? FIN_GROWTH_PER_FRAME : -FIN_GROWTH_PER_FRAME);
    this.plasmaFlow += clock.stepAt60(0.5);
    this.placeBackground(picture, clock);

    shapes.begin();
    if (options.waveform) this.drawWaveform(audio.waveform, clock.animationFrames);
    if (options.diamonds) this.drawDiamonds(DIAMOND_RED);
    if (options.diamonds && options.innerDiamonds) this.drawInnerDiamonds();
    if (options.fins) this.drawFins(clock.animationFrames);
    if (options.sketchLines || options.epilepsyMode) this.drawSketch(clock.ticks);
    if (this.songProgress !== null) {
      const x = this.songProgress * SIDE;
      shapes.shape([x, SIDE, x, SIDE * 0.975], { stroke: PROGRESS_PINK, weight: 5 });
    }
    shapes.end(this.blendName);
    picture.drawScene(this.scene);
  }

  placeBackground(picture, clock) {
    const { background, trails } = this.options;
    let texture = null;
    if (background === 'tunnel') {
      texture = this.backgrounds.draw(picture.renderer, 'tunnel', { phase: (clock.ticks + this.tunnelZoom) * 2 });
    } else if (background === 'plasma') {
      texture = this.backgrounds.draw(picture.renderer, 'plasma', { flow: this.plasmaFlow, seed: this.plasmaSeed });
    } else if (background === 'polar') {
      texture = this.backgrounds.draw(picture.renderer, 'polar', { step256: clock.ticks & 255 });
    } else if (trails) {
      texture = picture.previousTexture;
    }
    this.base.set({ picture: texture, usePicture: texture !== null });
  }

  drawWaveform(samples, frames) {
    const phase = frames % 255;
    const points = [];
    for (let i = 0; i < samples.length; i++) {
      points.push((i / samples.length) * SIDE, CENTRE + samples[i] * this.stick.waveHeight);
    }
    this.shapes.shape(points, { stroke: [phase / 10, Math.max(0, phase - 75), phase], weight: 4 });
  }

  diamondPoints() {
    const { diamondWidth, diamondHeight } = this.stick;
    const inner = CENTRE + this.diamondDistance;
    return [
      inner, inner,
      SIDE * 0.92 + diamondWidth, SIDE * 0.71 + diamondHeight,
      SIDE, SIDE,
      SIDE * 0.74 - diamondWidth, SIDE * 0.92 - diamondHeight,
    ];
  }

  // One diamond in each corner, mirrored from the lower right one.
  inEachCorner(size, draw) {
    for (const [mirrorX, mirrorY] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      this.shapes.within(() => {
        this.shapes.scale(mirrorX * size, mirrorY * size);
        this.shapes.translate(mirrorX < 0 ? -SIDE : 0, mirrorY < 0 ? -SIDE : 0);
        draw();
      });
    }
  }

  drawDiamonds(fill, size = 1) {
    const points = this.diamondPoints();
    this.inEachCorner(size, () => this.shapes.shape(points, { fill, stroke: WHITE, weight: 5, closed: true }));
  }

  drawInnerDiamonds() {
    for (const [x, y] of [[0, 0], [0, CENTRE], [CENTRE, 0], [CENTRE, CENTRE]]) {
      this.shapes.within(() => {
        this.shapes.translate(x, y);
        this.drawDiamonds([0, 0, 0], 0.5);
      });
    }
  }

  drawFins(frames) {
    const { shapes, options, fins } = this;
    for (let i = 0; i < fins; i++) {
      let stroke = NEAR_BLACK;
      let fill = FIN_PINK;
      if (options.rainbowFins) {
        const hue = ((i / fins) * 360 + frames * 0.4) % 360;
        stroke = hueToRgb(hue, 220 / 255, 1);
        // The desktop passes the hue as a red value here, which gives pale fins. Kept: it is the look.
        fill = [Math.min(255, hue), 200, 200, 100];
      }
      const style = { fill: options.handDrawn ? fill : null, stroke, weight: 5 };
      const turn = (2 * Math.PI * i) / fins;
      const drift = noise(i * 0.3, frames * 0.01);
      shapes.within(() => {
        shapes.translate(CENTRE, CENTRE);
        shapes.scale(FIN_SCALE);
        shapes.rotate(((frames + drift) * Math.PI) / 180 / 2 + (this.clockwise ? -turn : turn));
        shapes.translate(FIN_X, this.stick.finOffset);
        for (const curve of FIN_CURVES) shapes.bezier(curve, style);
      });
    }
  }

  // The hand-drawn ring and outlines. Epilepsy mode does what it always did in
  // the Java version: it stops re-using the seed, so the lines never hold still.
  drawSketch(ticks) {
    const style = SKETCH_STYLES[this.options.sketchStyle];
    const lines = new SketchLines(this.shapes, style, this.options.epilepsyMode ? style.seed + ticks : style.seed);
    lines.circle(CENTRE, CENTRE, RING_RADIUS, RING_PURPLE);
    const points = this.diamondPoints();
    if (this.options.diamonds) this.inEachCorner(1, () => lines.polygon(points, WHITE));
  }

  codeLines() {
    return [
      '=== Original Scene (Mandala) ===',
      '// log-spaced FFT bands -> diamonds and fins',
      'bass > 0.9   fins grow',
      'mid  > 0.8   diamonds bounce',
      'high > 0.1   fins turn around (every 10 s at most)',
      'beat         tunnel jumps forward',
    ];
  }
}
