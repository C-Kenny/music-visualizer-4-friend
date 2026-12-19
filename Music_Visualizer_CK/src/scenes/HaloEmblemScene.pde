// Vector Halo emblem: the Original scene (scene 1) redrawn on the 70-unit
// trace from core/Emblem.pde, so it reads as the emblem (grey field, four
// white tips, red rotor) while keeping scene 1's motion and controls.
// Scene 1 itself is unchanged. Started by the Codex agent "emblem"
// (branch codex/emblem), moved into its own scene at the user's request.
class HaloEmblemScene implements IScene {
  DashedLines dash;
  float dashDistance;
  int s1Size;
  float s1OffsetX;

  // Background effects now encapsulated within the scene
  Tunnel tunnel;
  Plasma plasma;
  PolarPlasma polarPlasma;

  // ── Audio triggers ────────────────────────────────────────────────────────
  // Bass sustain → accelerate tunnel zoom.  Beat onset → twist burst.
  TriggerEngine bassTrigger = new TriggerEngine(0.7, 0.06, 0.03);
  float twistValue     = 0;   // 0..1, fired on beat, decays at 0.10/frame
  int   tunnelTwistOff = 0;   // passed to Tunnel.draw() (0..32)

  // Background cycling (D-pad L/R)
  int backgroundMode = 4; // 0=None(Stacking), 1=Clear, 2=Tunnel, 3=Plasma, 4=Polar, 5=All

  // Square scratch buffer for Tunnel - Tunnel's lookup table is keyed to the
  // PGraphics it's handed, so a square buffer makes the radial pattern fit the
  // square pillarbox region instead of being compressed into a center slice.
  PGraphics tunnelBuf;

  // ── White points: inner tip position, in emblem units ────────────────────
  // The scene is drawn on the 70-unit trace of core/Emblem.pde. In the source
  // image (media/h3_emblem.jpg) each white point's inner tip sits 4.57 units
  // from the centre, so it shows as a small white triangle inside the red ring.
  // Scene 1 bounces its points between 10 % and 30 % of the screen away,
  // which hid the tips under the ring; here they rest at the source pose,
  // loud mids push them out a little and they settle back.
  final float TIP_FROM_CORNER_AT_REST = 39.57; // 35 (centre) + 4.57
  final float TIP_MAX_MUSIC_PUSH      = 2.5;   // units pushed out at full mids
  final float TIP_SETTLE_RATE         = 0.08;  // share of the gap closed per 60 Hz frame
  final float TIP_KEY_STEP            = 1.0;   // d / D key step
  final float TIP_KEY_LIMIT           = 10.0;  // keys never move it further than this
  float tipMusicPush = 0;   // follows analyzer.mid
  float tipKeyPush   = 0;   // set with d (in) and D (out)
  
  HaloEmblemScene(PApplet parent) {
    this.tunnel = new Tunnel();
    this.plasma = new Plasma();
    this.polarPlasma = new PolarPlasma();
    dash = new DashedLines(parent);
    dash.pattern(130, 110);
    dashDistance    = 0;
    s1Size       = min(width, height);
    s1OffsetX    = (width - s1Size) / 2.0;

    // Initialize diamond variables formerly in Config.pde
    config.DIAMOND_RIGHT_EDGE_X          = s1Size * (65.0 / 70);
    config.DIAMOND_LEFT_EDGE_X           = s1Size * (50.8 / 70);
    config.DIAMOND_RIGHT_EDGE_Y          = s1Size * (50.8 / 70);
    config.DIAMOND_LEFT_EDGE_Y           = s1Size * (65.0 / 70);
  }

