// Gravity Strings - anchor strings sag under simulated gravity.
// Extended: sacred-geometry attractors, multi-body wells, cradle presets,
// skybox, gravity ripples, magnetic dipole mode, tethered solids.

class GravityStringsScene implements IScene {
  int   numAnchors    = 8;
  int   subdivisions  = 32;
  float phase         = 0;
  float pulse         = 0;
  float rotation      = 0;
  float rotationSpeed = 0.002;
  float gravity       = 1.0;

  // Per-skip sag physics
  static final int MAX_SKIP = 10;
  float[] sag    = new float[MAX_SKIP];
  float[] sagVel = new float[MAX_SKIP];
  static final float SPRING_K  = 0.03;
  static final float DAMPING   = 0.93;
  static final float SAG_SCALE = 0.14;
  static final float STEP_ROUNDING_SLACK = 0.001;  // float sums of 1/144 s land a hair under whole steps
  static final int MAX_SAG_CATCH_UP_TICKS = 4;  // after a long hitch, do not replay more than this
  int fixedStepsDone = 0;                         // 60 Hz sag physics steps run since the scene started

  // Feature toggles
  int     shapeIdx       = 0;        // 0=ring,1=tetra,2=cube,3=octa,4=dodeca,5=icosa
  String[] shapeNames    = {"Ring","Tetra","Cube","Octa","Dodeca","Icosa","Hexagram","JacobsLadder"};
  int     presetIdx      = 0;        // connection topology (overrides skip pattern)
  String[] presetNames   = {"AllSkips","Adjacent","Star","Hexagram","JacobsLadder","AllPairs"};
  int     wellCount      = 0;        // 0..4 orbiting gravity wells
  boolean magneticMode   = false;    // sag → curl around midpoint
  boolean tetheredSolids = false;    // small platonic at midpoints
  boolean skyboxOn       = false;
  int     skyboxIdx      = 0;
  // Whatever is installed (generated auto_* always present; user/venue packs
  // and dev-machine bundled packs discovered at construction).
  String[] SKYBOXES = discoverSkyboxNames();
  Skybox skybox;
  float camRotY = 0, camRotX = 0.1;

  // ── Hands-off show (asked 2026-12-19: fun with the controller, stale when
  // only watched). Three things take over while nobody moves the sticks:
  //  - Phrase director: every 4 beats one change of the kind the controller
  //    makes (spread between the anchors, anchor count, shape, string pattern,
  //    wells, magnetic); every 8 beats two at once.
  //  - Gravity follows loudness: quiet parts float, loud parts sag.
  //  - Instruments pluck their own strings: kick the long ones, snare the
  //    middle ones, hats shimmer the short ones (instead of one identical
  //    pluck of every string on every beat).
  // Moving a stick hands control back for HANDS_OFF_SECONDS.
  static final int   BEATS_PER_PHRASE    = 4;
  static final int   PHRASES_PER_SECTION = 2;      // every 8 beats: a bigger change
  static final float STICK_DEADZONE      = 0.08;   // match Controller.read, including web input
  static final float HANDS_OFF_SECONDS   = 4;
  static final float SPREAD_NARROWEST = 0.62, SPREAD_WIDEST = 1.22;   // anchor ring radius x
  static final float SPREAD_GLIDE     = 0.025;    // ease() rate toward a new spread
  static final float QUIET_GRAVITY = 0.35, LOUD_GRAVITY = 2.6;
  static final float LOUDNESS_FOLLOW = 0.03;      // ease() rate: follows sections, not single hits
  static final float LOUDNESS_FULL   = 0.55;      // master level that counts as fully loud
  static final float KICK_PLUCK = 2.4, SNARE_PLUCK = 1.6, HATS_PLUCK = 0.7;
  static final float BEAT_PLUCK_HANDS_OFF = 0.9;  // the beat still nudges every string a little
  int   beatsThisPhrase = 0, phrasesDone = 0;
  float secondsSinceStick = HANDS_OFF_SECONDS;    // start hands-off
  boolean steeringAnchors = false;
  float anchorSpread = 1, anchorSpreadTarget = 1;
  float loudness = 0;
  String lastChange = "";

  // Wells
  float wellPhase = 0, wellSpin = 0.012;
  float wellPolarity = 1.0;          // flips on beat for snap reformation

