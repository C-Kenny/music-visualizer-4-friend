// Circuit Board copper: each quad is one straight trace, pad, via, silkscreen
// stroke or part shadow. The fragment shader cuts the shape out of it.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
attribute vec4 position;
attribute vec4 a_seg;    // across, along, length, half width (cells)
attribute vec4 a_info;   // state id (-1 = dead copper), distance from the source, kind, unused
attribute vec3 a_tint;
varying vec4 vSeg;
varying vec4 vInfo;
varying vec3 vTint;

void main() {
  vSeg = a_seg;
  vInfo = a_info;
  vTint = a_tint;
  gl_Position = transformMatrix * vec4(position.xyz, 1.0);
}
