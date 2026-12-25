// From scene to screen: the scene is drawn into a square buffer, the flash guard
// decides how much of the previously shown picture to mix back in, and the
// result goes to the middle of the screen. Port of the end of drawFrame() and of
// the drawing half of StrobeSafety.pde.
import * as THREE from '../../vendor/three.module.min.js';
import { FlashLimiter, HOLD_LEVELS } from '../core/flash-limiter.js';
import { FullScreenPass } from './full-screen-pass.js';

const PROBE_WIDTH = 64;
const PROBE_HEIGHT = 36;
const SMOOTH_EDGE_SAMPLES = 4;

const HEADER = `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 outColour;
`;
// Averages 16 spots per probe pixel, so thin lines count too (the desktop reads one).
const PROBE = `${HEADER}
uniform sampler2D picture;
void main() {
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 spot = (vec2(x, y) - 1.5) / 4.0 / vec2(${PROBE_WIDTH}.0, ${PROBE_HEIGHT}.0);
    sum += texture(picture, vUv + spot).rgb;
  }
  outColour = vec4(sum / 16.0, 1.0);
}`;
const HOLD = `${HEADER}
uniform sampler2D picture;
uniform sampler2D shown;
uniform float hold;
void main() { outColour = vec4(mix(texture(picture, vUv).rgb, texture(shown, vUv).rgb, hold), 1.0); }`;
// calm: the desktop's headache-free wash, a dark veil and a warm tint.
const TO_SCREEN = `${HEADER}
uniform sampler2D picture;
uniform float calm;
void main() {
  vec3 colour = texture(picture, vUv).rgb;
  vec3 washed = mix(mix(colour, vec3(20.0, 14.0, 30.0) / 255.0, 110.0 / 255.0), vec3(255.0, 200.0, 160.0) / 255.0, 18.0 / 255.0);
  outColour = vec4(mix(colour, washed, calm), 1.0);
}`;

export class Picture {
  constructor(canvas) {
    // Colours pass through untouched, as in Processing.
    THREE.ColorManagement.enabled = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.sortObjects = false; // drawn in the order added
    this.camera = new THREE.Camera();
    this.probeTarget = new THREE.WebGLRenderTarget(PROBE_WIDTH, PROBE_HEIGHT, { depthBuffer: false });
    this.probePixels = new Uint8Array(PROBE_WIDTH * PROBE_HEIGHT * 4);
    this.limiter = new FlashLimiter(PROBE_WIDTH, PROBE_HEIGHT);
    this.probePass = new FullScreenPass(PROBE, { picture: null });
    this.holdPass = new FullScreenPass(HOLD, { picture: null, shown: null, hold: 0 });
    this.screenPass = new FullScreenPass(TO_SCREEN, { picture: null, calm: 0 });
    this.flashGuard = true;
    this.calm = false;
    this.lastHold = 0; // 0..1, for the readout
    this.resize(1, 1, 1, 1);
    canvas.addEventListener('webglcontextrestored', () => this.limiter.reset());
  }

  // side: edge of the square scene buffer in pixels; pixelRatio: screen pixels per CSS pixel.
  resize(cssWidth, cssHeight, pixelRatio, side) {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(cssWidth, cssHeight, false);
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    if (this.side === side) return;
    this.side = side;
    for (const target of [this.current, this.previous, this.shown, this.nextShown]) target?.dispose();
    const smooth = { depthBuffer: false, samples: SMOOTH_EDGE_SAMPLES };
    // Two scene buffers, so the trails mode can draw on top of the last picture.
    this.current = new THREE.WebGLRenderTarget(side, side, smooth);
    this.previous = new THREE.WebGLRenderTarget(side, side, smooth);
    this.shown = new THREE.WebGLRenderTarget(side, side, { depthBuffer: false });
    this.nextShown = new THREE.WebGLRenderTarget(side, side, { depthBuffer: false });
    this.hasPrevious = false;
    this.limiter.reset();
  }

  setFlashGuard(on) {
    this.flashGuard = on;
    this.limiter.reset();
  }

  // What the trails mode draws on; null right after a change of size.
  get previousTexture() { return this.hasPrevious ? this.previous.texture : null; }

  drawScene(scene) {
    this.renderer.setRenderTarget(this.current);
    this.renderer.clear();
    this.renderer.render(scene, this.camera);
  }

  // Guards the frame, shows it, and keeps it as the previous one.
  present(nowSeconds) {
    const { renderer } = this;
    let visible = this.current;
    this.lastHold = 0;
    if (this.flashGuard) {
      this.probePass.render(renderer, this.probeTarget, { picture: this.current.texture });
      // Waits for the GPU on purpose: the decision has to come before this frame is shown.
      renderer.readRenderTargetPixels(this.probeTarget, 0, 0, PROBE_WIDTH, PROBE_HEIGHT, this.probePixels);
      this.lastHold = this.limiter.decide(this.probePixels, nowSeconds) / HOLD_LEVELS;
      this.holdPass.render(renderer, this.nextShown, { picture: this.current.texture, shown: this.shown.texture, hold: this.lastHold });
      [this.shown, this.nextShown] = [this.nextShown, this.shown];
      visible = this.shown;
    }
    const side = Math.min(this.cssWidth, this.cssHeight);
    renderer.setRenderTarget(null);
    renderer.setViewport(0, 0, this.cssWidth, this.cssHeight);
    renderer.clear();
    renderer.setViewport((this.cssWidth - side) / 2, (this.cssHeight - side) / 2, side, side);
    this.screenPass.render(renderer, null, { picture: visible.texture, calm: this.calm ? 1 : 0 });
    [this.current, this.previous] = [this.previous, this.current];
    this.hasPrevious = true;
  }
}
