// The small graphics-card programs Processing brings along, written for WebGL 2:
// plain or lit triangles, lines of constant thickness, and dots. A scene's own
// shader replaces one or both halves.
export const COLOR_FRAGMENT = `
varying vec4 vertColor;
void main() { gl_FragColor = vertColor; }`;

export const TEXTURE_FRAGMENT = `
uniform sampler2D texture;
varying vec4 vertColor;
varying vec4 vertTexCoord;
void main() { gl_FragColor = texture2D(texture, vertTexCoord.st) * vertColor; }`;

// Lit shapes carry a colour for each side of the surface.
export const LIT_COLOR_FRAGMENT = `
varying vec4 vertColor;
varying vec4 backVertColor;
void main() { gl_FragColor = gl_FrontFacing ? vertColor : backVertColor; }`;

export const LIT_TEXTURE_FRAGMENT = `
uniform sampler2D texture;
varying vec4 vertColor;
varying vec4 backVertColor;
varying vec4 vertTexCoord;
void main() { gl_FragColor = texture2D(texture, vertTexCoord.st) * (gl_FrontFacing ? vertColor : backVertColor); }`;

export const FILL_VERTEX = `
uniform mat4 transformMatrix;
uniform mat4 texMatrix;
attribute vec4 position;
attribute vec4 color;
attribute vec2 texCoord;
varying vec4 vertColor;
varying vec4 vertTexCoord;
void main() {
  gl_Position = transformMatrix * position;
  vertColor = color;
  vertTexCoord = texMatrix * vec4(texCoord, 1.0, 1.0);
}`;

export const MOST_LIGHTS = 8;

export const LIT_VERTEX = `
uniform mat4 modelviewMatrix;
uniform mat4 transformMatrix;
uniform mat3 normalMatrix;
uniform mat4 texMatrix;
uniform int lightCount;
uniform vec4 lightPosition[${MOST_LIGHTS}];
uniform vec3 lightNormal[${MOST_LIGHTS}];
uniform vec3 lightAmbient[${MOST_LIGHTS}];
uniform vec3 lightDiffuse[${MOST_LIGHTS}];
uniform vec3 lightSpecular[${MOST_LIGHTS}];
uniform vec3 lightFalloff[${MOST_LIGHTS}];
uniform vec2 lightSpot[${MOST_LIGHTS}];
attribute vec4 position;
attribute vec4 color;
attribute vec3 normal;
attribute vec2 texCoord;
attribute vec4 ambient;
attribute vec4 specular;
attribute vec4 emissive;
attribute float shininess;
varying vec4 vertColor;
varying vec4 backVertColor;
varying vec4 vertTexCoord;

float highlight(vec3 toLight, vec3 place, vec3 surface) {
  vec3 halfway = normalize(toLight - normalize(place));
  return pow(max(0.0, dot(halfway, surface)), shininess);
}
void main() {
  gl_Position = transformMatrix * position;
  vertTexCoord = texMatrix * vec4(texCoord, 1.0, 1.0);
  vec3 place = vec3(modelviewMatrix * position);
  vec3 surface = normalize(normalMatrix * normal);
  vec3 around = vec3(0.0), front = vec3(0.0), back = vec3(0.0), frontShine = vec3(0.0), backShine = vec3(0.0);
  for (int i = 0; i < lightCount; i++) {
    vec3 toLight = -lightNormal[i];
    float strength = 1.0;
    if (lightPosition[i].w >= 1.0) { // a lamp at a place, not light from far away
      vec3 path = lightPosition[i].xyz - place;
      float far = length(path);
      toLight = path / far;
      strength = 1.0 / dot(vec3(1.0, far, far * far), lightFalloff[i]);
    }
    around += lightAmbient[i] * strength;
    if (lightSpot[i].y > 0.0) {
      float inBeam = dot(-lightNormal[i], normalize(lightPosition[i].xyz - place));
      strength *= inBeam <= lightSpot[i].x ? 0.0 : pow(inBeam, lightSpot[i].y);
    }
    front += lightDiffuse[i] * strength * max(0.0, dot(toLight, surface));
    back += lightDiffuse[i] * strength * max(0.0, dot(toLight, -surface));
    if (any(greaterThan(lightSpecular[i], vec3(0.0)))) {
      frontShine += lightSpecular[i] * strength * highlight(toLight, place, surface);
      backShine += lightSpecular[i] * strength * highlight(toLight, place, -surface);
    }
  }
  vec4 always = vec4(around, 0.0) * ambient + vec4(emissive.rgb, 0.0);
  vertColor = always + vec4(front, 1.0) * color + vec4(frontShine, 0.0) * specular;
  backVertColor = always + vec4(back, 1.0) * color + vec4(backShine, 0.0) * specular;
}`;

// Both ends of a line move sideways on the screen by half its thickness, and
// slightly towards the viewer so an outline is not swallowed by its own fill.
export const LINE_VERTEX = `
uniform mat4 modelviewMatrix;
uniform mat4 projectionMatrix;
uniform vec4 viewport;
uniform int perspective;
uniform vec3 scale;
attribute vec4 position;
attribute vec4 color;
attribute vec4 direction;
varying vec4 vertColor;
void main() {
  vec4 here = modelviewMatrix * position;
  vec4 there = modelviewMatrix * (position + vec4(direction.xyz, 0.0));
  here.xyz *= scale;
  there.xyz *= scale;
  vec4 p = projectionMatrix * here;
  vec4 q = projectionMatrix * there;
  vec2 along = (q.xy * p.w - p.xy * q.w) * viewport.zw;
  along = length(along) == 0.0 ? vec2(0.0) : normalize(along);
  vec2 sideways = vec2(-along.y, along.x) * direction.w;
  vec2 sameWidthEverywhere = p.w / (0.5 * viewport.zw);
  vec2 thinnerFarAway = (projectionMatrix * vec4(1.0, -1.0, 0.0, 0.0)).xy;
  gl_Position = vec4(p.xy + sideways * (perspective > 0 ? thinnerFarAway : sameWidthEverywhere), p.zw);
  vertColor = color;
}`;

export const DOT_VERTEX = `
uniform mat4 modelviewMatrix;
uniform mat4 projectionMatrix;
uniform vec4 viewport;
uniform int perspective;
attribute vec4 position;
attribute vec4 color;
attribute vec2 offset;
varying vec4 vertColor;
void main() {
  vec4 p = projectionMatrix * modelviewMatrix * position;
  vec2 sameSizeEverywhere = p.w / (0.5 * viewport.zw);
  vec2 smallerFarAway = (projectionMatrix * vec4(1.0, -1.0, 0.0, 0.0)).xy;
  gl_Position = vec4(p.xy + offset * (perspective > 0 ? smallerFarAway : sameSizeEverywhere), p.zw);
  vertColor = color;
}`;

// Shows a finished canvas or copies one, pixel for pixel.
export const COPY_VERTEX = `
attribute vec4 position;
varying vec2 place;
void main() {
  place = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
export const COPY_FRAGMENT = `
uniform sampler2D picture;
varying vec2 place;
void main() { gl_FragColor = texture2D(picture, place); }`;
