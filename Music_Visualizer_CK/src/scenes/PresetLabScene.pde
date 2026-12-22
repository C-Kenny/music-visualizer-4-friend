// See documentation/preset_lab.md for the schema and local file controls.
class PresetLabScene implements IScene {
  LabPreset preset = new LabPreset();
  SceneParam[] knobs = preset.knobs;
  PShader effect;
  float travel, linePulse;
  int slot = 1;
  String status = "Built-in settings";

  ShaderCanvas surfaceLab = new ShaderCanvas() {
    void setStandardInputs(PShader s, PGraphics target) {
      s.set("uResolution", (float)target.pixelWidth, (float)target.pixelHeight);
      s.set("uTime", travel);
      s.set("uBass", smoothBass);
      s.set("uPulse", linePulse);
      s.set("uMid", smoothMid);
      s.set("uHigh", smoothHigh);
      s.set("uMode", preset.silkAmount());
      s.set("uHue", knobs[1].value);
      s.set("uDensity", knobs[2].value);
      s.set("uTwist", knobs[3].value);
      s.set("uGlow", knobs[4].value);
    }
  };

  boolean inRotation() { return false; }
  boolean rendersEveryFrame() { return true; }
  boolean needsWarmUp() { return true; }
  void warmUp(PGraphics pg) {
    pg.beginDraw();
    try { drawScene(pg); } finally { pg.endDraw(); }
  }

  void onEnter() {
    // Always enter the JSON editor, including after a direct re-entry.
    stopMilk();
    travel = linePulse = 0;
    surfaceLab.restartClock();
    surfaceLab.smoothBass = surfaceLab.smoothMid = surfaceLab.smoothHigh = 0;
    loadSlot(slot, 0);
    loadPlayback();
    milkFrame = null;
  }

  MilkFramePipe pipe;
  PImage milkFrame;
  PGraphics milkUploadedTo;   // the canvas whose texture holds the shown frame
  boolean showingMilk, holdingMilk;
  int milkSlot = 1;
  long nextSample;
  String milkSize;
  long samplePeriod;

