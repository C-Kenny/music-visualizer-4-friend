/**
 * ReefPortal - a glowing ring in the middle of the 3D reef with a tunnel
 * inside it, and the trip through it.
 *
 * Inside the ring you can see one of two earlier tunnels:
 *   neon      data/shaders/tunnel.glsl (Shader Tunnel scene): rainbow rings and spokes
 *   original  Tunnel.pde (the Original scene): the zooming, twisting XOR tunnel,
 *             tinted with a slowly cycling rainbow
 * They take turns: each trip uses the other one.
 *
 * THE TRIP (press t, or click the right stick; it also goes by itself as a
 * big drop builds up, about 20 s after the scene starts, and every minute or so):
 *   approach  the camera leaves its path and glides into the ring, along a
 *             curve (a cubic Bezier: start, two pull points, the ring). The
 *             ring always turns to face the camera, so the last stretch is
 *             straight in.
 *   inside    the tunnel fills the screen. Timed so a drop usually lands here,
 *             and it stays while the drop's afterglow lasts.
 *   exit      the reef comes back: the camera drifts out of the far side of
 *             the ring while the tunnel fades away over it.
 */
class ReefPortal {
  UnderwaterReefScene reef;
  Reef3DView view;

  final int PHASE_NONE = 0, PHASE_APPROACH = 1, PHASE_INSIDE = 2, PHASE_EXIT = 3;

  // Where it is and how it looks.
  final float PORTAL_Y = 430;
  final float PORTAL_BOB = 25, PORTAL_BOB_RATE = 0.3;
  final float PORTAL_RADIUS = 170, PORTAL_TUBE = 16;
  final int   RING_SEGMENTS = 40, TUBE_SEGMENTS = 8, DISC_SEGMENTS = 40;
  final float TURN_TO_CAMERA_PER_SECOND = 0.6;
  final float RING_SPIN_RATE = 0.25;            // how fast the rainbow runs round the ring
  final float RING_BEAT_FLASH = 0.5;
  final float HALO_SIZE = 3.2;                  // glow around the ring, as a multiple of its radius
  final float HALO_ALPHA = 55;
  final float FOG_SHARE = 0.4;                  // the portal glows through the murk: only this much fog
  final int   PORTAL_TEXTURE_PIXELS = 512;

  // The trip.
  final float APPROACH_SECONDS = 4.5;
  final float APPROACH_LEAD = 450;              // the camera lines up this far in front of the ring
  final float APPROACH_STOP = 30;               // and ends this close (the disc then fills the screen)
  final float INSIDE_SECONDS = 10;
  final float INSIDE_MAX_SECONDS = 20;
  final float INSIDE_AFTERGLOW_HOLD = 0.25;     // stay inside while the drop afterglow is above this
  final float EXIT_SECONDS = 3.0;
  final float EXIT_DRIFT = 700;
  final float TRIP_COOLDOWN_SECONDS = 25;
  final float TRIP_DROP_START = 0.5;            // build-up level that sends the snorkeller in (about 4 s before the drop)
  final float TRIP_DROP_REARM = 0.1;
  final float TRIP_IDLE_SECONDS = 60;           // with no drops, go anyway this often
  final float FIRST_TRIP_SECONDS = 20;          // the first trip comes this soon after the scene starts

  // The tunnels.
  final float NEON_SPEED = 0.35, NEON_BASS_BOOST = 0.9, NEON_INSIDE_BOOST = 2.2;
  final float NEON_TWIST = 1.5, NEON_SPOKES = 12;
  final float ORIGINAL_HUE_RATE = 0.03;         // rainbow turns per second on the original tunnel

  int phase = PHASE_NONE;
  float phaseTime = 0;
  int tripCount = 0;
  boolean tripRequested = false, dropArmed = true;
  float lastTripEnd = FIRST_TRIP_SECONDS - TRIP_IDLE_SECONDS;   // as if the last trip ended long ago

