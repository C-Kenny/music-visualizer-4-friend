// Circuit Maze LEDs: every lit cell of the circuit text carries a small
// glowing dome. Merged into one mesh; this shader pulses them together.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform mat3 normalMatrix;
attribute vec4 position;
attribute vec3 normal;
attribute vec4 a_led; // phase, seed, unused, unused
varying vec3 vNormal;
varying vec4 vLed;

void main() {
  vNormal = normalize(normalMatrix * normal);
  vLed = a_led;
  gl_Position = transformMatrix * vec4(position.xyz, 1.0);
}
