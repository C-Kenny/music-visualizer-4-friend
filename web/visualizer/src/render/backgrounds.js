// Tunnel, Plasma and PolarPlasma as fragment shaders.
//
// The desktop fills these pixel by pixel in Java into a small image and
// stretches it. The shaders do the same whole-number maths at the same small
// size (the 1080 square is 360 pixels on every one of them), so the patterns
// match, but the phone's CPU stays free.
import * as THREE from '../../vendor/three.module.min.js';
import { FullScreenPass } from './full-screen-pass.js';

const PATTERN_SIZE = 360;
const PLASMA_COLOURS = 128;

const TUNNEL = `
uniform int phase;
void main() {
  ivec2 at = pixel();
  float x = -1.0 + float(at.x) * (2.0 / SIZE);
  float y = 1.0 - float(at.y) * (2.0 / SIZE);
  float radius = sqrt(x * x + y * y);
  int distanceStep = radius < 1e-5 ? 255 : int(255.0 / radius);
  int angleStep = radius < 1e-5 ? 0 : int(atan(x, y) / 3.14159 * 255.0);
  int texel = ((((angleStep & 255) << 8) | (distanceStep & 255)) - phase) & 16383;
  int column = texel & 127;
  int row = texel >> 7;
  int stripes = column ^ row;
  int checks = (((column >> 6) & 1) ^ ((row >> 6) & 1)) * 255;
  outColour = vec4(vec3(float((checks * 5 + 3 * stripes) >> 3) / 255.0), 1.0);
}`;

// The desktop image is 640 x 360 across a 16:9 window; the square shows its middle.
const PLASMA = `
uniform sampler2D palette;
uniform float flow;
uniform float bubble;
uniform int seed;
void main() {
  const vec2 whole = vec2(640.0, 360.0);
  vec2 at = vec2(pixel()) + vec2(140.0, 0.0);
  vec2 first = whole * (0.5 + 0.38 * vec2(sin(flow * 0.007), cos(flow * 0.005)));
  vec2 second = whole * (0.5 + 0.38 * vec2(cos(flow * 0.009 + 1.3), sin(flow * 0.006 + 2.1)));
  float sum = sin(at.x / bubble) + cos(at.y / bubble) + sin(distance(at, first) / bubble) + cos(distance(at, second) / bubble);
  int value = int(4.0 * 127.5 + 127.5 * sum) >> 2;
  outColour = vec4(texelFetch(palette, ivec2((value + seed) & 127, 0), 0).rgb, 1.0);
}`;

const POLAR_PLASMA = `
uniform int step256;
const float UNITS_PER_RADIAN = 512.0 * (180.0 / 3.14159265) / 360.0;
int wave1(int x) { return int(cos(float(x) / (0.25 * UNITS_PER_RADIAN)) * 48.0 + 64.0); }
int wave2(int x) { return int(sin(float(x) / (0.25 * UNITS_PER_RADIAN / 2.0)) * 40.0 + 48.0); }
void main() {
  ivec2 fromCentre = pixel() - ivec2(180);
  int radius = int(sqrt(float(fromCentre.x * fromCentre.x + fromCentre.y * fromCentre.y)) + 1e-3);
  int angle = radius == 0 ? 0 : int(atan(float(fromCentre.x), float(fromCentre.y)) * UNITS_PER_RADIAN);
  float i = float((angle + wave1(radius + wave2(radius) + step256)) & 255);
  float half_ = sin(i * 6.2831853 / 512.0);
  vec3 colour = vec3((cos(i * 6.2831853 / 256.0) + 1.0) * 32.0, half_ * 255.0 * cos(i * 6.2831853 / 1024.0), half_ * 255.0);
  outColour = vec4(floor(colour + 1e-3) / 255.0, 1.0);
}`;

const HEADER = `
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 outColour;
const float SIZE = ${PATTERN_SIZE}.0;
ivec2 pixel() { return ivec2(int(gl_FragCoord.x), ${PATTERN_SIZE - 1} - int(gl_FragCoord.y)); }
`;

function plasmaPalette() {
  const colours = new Uint8Array(PLASMA_COLOURS * 4);
  for (let i = 0; i < PLASMA_COLOURS; i++) {
    const red = 128 + Math.sin((i * Math.PI) / 25) * 128;
    colours.set([Math.min(255, red), Math.random() * 255, Math.random() * 255, 255], i * 4);
  }
  const texture = new THREE.DataTexture(colours, PLASMA_COLOURS, 1);
  texture.needsUpdate = true;
  return texture;
}

export class Backgrounds {
  constructor() {
    this.target = new THREE.WebGLRenderTarget(PATTERN_SIZE, PATTERN_SIZE, { depthBuffer: false });
    this.passes = {
      tunnel: new FullScreenPass(HEADER + TUNNEL, { phase: 0 }),
      plasma: new FullScreenPass(HEADER + PLASMA, { palette: plasmaPalette(), flow: 0, bubble: (24 + Math.random() * 104) / 2, seed: 0 }),
      polar: new FullScreenPass(HEADER + POLAR_PLASMA, { step256: 0 }),
    };
  }

  // Draws one pattern and returns its texture.
  draw(renderer, name, values) {
    this.passes[name].render(renderer, this.target, values);
    return this.target.texture;
  }
}