  float x, y, z, yaw;                            // ring centre and which way it faces
  float normalX = 0, normalZ = 1;                // fixed for the length of a trip
  float startX, startY, startZ;
  float ringSpin = 0, neonTravel = 0;

  PShader neonShader;
  ShaderCanvas neonCanvas = new ShaderCanvas();        // full screen, adapts its size
  ShaderCanvas neonFixedCanvas = new ShaderCanvas();   // into our own pictures, always full size
  TunnelBackground originalForPortal, originalForScreen;
  PGraphics portalTexture, screenTunnel;
  boolean tunnelsFailed = false;

  ReefPortal(UnderwaterReefScene reef, Reef3DView view) {
    this.reef = reef;
    this.view = view;
    neonFixedCanvas.pinnedStep = 0;
  }

  boolean useNeon() { return tripCount % 2 == 0; }
  boolean busy() { return phase != PHASE_NONE; }
  boolean drivesCamera() { return phase == PHASE_APPROACH || phase == PHASE_EXIT; }

  void requestTrip() { tripRequested = true; }
  void cancel() { if (phase != PHASE_NONE) endTrip(); }

  void update(float dt, int viewMode) {
    x = reef.worldWidth * 0.5;
    z = reef.WORLD_DEPTH * 0.5;
    y = PORTAL_Y + PORTAL_BOB * sin(reef.time * PORTAL_BOB_RATE);
    ringSpin += dt * RING_SPIN_RATE;
    neonTravel += dt * NEON_SPEED * (1.0 + NEON_BASS_BOOST * reef.smoothBass) * (phase == PHASE_INSIDE ? NEON_INSIDE_BOOST : 1.0);

    if (reef.dropBuild < TRIP_DROP_REARM) dropArmed = true;

    if (phase == PHASE_NONE) {
      // Turn slowly to face the camera, so whenever a trip starts the way in is open.
      float wanted = atan2(view.camX - x, view.camZ - z);
      float change = wanted - yaw;
      while (change > PI) change -= TWO_PI;
      while (change < -PI) change += TWO_PI;
      yaw += change * min(1, dt * TURN_TO_CAMERA_PER_SECOND);

      boolean rested = reef.time - lastTripEnd > TRIP_COOLDOWN_SECONDS;
      boolean dropComing = dropArmed && rested && reef.dropBuild > TRIP_DROP_START;
      boolean longQuiet = reef.time - lastTripEnd > TRIP_IDLE_SECONDS;
      if (tripRequested || dropComing || longQuiet) startTrip();
      tripRequested = false;
      return;
    }

    phaseTime += dt;
    if (phase == PHASE_APPROACH && phaseTime >= APPROACH_SECONDS) {
      phase = PHASE_INSIDE; phaseTime = 0;
    } else if (phase == PHASE_INSIDE) {
      boolean afterglowHolds = reef.dropAfterglow > INSIDE_AFTERGLOW_HOLD && phaseTime < INSIDE_MAX_SECONDS;
      if (phaseTime >= INSIDE_SECONDS && !afterglowHolds) { phase = PHASE_EXIT; phaseTime = 0; }
    } else if (phase == PHASE_EXIT && phaseTime >= EXIT_SECONDS) {
      endTrip();
    }
  }

  void startTrip() {
    phase = PHASE_APPROACH;
    phaseTime = 0;
    dropArmed = false;
    startX = view.camX; startY = view.camY; startZ = view.camZ;
    normalX = sin(yaw); normalZ = cos(yaw);
    println("[Reef] into the portal (" + (useNeon() ? "neon" : "original") + " tunnel)");
  }

  void endTrip() {
    phase = PHASE_NONE;
    phaseTime = 0;
    tripCount++;
    lastTripEnd = reef.time;
  }

  float smooth(float t) {
    t = constrain(t, 0, 1);
    return t * t * (3 - 2 * t);
  }

