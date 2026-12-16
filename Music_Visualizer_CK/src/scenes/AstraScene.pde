// The first scene's heart, fins, diamonds and stereo signal,
// seen from inside the tunnel. One light remains when the facets part.
class AstraScene implements IScene {
  // Motion is timed by dt, so it draws on every display refresh (144 Hz venues).
  boolean rendersEveryFrame() { return true; }
  // The D-pad drives the scene's own controls, not the global background toggles.
  boolean claimsDpad() { return true; }
  String sceneGroup() { return "Production (concert)"; }
  final ShaderCanvas stage = new ShaderCanvas();
  final AstraHalo halo = new AstraHalo();
  final SceneParam[] knobs = {
    new SceneParam("yaw", "Turn", -1.32, 1.32, 0),
    new SceneParam("pitch", "Tilt", -.95, .95, 0),
    new SceneParam("twist", "Vault twist", -1, 1, 0),
    new SceneParam("speed", "Flight", 0, 2.6, 1),
    new SceneParam("scale", "Heart size", .55, 1.55, 1),
    new SceneParam("light", "Stage lights", .08, 1, .75),
    new SceneParam("diamond", "Diamond size", .42, 1.4, 1)
  };
  PShape heart;
  PShader vault, gem;
  float diamond = 1;
  float idlePoseSeconds, lastTurn, lastTilt;
  float vocals, shimmer, flight, clockTime, heat, kick, yaw, pitch, hue, light = .75;
  float mode, wings = 1, direction = 1, age = 2;
  boolean alternate, folded, reverse;
  int lastMs, dropDirection;

