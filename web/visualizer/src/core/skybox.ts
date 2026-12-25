import { app } from './app';
import {
  DISABLE_DEPTH_TEST,
  ENABLE_DEPTH_TEST,
  IMAGE,
  PGraphics,
  PImage,
  PMatrix3D,
  PVector,
  QUADS,
  loadImage,
  println,
} from '../processing/index';

/**
 * Skybox
 *
 * Reusable 6-face cubemap skybox for any 3D scene.
 *
 * Usage:
 *   Skybox skybox = new Skybox();
 *   skybox.load("absolute/path/to/cubemap/dir");  // px/nx/py/ny/pz/nz .png
 *   // inside drawScene, after camera rotations, before geometry:
 *   skybox.draw(canvas);
 *
 * Pass an absolute path - relative paths won't resolve from inside a class.
 * Processing builds to .build/Music_Visualizer_CK/ so use sketchPath("../../media/...")
 * to reach the project media folder.
 */
export class Skybox {
  faces: PImage[] = new Array<PImage>(6).fill(null); // order: px, nx, py, ny, pz, nz
  size = 2000; // cube half-extent - stays within far-clip for all resolutions
  loaded = false;

  load(dirPath: string): void {
    const base = dirPath.endsWith('/') ? dirPath : dirPath + '/';
    const names: string[] = ['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png'];
    this.loaded = true;
    for (let i = 0; i < 6; i++) {
      this.faces[i] = loadImage(base + names[i]);
      if (this.faces[i] == null) {
        println('Skybox: MISSING ' + base + names[i]);
        this.loaded = false;
      }
    }
    println(this.loaded ? 'Skybox: loaded OK  ' + base : 'Skybox: FAILED  ' + base);
  }

  /**
   * Draw the skybox. Renders before all other geometry using DISABLE_DEPTH_TEST
   * so it always appears as the background regardless of cube size or clip planes.
   * Full ambient light (255) ensures textures appear at correct brightness.
   */
  draw(canvas: PGraphics): void {
    if (!this.loaded) return;
    canvas.pushStyle();
    canvas.noStroke();
    canvas.textureMode(IMAGE);

    // Full ambient so textures render at true color - noLights() would make them black
    canvas.ambientLight(255, 255, 255);
    canvas.fill(255);

    // Render before scene geometry; depth-test off so skybox is always behind everything
    canvas.hint(DISABLE_DEPTH_TEST);

    // Centre the cube on the camera. A skybox only looks like an endless sky
    // from the exact middle of the cube: scenes call this after
    // translate(width/2, height/2), but Processing's camera sits about a
    // screen height in front of that point, so the cube's floor and corners
    // showed as a box around the scene. Undo the current transform to find
    // where the eye is in these coordinates, and draw the cube around it.
    canvas.pushMatrix();
    const eyeToHere = canvas.getMatrix();
    if (eyeToHere instanceof PMatrix3D && (eyeToHere as PMatrix3D).invert()) {
      const eye = (eyeToHere as PMatrix3D).mult(new PVector());
      canvas.translate(eye.x, eye.y, eye.z);
    }

    // Face file convention for this skybox pack: PX=FRONT, NX=BACK, PZ=RIGHT, NZ=LEFT, PY=UP, NY=DOWN
    // Processing default camera looks in -Z direction, so:
    //   -Z cube face = FRONT = px  |  +Z cube face = BACK  = nx
    //   +X cube face = RIGHT = pz  |  -X cube face = LEFT  = nz
    //   -Y cube face = UP   = py   |  +Y cube face = DOWN  = ny  (Processing Y is flipped)
    const s = this.size;
    // Vertex winding: v0=TL, v1=TR, v2=BR, v3=BL  →  UV (0,0)(w,0)(w,h)(0,h)
    // Verified empirically with sign-encoded equirectangular via py360convert:
    //   px F: TL=(-X+Y-Z) TR=(+X+Y-Z) BL=(-X-Y-Z) BR=(+X-Y-Z)
    //   pz R: TL=(+X+Y-Z) TR=(+X+Y+Z) BL=(+X-Y-Z) BR=(+X-Y+Z)
    //   nx B: TL=(+X+Y+Z) TR=(-X+Y+Z) BL=(+X-Y+Z) BR=(-X-Y+Z)
    //   nz L: TL=(-X+Y+Z) TR=(-X+Y-Z) BL=(-X-Y+Z) BR=(-X-Y-Z)
    //   py U: TL=(-X+Y+Z) TR=(+X+Y+Z) BL=(-X+Y-Z) BR=(+X+Y-Z)  [+Y=up in py360=-Y in Processing=ceiling]
    //   ny D: TL=(-X-Y-Z) TR=(+X-Y-Z) BL=(-X-Y+Z) BR=(+X-Y+Z)  [-Y=down in py360=+Y in Processing=floor]
    this._face(canvas, this.faces[4], s, -s, -s, s, -s, s, s, s, s, s, s, -s); // +X right  → pz (RIGHT)
    this._face(canvas, this.faces[5], -s, -s, s, -s, -s, -s, -s, s, -s, -s, s, s); // -X left   → nz (LEFT)
    this._face(canvas, this.faces[3], -s, s, -s, s, s, -s, s, s, s, -s, s, s); // +Y floor  → ny (DOWN)
    this._face(canvas, this.faces[2], -s, -s, s, s, -s, s, s, -s, -s, -s, -s, -s); // -Y ceiling → py (UP)
    this._face(canvas, this.faces[1], s, -s, s, -s, -s, s, -s, s, s, s, s, s); // +Z back   → nx (BACK)
    this._face(canvas, this.faces[0], -s, -s, -s, s, -s, -s, s, s, -s, -s, s, -s); // -Z front  → px (FRONT)

    canvas.popMatrix();
    canvas.hint(ENABLE_DEPTH_TEST);
    canvas.popStyle();
  }

  _face(
    canvas: PGraphics,
    img: PImage,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    x3: number,
    y3: number,
    z3: number,
  ): void {
    const w = img.width;
    const h = img.height;
    canvas.beginShape(QUADS);
    canvas.texture(img);
    canvas.vertex(x0, y0, z0, 0, 0);
    canvas.vertex(x1, y1, z1, w, 0);
    canvas.vertex(x2, y2, z2, w, h);
    canvas.vertex(x3, y3, z3, 0, h);
    canvas.endShape();
  }
}