  // Ripples
  static final int MAX_RIPPLES = 8;
  float[] rippleR = new float[MAX_RIPPLES];
  float[] rippleAge = new float[MAX_RIPPLES];
  int rippleHead = 0;

  // Cached (i,j) pair list - pairsForPreset() only rebuilds when the topology
  // preset or anchor count actually changes, instead of every frame.
  int   pairsCachePreset  = -1;
  int   pairsCacheAnchors = -1;
  int[][] pairsCache;

  // sin(t*PI*h) depends only on subdivision index s and harmonic h, both
  // fixed per-scene (subdivisions never changes, harmonics capped at
  // MAX_SKIP) - precompute once instead of recomputing every subdivision of
  // every string every frame. sinTPi[s] = sin(t*PI), the h-independent term
  // used for the sag envelope.
  float[]   sinTPi;
  float[][] sinTPiH;

  GravityStringsScene() {
    sinTPi  = new float[subdivisions + 1];
    sinTPiH = new float[subdivisions + 1][MAX_SKIP + 1];
    for (int s = 0; s <= subdivisions; s++) {
      float t = (float)s / subdivisions;
      sinTPi[s] = sin(t * PI);
      for (int h = 1; h <= MAX_SKIP; h++) {
        sinTPiH[s][h] = sin(t * PI * h);
      }
    }
  }

  // Small point-cloud + midpoint result shared by a string's halo and color
  // draw passes so the subdivision loop only runs once per pair per frame.
  class StringPath {
    float[] pts;      // interleaved x,y, (subdivisions+1) vertices
    float   tetherX, tetherY;
  }
  // One path, refilled for each pair: a pair's path is drawn before the next
  // pair is built, so nothing needs its own copy (was 20 KB of garbage a frame).
  StringPath reusedPath = new StringPath();
  float[] anchorX = new float[0], anchorY = new float[0];
  float[] wellX = new float[0], wellY = new float[0];

  void applyController(Controller c) {
    float ly = constrain(map(c.ly, 0, height, -1, 1), -1, 1);
    float rx = constrain(map(c.rx, 0, width, -1, 1), -1, 1);
    boolean movingRight = abs(rx) >= STICK_DEADZONE;
    boolean touched = abs(ly) >= STICK_DEADZONE || movingRight
      || c.aJustPressed || c.bJustPressed || c.xJustPressed || c.yJustPressed
      || c.leftStickClickJustPressed || c.rightStickClickJustPressed;
    if (touched) secondsSinceStick = 0;
    if (handsOn()) {
      gravity = map(ly, -1, 1, 3.0, 0.1);
      // All layouts use numAnchors. Only a right-stick gesture should
      // override a shape's native count. Apply centre once on release.
      if (movingRight || steeringAnchors)
        numAnchors = round(map(movingRight ? rx : 0, -1, 1, 4, 14));
    }
    steeringAnchors = movingRight;

    // LT/RT: well count + spin
    if (c.rt > 0.5) wellSpin = lerp(wellSpin, 0.04, 0.05);
    else            wellSpin = lerp(wellSpin, 0.012, 0.05);

    if (c.aJustPressed) pluck(2.5);
    if (c.bJustPressed) wellCount = (wellCount + 1) % 5;
    if (c.yJustPressed) magneticMode = !magneticMode;
    if (c.xJustPressed) tetheredSolids = !tetheredSolids;
    if (c.leftStickClickJustPressed)  cycleShape(-1);
    if (c.rightStickClickJustPressed) cycleShape(+1);
    // Project convention: dpad left/right cycles background/skybox
    if (c.dpadRightJustPressed) { skyboxIdx = (skyboxIdx + 1) % SKYBOXES.length; skybox = null; skyboxOn = true; }
    if (c.dpadLeftJustPressed)  { skyboxIdx = (skyboxIdx - 1 + SKYBOXES.length) % SKYBOXES.length; skybox = null; skyboxOn = true; }
  }

  void cycleShape(int d) {
    shapeIdx = (shapeIdx + d + shapeNames.length) % shapeNames.length;
    presetIdx = shapeIdx == 0 ? presetIdx : 0;
    numAnchors = anchorCountForShape(shapeIdx, numAnchors);
  }

  int anchorCountForShape(int idx, int fallback) {
    switch(idx) {
      case 1: return 4;   // tetra
      case 2: return 8;   // cube vertices
      case 3: return 6;   // octa
      case 4: return 12;  // dodeca-ish (subset)
      case 5: return 12;  // icosa
      case 6: return 6;   // hexagram
      case 7: return 8;   // ladder
      default: return constrain(fallback, 4, 14);
    }
  }

