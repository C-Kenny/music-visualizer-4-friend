import { CLOSE, HALF_PI, PGraphics, QUARTER_PI, RGB, TWO_PI, cos, sin } from '../processing/index';

// Draw the layered emblem in the original 70-unit coordinate system.
// The backdrop belongs to the caller. Angles are radians, spread is radial.
export class Emblem {
  drawLayers(pg: PGraphics, cx: number, cy: number, side: number, pointAngle: number, rotorAngle: number, spread: number): void {
    pg.pushMatrix();
    pg.pushStyle();
    pg.translate(cx, cy);
    pg.scale(side / 70.0);
    pg.colorMode(RGB, 255);
    pg.noStroke();
    pg.fill(221, 219, 220);
    pg.pushMatrix();
    pg.rotate(pointAngle);
    for (let i = 0; i < 4; i++) {
      pg.pushMatrix();
      pg.translate(-spread, -spread);
      pg.quad(-34.38, -34.38, -15.8, -30, -4.57, -4.57, -30, -15.8);
      pg.popMatrix();
      pg.rotate(HALF_PI);
    }
    pg.popMatrix();

    pg.rotate(rotorAngle);
    pg.fill(155, 50, 50);
    pg.beginShape();
    pg.vertex(-11.46, -29.96);
    for (let blade = 0; blade < 8; blade++) {
      const angle = blade * QUARTER_PI;
      // Rotate the controls explicitly: transforms inside beginShape are ignored.
      let c = cos(angle);
      let s = sin(angle);
      pg.bezierVertex(
        -4.87 * c + 29.72 * s,
        -4.87 * s - 29.72 * c,
        3.43 * c + 22.42 * s,
        3.43 * s - 22.42 * c,
        7.72 * c + 18.38 * s,
        7.72 * s - 18.38 * c,
      );
      c = cos(angle + QUARTER_PI);
      s = sin(angle + QUARTER_PI);
      pg.quadraticVertex(-6.12 * c + 27.2 * s, -6.12 * s - 27.2 * c, -11.46 * c + 29.96 * s, -11.46 * s - 29.96 * c);
    }
    // Opposite winding leaves the four point tips visible through the rotor.
    pg.beginContour();
    for (let i = 0; i < 128; i++) {
      const a = (-TWO_PI * i) / 128;
      pg.vertex(14.08 * cos(a), 14.08 * sin(a));
    }
    pg.endContour();
    pg.endShape(CLOSE);
    pg.popStyle();
    pg.popMatrix();
  }
}