  // Sets view.cam* and view.look* while the trip is steering.
  void steerCamera() {
    if (phase == PHASE_APPROACH) {
      float t = smooth(phaseTime / APPROACH_SECONDS);
      float leadX = x + normalX * APPROACH_LEAD, leadZ = z + normalZ * APPROACH_LEAD;
      float endX = x + normalX * APPROACH_STOP, endZ = z + normalZ * APPROACH_STOP;
      float pullX = lerp(startX, x, 0.35), pullY = lerp(startY, y, 0.35) - 60, pullZ = lerp(startZ, z, 0.35);
      view.camX = reef.bezierPoint(startX, pullX, leadX, endX, t);
      view.camY = reef.bezierPoint(startY, pullY, y, y, t);
      view.camZ = reef.bezierPoint(startZ, pullZ, leadZ, endZ, t);
      view.lookX = x - normalX * 300; view.lookY = y; view.lookZ = z - normalZ * 300;
    } else if (phase == PHASE_EXIT) {
      float out = APPROACH_STOP + EXIT_DRIFT * smooth(phaseTime / EXIT_SECONDS);
      view.camX = x - normalX * out; view.camY = y; view.camZ = z - normalZ * out;
      view.lookX = x - normalX * (out + 1000); view.lookY = y; view.lookZ = z - normalZ * (out + 1000);
    }
  }

  // ---- the tunnels -----------------------------------------------------------------------

  boolean loadTunnels() {
    if (tunnelsFailed) return false;
    try {
      if (neonShader == null) {
        neonShader = loadShader("shaders/tunnel.glsl");
        originalForPortal = new TunnelBackground();
        originalForScreen = new TunnelBackground();
      }
      return true;
    } catch (RuntimeException e) {
      println("[ReefPortal] tunnel failed to load, no portal: " + e.getMessage());
      tunnelsFailed = true;
      return false;
    }
  }

  void paintNeon(PGraphics target, ShaderCanvas canvas) {
    neonShader.set("u_travel", neonTravel);
    neonShader.set("p_twist", NEON_TWIST);
    neonShader.set("p_spokes", NEON_SPOKES);
    canvas.draw(target, neonShader, null);
  }

  void paintOriginal(PGraphics target, TunnelBackground tunnel) {
    int rainbow = java.awt.Color.HSBtoRGB((reef.time * ORIGINAL_HUE_RATE) % 1.0, 0.65, 1.0);
    target.tint(0xFF000000 | rainbow);
    tunnel.drawBackground(target);
    target.noTint();
  }

  // The tunnel that the next trip goes into, as a square picture for the disc.
  void refreshPortalTexture() {
    if (portalTexture == null) portalTexture = createGraphics(PORTAL_TEXTURE_PIXELS, PORTAL_TEXTURE_PIXELS, P2D);
    portalTexture.beginDraw();
    portalTexture.background(0);
    if (useNeon()) paintNeon(portalTexture, neonFixedCanvas);
    else           paintOriginal(portalTexture, originalForPortal);
    portalTexture.endDraw();
  }

  // Inside: the tunnel fills the whole picture.
  void drawInside(PGraphics pg) {
    if (!loadTunnels()) return;
    pg.background(0);
    if (useNeon()) {
      paintNeon(pg, neonCanvas);
    } else {
      paintOriginal(pg, originalForScreen);
    }
  }

  // Exit: the tunnel over the reef, fading out.
  void drawExitFade(PGraphics pg) {
    if (!loadTunnels()) return;
    float fade = 1.0 - smooth(phaseTime / EXIT_SECONDS);
    if (fade <= 0.01) return;
    if (screenTunnel == null || screenTunnel.width != pg.width || screenTunnel.height != pg.height) {
      screenTunnel = createGraphics(pg.width, pg.height, P2D);
    }
    screenTunnel.beginDraw();
    screenTunnel.background(0);
    if (useNeon()) paintNeon(screenTunnel, neonFixedCanvas);
    else           paintOriginal(screenTunnel, originalForScreen);
    screenTunnel.endDraw();
    pg.tint(255, 255 * fade);
    pg.image(screenTunnel, 0, 0, pg.width, pg.height);
    pg.noTint();
  }

