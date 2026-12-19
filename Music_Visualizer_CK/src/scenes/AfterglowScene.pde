// Four ranges remember the spectrum at different depths in time.
class AfterglowScene extends PerformanceShaderScene {
  final float[] ranges = new float[4 * 48];
  float meteorAge, transitAge, transitWait, flight, solarAge, lowFloor;
  int meteorSeed, previousDirection;
  boolean fly;

  // The foreground clock keeps running when orbital drift is reversed.
  float elapsed, voyage, cooldown, triggerHold, charge, blast, beaconAge;
  float steerX, steerY, aimX, aimY, nextVisit, visitAge, nextAwakening;
  float lastX, lastY, lastA, musicLevel, cueLength;
  int realm, destination, visitor, visitCount, taps, visits;
  boolean charging, triggerLatch, bothHeld, firstEye, autoEye;

  // Local to this visit. Do not write rehearsal settings to featureflags.json.
  final String[] cast = {"Shark","Manta","Saucer","Boat","Whale","Leviathan",
                         "Astronaut","Shuttle","Tentacles"};
  final String[] rehearsalBadge = {"=== AFTERGLOW REHEARSAL ===", "", ""};
  int interval, selection, previewIndex;
  float previewIn;

  void clearRehearsal() {
    for (int i = 5; i < knobs.length; i++) knobs[i].reset();
    interval = selection = 0;
    previewIndex = -1;
    previewIn = 0;
  }

  void rehearseVisitors(float dt) {
    int seconds = round(knobs[5].value);
    int pick = round(knobs[6].value);
    if (seconds == 0) {
      if (interval != 0) {
        visitAge = 100;
        nextVisit = 7;
        previewIndex = -1;
      }
      interval = 0;
      return;
    }
    if (interval != seconds || selection != pick) previewIn = 0;
    interval = seconds;
    selection = pick;
    if (voyage < 20) {
      previewIn = 0;
      return;
    }
    previewIn -= dt;
    if (previewIn <= 0) {
      previewIndex = selection == 0 ? (previewIndex+1)%cast.length : selection-1;
      visitorCue(previewIndex);
      // Centre the pass even at one-second intervals. Long intervals show
      // the entire approach and departure at natural speed.
      visitAge = max(0,8.5-interval*.5);
      previewIn = interval;
      rehearsalBadge[1] = (selection == 0 ? "Cycle" : "Repeat") + " every " +
        interval + "s   " + (previewIndex+1) + " " + cast[previewIndex];
    }
  }

  String[] hudBadgeLines() {
    if (interval == 0) return null;
    rehearsalBadge[2] = ", . select   ; finish   $ eye";
    return rehearsalBadge;
  }

  void resetVoyage() {
    clearRehearsal();
    voyage = visitAge = beaconAge = 100;
    triggerHold = charge = blast = steerX = steerY = aimX = aimY = 0;
    charging = triggerLatch = bothHeld = firstEye = false;
    lastX = lastY = lastA = -5;
    taps = realm = destination = 0;
    cooldown = 45;
    nextVisit = 7;
    nextAwakening = 900;
    autoEye = false;
  }

  void revealEye() {
    if (voyage < 20) return;
    voyage = beaconAge = 0;
    cooldown = 135;
    // One journey lasts 40 beats when a reliable musical tempo is available.
    cueLength = analyzer.bpm > 0 ? constrain(2400.0/analyzer.bpm, 16, 26) : 20;
    if (interval > 0) cueLength = knobs[7].value;
    firstEye = true;
    destination = realm;
  }

  void nextWorld() {
    if (voyage < 20) return;
    firstEye = false;
    destination = (realm+1)%7;
    cueLength = 2.6;
    voyage = 0;
  }

  void visitorCue(int kind) {
    visitor = kind;
    visitAge = 0;
    nextVisit = 69 + 9 * (visitCount % 5);
  }

