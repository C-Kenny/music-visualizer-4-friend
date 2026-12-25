// Circuit Maze traces: each gate is one flat glowing ribbon laid over the
// board. The ribbon carries a phase that keeps flowing through adjacent
// gates, so signal packets race right and down the maze in step with the
// beat. Gate open/closed state and per-end power come from a small state
// texture, so toggling gates never rebuilds geometry.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
attribute vec4 position;
attribute vec4 a_uv;    // phase (cells), across (-1..1), seed, unused
attribute vec4 a_gate;  // gate id, letter flag, along (0..1), unused
varying vec4 vUv;
varying vec4 vGate;

void main() {
  vUv = a_uv;
  vGate = a_gate;
  gl_Position = transformMatrix * vec4(position.xyz, 1.0);
}