  // The generated OBJ is a closed v/f triangle list. Bake a pivot, seed
  // and edge coordinates into its corners once, not per frame.
  PShape loadCrown(PGraphics pg) {
    ArrayList<PVector> points = new ArrayList<PVector>();
    points.add(null); // OBJ vertex numbering starts at 1
    PShape mesh = pg.createShape();
    mesh.beginShape(TRIANGLES);
    mesh.noStroke();
    java.util.Random seeds = new java.util.Random(117);
    PVector[] v = new PVector[3];
    for (String row : loadStrings("models/heart_crown.obj")) {
      String[] fields = splitTokens(row);
      if (row.startsWith("v ")) {
        points.add(new PVector(float(fields[1]),float(fields[2]),float(fields[3])));
      } else if (row.startsWith("f ")) {
        for (int i=0;i<3;i++) v[i] = points.get(int(fields[i+1]));
        PVector n = PVector.sub(v[1],v[0]).cross(PVector.sub(v[2],v[0])).normalize();
        PVector pivot = PVector.add(v[0],v[1]).add(v[2]).div(3);
        float seed = seeds.nextFloat();
        for (int i=0;i<3;i++) {
          mesh.attrib("facet",pivot.x,pivot.y,pivot.z,seed);
          mesh.attrib("corner",i==0 ? 1.0 : 0.0,i==1 ? 1.0 : 0.0,i==2 ? 1.0 : 0.0);
          mesh.normal(n.x,n.y,n.z);
          mesh.vertex(v[i].x,v[i].y,v[i].z);
        }
      }
    }
    mesh.endShape();
    return mesh;
  }

  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) {
    onEnter();
    pg.beginDraw();
    try { drawScene(pg); } finally { pg.endDraw(); }
  }
  void onEnter() {
    if (vault == null) vault = loadShader("shaders/astra_stage.glsl");
    if (gem == null) gem = loadShader("shaders/astra_gem.frag","shaders/astra_gem.vert");
    stage.restartClock();
    idlePoseSeconds = 0;
    stage.beatPulse = beatEnvelope = heat = kick = flightStep = 0;
    age = 2;
    dropDirection = analyzer.rotDir;
    lastMs = millis();
  }
  void onExit() {}

  void strike() {
    if (age >= 2) age = 0;
  }

  // Integrate travel from every audio sample. A 30 Hz frame spans two ticks
  // and a kick on the first one would otherwise disappear before the draw.
  float beatEnvelope, tickFlight, flightStep;
  void onAudioTick() {
    float dt = 1.0 / TUNED_AT_FPS;
    float energy = constrain(.7*analyzer.bass+.3*analyzer.mid,0,1);
    heat = lerp(heat,energy,1-exp(-dt*(energy>heat ? 12 : 4)));
    kick = lerp(kick,beatEnvelope,1-exp(-dt*17));
    beatEnvelope = analyzer.isBeat ? 1 : beatEnvelope*stage.BEAT_FADE_PER_FRAME;  // fps-ok: onAudioTick runs once per logic tick, including catch-up ticks.
    direction = lerp(direction,reverse ? -1 : 1,1-exp(-6*dt));
    flightStep = dt*direction*knobs[3].value*(.67+1.4*heat+.45*kick);
    tickFlight += flightStep;
  }

  void drawScene(PGraphics pg) {
    if (heart == null) heart = loadCrown(pg);
    float dt = frameClock.frameSeconds;   // shared frame clock: nanosecond-exact, capped, pretend time in the speed test
    float ease = 1-exp(-6*dt);
    clockTime += dt;
    age = min(2,age+dt);
    if (dropDirection != analyzer.rotDir) {
      dropDirection = analyzer.rotDir;
      strike();
    }
    flight = tickFlight + flightStep*tickProgress();
    // Watch the shared knobs so keyboard, web and controller all interrupt the return.
    if (knobs[0].value != lastTurn || knobs[1].value != lastTilt) idlePoseSeconds = 0;
    else idlePoseSeconds += dt;
    if (idlePoseSeconds >= 10) {
      float decay = exp(-1.35*dt);
      for (int axis = 0; axis < 2; axis++) {
        float angle = knobs[axis].value * decay;
        knobs[axis].set(abs(angle) < .001 ? 0 : angle);
      }
    }
    lastTurn = knobs[0].value;
    lastTilt = knobs[1].value;
    yaw = lerp(yaw,knobs[0].value,ease);
    pitch = lerp(pitch,knobs[1].value,ease);
    light = lerp(light,knobs[5].value,ease);
    mode = lerp(mode,alternate ? 1 : 0,ease);
    wings = lerp(wings,folded ? 0 : 1,ease);
    float unfold = sq(sin(PI*age*.5));
    float radius = min(pg.width,pg.height)*.31*knobs[4].value;
    float cx = pg.width*.5, cy = pg.height*.5;
    vocals = lerp(vocals,analyzer.vocals.level,ease);
    shimmer = lerp(shimmer,analyzer.hats.level,ease);
    diamond = lerp(diamond,knobs[6].value,ease);
    vault.set("u_jewels",diamond,kick);
    vault.set("u_choir",wings,vocals,shimmer,radius/pg.height);
    vault.set("u_center",0.0,0.0);
    vault.set("u_phase",flight);
    vault.set("u_stage",knobs[2].value,hue,light,age);
    vault.set("u_mode",mode);

    pg.pushStyle();
    pg.pushMatrix();
    try {
      pg.hint(DISABLE_DEPTH_TEST);
      pg.background(0);
      pg.rectMode(CORNER);
      pg.imageMode(CORNER);
      stage.draw(pg,vault,null);
      halo.draw(pg,cx,cy,radius,flight,hue,wings);
      if (unfold>.001) drawStar(pg,cx,cy,radius,unfold);
      pg.hint(ENABLE_DEPTH_TEST);
      pg.lights();
      gem.set("u_pose",yaw+.24*sin(.71*clockTime),pitch+.12*cos(.91*clockTime),unfold,flight);
      gem.set("u_light",clockTime,kick,stage.smoothHigh,hue);
      pg.shader(gem);
      pg.translate(cx,cy,0);
      float size = radius*(.63+.067*heat+.047*kick);
      pg.scale(size,-size,size);
      pg.shapeMode(CORNER);
      pg.shape(heart);
    } finally {
      pg.resetShader();
      pg.noLights();
      pg.hint(ENABLE_DEPTH_TEST);
      pg.popMatrix();
      pg.popStyle();
    }
  }

  void drawStar(PGraphics pg,float x,float y,float radius,float unfold) {
    pg.pushMatrix();
    pg.translate(x,y);
    pg.noStroke();
    pg.colorMode(RGB,255);
    pg.blendMode(ADD);
    // While the solid is apart, a second heart is drawn in starlight.
    // Sample the classic parametric curve as a chain of unequal stars.
    float reveal = constrain((unfold-.55)/.39,0,1);
    if (reveal>0) {
      float size = radius*(.48+.05*kick);
      float previousX = 0, previousY = 0;
      pg.beginShape(TRIANGLES);
      for (int i=0;i<=32;i++) {
        float a = TWO_PI*i/32;
        float sx = size*pow(abs(sin(a)),3)*Math.signum(sin(a));
        float sy = -size*(13*cos(a)-5*cos(2*a)-2*cos(3*a)-cos(4*a)+2)/16;
        if (i>0) {
          float dx = sx-previousX, dy = sy-previousY;
          float width = max(.5,radius*.002)/max(1,sqrt(dx*dx+dy*dy));
          float nx = -dy*width, ny = dx*width;
          pg.fill(255,193,138,130*reveal);
          pg.vertex(previousX+nx,previousY+ny);
          pg.vertex(previousX-nx,previousY-ny);
          pg.vertex(sx+nx,sy+ny);
          pg.vertex(previousX-nx,previousY-ny);
          pg.vertex(sx-nx,sy-ny);
          pg.vertex(sx+nx,sy+ny);
          float flare = .65+.35*sin(clockTime*4+13*a);
          float pointSize = radius*(i%4==0 ? .052 : .023)*flare;
          for (int j=0;j<8;j++) {
            pg.fill(255,249,202,255*reveal);
            pg.vertex(sx,sy);
            pg.fill(255,142,84,0);
            for (int k=j;k<=j+1;k++) {
              float len = pointSize*(k%2==0 ? 1 : .4);
              pg.vertex(sx+len*cos(k*QUARTER_PI),sy+len*sin(k*QUARTER_PI));
            }
          }
        }
        previousX = sx;
        previousY = sy;
      }
      pg.endShape();
    }
    float r = radius*(.47+.31*kick)*unfold;
    pg.beginShape(TRIANGLES);
    for (int i=0;i<96;i++) {
      pg.fill(255,211,134,245);
      pg.vertex(0,0);
      pg.fill(255,57,16,0);
      for (int j=0;j<2;j++) {
        float a = (i+j)*TWO_PI/96;
        float spike = pow(abs(cos(2*a)),30);
        float len = r*(.13+spike*(.58+.29*abs(cos(a))));
        pg.vertex(len*cos(a),len*sin(a));
      }
    }
    pg.endShape();
    pg.blendMode(BLEND);
    pg.popMatrix();
  }

  SceneParam[] getParams() { return knobs; }
  void applyController(Controller c) {
    // A held stick still counts when the angle has reached its limit.
    if (abs(c.lx-width*.5) > width*.06 || abs(c.ly-height*.5) > height*.06) idlePoseSeconds = 0;
    routeParamsToSticks(c,knobs,false);
    if (c.aJustPressed) strike();
    if (c.bJustPressed) folded = !folded;
    if (!c.lbButton && c.xJustPressed) alternate = !alternate;
    if (!c.lbButton && c.yJustPressed) reverse = !reverse;
    if (c.dpadLeftHeld) hue -= .038;
    if (c.dpadRightHeld) hue += .038;
    if (c.dpadDownHeld) knobs[5].nudgeNorm(-.02);
    if (c.dpadUpHeld) knobs[5].nudgeNorm(.02);
  }
  final String keys = "jkyudferJKER";
  boolean claimsKey(char k) { return keys.indexOf(k)>=0 || "ABDFYUxa".indexOf(k)>=0; }
  void handleKey(char k) {
    int i = keys.indexOf(k);
    if (i>=0) knobs[i/2].nudgeNorm(i%2==0 ? -.05 : .05);
    if (k=='A') strike();
    if (k=='a') knobs[6].set(knobs[6].value>.7 ? .42 : 1);
    if (k=='B') folded = !folded;
    if (k=='D') alternate = !alternate;
    if (k=='F') reverse = !reverse;
    if (k=='Y') hue -= .2;
    if (k=='U') hue += .2;
    if (k=='x') {
      for (SceneParam knob : knobs) knob.reset();
      folded = reverse = alternate = false;
      hue = 0;
    }
  }
  String[] getCodeLines() {
    return new String[] {"Astra", "j/k Turn   y/u Tilt   d/f Twist   e/r Flight   J/K Scale",
      "A Constellation   B Wings   D Vault   F Reverse", "Y/U Hue   E/R Stage lights   a Diamond size   x Reset"};
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick","Turn / tilt"), new ControllerLayout("RStick","Twist / flight"),
      new ControllerLayout("LT","Shrink"), new ControllerLayout("RT","Grow"),
      new ControllerLayout("A","Constellation"), new ControllerLayout("B","Waveform wings"),
      new ControllerLayout("X","Vault"), new ControllerLayout("Y","Reverse"),
      new ControllerLayout("D-pad","Hue / lights")
    };
  }
}