  void applyController(Controller c) {
    // Map full stick range → configured parameter bounds so any screen resolution
    // gives the same feel. Old formula (ly - height/2) overflowed ±540 on 1080p,
    // making the fins fly off screen with any movement.
    config.BEZIER_Y_OFFSET    = map(c.ly, 0, height, config.MIN_BEZIER_Y_OFFSET, config.MAX_BEZIER_Y_OFFSET);
    config.WAVE_MULTIPLIER    = map(c.ry, 0, height, 10, 300);
    config.DIAMOND_WIDTH_OFFSET  = map(c.rx, 0, width,  -120, 120);
    config.DIAMOND_HEIGHT_OFFSET = map(c.ry, 0, height, -120, 120);

    // LT = zoom IN. Baseline -2 keeps tunnel drifting; pressing LT
    // adds *negative* increment so depth grows toward camera.
    config.TUNNEL_ZOOM_INCREMENT += int(-2 - c.lt * 8);

    if (c.aJustPressed) config.RAINBOW_FINS = !config.RAINBOW_FINS;
    if (c.bJustPressed) changeBlendMode();
    if (c.xJustPressed || c.leftStickClickJustPressed) config.BACKGROUND_ENABLED = !config.BACKGROUND_ENABLED;
    if (c.yJustPressed) config.finRotationClockWise = !config.finRotationClockWise;
    if (c.rightStickClickJustPressed) config.DRAW_INNER_DIAMONDS = !config.DRAW_INNER_DIAMONDS;
    
    if (c.dpadRightJustPressed) cycleBackgroundMode(1);
    if (c.dpadLeftJustPressed)  cycleBackgroundMode(-1);
  }
  
  void cycleBackgroundMode(int dir) {
    // Skip mode 0 (Stacking) in dpad cycle - landing on it disables bg overlay
    // entirely, which reads as a "flash off" mid-cycle. Reachable via keyboard.
    backgroundMode = ((backgroundMode - 1 + dir + 5) % 5) + 1;
    config.BACKGROUND_ENABLED = (backgroundMode != 0);
    config.DRAW_TUNNEL       = (backgroundMode == 2 || backgroundMode == 5);
    config.DRAW_PLASMA       = (backgroundMode == 3 || backgroundMode == 5);
    config.DRAW_POLAR_PLASMA = (backgroundMode == 4 || backgroundMode == 5);
  }

  // Lower right point of the 70-unit Emblem.pde trace, mirrored by the caller.
  // pushOut moves only the inner tip along the diagonal, in emblem units.
  void drawDiamond(PGraphics pg, float pushOut) {
    float unit = s1Size / 70.0;
    float tip = (TIP_FROM_CORNER_AT_REST + pushOut) * unit;
    float dx = config.DIAMOND_WIDTH_OFFSET;
    float dy = config.DIAMOND_HEIGHT_OFFSET;
    pg.noStroke();
    pg.quad(tip, tip, config.DIAMOND_RIGHT_EDGE_X + dx, config.DIAMOND_RIGHT_EDGE_Y + dy,
            69.38*unit, 69.38*unit, config.DIAMOND_LEFT_EDGE_X - dx, config.DIAMOND_LEFT_EDGE_Y - dy);
  }

  void drawInnerDiamonds(PGraphics pg) {
    pg.pushMatrix(); pg.fill(0,0,0); pg.scale(0.5, 0.5); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(0,0,0); pg.scale(-0.5, 0.5); pg.translate(-s1Size, 0); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(0,0,0); pg.scale(-0.5,-0.5); pg.translate(-s1Size, -s1Size); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(0,0,0); pg.scale(0.5,-0.5); pg.translate(0, -s1Size); drawDiamond(pg, tipPush()); pg.popMatrix();
  }