  // ---- the ring in the reef ------------------------------------------------------------------

  // The solid parts (ring and the tunnel disc), in the 3D pass.
  void drawRing(PGraphics pg) {
    if (!loadTunnels()) return;
    refreshPortalTexture();
    float fog = view.fogAt(view.distanceTo(x, y, z)) * FOG_SHARE;
    int fogColour = view.waterSeenAt(y);
    float flash = 1.0 + RING_BEAT_FLASH * reef.beatKick;

    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.rotateY(yaw);
    pg.noStroke();

    // The disc: a circle cut out of the square tunnel picture.
    pg.textureMode(NORMAL);
    pg.beginShape(TRIANGLE_FAN);
    pg.texture(portalTexture);
    int veil = lerpColor(0xFFFFFFFF, fogColour, fog);
    pg.tint(veil);
    pg.vertex(0, 0, 0, 0.5, 0.5);
    for (int k = 0; k <= DISC_SEGMENTS; k++) {
      float a = TWO_PI * k / DISC_SEGMENTS;
      pg.vertex(cos(a) * PORTAL_RADIUS, sin(a) * PORTAL_RADIUS, 0, 0.5 + 0.5 * cos(a), 0.5 + 0.5 * sin(a));
    }
    pg.endShape();
    pg.noTint();

    // The ring: a doughnut (torus). A point on it is a circle of radius
    // PORTAL_TUBE swept round a bigger circle of radius PORTAL_RADIUS.
    for (int i = 0; i < RING_SEGMENTS; i++) {
      pg.beginShape(TRIANGLE_STRIP);
      for (int j = 0; j <= TUBE_SEGMENTS; j++) {
        for (int k = 0; k <= 1; k++) {
          float around = TWO_PI * (i + k) / RING_SEGMENTS;
          float tubeAngle = TWO_PI * j / TUBE_SEGMENTS;
          float reach = PORTAL_RADIUS + PORTAL_TUBE * cos(tubeAngle);
          int rainbow = java.awt.Color.HSBtoRGB(((i + k) / float(RING_SEGMENTS) + ringSpin) % 1.0, 0.7, 1.0);
          float bright = (0.75 + 0.25 * cos(tubeAngle)) * flash;
          int c = reef.sprites.shade(0xFF000000 | rainbow, bright, 0);
          pg.fill(lerpColor(c, fogColour, fog));
          pg.vertex(cos(around) * reach, sin(around) * reach, PORTAL_TUBE * sin(tubeAngle));
        }
      }
      pg.endShape();
    }
    pg.popMatrix();
  }

  // A soft glow around the ring, in the see-through pass (added light, no depth).
  void drawHalo(PGraphics pg) {
    if (tunnelsFailed) return;
    float fog = view.fogAt(view.distanceTo(x, y, z)) * FOG_SHARE;
    int rainbow = java.awt.Color.HSBtoRGB(ringSpin % 1.0, 0.5, 1.0);
    pg.pushMatrix();
    pg.translate(x, y, z);
    pg.rotateY(view.faceCamera(x, z));
    pg.blendMode(ADD);
    pg.noStroke();
    for (int g = 3; g >= 1; g--) {
      float size = PORTAL_RADIUS * 2 * (1 + (HALO_SIZE - 1) * g / 3.0);
      pg.fill((rainbow >> 16) & 0xFF, (rainbow >> 8) & 0xFF, rainbow & 0xFF,
              HALO_ALPHA / g * (1.0 - fog) * (1.0 + RING_BEAT_FLASH * reef.beatKick));
      pg.ellipse(0, 0, size, size);
    }
    pg.blendMode(BLEND);
    pg.popMatrix();
  }
}