  void tickVoyage(float dt) {
    elapsed += dt;
    if (!config.USING_CONTROLLER && (charging || bothHeld)) {
      charging = bothHeld = triggerLatch = false;
      triggerHold = charge = aimX = aimY = 0;
    }
    cooldown = max(0, cooldown-dt);
    if (bothHeld && !triggerLatch) {
      triggerHold += dt;
      if (triggerHold >= .75) {
        revealEye();
        triggerLatch = true;
      }
    }
    if (charging) charge = min(1, charge+dt*.65);
    if (pulseAge >= 2) blast = 0;
    if (voyage < 20) {
      voyage += dt*20/cueLength;
      if (voyage >= 10) realm = destination;
      if (voyage >= 20) {
        aimX = aimY = 0;
        nextVisit = 4;
      }
    }
    if (!config.USING_CONTROLLER) aimX = aimY = 0;
    float follow = 1-exp(-4*dt);
    steerX = lerp(steerX,aimX,follow);
    steerY = lerp(steerY,aimY,follow);
    beaconAge = min(100,beaconAge+dt);
    if ((nextAwakening -= dt) <= 0) {
      beaconAge = 0;
      nextAwakening = 1180;
    }
    visitAge = min(100,visitAge+dt);
    rehearseVisitors(dt);
    if (interval == 0 && voyage >= 20 && (nextVisit -= dt) <= 0) {
      ++visitCount;
      // Odd visits are sharks. Longer sets get progressively rarer encounters.
      int kind = visitCount%40 == 0 ? 5 : visitCount%20 == 0 ? 8 :
                 visitCount%10 == 0 ? 4 : visitCount%6 == 0 ? 3 :
                 visitCount%4 == 0 ? 2 : visitCount%2 == 0 ? 1 : 0;
      visitorCue(kind);
    }
    program.set("journey", min(voyage,20), (float)realm, firstEye ? 1.0 : 0.0, elapsed);
    program.set("helm", steerX,steerY,charge,blast);
    program.set("encounter", (float)visitor,visitAge,beaconAge,musicLevel);
  }

  AfterglowScene() {
    super("afterglow", "Bass bends starlight, snares send meteors, drops launch a gravity wave.",
      new SceneParam[] {
        new SceneParam("tilt", "Orbit tilt", -0.65, 0.65, 0.24),
        new SceneParam("altitude", "Eclipse height", 0.22, 0.53, 0.395),
        new SceneParam("relief", "Peak height", 0, 2, 1),
        new SceneParam("speed", "Speed", 0, 3, 1),
        new SceneParam("lens", "Zoom", 0.7, 1.45, 1),
        new SceneParam("rehearse", "Rehearsal interval (s, 0 off)", 0, 30, 0),
        new SceneParam("visitor", "Visitor (0 cycle, 1-9 repeat)", 0, 9, 0),
        new SceneParam("dive", "Eye duration (s)", 6, 26, 12),
        new SceneParam("anchors", "Fixed edge dots (0 off)", 0, 1, 0)
      }, "Gravity wave", "Edge-on rings", "Ice age");
    // No wandering zoom or parameter drift. The shader adds musical
    // movement around the exact values chosen by the performer.
    for (SceneParam knob : knobs) knob.drifts = false;
  }

  void onExit() {
    clearRehearsal();
    super.onExit();
  }

  void onEnter() {
    super.onEnter();
    java.util.Arrays.fill(ranges, 0);
    meteorSeed = 0;
    lowFloor = flight = 0;
    idleMix = kickLight = snareLight = phrase = 0;
    beatAge = 2;
    lastStickTick = config.logicalFrameCount;
    previousDirection = analyzer.rotDir;
    resetSky();
    elapsed = musicLevel = 0;
    visitCount = 0;
    if (++visits % 100 == 0) visitorCue(6);
  }

  void resetSky() {
    resetVoyage();
    fly = false;
    meteorAge = solarAge = transitAge = 30;
    transitWait = 94;
  }

  void shower() {
    meteorAge = 0;
    meteorSeed = (meteorSeed + 1) % 97;
  }

  void transit() {
    transitAge = 0;
    transitWait = 173;
    shower();
  }

  // Keep the camera independent of the automatic performance. The scene
  // reacts on the analysis clock even when frames are skipped.
  float idleMix, kickLight, snareLight, beatAge, phrase;
  int lastStickTick;

