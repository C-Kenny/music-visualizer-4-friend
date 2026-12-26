// Circuit Board shared vertex shader for meshes loaded from Blender OBJ files.
// Coordinates are the board frame: X right, Y down the screen, Z out of the
// board toward the viewer. Normals are flat per triangle, computed in Java.
#define PROCESSING_LIGHT_SHADER
uniform mat4 transformMatrix;
uniform mat3 normalMatrix;
attribute vec4 position;
attribute vec3 normal;
attribute vec4 a_look; // rgb base colour, a = material (0 matte, 1 emissive, 2 metal)
varying vec3 vNormal;
varying vec3 vLocal;
varying vec4 vLook;

void main() {
  vNormal = normalize(normalMatrix * normal);
  vLocal = position.xyz;
  vLook = a_look;
  gl_Position = transformMatrix * vec4(position.xyz, 1.0);
}