  void drawDiamonds(PGraphics pg) {
    pg.pushMatrix(); pg.fill(#DDDBDC); pg.scale(-1,1); pg.translate(-s1Size, 0); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(#DDDBDC); pg.scale(1, 1); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(#DDDBDC); pg.scale(-1,-1); pg.translate(-s1Size, -s1Size); drawDiamond(pg, tipPush()); pg.popMatrix();
    pg.pushMatrix(); pg.fill(#DDDBDC); pg.scale(1,-1); pg.translate(0, -s1Size); drawDiamond(pg, tipPush()); pg.popMatrix();
  }

  void drawInnerCircle(PGraphics pg) {
    pg.ellipseMode(RADIUS);
    pg.stroke(204, 39, 242);
    pg.strokeWeight(8);
    pg.noFill();
    // HandyRenderer usually requires setGraphics(pg) or just draws to current context
    h.ellipse(s1Size/2.0, s1Size/2.0, 110, 110);
  }

  // Split the startup rotor at the valleys so each fin can change colour
  // and the animated count can vary continuously from its eight-blade pose.
  //
  // Curves are sampled here instead of quadraticVertex/bezierVertex: those
  // give every generated point the fill current at the call, so a curve
  // cannot change colour along its length. With one vertex() per sample the
  // rainbow can colour each point by its angle around the rotor, and the
  // two fins meeting at a valley share that colour, so the ring has no seams.
  final int   CURVE_SAMPLES      = 10;    // points per blade curve
  final float RAINBOW_SATURATION = 220;   // of 255
  final float RAINBOW_DRIFT      = 0.4;   // hue degrees per 60 Hz frame
  boolean rainbowNow;
  float   finTurn;        // rotation of the fin being drawn, in the rotor
  float   rainbowOffset;  // hue offset this frame, degrees

  void drawBezierFins(PGraphics pg, float fins, boolean clockwise) {
    pg.pushStyle();
    pg.pushMatrix();
    pg.translate(s1Size/2.0, s1Size/2.0);
    pg.scale(s1Size / 70.0);
    pg.rotate(radians(animationFrames() - 1) / 2.0);
    float pitch = TWO_PI / fins;
    float lift = (config.BEZIER_Y_OFFSET + 50) * 0.06;
    rainbowNow = config.RAINBOW_FINS;
    rainbowOffset = animationFrames() * RAINBOW_DRIFT + config.GLOBAL_REDNESS * 60;
    if (rainbowNow) pg.colorMode(HSB, 360, 255, 255);
    if (config.APPEAR_HAND_DRAWN) {
      pg.noStroke();
      if (!rainbowNow) pg.fill(#9B3232);
    } else {
      pg.noFill();
      pg.strokeWeight(0.32);
      if (!rainbowNow) pg.stroke(#9B3232);
    }
    for (int i = 0; i < fins; i++) {
      // The last blade grows into the remaining arc. Drawing a full
      // blade there would leave a second tip over the first one.
      float fraction = min(1.0, fins - i);
      float halfPitch = pitch * fraction / 2;
      float valleyX = 20 * sin(halfPitch);
      float valleyY = -20 * cos(halfPitch);
      float rimX = 14.08 * sin(halfPitch);
      float rimY = -14.08 * cos(halfPitch);
      float stretch = valleyX / 7.654;
      float angle = i * pitch - (1 - fraction) * pitch / 2;
      finTurn = clockwise ? -angle : angle;
      pg.pushMatrix();
      pg.rotate(finTurn);
      pg.beginShape();
      rotorVertex(pg, -valleyX, valleyY);
      quadraticSamples(pg, -valleyX, valleyY,
                       -6.12*stretch, lerp(valleyY, -27.2 + lift, fraction),
                       -11.46*stretch, lerp(valleyY, -29.96 + lift, fraction));
      cubicSamples(pg, -11.46*stretch, lerp(valleyY, -29.96 + lift, fraction),
                   -4.87*stretch, lerp(valleyY, -29.72 + lift, fraction),
                    3.43*stretch, lerp(valleyY, -22.42 + lift, fraction),
                    valleyX, valleyY);
      rotorVertex(pg, rimX, rimY);
      // Tangents at the rim endpoints intersect on the vertical axis.
      quadraticSamples(pg, rimX, rimY, 0, -14.08/cos(halfPitch), -rimX, rimY);
      pg.endShape(CLOSE);
      pg.popMatrix();
    }
    pg.popMatrix();
    pg.popStyle();
  }

  // One rotor point. In rainbow mode its hue follows its angle around the
  // rotor (fin turn + its own angle from straight up), so it never jumps.
  void rotorVertex(PGraphics pg, float x, float y) {
    if (rainbowNow) {
      float aroundRotor = finTurn + atan2(x, -y);
      float hue = ((degrees(aroundRotor) + rainbowOffset) % 360 + 360) % 360;
      if (config.APPEAR_HAND_DRAWN) pg.fill(hue, RAINBOW_SATURATION, 255);
      else pg.stroke(hue, RAINBOW_SATURATION, 255);
    }
    pg.vertex(x, y);
  }

  // Points after the start of a quadratic curve (start is already placed).
  void quadraticSamples(PGraphics pg, float x0, float y0, float cx, float cy, float x1, float y1) {
    for (int k = 1; k <= CURVE_SAMPLES; k++) {
      float t = k / (float) CURVE_SAMPLES, u = 1 - t;
      rotorVertex(pg, u*u*x0 + 2*u*t*cx + t*t*x1, u*u*y0 + 2*u*t*cy + t*t*y1);
    }
  }

  // Points after the start of a cubic curve (start is already placed).
  void cubicSamples(PGraphics pg, float x0, float y0, float c1x, float c1y,
                    float c2x, float c2y, float x1, float y1) {
    for (int k = 1; k <= CURVE_SAMPLES; k++) {
      float t = k / (float) CURVE_SAMPLES, u = 1 - t;
      float a = u*u*u, b = 3*u*u*t, c = 3*u*t*t, d = t*t*t;
      rotorVertex(pg, a*x0 + b*c1x + c*c2x + d*x1, a*y0 + b*c1y + c*c2y + d*y1);
    }
  }

  void applyBlendModeOnDrop(int intensityOutOfTen) {
    config.FIN_REDNESS_ANGRY = true;
    float randomNumber = random(1, 10);
    if (intensityOutOfTen > randomNumber) {
      changeBlendMode();
    }
  }

  float tipPush() { return tipMusicPush + tipKeyPush; }

  void moveTipsByKey(float direction) {
    tipKeyPush = constrain(tipKeyPush + direction * TIP_KEY_STEP, -TIP_FROM_CORNER_AT_REST + 35, TIP_KEY_LIMIT);
  }

  // Draws on every screen refresh except while the Plasma background is on:
  // Plasma advances its own clock by a fixed step per draw call (Plasma.pde),
  // so drawn at 144 fps it would flow 2.4 times too fast.
  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    // Belt-and-suspenders: force CORNER modes in case a prior scene left
    // imageMode/rectMode in CENTER. resetMatrix is NOT safe here - it wipes
    // P3D's default camera and leaves scene blank.
    pg.imageMode(CORNER);
    pg.rectMode(CORNER);

    // Square-pillarbox tribute to the original 2D emblem. min() picks shortest
    // canvas axis; offsets center the square. Black bars fill any leftover.
    s1Size = min(pg.width, pg.height);
    s1OffsetX = (pg.width  - s1Size) / 2.0;
    float s1OffsetY = (pg.height - s1Size) / 2.0;

    // Recompute diamond layout every frame from current s1Size. Frozen init
    // values (constructor-time) caused quad vertices to misalign whenever
    // the buffer differed from setup-time dimensions - diamonds rendered
    // as triangles because one corner shot off the square.
    config.DIAMOND_RIGHT_EDGE_X = s1Size * (65.0 / 70);
    config.DIAMOND_LEFT_EDGE_X  = s1Size * (50.8 / 70);
    config.DIAMOND_RIGHT_EDGE_Y = s1Size * (50.8 / 70);
    config.DIAMOND_LEFT_EDGE_Y  = s1Size * (65.0 / 70);

    // Elapsed-time easing, so the tips move the same at 60 and 144 Hz.
    tipMusicPush = lerp(tipMusicPush, analyzer.mid * TIP_MAX_MUSIC_PUSH, ease(TIP_SETTLE_RATE));

    pg.stroke(0);
    pg.noStroke();

    // Background fill only when not stacking. When BACKGROUND_ENABLED is false
    // the previous frame's pixels are kept inside the square (trails), while
    // the final pillarbox overlay still keeps the bars black each frame.
    if (config.BACKGROUND_ENABLED) {
      pg.background(0);
      pg.pushStyle();
      pg.noStroke();
      pg.fill(#636162);
      pg.rect(s1OffsetX, s1OffsetY, s1Size, s1Size);
      pg.popStyle();
    }

    // HandyRenderer usually needs to be explicitly told which buffer to draw to
    h.setGraphics(pg);
    h1.setGraphics(pg);
    h2.setGraphics(pg);

    // Tunnel renders into a square scratch buffer, then we blit it into the
    // pillarbox region. Tunnel keys its radial lookup off the buffer it's
    // given - a square buffer gives a square radial pattern.
    if (config.DRAW_TUNNEL) {
      int sq = (int)s1Size;
      if (tunnelBuf == null || tunnelBuf.width != sq) {
        tunnelBuf = createGraphics(sq, sq, P2D);
        tunnelBuf.smooth(4);
      }
      tunnelBuf.beginDraw();
      tunnel.draw(tunnelBuf, config.TUNNEL_ZOOM_INCREMENT, tunnelTwistOff, 0, sq);
      tunnelBuf.endDraw();
      pg.image(tunnelBuf, s1OffsetX, s1OffsetY);
    }

    pg.pushMatrix();
    pg.translate(s1OffsetX, s1OffsetY);

    if (!config.EPILEPSY_MODE_ON) {
      h.setSeed(117);
      h1.setSeed(322);
      h2.setSeed(420);
    }

    pg.stroke(216, 16, 246, 128);
    pg.strokeWeight(8);

    int msSinceProgStart = millis();
    if (msSinceProgStart > config.LAST_FIN_CHECK + 10000) {
      config.canChangeFinDirection = true;
      config.LAST_FIN_CHECK = msSinceProgStart;
    }

    if (msSinceProgStart > config.LAST_PLASMA_CHECK + 10000) {
      config.canChangePlasmaFlow = true;
      config.PLASMA_INCREMENTING = !config.PLASMA_INCREMENTING;
      config.LAST_PLASMA_CHECK = msSinceProgStart;
    }

    // Threshold reactions (blend changes, whole-step plasma seed and tunnel
    // zoom, random flips) run once per 60 Hz logic tick, as they were tuned.
    if (newTick()) splitFrequencyIntoLogBands();

    pg.strokeWeight(2);
    pg.stroke(255);

    if (beatOnce()) {
      config.TUNNEL_ZOOM_INCREMENT = (config.TUNNEL_ZOOM_INCREMENT + 3) % 10000;
    }
    
    pg.stroke(255);

    if (config.APPEAR_HAND_DRAWN) {
      pg.fill(#DDDBDC);
    } else {
      pg.fill(255);
      // NOTE: do NOT call pg.background() here - the tunnel/plasma was already
      // rendered above the translate. A second background clear would wipe it.
    }
    
    // Plasma fills full pg - clipped back to square by final pillarbox overlay.
    if (config.DRAW_PLASMA) {
      pg.pushMatrix(); pg.translate(-s1OffsetX, -s1OffsetY);
      plasma.draw(pg, config.PLASMA_SEED);
      pg.popMatrix();
    }

    if (config.DRAW_POLAR_PLASMA) {
      pg.pushMatrix(); pg.translate(-s1OffsetX, -s1OffsetY);
      polarPlasma.draw(pg);
      pg.popMatrix();
    }

    // Keep P3D line depth bias from lifting the waveform above the rotor.
    pg.hint(DISABLE_DEPTH_TEST);
    if (config.DRAW_WAVEFORM) {
      float r_line = (animationFrames() % 255) / 10.0;
      float g_line = (animationFrames() % 255) - 75;
      float b_line = (animationFrames() % 255);
      int wBufSz = audio.bufferSize();
      pg.pushStyle();
        pg.strokeWeight(max(1, s1Size / 360.0));
        pg.strokeCap(ROUND);
        pg.stroke(r_line, g_line, b_line, 160);
        // Independent pairs preserve round caps and both audio reads per
        // segment. Submit one shape instead of one per sample pair.
        if (wBufSz > 1) pg.beginShape(LINES);
        for (int i = 0; i < wBufSz - 1; i++) {
          float x1 = map(i,   0, wBufSz, 0, s1Size);
          float x2 = map(i+1, 0, wBufSz, 0, s1Size);
          pg.vertex(x1, s1Size/2.0 + audio.rightSample(i)   * config.WAVE_MULTIPLIER);
          pg.vertex(x2, s1Size/2.0 + audio.rightSample(i+1) * config.WAVE_MULTIPLIER);
        }
        if (wBufSz > 1) pg.endShape();
      pg.popStyle();
    }

    if (config.DRAW_DIAMONDS) {
      pg.pushMatrix();
        drawDiamonds(pg);
        if (config.DRAW_INNER_DIAMONDS) {
          pg.pushMatrix(); drawInnerDiamonds(pg); pg.popMatrix();
          pg.pushMatrix(); pg.translate(0, s1Size/2.0); drawInnerDiamonds(pg); pg.popMatrix();
          pg.pushMatrix(); pg.translate(s1Size/2.0, 0); drawInnerDiamonds(pg); pg.popMatrix();
          pg.pushMatrix(); pg.translate(s1Size/2.0, s1Size/2.0); drawInnerDiamonds(pg); pg.popMatrix();
        }
      pg.popMatrix();
    }

    if (config.FIN_REDNESS >= 255) {
      config.FIN_REDNESS_ANGRY = false;
    } else if (config.FIN_REDNESS <= 0) {
      config.FIN_REDNESS_ANGRY = true;
    }

    // FIN_REDNESS is a whole number, so it steps once per logic tick;
    // the fin count grows smoothly by elapsed time.
    if (config.ANIMATED) {
      if (config.FIN_REDNESS_ANGRY) {
        if (newTick()) config.FIN_REDNESS += 1;
        config.FINS += stepAt60(0.02);
      } else {
        if (newTick()) config.FIN_REDNESS -= 1;
        config.FINS -= stepAt60(0.02);
      }
    }
    
    if (config.DRAW_FINS) {
        drawBezierFins(pg, config.FINS, config.finRotationClockWise);
    }
    
    pg.hint(ENABLE_DEPTH_TEST);
    dash.offset(dashDistance);
    dashDistance = dashDistance + stepAt60(.2 * config.DASH_LINE_SPEED);
    if (dashDistance >= 10000 || dashDistance <= -10000) {
      dashDistance = 0;
    }
    
    drawSongNameOnScreen(pg, config.SONG_NAME, s1Size/2.0, s1Size-5);

    if (config.SCREEN_RECORDING) {
      pg.save("/tmp/output/frames####.png");
    }

    if (audio.player != null && audio.player.length() > 0) {
      float posx = map(audio.player.position(), 0, audio.player.length(), 0, s1Size);
      pg.pushStyle();
        pg.stroke(252,4,243);
        pg.line(posx, s1Size, posx, s1Size * .975);
      pg.popStyle();
    }

    pg.popMatrix(); // end square canvas translate

    // Pillarbox: paint black over anything plasma/polar-plasma drew outside
    // the square. Keeps the original-emblem aspect on widescreen stages.
    // Depth test off: P3D draws strokes slightly toward the camera, so with
    // it on the fin outlines won the depth test and showed through the bars.
    pg.hint(DISABLE_DEPTH_TEST);
    pg.pushStyle();
    pg.noStroke();
    pg.rectMode(CORNER);
    pg.colorMode(RGB, 255);
    pg.fill(0);
    if (s1OffsetX > 0) {
      pg.rect(0, 0, s1OffsetX, pg.height);
      pg.rect(s1OffsetX + s1Size, 0, pg.width - s1OffsetX - s1Size, pg.height);
    }
    if (s1OffsetY > 0) {
      pg.rect(0, 0, pg.width, s1OffsetY);
      pg.rect(0, s1OffsetY + s1Size, pg.width, pg.height - s1OffsetY - s1Size);
    }
    pg.popStyle();
    pg.hint(ENABLE_DEPTH_TEST);

    // ── top-left HUD (outside the square translate so it sits at canvas coords) ──
    sceneHUD(pg, "Halo Emblem", new String[]{
      "fins: " + nf(config.FINS, 1, 1) + "  blend: " + modeNames[config.CURRENT_BLEND_MODE_INDEX],
      "w waveform  x stacking  f fins  b blend  A rainbow  Y flip"
    });
  }

  void changeDashedLineSpeed(float amountToChange) {
    if (config.DASH_LINE_SPEED > config.DASH_LINE_SPEED_LIMIT) {
      config.DASH_LINE_SPEED_INCREASING = false;
    } else if (config.DASH_LINE_SPEED < -config.DASH_LINE_SPEED_LIMIT) {
      config.DASH_LINE_SPEED_INCREASING = true;
    }
    
    config.DASH_LINE_SPEED = config.DASH_LINE_SPEED_INCREASING ? config.DASH_LINE_SPEED + amountToChange: config.DASH_LINE_SPEED - amountToChange;
  }

  void splitFrequencyIntoLogBands() {
    // Phase 2: Use centralized analyzer instead of redundant FFT loops
    if (analyzer.bass > 0.9) {
      applyBlendModeOnDrop(3);
      changeDashedLineSpeed(0.2);
    }

    if (config.canChangeFinDirection && analyzer.high > 0.1) {
      changeFinRotation();
    }

    if (analyzer.master > 0.05) {
      changePlasmaFlow(1);
      changeDashedLineSpeed(0.1);
      if (random(1) < 0.05) config.PLASMA_INCREMENTING = !config.PLASMA_INCREMENTING;
    }

    // ── TriggerEngine: bass sustain → accelerate tunnel zoom ──────────────
    if (config.DRAW_TUNNEL) {
      bassTrigger.update(analyzer.bass);
      config.TUNNEL_ZOOM_INCREMENT += (int)(bassTrigger.getValue() * 6);
    }

    // Beat only accelerates zoom (see isBeat branch above). Twist disabled - 
    // rotating the tunnel angle on every beat looked twitchy.
    tunnelTwistOff = 0;

  }

  void changePlasmaFlow(int amountToChange){
      if (random(0, 10) > 6) {
        if (config.canChangePlasmaFlow) {
          if(config.PLASMA_INCREMENTING) {
              config.PLASMA_SEED = (config.PLASMA_SEED + abs(amountToChange))  % (config.PLASMA_SIZE/2 -1);
          } else {
              config.PLASMA_SEED = (config.PLASMA_SEED - amountToChange)  % (config.PLASMA_SIZE/2 -1);
          }
        }
      }
  }

  void onEnter() {
    background(#636162);
  }

  void onExit() {}

  // The HUD offers w for the waveform, but the sketch's global w jumps to
  // the Math Wave scene, which plays a loud test tone; z would also toggle
  // the drop choreographer. Claim both so they only do this scene's thing.
  boolean claimsKey(char k) { return k == 'w' || k == 'W' || k == 'z'; }

  void handleKey(char k) {
    if (k == 'd') {
      moveTipsByKey(-1);
    } else if (k == 'D') {
      moveTipsByKey(1);
    } else if (k == 'r') {
      config.DIAMOND_RIGHT_EDGE_X += 20;
      config.DIAMOND_LEFT_EDGE_X -= 20;
    } else if (k == 'R') {
      config.DIAMOND_RIGHT_EDGE_X -= 20;
      config.DIAMOND_LEFT_EDGE_X += 20;
    } else if (k == 'f') {
      config.DRAW_FINS = !config.DRAW_FINS;
    } else if (k == 'F') {
      config.RAINBOW_FINS = !config.RAINBOW_FINS;
    } else if (k == 'w' || k == 'W') {
      config.DRAW_WAVEFORM = !config.DRAW_WAVEFORM;
    } else if (k == 'x' || k == 'X') {
      config.BACKGROUND_ENABLED = !config.BACKGROUND_ENABLED;  // stacking / trails mode
    } else if (k == 'z' || k == 'Z') {
      config.DRAW_INNER_DIAMONDS = !config.DRAW_INNER_DIAMONDS;
    } else if (k == 'y' || k == 'Y') {
      config.finRotationClockWise = !config.finRotationClockWise;
    } else if (k == 'b' || k == 'B') {
      changeBlendMode();
    }
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Halo Emblem (vector) ===",
      "// Logic: logarithmic FFT bands -> diamond depth & fin rotation",
      "dist = sin(t) * amplitude",
      "rotation = config.logicalFrameCount * speed + bass_energy"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick ↕", "Oscillation amplitude"),
      new ControllerLayout("RStick ↔", "Scroll speed (vertical offset)"),
      new ControllerLayout("D-Pad ↔",  "Cycle Background FX"),
      new ControllerLayout("LB/RB",    "Rotate through scenes")
    };
  }
}