  void onAudioTick() {
    int nowTick = config.logicalFrameCount;
    boolean free = paramAutoPilot != null && paramAutoPilot.enabled &&
      nowTick - max(lastStickTick,paramAutoPilot.lastActivityFrame) >= 300 &&
      interval == 0 && !fly && voyage >= 20;
    idleMix = lerp(idleMix, free ? 1 : 0, free ? .014 : .085);
    beatAge = min(2,beatAge + 1.0/60);
    kickLight *= .87;
    snareLight *= .90;
    if ((analyzer.isBeat || analyzer.kick.hit) && beatAge > .22) {
      beatAge = 0;
      kickLight = 1;
    }
    if (analyzer.snare.hit) snareLight = 1;
    float tempo = analyzer.bpm > 0 ? constrain(analyzer.bpm,70,160) : 108;
    phrase += TWO_PI * tempo / (60*60*32.0);

    // Cascade at analysis rate so the distant ridges retain older notes.
    for (int i = ranges.length - 1; i >= 0; --i) {
      float target = i < 48 ? constrain(analyzer.spectrum[i], 0, 1) : ranges[i-48];
      ranges[i] = lerp(ranges[i], target, i < 48 ? 0.15 : 0.035);
    }
    // Use the shared major-drop cue, with a bass-onset fallback for live input.
    boolean surge = analyzer.kick.hit && analyzer.bass > max(0.68, lowFloor + 0.32);
    if (previousDirection != analyzer.rotDir || (surge && solarAge > 9)) solarAge = 0;
    musicLevel = lerp(musicLevel, constrain(analyzer.master,0,1), .035);
    if (idleMix > .8 && interval == 0 && autoEye && cooldown <= 0 && (previousDirection != analyzer.rotDir ||
        (surge && lowFloor < .32 && analyzer.bass > .85))) revealEye();
    previousDirection = analyzer.rotDir;
    lowFloor = lerp(lowFloor, analyzer.bass, 0.025);
    if (analyzer.snare.hit && meteorAge > 2.6) shower();
  }

  // Use the full scene buffer so adaptive shader resolution, orbit tilt
  // and camera controls cannot change the reference positions.
  void drawScene(PGraphics pg) {
    super.drawScene(pg);
    float opacity = knobs[8].value;
    if (opacity <= 0) return;
    float unit = min(pg.width,pg.height);
    float diameter = max(5,unit*.009);
    pg.pushStyle();
    pg.colorMode(RGB,255);
    pg.ellipseMode(CENTER);
    pg.strokeWeight(max(1,diameter*.23));
    pg.stroke(9,16,25,230*opacity);
    pg.fill(204,222,232,255*opacity);
    for (int i = 0; i < 5; i++) {
      float y = pg.height*(.18+.16*i);
      float inset = unit*.037;
      pg.ellipse(inset,y,diameter,diameter);
      pg.ellipse(pg.width-inset,y,diameter,diameter);
    }
    pg.popStyle();
  }

  void setSceneInputs(float dt) {
    tickVoyage(dt);
    float calm = config.calmFactor();
    program.set("music",kickLight*calm,snareLight*calm,beatAge,phrase);
    program.set("solo",idleMix*calm*constrain(musicLevel*9,0,1));
    transitWait -= dt;
    if (transitWait <= 0) transit();
    transitAge = min(30, transitAge + dt);
    meteorAge = min(30, meteorAge + dt);
    solarAge = min(30, solarAge + dt);
    flight = lerp(flight, fly ? 1 : 0, 1 - exp(-1.3 * dt));
    program.set("ridge", ranges, 1);
    program.set("sky", meteorAge, (float)meteorSeed, transitAge, flight);
    program.set("shockAge", solarAge);
  }

