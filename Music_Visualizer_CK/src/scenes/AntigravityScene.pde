class AntigravityScene implements IScene {
  float gravity = -1.5;
  float wind = 0.0;
  float baseSpawningSpeed = 1.0;
  int paletteIndex = 0;
  float hueOffset = 0;
  float pulseRippleRadius = 0;
  float pulseRippleIntensity = 0;
  
  ArrayList<AntigravParticle> particles;

  // The world steps once per 60 Hz logic tick (see stepWorld), drawing its
  // random numbers from these two streams instead of the shared random(), so
  // nothing else drawn on screen can shift them. Fixed seeds: the same show
  // each time the scene starts from the same state.
  java.util.Random spawnRandom = new java.util.Random(1);
  java.util.Random shakeRandom = new java.util.Random(2);

  float randomBetween(java.util.Random source, float low, float high) {
    return low + source.nextFloat() * (high - low);
  }

  String[] paletteNames = {"Neon Vapor", "Cyber Punk", "Ethereal", "Crimson"};
  float[] paletteBaseHue = {200, 280, 160, 350};

  AntigravityScene() {
    particles = new ArrayList<AntigravParticle>();
  }

  void onEnter() {
    particles.clear();
    background(0);
  }

  void applyController(Controller c) {
    float lx = map(c.lx, 0, width, -1, 1);
    wind = lx * 5.0; 

    float ry = map(c.ry, 0, height, -1, 1);
    gravity = ry * 2.5 - 1.5;

    if (c.aJustPressed) triggerPulse();
    if (c.yJustPressed) cyclePalette();
  }

  void triggerPulse() {
    pulseRippleRadius = 1;
    pulseRippleIntensity = 1.0;
  }

  void cyclePalette() {
    paletteIndex = (paletteIndex + 1) % paletteNames.length;
  }

  void adjustGravity(float delta) {
    gravity += delta;
  }
  
  void adjustWind(float delta) {
    wind += delta;
  }

  boolean rendersEveryFrame() { return true; }

  // The world moves in fixed steps, one per 60 Hz logic tick, with the
  // numbers it was tuned with at 60 fps, and between ticks particles and the
  // ripple are drawn slid ahead along their current step. The forces follow
  // the music, which changes every tick; moving by "force x frame length"
  // gave a tick 2 or 3 frames' worth at 144 fps and the particles drifted.
  final float MAX_DRAW_AHEAD = 1.0;  // never slide further than one whole step
  final float RIPPLE_GROWTH_BASE = 25;     // ripple diameter growth per step
  final float RIPPLE_GROWTH_PER_HIGH = 20; // extra growth per step at full highs
  final float RIPPLE_FADE_PER_STEP = 0.02;
  float rippleDrawRadius = 0, rippleDrawIntensity = 0, rippleGrowth = 0;  // the ripple as this step shows it

  // How far the current moment is past the last logic tick, in ticks (0..1).
  // TODO core: belongs in FrameClock as a shared helper (DeepSpaceScene and FFTWormScene have the same).
  float tickProgress() {
    if (frameClock.isFixed()) {
      long sixtiethsDrawn = frameClock.pretendDraws * (long) TUNED_AT_FPS;
      return (sixtiethsDrawn % frameClock.fixedFps) / (float) frameClock.fixedFps;
    }
    return constrain(accumulator / LOGIC_TICK_MS, 0, MAX_DRAW_AHEAD);
  }

  // True on the first frame of each logic tick, once a tick has run at all
  // (newTick() is also true on the very first frame, before any tick).
  boolean tickToStep() {
    return newTick() && config.logicalFrameCount > 0;
  }

  void drawScene(PGraphics pg) {
    // Solid background prevents bleed from previous scenes
    pg.background(10, 12, 18);
    
    // Audio processing
    float basRaw = analyzer.bass; 
    float midRaw = analyzer.mid; 
    float higRaw = analyzer.high; 

    // Draw the frequency meters on the side
    drawEnergyMeters(pg, basRaw, midRaw, higRaw);

    boolean beatNow = beatOnce();
    if (tickToStep()) stepWorld(pg, basRaw, higRaw, beatNow);
    float ahead = tickProgress();

    // Switch to additive blending for glowing effect without ghosting
    pg.blendMode(ADD);

    // Expanding pulse ripple effect
    float rippleIntensity = rippleDrawIntensity - RIPPLE_FADE_PER_STEP * ahead;
    if (rippleDrawIntensity > 0 && rippleIntensity > 0) {
      pg.noFill();
      pg.strokeWeight(map(rippleIntensity, 1, 0, 5, 0));
      float hue = (paletteBaseHue[paletteIndex] + hueOffset + midRaw * 50) % 360;
      pg.colorMode(HSB, 360, 255, 255);
      pg.stroke(hue, 200, 255, rippleIntensity * 255);
      float rippleRadius = rippleDrawRadius + rippleGrowth * ahead;
      pg.ellipse(pg.width/2.0, pg.height/2.0, rippleRadius, rippleRadius);
      pg.colorMode(RGB, 255);
    }

    pg.colorMode(HSB, 360, 255, 255);
    for (int i = particles.size() - 1; i >= 0; i--) {
      particles.get(i).display(pg, paletteBaseHue[paletteIndex], midRaw, ahead);
    }
    
    pg.blendMode(BLEND); // Set back to normal for HUD
    pg.colorMode(RGB, 255);

    drawSongNameOnScreen(pg, config.SONG_NAME, pg.width / 2.0, pg.height - 5);
    drawHud(pg, basRaw, midRaw, higRaw);
  }

  // One 60 Hz step of the world: runs on logic ticks only, so every number
  // here is the old "per 60 fps frame" one.
  // fps-tick: called only on tickToStep() in drawScene
  void stepWorld(PGraphics pg, float basRaw, float higRaw, boolean beatNow) {
    // On beat, trigger a visual pulse effect spanning outward
    if (beatNow) {
      triggerPulse();
      // Increase spawn rate slightly on beat for Bass
      for (int i=0; i<3; i++) spawnParticle(pg.width, pg.height, "BASS");
    }

    // The ripple is drawn where it is now, then grows for the next step
    rippleDrawRadius = pulseRippleRadius;
    rippleDrawIntensity = pulseRippleIntensity;
    rippleGrowth = RIPPLE_GROWTH_BASE + higRaw * RIPPLE_GROWTH_PER_HIGH;
    if (pulseRippleIntensity > 0) {
      pulseRippleRadius += rippleGrowth;
      pulseRippleIntensity -= RIPPLE_FADE_PER_STEP;
    }

    // Spawn new particles continuously based on frequency spikes
    if (basRaw > 0.6 && spawnRandom.nextFloat() < 0.3) {
      spawnParticle(pg.width, pg.height, "BASS");
    }
    if (analyzer.mid > 0.4 && spawnRandom.nextFloat() < 0.4) {
      spawnParticle(pg.width, pg.height, "MID");
    }
    if (higRaw > 0.3 && spawnRandom.nextFloat() < 0.6) {
      spawnParticle(pg.width, pg.height, "HIGH");
    }

    for (int i = particles.size() - 1; i >= 0; i--) {
      AntigravParticle p = particles.get(i);
      
      // Affect particle physics based on dynamic gravity
      // Bass explicitly boosts upward momentum
      float dynamicGravity = gravity + (basRaw * -2.0);
      p.applyForce(new PVector(wind, dynamicGravity));
      
      // Jitter horizontally based on high hats for high-freq particles
      if (higRaw > 0.4 && p.type.equals("HIGH")) {
        p.loc.x += randomBetween(shakeRandom, -higRaw*8, higRaw*8);
      } else if (higRaw > 0.5) {
        p.loc.x += randomBetween(shakeRandom, -higRaw*2, higRaw*2);
      }
      
      // When a pulse hits the particle, give it an outward shove
      if (pulseRippleIntensity > 0) {
        float distToCenter = dist(p.loc.x, p.loc.y, pg.width/2.0, pg.height/2.0);
        if (abs(distToCenter - (pulseRippleRadius/2.0)) < 50) {
           PVector dir = PVector.sub(p.loc, new PVector(pg.width/2.0, pg.height/2.0));
           dir.normalize();
           dir.mult(pulseRippleIntensity * 5.0);
           p.applyForce(dir);
        }
      }

      p.update();

      if (p.isDead(pg.width, pg.height)) {
        particles.remove(i);
      }
    }
  }

  void drawEnergyMeters(PGraphics pg, float basRaw, float midRaw, float higRaw) {
    pg.noStroke();
    pg.colorMode(HSB, 360, 255, 255);
    float hue = paletteBaseHue[paletteIndex];
    int meterWidth = 10;
    int meterMaxHeight = pg.height / 3;
    int margin = 20;
    
    // Draw on left side
    pg.fill(hue, 200, 255, 150);
    pg.rect(margin, pg.height - margin - (basRaw * meterMaxHeight), meterWidth, basRaw * meterMaxHeight);
    pg.fill((hue + 40) % 360, 200, 255, 150);
    pg.rect(margin + 15, pg.height - margin - (midRaw * meterMaxHeight), meterWidth, midRaw * meterMaxHeight);
    pg.fill((hue + 80) % 360, 200, 255, 150);
    pg.rect(margin + 30, pg.height - margin - (higRaw * meterMaxHeight), meterWidth, higRaw * meterMaxHeight);
    
    // Mirror on right side
    pg.fill(hue, 200, 255, 150);
    pg.rect(pg.width - margin - meterWidth, pg.height - margin - (basRaw * meterMaxHeight), meterWidth, basRaw * meterMaxHeight);
    pg.fill((hue + 40) % 360, 200, 255, 150);
    pg.rect(pg.width - margin - meterWidth - 15, pg.height - margin - (midRaw * meterMaxHeight), meterWidth, midRaw * meterMaxHeight);
    pg.fill((hue + 80) % 360, 200, 255, 150);
    pg.rect(pg.width - margin - meterWidth - 30, pg.height - margin - (higRaw * meterMaxHeight), meterWidth, higRaw * meterMaxHeight);
    pg.colorMode(RGB, 255);
  }

  void spawnParticle(float w, float h, String type) {
    float x = randomBetween(spawnRandom, 0, w);
    float y = h + randomBetween(spawnRandom, 0, 50);
    PVector vel = new PVector(randomBetween(spawnRandom, -1, 1), randomBetween(spawnRandom, -1, 0));
    particles.add(new AntigravParticle(x, y, vel, type));
  }

  void drawHud(PGraphics pg, float low, float mid, float high) {
    pg.pushStyle();
      float ts = 11 * uiScale();
      float lh = ts * 1.3;
      pg.fill(0, 125);
      pg.noStroke();
      pg.rectMode(CORNER);
      pg.rect(8, 8, 380 * uiScale(), 8 + lh * 6);
      pg.fill(255);
      pg.textSize(ts);
      pg.textAlign(LEFT, TOP);
      pg.text("Scene: Antigravity", 12, 12);
      pg.text("low / mid / high (norm): " + nf(low, 1, 2) + " / " + nf(mid, 1, 2) + " / " + nf(high, 1, 2), 12, 12 + lh);
      pg.text("gravity: " + nf(gravity, 1, 2) + "  wind: " + nf(wind, 1, 2), 12, 12 + lh * 2);
      pg.text("particles: " + particles.size(), 12, 12 + lh * 3);
      pg.text("palette: " + paletteNames[paletteIndex], 12, 12 + lh * 4);
      pg.text("A pulse  Y palette  [ ] gravity  -/= wind", 12, 12 + lh * 5);
    pg.popStyle();
  }

  class AntigravParticle {
    PVector loc;
    PVector vel;
    PVector acc;
    float lifespan;
    float maxLifespan;
    float size;
    String type;
    float hueShift;

    AntigravParticle(float x, float y, PVector velocity, String pType) {
      loc = new PVector(x, y);
      vel = velocity.copy();
      acc = new PVector(0, 0);
      type = pType;
      
      if (type.equals("BASS")) {
        maxLifespan = randomBetween(spawnRandom, 300, 500);
        size = randomBetween(spawnRandom, 20, 35);
        hueShift = 0; // Pure palette color
        vel.mult(0.5); // Starts slower
      } else if (type.equals("MID")) {
        maxLifespan = randomBetween(spawnRandom, 200, 350);
        size = randomBetween(spawnRandom, 12, 20);
        hueShift = 40; // Shifted hue 
        vel.mult(1.0);
      } else { // HIGH
        maxLifespan = randomBetween(spawnRandom, 80, 150);
        size = randomBetween(spawnRandom, 4, 10);
        hueShift = -40;
        vel.mult(2.5); // Starts much faster
      }
      lifespan = maxLifespan;
    }

    void applyForce(PVector force) {
      PVector f = force.copy();
      if (type.equals("HIGH")) f.mult(1.5); // High particles affected easily
      else if (type.equals("BASS")) f.mult(0.6); // Bass particles are heavy
      f.div(size * 0.1); 
      acc.add(f);
    }

    // One 60 Hz step (called from stepWorld only).
    // fps-tick: called only from stepWorld
    void update() {
      vel.add(acc);
      if (type.equals("HIGH")) vel.limit(15);
      else vel.limit(8);
      
      loc.add(vel);
      acc.mult(0); // Clear acceleration
      lifespan -= 1.0;
    }

    // ahead: how far into the current step this frame is (0..1); the
    // particle is drawn that far along its velocity.
    void display(PGraphics pg, float baseHue, float midIntensity, float ahead) {
      pg.noStroke();
      float x = loc.x + vel.x * ahead;
      float y = loc.y + vel.y * ahead;
      float lifeRatio = max(0, lifespan - ahead) / maxLifespan;
      float alpha = lifeRatio * 200;
      
      float h = (baseHue + hueShift + (1.0 - lifeRatio) * 60 + midIntensity * 30) % 360;
      if (h < 0) h += 360;
      
      // High frequency spark jitter visually brightens
      if (type.equals("HIGH")) {
        pg.fill(h, 100, 255, alpha);
        pg.ellipse(x, y, size * 1.5, size * 1.5);
      } 
      // Mid and Bass particles get halos
      else {
        // Draw glow
        pg.fill(h, 200, 255, alpha * 0.4);
        pg.ellipse(x, y, size * 2.5 + midIntensity * 10, size * 2.5 + midIntensity * 10);
        
        // Draw core
        pg.fill(h, 150, 255, alpha);
        pg.ellipse(x, y, size, size);
      }
    }

    boolean isDead(float w, float h) {
      return (lifespan < 0 || loc.y < -100 || loc.y > h + 200 || loc.x < -100 || loc.x > w + 100);
    }
  }

  void onExit() {}

  void handleKey(char k) {
    if (k == '[') adjustGravity(-0.05);
    else if (k == ']') adjustGravity(0.05);
    else if (k == '-' || k == '_') adjustWind(-0.2);
    else if (k == '=' || k == '+') adjustWind(0.2);
    else if (k == ' ') triggerPulse();
  }

  String[] getCodeLines() {
    return new String[] {
      "=== Antigravity ===",
      "// Upward particle flow driven by bass spikes",
      "p.applyForce(new PVector(wind, gravity + bass * -2.0))",
      "p.loc.x += jitter(highHat)"
    };
  }

  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] {};
  }
}
