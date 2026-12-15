class BezierHeart {
  float animationAngle, animationSpeed, animationRange;

  float leftX1, leftY1;
  float leftX2, leftY2;
  float leftX3, leftY3;
  float leftX4, leftY4;

  float rightX1, rightY1;
  float rightX2, rightY2;
  float rightX3, rightY3;
  float rightX4, rightY4;

  float fillRed = random(255);
  float fillGreen = 100.0;
  float fillBlue = random(255);

  // Reused every frame: filling the lobes this way makes no garbage.
  GarbageFreeBezierFill lobeFill = new GarbageFreeBezierFill();

  BezierHeart (float startAngle, float angleSpeed, float motionRange) {
    animationAngle = startAngle;
    animationSpeed = angleSpeed;
    animationRange = motionRange;

    leftX1 = 0;  leftY1 = 562;
    leftX2 = -443;    leftY2 = 88;
    leftX3 = -70;  leftY3 = 0;
    leftX4 = 0;  leftY4 = 178;

    rightX1 = 0;  rightY1 = 562;
    rightX2 = 388;  rightY2 = 58;
    rightX3 = 17;  rightY3 = 0;
    rightX4 = 0;  rightY4 = 178;
  }

  // Not called anywhere today; time-based in case it is used again.
  void updateAngle() {
    animationAngle += stepAt60(animationSpeed);
  }

  void updateFillColor(float newFillGreen) {
    fillGreen = newFillGreen;
  }

  void drawHeart(PGraphics pg, float xHeartOffset, float yHeartOffset, float scaleFactor) {
      pg.pushMatrix();
        pg.scale(scaleFactor);
        pg.translate(xHeartOffset, yHeartOffset);

        float leftControl2X  = leftX2 - (config.HEART_PULSE);
        float leftControl3X  = leftX3 - (config.HEART_PULSE / 2.0);
        float rightControl2X = rightX2 + (config.HEART_PULSE);
        float rightControl3X = rightX3 + (config.HEART_PULSE / 2.0);

        // Each half of the heart is a convex lobe (its control points make a
        // convex shape for any pulse the scene uses), so its fill is drawn as
        // a fan of the very points bezier() would make, without the
        // garbage-making polygon tessellator (see GarbageFreeBezierFill).
        // The outline is the same bezier() call as before, stroke only, drawn
        // right after its own fill like a filled bezier() would.
        drawLobe(pg, leftX1, leftY1, leftControl2X, leftY2, leftControl3X, leftY3, leftX4, leftY4);
        drawLobe(pg, rightX1, rightY1, rightControl2X, rightY2, rightControl3X, rightY3, rightX4, rightY4);
      pg.popMatrix();
  }

  void drawLobe(PGraphics pg, float startX, float startY, float control1X, float control1Y,
                float control2X, float control2Y, float endX, float endY) {
    pg.fill(fillRed, fillGreen, fillBlue);
    pg.noStroke();
    lobeFill.beginOutline(startX, startY);
    lobeFill.bezierTo(pg, control1X, control1Y, control2X, control2Y, endX, endY);
    lobeFill.fillConvexOutline(pg);

    pg.noFill();
    pg.stroke(255, 1, 1);
    pg.strokeWeight(1.0);
    pg.bezier(startX, startY, control1X, control1Y, control2X, control2Y, endX, endY);
  }
}
