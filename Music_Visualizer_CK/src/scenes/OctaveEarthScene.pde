// A finite fractal landscape. Each octave doubles the frequency, scales
// the amplitude by 0.6 and runs its own clock. The same samples become orbits.
class OctaveEarthScene implements IScene {
  final SceneParam[] controls = {
    new SceneParam("period", "Journey seconds", 18, 90, 40),
    new SceneParam("warp", "Time distortion", 0, 2, 1)
  };
  double journey, elapsed;
  float low, shimmer;
  public SceneParam[] getParams() { return controls; }
  public boolean rendersEveryFrame() { return true; }
  public void onEnter() { journey = elapsed = 0; low = shimmer = 0; }
  public void onExit() {}
  public void handleKey(char k) {}
  public void applyController(Controller c) {}
  public ControllerLayout[] getControllerLayout() { return null; }
  public String[] getCodeLines() { return new String[] {
    "Octave Earth", "frequency *= 2", "amplitude *= 0.60", "sum += amplitude * sin(phase)"
  }; }
  float smoothStep(float a, float b, float x) {
    float u = constrain((x-a)/(b-a),0,1);
    return u*u*(3-2*u);
  }
  public void drawScene(PGraphics pg) {
    float dt = frameClock.frameSeconds;
    journey = (journey + dt/controls[0].value) % 1.0;
    elapsed += dt;
    float t = (float)elapsed, stage = (float)journey*40;
    low = lerp(low, constrain(analyzer.bass,0,1), ease(0.12));
    shimmer = lerp(shimmer, constrain(analyzer.high,0,1), ease(0.16));
    float detail = smoothStep(2,12,stage)*(1-smoothStep(34,40,stage));
    float land = smoothStep(6,15,stage)*(1-smoothStep(32,38,stage));
    float bend = smoothStep(16,24,stage)*(1-smoothStep(31,36,stage));
    float warp = bend*controls[1].value;
    pg.pushStyle();
    pg.pushMatrix();
    pg.colorMode(RGB,255);
    pg.background(#050920);
    pg.translate(pg.width*.5,pg.height*.5);
    pg.scale(pg.height/720.0);
    float span = 360.0*pg.width/pg.height;
    pg.noStroke();
    pg.ellipseMode(CENTER);
    float sunY = -94*(1-bend);
    for (int i=50; i>0; i--) {
      float d = i*19;
      pg.fill(lerpColor(#C43E70,#5131D2,bend),land*6);
      pg.ellipse(0,sunY,d,d);
    }
    for (int i=1; i<380; i++) {
      float d = 1+(i%9==0 ? 2 : 0);
      pg.fill(#C6F8FF,land*(105+70*sin(i+t*2)+65*shimmer));
      pg.ellipse(span*sin(i*74.31),360*sin(i*31.13),d,d);
    }
    float sun = 152*land*(1+.13*low);
    if (sun>1) {
      for (int i=0; i<60; i++) {
        float a = i/59.0*2-1;
        float w = sun*sqrt(max(0,1-a*a));
        pg.fill(lerpColor(#FFF9B0,#FF4679,i/59.0));
        pg.rect(-w*.5,sunY+a*sun*.5,w,sun/59+0.6);
      }
    }
    // Bend an open strip into a circle. The two endpoints share phase.
    float arc = PI*bend;
    float baseRadius = lerp(span+4,190,bend)/max(.001,arc);
    int samples = min(2048,max(800,pg.width));
    for (int row=0; row<33; row++) {
      float z = row/32.0;
      if (z>land+.001) break;
      float alpha = row==0 ? 1 : smoothStep(z-.031,z,land);
      float depth = lerp(0, -38+z*352,land);
      int ink = lerpColor(#FF956C,#E445A9,min(1,z*3));
      if (z>.33) ink = lerpColor(#E445A9,#36FFE9,(z-.33)/.67);
      ink = lerpColor(#68FDF0,ink,land);
      pg.strokeWeight(row==0 ? 2.6 : 1.45);
      pg.noFill();
      pg.stroke(ink,alpha*(235-60*z));
      // The same for every point in the row: worked out once, not per point.
      float rowSway = bend*.13*fastSin(t*.55+z*5);
      pg.beginShape();
      // Up to 800,000 sines a frame: fastSin (lookup table) is about 3.4x
      // quicker here and moves no point by a visible amount.
      for (int j=0; j<=samples; j++) {
        float u = 2.0*j/samples-1;
        float phi = u*TWO_PI;
        float clock = t*.86-z*2.4+warp*.65*fastSin(3*phi-t+z*4);
        float v = 0, amp = (82+low*24)*(1-.52*land);
        for (int k=0; k<=8; k++) {
          if (k>8*detail+1) break;
          v += amp*constrain(1+8*detail-k,0,1)*fastSin(phi+clock*(1+.28*k)+k*k*1.73);
          phi *= 2;
          amp *= .60;  // fps-ok: spatial octave ratio, reset for each vertex
        }
        float h = depth+v;
        float x = u*(span+4), y = h;
        if (arc>.001) {
          float angle = u*arc + rowSway;
          float radius = baseRadius + lerp(-h,110+h,bend);
          x = radius*fastSin(angle);
          y = baseRadius*(1-bend)-radius*fastCos(angle);
        }
        pg.vertex(x,y);
      }
      pg.endShape();
    }
    pg.popMatrix();
    pg.popStyle();
  }
}
