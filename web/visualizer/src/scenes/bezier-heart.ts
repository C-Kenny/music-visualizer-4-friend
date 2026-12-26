import { app } from '../core/app';
import { stepAt60 } from '../core/frame-clock';
import { PGraphics } from '../processing/index';
import { GarbageFreeBezierFill } from './garbage-free-bezier-fill';

export class BezierHeart {
  animationAngle = 0;
  animationSpeed = 0;
  animationRange = 0;

  leftX1 = 0;

  leftY1 = 0;
  leftX2 = 0;
  leftY2 = 0;
  leftX3 = 0;
  leftY3 = 0;
  leftX4 = 0;
  leftY4 = 0;

  rightX1 = 0;

  rightY1 = 0;
  rightX2 = 0;
  rightY2 = 0;
  rightX3 = 0;
  rightY3 = 0;
  rightX4 = 0;
  rightY4 = 0;

  fillRed = app.random(255);
  fillGreen = 100.0;
  fillBlue = app.random(255);

  // Reused every frame: filling the lobes this way makes no garbage.
  lobeFill = new GarbageFreeBezierFill();

  constructor(startAngle: number, angleSpeed: number, motionRange: number) {
    this.animationAngle = startAngle;
    this.animationSpeed = angleSpeed;
    this.animationRange = motionRange;

    this.leftX1 = 0;
    this.leftY1 = 562;
    this.leftX2 = -443;
    this.leftY2 = 88;
    this.leftX3 = -70;
    this.leftY3 = 0;
    this.leftX4 = 0;
    this.leftY4 = 178;

    this.rightX1 = 0;
    this.rightY1 = 562;
    this.rightX2 = 388;
    this.rightY2 = 58;
    this.rightX3 = 17;
    this.rightY3 = 0;
    this.rightX4 = 0;
    this.rightY4 = 178;
  }

  // Not called anywhere today; time-based in case it is used again.
  updateAngle(): void {
    this.animationAngle += stepAt60(this.animationSpeed);
  }

  updateFillColor(newFillGreen: number): void {
    this.fillGreen = newFillGreen;
  }

  drawHeart(pg: PGraphics, xHeartOffset: number, yHeartOffset: number, scaleFactor: number): void {
    pg.pushMatrix();
    pg.scale(scaleFactor);
    pg.translate(xHeartOffset, yHeartOffset);

    const leftControl2X = this.leftX2 - app.config.HEART_PULSE;
    const leftControl3X = this.leftX3 - app.config.HEART_PULSE / 2.0;
    const rightControl2X = this.rightX2 + app.config.HEART_PULSE;
    const rightControl3X = this.rightX3 + app.config.HEART_PULSE / 2.0;

    // Each half of the heart is a convex lobe (its control points make a
    // convex shape for any pulse the scene uses), so its fill is drawn as
    // a fan of the very points bezier() would make, without the
    // garbage-making polygon tessellator (see GarbageFreeBezierFill).
    // The outline is the same bezier() call as before, stroke only, drawn
    // right after its own fill like a filled bezier() would.
    this.drawLobe(pg, this.leftX1, this.leftY1, leftControl2X, this.leftY2, leftControl3X, this.leftY3, this.leftX4, this.leftY4);
    this.drawLobe(pg, this.rightX1, this.rightY1, rightControl2X, this.rightY2, rightControl3X, this.rightY3, this.rightX4, this.rightY4);
    pg.popMatrix();
  }

  drawLobe(
    pg: PGraphics,
    startX: number,
    startY: number,
    control1X: number,
    control1Y: number,
    control2X: number,
    control2Y: number,
    endX: number,
    endY: number,
  ): void {
    pg.fill(this.fillRed, this.fillGreen, this.fillBlue);
    pg.noStroke();
    this.lobeFill.beginOutline(startX, startY);
    this.lobeFill.bezierTo(pg, control1X, control1Y, control2X, control2Y, endX, endY);
    this.lobeFill.fillConvexOutline(pg);

    pg.noFill();
    pg.stroke(255, 1, 1);
    pg.strokeWeight(1.0);
    pg.bezier(startX, startY, control1X, control1Y, control2X, control2Y, endX, endY);
  }
}
