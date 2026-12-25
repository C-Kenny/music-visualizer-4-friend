// One triangle that covers the target, running a fragment shader.
import * as THREE from '../../vendor/three.module.min.js';

const camera = new THREE.Camera();
const triangle = new THREE.BufferGeometry();
triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));

const VERTEX_SHADER = `
in vec2 position;
out vec2 vUv;
void main() { vUv = position * 0.5 + 0.5; gl_Position = vec4(position, 0.0, 1.0); }`;

export class FullScreenPass {
  constructor(fragmentShader, values) {
    this.uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]));
    this.mesh = new THREE.Mesh(triangle, new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX_SHADER,
      fragmentShader,
      uniforms: this.uniforms,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    }));
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
  }

  set(values) { for (const [name, value] of Object.entries(values)) this.uniforms[name].value = value; }

  render(renderer, target, values = {}) {
    this.set(values);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, camera);
  }
}