  void applyController(Controller c) {
    // Held, stationary sticks still count as playing.
    if (abs(c.lx-width*.5) > width*.06 || abs(c.ly-height*.5) > height*.06 ||
        abs(c.rx-width*.5) > width*.06 || abs(c.ry-height*.5) > height*.06 ||
        c.lt>.15 || c.rt>.15) lastStickTick = config.logicalFrameCount;
    bothHeld = c.lt > .7 && c.rt > .7;
    if (!bothHeld) {
      triggerHold = 0;
      triggerLatch = false;
    }
    if (charging && (!c.aButton || c.aJustReleased)) {
      blast = charge;
      charge = 0;
      pulseAge = 0;
      charging = false;
    }
    // A bare L3 release still belongs to the global auto-switcher.
    if (c.leftStickClickButton && !c.lbButton &&
        (c.aJustPressed || c.bJustPressed || c.xJustPressed || c.yJustPressed)) {
      c.l3WasChorded = true;
      if (c.aJustPressed) shower();
      if (c.bJustPressed) transit();
      if (c.xJustPressed) fly = !fly;
      if (c.yJustPressed) handleKey('x');
      return;
    }
    if (c.aJustPressed) {
      charging = true;
      charge = 0;
      taps = elapsed-lastA < .42 ? taps+1 : 1;
      lastA = elapsed;
      if (taps == 3) { visitorCue(5); taps = 0; }
    }
    if (bothHeld || voyage < 20) {
      aimX = constrain((c.rx+c.lx)/width-1,-1,1);
      aimY = constrain(1-(c.ry+c.ly)/height,-1,1);
      if (c.bJustPressed) reverse = !reverse;
      return;
    }
    if (!c.lbButton && c.xJustPressed) {
      if (elapsed-lastX < .38) beaconAge = 0;
      lastX = elapsed;
    }
    if (!c.lbButton && c.yJustPressed) {
      if (elapsed-lastY < .38) nextWorld();
      lastY = elapsed;
    }
    float before = pulseAge;
    super.applyController(c);
    if (c.aJustPressed) pulseAge = before; // discharge on release
  }

  boolean claimsKey(char k) {
    return super.claimsKey(k) || (interval > 0 && (k == ',' || k == '.')) ||
           "!@#a$%^&*();W".indexOf(k) >= 0;
  }

  void handleKey(char k) {
    super.handleKey(k);
    switch (k) {
      case 'W': knobs[8].set(knobs[8].value > 0 ? 0 : 1); break;
      case ';': knobs[5].set(round(knobs[5].value) == 0 ? 5 : 0); break;
      case ',': case '.':
        if (interval > 0) {
          int index = (max(0,previewIndex) + cast.length + (k == '.' ? 1 : -1)) % cast.length;
          knobs[6].set(index+1);
          previewIn = 0;
        }
        break;
      case 'a': pulseAge = 0; break;
      case '!': shower(); break;
      case '@': transit(); break;
      case '#': fly = !fly; break;
      case '$': revealEye(); break;
      case '%': if (voyage >= 20) nextWorld(); break;
      case '^': beaconAge = 0; break;
      case '&': visitorCue(0); break;
      case '*': visitorCue(5); break;
      case '(': autoEye = !autoEye; break;
      case ')': visitorCue(7); break;
      case 'x': resetSky(); break;
    }
  }

  ControllerLayout[] getControllerLayout() {
    ControllerLayout[] guide = super.getControllerLayout();
    int n = guide.length;
    guide = java.util.Arrays.copyOf(guide, n + 8);
    guide[n] = new ControllerLayout("L3+X / #", "Side drift");
    guide[n+1] = new ControllerLayout("L3+A / !", "Meteor shower");
    guide[n+2] = new ControllerLayout("L3+B / @", "Moon transit");
    guide[n+3] = new ControllerLayout("L3+Y / x", "Reset");
    guide[n+4] = new ControllerLayout("LT+RT / $", "Reveal eye");
    guide[n+5] = new ControllerLayout("A hold", "Charge then release");
    guide[n+6] = new ControllerLayout("XX / ^", "Wake spires");
    guide[n+7] = new ControllerLayout("YY / %", "Next world");
    return guide;
  }

  String[] getCodeLines() {
    String[] guide = super.getCodeLines();
    guide = java.util.Arrays.copyOf(guide, guide.length + 2);
    guide[guide.length-2] = "! Meteors   @ Moon transit   # Side drift   W Edge dots";
    guide[guide.length-1] = "$ Eye   % World   ^ Spires   & Shark   ( Auto eye " + (autoEye ? "on" : "off");
    return guide;
  }
}