  void pluck(float strength) {
    for (int i = 0; i < MAX_SKIP; i++) sagVel[i] -= strength + i * 0.2;
  }

  boolean handsOn() { return secondsSinceStick < HANDS_OFF_SECONDS; }

  // Pluck only strings whose skip (how many anchors they span) lies in
  // [fromShare, toShare] of the longest: 0 = shortest, 1 = longest.
  void pluckRange(float strength, float fromShare, float toShare) {
    int longest = max(1, numAnchors / 2);
    int first = constrain(round(fromShare * (longest - 1)), 0, MAX_SKIP - 1);
    int last  = constrain(round(toShare   * (longest - 1)), first, MAX_SKIP - 1);
    for (int i = first; i <= last; i++) sagVel[i] -= strength;
  }

  // Called on each beat while hands-off: counts beats into phrases and makes
  // one change per phrase, two at the start of an 8-beat section.
  void directPhrase() {
    if (++beatsThisPhrase < BEATS_PER_PHRASE) return;
    beatsThisPhrase = 0;
    phrasesDone++;
    boolean section = phrasesDone % PHRASES_PER_SECTION == 0;
    lastChange = makeChange(-1);
    if (section) lastChange += " + " + makeChange(lastChangeKind);
  }

  int lastChangeKind = -1;
  static final int CHANGE_KINDS = 6;
  // One random change, not the same kind as `avoid`; returns a HUD label.
  String makeChange(int avoid) {
    int kind;
    do kind = (int)random(CHANGE_KINDS); while (kind == avoid || kind == lastChangeKind && random(1) < 0.7);
    lastChangeKind = kind;
    switch (kind) {
      case 0:
        anchorSpreadTarget = random(SPREAD_NARROWEST, SPREAD_WIDEST);
        return "spread " + nf(anchorSpreadTarget, 1, 2);
      case 1:
        if (shapeIdx == 0) { numAnchors = constrain(numAnchors + (random(1) < 0.5 ? -2 : 2), 4, 14); return "anchors " + numAnchors; }
        cycleShape(+1);
        return "shape " + shapeNames[shapeIdx];
      case 2:
        cycleShape(random(1) < 0.5 ? -1 : 1);
        return "shape " + shapeNames[shapeIdx];
      case 3:
        presetIdx = (presetIdx + 1 + (int)random(presetNames.length - 1)) % presetNames.length;
        return "strings " + presetNames[presetIdx];
      case 4:
        wellCount = (wellCount + 1 + (int)random(3)) % 5;
        return "wells " + wellCount;
      default:
        magneticMode = !magneticMode;
        return "magnetic " + (magneticMode ? "on" : "off");
    }
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Gravity Strings (extended) ===",
      "",
      "shape: " + shapeNames[shapeIdx] + "   wells: " + wellCount,
      "magnetic: " + magneticMode + "   tethered: " + tetheredSolids,
      "skybox: " + (skyboxOn ? SKYBOXES[skyboxIdx] : "off"),
      "",
      "sag_vel += gravity*0.02 - sag*0.03;  sag_vel *= 0.93",
      "ripple boosts sag where midpoint distance ≈ ripple radius",
      "wells: orbit center; their net pull warps sag direction"
    };
  }

  boolean rendersEveryFrame() { return true; }

  void drawScene(PGraphics pg) {
    // Skybox first (P3D buffer expected)
    if (skyboxOn) drawSkyboxBg(pg);
    else pg.background(0);

    // Audio + beat
    secondsSinceStick += frameClock.frameSeconds;
    boolean handsOff = !handsOn();
    if (beatOnce()) {
      pulse = 1.0;
      rotation += 0.08;
      // Hands-off the instruments below do most of the plucking.
      pluck(handsOff ? BEAT_PLUCK_HANDS_OFF : 2.2);
      spawnRipple(min(pg.width, pg.height) * 0.05);
      wellPolarity = -wellPolarity;
      if (handsOff) directPhrase();
    }
    if (handsOff) {
      if (newTick()) {
        if (analyzer.kick.hit)  pluckRange(KICK_PLUCK,  0.6, 1.0);   // long strings
        if (analyzer.snare.hit) pluckRange(SNARE_PLUCK, 0.3, 0.7);   // middle
        if (analyzer.hats.hit)  pluckRange(HATS_PLUCK,  0.0, 0.3);   // short
      }
      loudness = lerp(loudness, constrain(analyzer.master / LOUDNESS_FULL, 0, 1), ease(LOUDNESS_FOLLOW));
      gravity = lerp(QUIET_GRAVITY, LOUD_GRAVITY, loudness);
    }
    anchorSpread = lerp(anchorSpread, handsOff ? anchorSpreadTarget : 1, ease(SPREAD_GLIDE));

    // Sag physics: one fixed 60 Hz step per 1/60 s of scene time, not scaled steps per
    // drawn frame. The spring is stiff and clamped, so scaled small steps
    // settle somewhere else than the tuned 60 fps steps did (strings looked
    // flat at 144 fps). Steps missed during a slow frame are caught up.
    int maxSkip = numAnchors / 2;
    int stepsDue = fixedStepsDue();
    for (int step = 0; step < stepsDue; step++) stepSagPhysics(maxSkip);

    pulse    *= decay(0.88);
    phase    += stepAt60(0.04);
    rotation += stepAt60(rotationSpeed);
    wellPhase += stepAt60(wellSpin);

    // Update ripples
    for (int i = 0; i < MAX_RIPPLES; i++) {
      if (rippleAge[i] > 0) {
        rippleR[i] += stepAt60(8.0 + analyzer.bass * 4.0);
        rippleAge[i] -= stepAt60(1.0);
      }
    }

    // Anchor positions
    float baseRadius = min(pg.width, pg.height) * 0.38;
    float r = baseRadius * anchorSpread * (1.0 + pulse * 0.08);
    // Exact-size buffers kept between frames (code below reads .length), new
    // only when the anchor or well count changes: no garbage per frame.
    if (anchorX.length != numAnchors) { anchorX = new float[numAnchors]; anchorY = new float[numAnchors]; }
    if (wellX.length != wellCount)    { wellX = new float[wellCount];    wellY = new float[wellCount]; }
    float[] ax = anchorX;
    float[] ay = anchorY;
    layoutAnchors(pg, ax, ay, r);

    // Wells
    float[] wx = wellX, wy = wellY;
    for (int w = 0; w < wellCount; w++) {
      float a = wellPhase + TWO_PI * w / max(1, wellCount);
      float wr = baseRadius * 0.45;
      wx[w] = pg.width  / 2.0 + cos(a) * wr;
      wy[w] = pg.height / 2.0 + sin(a) * wr;
    }

    // Strings - preset selects which (i,j) pairs. Cached: only rebuild when
    // the topology preset or anchor count changes, not every frame.
    if (presetIdx != pairsCachePreset || numAnchors != pairsCacheAnchors) {
      pairsCache = pairsForPreset(presetIdx, numAnchors);
      pairsCachePreset  = presetIdx;
      pairsCacheAnchors = numAnchors;
    }
    int[][] pairs = pairsCache;

    // HSB colorMode set once for the whole loop - color() below returns a
    // fully-resolved packed color regardless of ambient mode, so stroke()
    // doesn't need colorMode toggled back and forth per pair.
    pg.colorMode(HSB, 360, 255, 255, 255);
    pg.noFill();
    for (int p = 0; p < pairs.length; p++) {
      int i = pairs[p][0], j = pairs[p][1];
      int skip = ((j - i) + numAnchors) % numAnchors;
      if (skip > maxSkip) skip = maxSkip;
      skip = max(1, skip);
      int band = (p * 7) % analyzer.spectrum.length;
      float bandAmp = analyzer.spectrum[band] * 3.0;

      float hue    = map(skip, 1, maxSkip, 270, 180);
      float alpha  = map(skip, 1, maxSkip, 240, 160);
      float weight = map(skip, 1, maxSkip, 4.0, 1.8);
      int strokeColor = pg.color((int)hue, 210, 255, (int)alpha);

      StringPath path = buildStringPath(pg, ax[i], ay[i], ax[j], ay[j], bandAmp, skip, i,
                 sag[max(0, min(MAX_SKIP - 1, skip - 1))], wx, wy);
      if (path == null) continue;

      // Dark halo pass for skybox contrast
      pg.stroke(0, 0, 0, 180);
      pg.strokeWeight(weight + 2.5);
      drawPath(pg, path.pts);

      // Colored stroke on top
      pg.stroke(strokeColor);
      pg.strokeWeight(weight);
      drawPath(pg, path.pts);

      if (tetheredSolids) {
        drawTetheredSolid(pg, path.tetherX, path.tetherY, 8 + skip * 2, skip);
      }
    }
    pg.colorMode(RGB, 255);

    // Anchors
    pg.noStroke();
    for (int i = 0; i < numAnchors; i++) {
      float glow = 6 + pulse * 22;
      pg.fill(255, 220, 80, 70);
      pg.ellipse(ax[i], ay[i], glow * 2, glow * 2);
      pg.fill(255, 240, 160);
      pg.ellipse(ax[i], ay[i], glow * 0.4, glow * 0.4);
    }

    // Wells visual
    pg.noStroke();
    for (int w = 0; w < wellCount; w++) {
      float pol = (w % 2 == 0) ? wellPolarity : -wellPolarity;
      if (pol > 0) pg.fill(120, 180, 255, 180); else pg.fill(255, 110, 140, 180);
      pg.ellipse(wx[w], wy[w], 14, 14);
      pg.noFill();
      // Ring stroke tracks the same polarity color used above - no need to
      // read the pixel back off the GPU buffer (pg.get() every well every
      // frame is a slow readback); red channel of that fill is 120 or 255.
      pg.stroke(pol > 0 ? 120 : 255, 200);
      pg.strokeWeight(1.0);
      pg.ellipse(wx[w], wy[w], 26 + pulse * 12, 26 + pulse * 12);
    }

    // Ripples still move the strings without drawing a pulse over them.
    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    sceneHUD(pg, "Gravity Strings", new String[]{
      shapeNames[shapeIdx] + " | wells " + wellCount + " | mag " + (magneticMode?"on":"off") + " | tether " + (tetheredSolids?"on":"off"),
      "g " + nf(gravity,1,2) + " | anchors " + numAnchors + " | sky " + (skyboxOn ? SKYBOXES[skyboxIdx] : "off"),
      handsOn() ? "controller: auto show resumes " + ceil(HANDS_OFF_SECONDS - secondsSinceStick) + " s after the sticks rest"
                : "auto show: beat " + (beatsThisPhrase + 1) + "/" + BEATS_PER_PHRASE + (lastChange.isEmpty() ? "" : " | last: " + lastChange)
    });
  }

  // How many fixed 60 Hz steps are due this frame: one per 1/60 s of scene
  // time, counted from the scene start, so runs at any frame rate step at the
  // same moments. A restarted scene clock starts the count again.
  int fixedStepsDue() {
    int stepsByNow = floor(sceneSeconds() * TUNED_AT_FPS + STEP_ROUNDING_SLACK);
    if (stepsByNow < fixedStepsDone) fixedStepsDone = 0;
    int due = min(stepsByNow - fixedStepsDone, MAX_SAG_CATCH_UP_TICKS);
    fixedStepsDone = stepsByNow;
    return due;
  }

  // One 60 Hz tick of the sag spring, with the numbers it was tuned at.
  void stepSagPhysics(int maxSkip) {
    for (int si = 0; si < maxSkip; si++) {
      sagVel[si] += gravity * 0.02;
      sagVel[si] -= sag[si] * SPRING_K;
      sagVel[si] *= DAMPING;  // fps-ok: fixed 60 Hz tick step
      sag[si] += sagVel[si];
      sag[si] = constrain(sag[si], -4.0, 4.0);
    }
  }

  void layoutAnchors(PGraphics pg, float[] ax, float[] ay, float r) {
    float cx = pg.width / 2.0, cy = pg.height / 2.0;
    if (shapeIdx == 6) {
      // hexagram = two interlocking triangles, 6 anchors
      for (int i = 0; i < numAnchors; i++) {
        float a = TWO_PI * i / numAnchors + rotation + (i % 2) * PI / numAnchors;
        ax[i] = cx + cos(a) * r;
        ay[i] = cy + sin(a) * r;
      }
    } else if (shapeIdx == 7) {
      // jacobs ladder: zigzag along vertical axis
      for (int i = 0; i < numAnchors; i++) {
        float t = (float)i / max(1, numAnchors - 1);
        ax[i] = cx + ((i % 2 == 0) ? -r * 0.6 : r * 0.6);
        ay[i] = cy - r + t * r * 2;
      }
    } else {
      // Default ring layout for shape 0..5 (platonic projections approximated as tilted rings)
      float tilt = shapeIdx * 0.18;
      for (int i = 0; i < numAnchors; i++) {
        float a = TWO_PI * i / numAnchors + rotation;
        float bx = cos(a) * r;
        float by = sin(a) * r * cos(tilt);
        ax[i] = cx + bx;
        ay[i] = cy + by + sin(a) * sin(tilt) * r * 0.3;
      }
    }
  }

  int[][] pairsForPreset(int idx, int n) {
    java.util.ArrayList<int[]> out = new java.util.ArrayList<int[]>();
    int maxSkip = n / 2;
    switch (idx) {
      case 1: // adjacent only
        for (int i = 0; i < n; i++) out.add(new int[]{i, (i + 1) % n});
        break;
      case 2: // star - every-other
        for (int i = 0; i < n; i++) out.add(new int[]{i, (i + 2) % n});
        break;
      case 3: // hexagram-ish - skip n/3
        for (int i = 0; i < n; i++) out.add(new int[]{i, (i + max(1, n / 3)) % n});
        break;
      case 4: // jacobs ladder - adjacent + cross rungs
        for (int i = 0; i < n - 1; i++) out.add(new int[]{i, i + 1});
        for (int i = 0; i < n - 2; i += 2) out.add(new int[]{i, i + 2});
        break;
      case 5: // all pairs
        for (int i = 0; i < n; i++)
          for (int j = i + 1; j < n; j++) out.add(new int[]{i, j});
        break;
      default: // all skip levels (original behaviour)
        for (int skip = 1; skip <= maxSkip; skip++)
          for (int i = 0; i < n; i++) out.add(new int[]{i, (i + skip) % n});
    }
    int[][] arr = new int[out.size()][];
    for (int i = 0; i < arr.length; i++) arr[i] = out.get(i);
    return arr;
  }

  void spawnRipple(float startR) {
    rippleR[rippleHead] = startR;
    rippleAge[rippleHead] = 60;
    rippleHead = (rippleHead + 1) % MAX_RIPPLES;
  }

  void drawSkyboxBg(PGraphics pg) {
    if (skybox == null) {
      skybox = new Skybox();
      loadSkyboxByName(skybox, SKYBOXES[skyboxIdx]);
    }
    pg.background(0);
    camRotY += stepAt60(0.0008 + analyzer.bass * 0.002);
    pg.pushMatrix();
    pg.translate(pg.width / 2, pg.height / 2);
    pg.rotateX(camRotX);
    pg.rotateY(camRotY);
    skybox.draw(pg);
    pg.popMatrix();
    pg.blendMode(BLEND);
  }

  // Compute one string's sagged/vibrating point path once (sag, ripple
  // boost, well-warped sag direction, optional magnetic curl). Shared by
  // the halo and color draw passes so the subdivision loop runs once per
  // pair per frame instead of twice.
  StringPath buildStringPath(PGraphics pg, float x1, float y1, float x2, float y2,
                  float amplitude, int skip, int index, float sagOffset,
                  float[] wx, float[] wy) {
    float dx = x2 - x1, dy = y2 - y1;
    float len = sqrt(dx * dx + dy * dy);
    if (len < 0.001) return null;

    float nx = -dy / len, ny = dx / len;        // perpendicular unit
    float mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;

    // Well influence: net pull direction at midpoint
    float pullX = 0, pullY = 1;                 // default = down
    if (wx.length > 0) {
      float sxw = 0, syw = 0;
      for (int w = 0; w < wx.length; w++) {
        float pol = (w % 2 == 0) ? wellPolarity : -wellPolarity;
        float vx = wx[w] - mx, vy = wy[w] - my;
        float d = max(20, sqrt(vx * vx + vy * vy));
        sxw += pol * vx / d;
        syw += pol * vy / d;
      }
      float pl = max(0.001, sqrt(sxw * sxw + syw * syw));
      pullX = sxw / pl;
      pullY = syw / pl;
    }

    // Ripple boost: amplifies sag if midpoint near ripple radius
    float rippleBoost = 0;
    float cx = pg.width / 2.0, cy = pg.height / 2.0;
    float distFromCenter = sqrt((mx - cx) * (mx - cx) + (my - cy) * (my - cy));
    for (int i = 0; i < MAX_RIPPLES; i++) {
      if (rippleAge[i] > 0) {
        float d = abs(distFromCenter - rippleR[i]);
        if (d < 80) rippleBoost += (1.0 - d / 80.0) * (rippleAge[i] / 60.0) * 1.5;
      }
    }

    float phaseOff = phase * (1 + skip * 0.3) + index * 0.5;

    StringPath path = reusedPath;
    int coordinateCount = (subdivisions + 1) * 2;
    if (path.pts == null || path.pts.length != coordinateCount) path.pts = new float[coordinateCount];
    for (int s = 0; s <= subdivisions; s++) {
      float t  = (float)s / subdivisions;
      float bx = lerp(x1, x2, t);
      float by = lerp(y1, y2, t);

      // Lateral standing-wave vibration. sin(t*PI*h) is precomputed
      // (sinTPiH) - only sin(phaseOff*h) is genuinely frame-dependent.
      float vib = 0;
      for (int h = 1; h <= skip; h++) {
        vib += sinTPiH[s][h] * sin(phaseOff * h) * amplitude / h;
      }

      // Sag envelope (max at midpoint), boosted by ripples
      float env = sinTPi[s];
      float sagMag = env * sagOffset * len * SAG_SCALE * (1.0 + rippleBoost);

      float ox, oy;
      if (magneticMode) {
        // Curl: sag rotates around midpoint as standing wave
        float curl = sin(t * TWO_PI + phase * 2.0) * sagOffset * len * SAG_SCALE * 0.6;
        ox = nx * (vib + curl);
        oy = ny * (vib + curl);
      } else {
        ox = nx * vib + pullX * sagMag;
        oy = ny * vib + pullY * sagMag;
      }
      path.pts[s * 2]     = bx + ox;
      path.pts[s * 2 + 1] = by + oy;
    }

    float sagMid = sagOffset * len * SAG_SCALE * (1.0 + rippleBoost);
    path.tetherX = mx + pullX * sagMid;
    path.tetherY = my + pullY * sagMid;
    return path;
  }

  void drawPath(PGraphics pg, float[] pts) {
    pg.beginShape();
    for (int s = 0; s < pts.length; s += 2) pg.vertex(pts[s], pts[s + 1]);
    pg.endShape();
  }

  void drawTetheredSolid(PGraphics pg, float x, float y, float r, int sides) {
    pg.noFill();
    pg.stroke(255, 255, 255, 160);
    pg.strokeWeight(1.0);
    pg.beginShape();
    int n = constrain(sides + 2, 3, 8);
    for (int i = 0; i < n; i++) {
      float a = TWO_PI * i / n + phase * 0.5;
      pg.vertex(x + cos(a) * r, y + sin(a) * r);
    }
    pg.endShape(CLOSE);
  }

  void onEnter() {
    background(0);
    // Open on a different solid and let the director respond on beat two.
    cycleShape(1 + (int)random(shapeNames.length - 1));
    beatsThisPhrase = BEATS_PER_PHRASE - 2; phrasesDone = 0; lastChange = "";
    steeringAnchors = false;
    secondsSinceStick = HANDS_OFF_SECONDS;
  }
  void onExit() {}

  void handleKey(char k) {
    if ("[]mMoOtTwW".indexOf(k) >= 0) secondsSinceStick = 0;   // a manual change: the auto show waits
    if      (k == '[') cycleShape(-1);
    else if (k == ']') cycleShape(+1);
    else if (k == 'm' || k == 'M') magneticMode = !magneticMode;
    else if (k == 't' || k == 'T') tetheredSolids = !tetheredSolids;
    else if (k == 'w' || k == 'W') wellCount = (wellCount + 1) % 5;
    else if (k == 'k' || k == 'K') { skyboxOn = !skyboxOn; }
    else if (k == 'n' || k == 'N') { skyboxIdx = (skyboxIdx + 1) % SKYBOXES.length; skybox = null; }
    else if (k == 'o' || k == 'O') presetIdx = (presetIdx + 1) % presetNames.length;
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {
      new ControllerLayout("LStick ↕", "Gravity strength"),
      new ControllerLayout("RStick ↔", "Anchor count (4-14)"),
      new ControllerLayout("A", "Pluck"),
      new ControllerLayout("B", "Cycle gravity wells (0-4)"),
      new ControllerLayout("Y", "Toggle magnetic mode"),
      new ControllerLayout("X", "Toggle tethered solids"),
      new ControllerLayout("L3/R3", "Cycle anchor shape"),
      new ControllerLayout("D-pad ←→", "Cycle skybox")
    };
  }
}
