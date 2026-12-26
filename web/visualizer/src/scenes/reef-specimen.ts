import { app } from '../core/app';
import { abs, cos, loadStrings, min, println, round, sin, splitTokens } from '../processing/index';
import { MeshBuilder, MeshVertex } from './reef-meshes';

// Blender to Processing. Each line is a triangle. Each corner has
// position XYZ (up is -Y), RGB and a motion weight from root to tip.
// Keep one template in memory. Instances join the existing reef batches.
export class ReefSpecimen {
  faces!: Float32Array[];
  plume = false;
  constructor(filename: string, anemone: boolean) {
    this.plume = anemone;
    const lines = loadStrings('reef/' + filename);
    if (lines == null || lines.length === 0) return;
    const parsed: Float32Array[] = new Array<Float32Array>(lines.length).fill(null);
    for (let i = 0; i < lines.length; i++) {
      const tokens = splitTokens(lines[i]);
      if (tokens.length !== 21) return;
      parsed[i] = Float32Array.from(tokens, Number);
      for (let k = 0; k < 21; k++) {
        const v = parsed[i][k];
        const column = k % 7;
        if (!Number.isFinite(v) || (column < 3 ? abs(v) > 2 : v < 0 || v > (column === 6 ? 1 : 255))) return;
      }
    }
    this.faces = parsed;
    println('[ReefSpecimen] ' + filename + ' ' + this.faces.length + ' triangles');
  }

  place(batch: MeshBuilder, x: number, y: number, z: number, size: number, seed: number): void {
    const cs = cos(seed);
    const sn = sin(seed);
    const scaleFactor = size * (this.plume ? 0.94 : 0.58);
    for (const face of this.faces) {
      for (let j = 0; j < 21; j += 7) {
        const dx = cs * face[j] - sn * face[j + 2];
        const dy = face[j + 1];
        const dz = sn * face[j] + cs * face[j + 2];
        const w = face[j + 6];
        // Coincident corners use identical normals to avoid tearing on a beat.
        const ny = this.plume ? min(0, dy + 0.52) : dy + 0.48;
        const shade = 0xff000000 | 0 | (round(face[j + 3]) << 16) | (round(face[j + 4]) << 8) | round(face[j + 5]);
        const v = new MeshVertex(x + dx * scaleFactor, y + dy * scaleFactor, z + dz * scaleFactor, dx, ny, dz, shade);
        if (this.plume) v.moves(0.42 * w, seed + dy * 2.4 + dx * 4 + dz * 3, scaleFactor, 0.065 * w * size);
        else v.moves(0, 0, 0, 0.105 * w * size);
        batch.put(v);
      }
    }
  }
}