  // Local machine settings stay independent of shared artwork.
  void loadPlayback() {
    milkSize = settingsMilkSize();
    samplePeriod = 16666667L;
    String rate = System.getenv("MV_MILK_FPS");
    if (validMilkRate(rate)) samplePeriod = milkPeriod(rate);

    loadLegacyPlayback();

    // Read data only. Never source a shell script or log unrelated secrets.
    java.nio.file.Path env = java.nio.file.Paths.get(userDataDir(), ".env");
    if (!java.nio.file.Files.isRegularFile(env, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return;
    try (java.io.InputStream input = java.nio.file.Files.newInputStream(env, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
      byte[] data = input.readNBytes(16385);
      if (data.length > 16384) throw new IOException();
      String newSize = milkSize;
      long newPeriod = samplePeriod;
      for (String raw : new String(data, java.nio.charset.StandardCharsets.UTF_8).split("\n")) {
        int comment = raw.indexOf('#');
        String line = (comment < 0 ? raw : raw.substring(0, comment)).trim();
        int equal = line.indexOf('=');
        if (equal < 0) continue;
        String key = line.substring(0, equal).trim();
        String value = line.substring(equal+1).trim();
        if (key.equals("MV_MILK_SIZE")) {
          if (!validMilkSize(value)) throw new IOException();
          newSize = value;
        } else if (key.equals("MV_MILK_FPS")) {
          if (!validMilkRate(value)) throw new IOException();
          newPeriod = milkPeriod(value);
        }
      }
      milkSize = newSize;
      samplePeriod = newPeriod;
    } catch (IOException e) {
      report("Invalid MilkDrop .env settings. Ignoring file");
    }
  }

  boolean validMilkSize(String size) {
    return size != null && size.matches("640x360|960x540|1280x720|1920x1080|2560x1440|3840x2160");
  }

  boolean validMilkRate(String rate) {
    return rate != null && rate.matches("24|30|45|60|72|90|120|144");
  }

  long milkPeriod(String rate) {
    return Math.round(1000000000.0d / Integer.parseInt(rate));
  }

  void loadLegacyPlayback() {
    java.nio.file.Path config = folder().resolve("playback.properties");
    if (java.nio.file.Files.isSymbolicLink(folder()) ||
        !java.nio.file.Files.isRegularFile(config, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return;
    try (java.io.InputStream input = java.nio.file.Files.newInputStream(config, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
      byte[] data = input.readNBytes(1025);
      if (data.length > 1024) throw new IOException();
      java.util.Properties options = new java.util.Properties();
      options.load(new java.io.ByteArrayInputStream(data));
      for (String key : options.stringPropertyNames()) {
        if (!key.equals("size") && !key.equals("fps")) throw new IOException();
      }
      String size = options.getProperty("size");
      String rate = options.getProperty("fps");
      if (size != null && !validMilkSize(size)) throw new IOException();
      if (rate != null && !validMilkRate(rate)) throw new IOException();
      if (size != null) milkSize = size;
      if (rate != null) samplePeriod = milkPeriod(rate);
    } catch (IOException | IllegalArgumentException error) {
      report("Invalid playback.properties. Using launch settings");
    }
  }

  void onExit() { stopMilk(); }

  void stopMilk() {
    if (pipe != null) pipe.shutdown();
    pipe = null;
    showingMilk = holdingMilk = false;
  }

  void startMilk(int direction) {
    String path = System.getenv("MV_MILK_RENDERER");
    if (path == null || !new File(path).isAbsolute() || !new File(path).canExecute()) {
      report("Set MV_MILK_RENDERER to the optional helper");
      return;
    }
    java.nio.file.Path directory = folder();
    if (java.nio.file.Files.isSymbolicLink(directory)) return;
    for (int n = 0; n < 99; n++) {
      int id = 1 + (milkSlot - 1 + (direction == 0 ? n : (n+1)*direction) + 99) % 99;
      java.nio.file.Path f = directory.resolve(id + ".milk");
      if (!java.nio.file.Files.isRegularFile(f, java.nio.file.LinkOption.NOFOLLOW_LINKS)) continue;
      long size = f.toFile().length();
      if (size < 1 || size > 1048576) continue;
      milkSlot = id;
      openMilk(path, f);
      report("Opening " + id + ".milk");
      return;
    }
    report("No numbered .milk files");
  }

  // Start a worker for one file, keeping the last picture up meanwhile.
  void openMilk(String renderer, java.nio.file.Path file) {
    boolean keepLast = showingMilk || holdingMilk;
    stopMilk();
    holdingMilk = keepLast;
    nextSample = System.nanoTime();
    pipe = new MilkFramePipe(renderer, file, milkSize);
    pipe.dataDir = milkDataDir();
    pipe.start();
  }

  String milkDataDir() { return null; }

  String milkFailure(String reason) { return reason + ". Restored JSON preset"; }
  String milkPlaying() { return "Playing " + milkSlot + ".milk"; }

  boolean drawMilk(PGraphics pg) {
    if (pipe == null) return false;
    if (pipe.unhealthy()) {
      String reason = pipe.failure;
      stopMilk();
      report(milkFailure(reason));
      return false;
    }
    long now = System.nanoTime();
    if (now >= nextSample) {
      if (audio.isDeviceInput()) pipe.submit(audio.analysisSamples());
      else pipe.submitStereo(audio.left(), audio.right());
      nextSample = nextSample + samplePeriod;
      if (nextSample <= now) nextSample = now + samplePeriod;
    }
    if (milkFrame == null || milkFrame.width != pipe.cols || milkFrame.height != pipe.rows) {
      milkFrame = createImage(pipe.cols, pipe.rows, ARGB);
      milkUploadedTo = null;
    }
    boolean fresh = pipe.takeFrame();
    // A new frame, or a different canvas than last time (its own texture).
    if (fresh || (showingMilk && milkUploadedTo != pg)) uploadMilkFrame(pg);
    if (fresh) {
      if (!showingMilk) report(milkPlaying());
      showingMilk = true;
      holdingMilk = false;
    }
    if (showingMilk || holdingMilk) {
      pg.imageMode(CORNER);
      pg.image(milkFrame, 0, 0, pg.width, pg.height);
    }
    return showingMilk || holdingMilk;
  }

  void uploadMilkFrame(PGraphics pg) {
    uploadBgraTexture(pg, milkFrame, pipe.shownFrame(), pipe.cols, pipe.rows);
    milkUploadedTo = pg;
  }

  void drawScene(PGraphics pg) {
    if (!drawMilk(pg)) drawPreset(pg);
  }

  void drawPreset(PGraphics pg) {
    if (effect == null) effect = loadShader("preset_lab.glsl");
    // Travel follows the preset speed even when the input falls silent.
    travel += min(frameClock.frameSeconds, 0.1f) * knobs[0].value;
    // Soften the leading edge consistently across display refresh rates.
    float attack = 1f - (float)Math.exp(-frameClock.frameSeconds / 0.025f);
    linePulse += (analyzer.accentPulse - linePulse) * attack;
    pg.background(0);
    surfaceLab.draw(pg, effect, null);
  }

  java.nio.file.Path folder() {
    return java.nio.file.Paths.get(userDataDir(), "preset-lab");
  }

  void report(String msg) {
    status = msg;
    println("[Preset Lab] " + msg);
  }

  void loadSlot(int first, int step) {
    try {
      if (java.nio.file.Files.isSymbolicLink(folder())) throw new IOException();
      for (int i = 0; i < (step == 0 ? 1 : 99); i++) {
        int id = 1 + (first - 1 + i * step + 99) % 99;
        java.nio.file.Path file = folder().resolve(id + ".json");
        if (!java.nio.file.Files.isRegularFile(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) continue;
        try (java.io.InputStream stream = java.nio.file.Files.newInputStream(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
          byte[] bytes = stream.readNBytes(4097);
          if (bytes.length > 4096) throw new IllegalArgumentException("File exceeds 4096 bytes");
          preset.decode(new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
        } catch (IllegalArgumentException invalid) {
          report(id + ".json: " + invalid.getMessage());
          return;
        }
        slot = id;
        report("Loaded " + id + ".json");
        return;
      }
      report("No preset found. U saves a copy");
    } catch (IOException error) { report("Cannot read preset folder"); }
  }

  void saveCopy() {
    try {
      if (java.nio.file.Files.isSymbolicLink(folder())) throw new IOException();
      java.nio.file.Files.createDirectories(folder());
      for (int id = 1; id <= 99; id++) {
        try {
          java.nio.file.Files.writeString(folder().resolve(id + ".json"), preset.encode(),
            java.nio.file.StandardOpenOption.CREATE_NEW);
          slot = id;
          report("Saved " + id + ".json");
          return;
        } catch (java.nio.file.FileAlreadyExistsException taken) { continue; }
      }
      report("All 99 slots full");
    } catch (IOException error) { report("Cannot save preset"); }
  }

  SceneParam[] getParams() { return knobs; }
  void applyController(Controller c) { routeParamsToSticks(c, knobs); }
  boolean claimsKey(char k) { return "BJKRUY,.-+".indexOf(k) >= 0; }
  void handleKey(char k) {
    if (k == 'B') {
      if (pipe == null) startMilk(0);
      else { stopMilk(); report("Restored JSON preset"); }
      return;
    }
    if (pipe != null) {
      if (k == 'J') startMilk(-1);
      if (k == 'K') startMilk(1);
      if (k == 'R') startMilk(0);
      return;
    }
    if (k == 'J') loadSlot(slot == 1 ? 99 : slot-1, -1);
    else if (k == 'K') loadSlot(slot == 99 ? 1 : slot+1, 1);
    else if (k == 'R') loadSlot(slot, 0);
    else if (k == 'U') saveCopy();
    else if (k == 'Y') preset.alternate = !preset.alternate;
    else if (claimsKey(k)) handleParamKey(k);
  }

  String[] getCodeLines() {
    if (pipe != null) return new String[] { "projectM | J/K browse   R reload   B return",
      pipe.cols + "x" + pipe.rows + " | Frames " + pipe.frameCount, status };
    SceneParam active = knobs[constrain(selectedParamIndex, 0, knobs.length-1)];
    return new String[] { "Preset Lab | " + (preset.alternate ? "Silk" : "Vault") + (preset.blend == 0 ? "" : " | Blend " + preset.blend),
      "B projectM   J/K browse   R reload   U save copy   Y switch mode",
      ",/. select   -/+ adjust   " + active.label + " " + active.value, status };
  }
  ControllerLayout[] getControllerLayout() {
    return new ControllerLayout[] { new ControllerLayout("Left stick", "Travel / hue"),
      new ControllerLayout("Right stick", "Density / twist"), new ControllerLayout("Triggers", "Glow") };
  }
}
