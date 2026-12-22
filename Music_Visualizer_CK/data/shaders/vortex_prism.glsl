#ifdef GL_ES
precision mediump float;
#endif
#define PROCESSING_TEXTURE_SHADER
uniform sampler2D texture;
uniform float spread;
varying vec4 vertTexCoord;

void main() {
  vec2 uv = vertTexCoord.st;
  vec2 offset = (uv - 0.5) * spread;
  vec4 base = texture2D(texture, uv);
  // Keep the original line intact and add red and blue edge reflections.
  float gain = 0.48 * smoothstep(0.0, 0.002, spread);
  base.r += gain * texture2D(texture, uv + offset).r;
  base.b += gain * texture2D(texture, uv - offset).b;
  gl_FragColor = base;
}
