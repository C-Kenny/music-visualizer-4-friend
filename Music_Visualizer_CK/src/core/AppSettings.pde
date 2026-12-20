// The settings engine: every user setting is declared once below (label,
// group, allowed values, default, when it applies), and read from here.
//
// Stored per machine in <user data>/settings.json, so the venue laptop and a
// big desktop each keep their own. Safe for a live show:
//   - read once, on first use (which is settings(), before the window opens);
//   - a missing, unreadable or broken file means defaults, never a crash
//     (a broken file is kept as settings.json.broken for a look later);
//   - written to a temporary file first, then moved over the old one, so a
//     crash mid-save never leaves half a file.
// A setting that already had a home before this engine (web flags, strobe
// safety) is edited where it lives, through a Store, so the web panel and
// the settings page always agree. An MV_* environment variable named by a
// setting wins over the file (config/performance.env, one-off test runs); the page
// shows such a setting as locked.
//
// Machine profiles set the performance settings in one go. Changing one of
// them by hand makes the profile "Custom".
// Documentation: documentation/settings.md

interface SettingStore {
  String read();
  void write(String value);
}

class Setting {
  final String key, group, label, help, envName;
  final String[] values, valueLabels;
  final String defaultValue;
  final boolean needsRestart, inProfile;
  SettingStore store;   // null: kept in settings.json
  boolean webFlag;      // already a row in the web panel's flag list
  Setting(String key, String group, String label, String help, String[] values, String[] valueLabels,
          String defaultValue, boolean needsRestart, boolean inProfile, String envName) {
    this.key = key; this.group = group; this.label = label; this.help = help;
    this.values = values; this.valueLabels = valueLabels; this.defaultValue = defaultValue;
    this.needsRestart = needsRestart; this.inProfile = inProfile; this.envName = envName;
  }
  int indexOf(String v) { return java.util.Arrays.asList(values).indexOf(v); }
  String labelFor(String v) { int i = indexOf(v); return i >= 0 ? valueLabels[i] : v; }
}

class AppSettings {
  final String FILE_NAME = "settings.json";
  final int FILE_VERSION = 1;
  java.util.LinkedHashMap<String, Setting> all = new java.util.LinkedHashMap<String, Setting>();
  java.util.HashMap<String, String> values = new java.util.HashMap<String, String>();
  java.util.HashMap<String, String> valuesAtLaunch = new java.util.HashMap<String, String>();
  boolean loaded = false;

  // Machine profiles: what each one sets. Keys are settings with inProfile.
  final String[] PROFILES = { "low", "medium", "high", "custom" };
  final String[] PROFILE_LABELS = { "Low", "Medium", "High", "Custom" };
  java.util.HashMap<String, java.util.HashMap<String, String>> profileValues =
    new java.util.HashMap<String, java.util.HashMap<String, String>>();

  AppSettings() {
    // ── Machine ─────────────────────────────────────────────────────────
    add(new Setting("profile", "Picture", "Quality",
      "Sets the picture options below in one go. Lower runs smoother",
      PROFILES, PROFILE_LABELS, "medium", false, false, null));

    // ── Picture ─────────────────────────────────────────────────────────
    add(new Setting("resolution", "Picture", "Window size",
      "Smaller is faster. Whole screen is sharpest",
      new String[] { "auto", "1920x1080", "1600x900", "1280x720" },
      new String[] { "Whole screen", "1920 x 1080", "1600 x 900", "1280 x 720" },
      "auto", true, true, null));
    add(new Setting("frame_rate", "Picture", "Frame rate",
      "Match screen follows the display: 60, 144 Hz or more",
      new String[] { "auto", "144", "60" },
      new String[] { "Match screen", "144 per second", "60 per second" },
      "auto", false, true, null));
    add(new Setting("antialiasing", "Picture", "Smooth edges",
      "Costs the most speed. Off is fastest",
      new String[] { "4", "2", "off" },
      new String[] { "High", "Low", "Off" },
      "4", false, true, null));
    add(new Setting("milkdrop_size", "Picture", "MilkDrop detail",
      "Picture size of the MilkDrop presets. Bigger is sharper and slower",
      new String[] { "640x360", "960x540", "1280x720", "1920x1080", "2560x1440", "3840x2160" },
      new String[] { "Lowest", "Low", "Medium", "High", "Very high", "Ultra (4K)" },
      "1280x720", false, true, "MV_MILK_SIZE"));

    // ── Comfort and safety (these live in their old homes) ──────────────
    Setting strobe = new Setting("strobe_safety", "Comfort and safety", "Strobe safety",
      "Limits fast flashing for people sensitive to light",
      new String[] { "on", "off" }, new String[] { "On", "Off" }, "off", false, false, null);
    strobe.store = new SettingStore() {
      public String read() { return strobeSafety != null && strobeSafety.enabled ? "on" : "off"; }
      public void write(String v) { if (strobeSafety != null) strobeSafety.setEnabled(v.equals("on")); }
    };
    add(strobe);
    Setting calm = new Setting("calm_mode", "Comfort and safety", "Calm mode",
      "Softer, slower motion",
      new String[] { "on", "off" }, new String[] { "On", "Off" }, "off", false, false, null);
    calm.store = new FlagStore("HEADACHE_FREE_MODE") {
      public String read() { return config.HEADACHE_FREE_MODE ? "on" : "off"; }
    };
    add(calm);

    // ── Show ────────────────────────────────────────────────────────────
    Setting auto = new Setting("auto_switch", "Show", "Change scenes by itself",
      "On the big moments of the music",
      new String[] { "OFF", "FAVS_WEIGHTED", "FAVS_ONLY", "RANDOM", "SEQUENTIAL" },
      new String[] { "Off", "Favourites mostly", "Favourites only", "Any scene", "In order" },
      "OFF", false, false, null);
    auto.store = new SettingStore() {
      public String read() { return featureFlagServer != null ? featureFlagServer.autoSwitchModeString() : "OFF"; }
      public void write(String v) {
        if (featureFlagServer == null) return;
        featureFlagServer.applyAutoSwitchMode(v);
        featureFlagServer.saveToDisk();
      }
    };
    auto.webFlag = true;   // AUTO_SWITCH_MODE in the flag list
    add(auto);
    Setting startup = new Setting("startup_screen", "Show", "Start with this screen",
      "Off goes straight to the visuals at launch",
      new String[] { "on", "off" }, new String[] { "On", "Off" }, "on", false, false, null);
    startup.store = new FlagStore("STARTUP_SCREEN") {
      public String read() { return config.STARTUP_SCREEN ? "on" : "off"; }
    };
    add(startup);

    // Medium is the default: the defaults above must equal it.
    profile("low",    "resolution", "auto", "frame_rate", "auto", "antialiasing", "off", "milkdrop_size", "960x540");
    profile("medium", "resolution", "auto", "frame_rate", "auto", "antialiasing", "4",   "milkdrop_size", "1280x720");
    profile("high",   "resolution", "auto", "frame_rate", "auto", "antialiasing", "4",   "milkdrop_size", "2560x1440");
  }

  // A web flag: written through the flag server, so featureflags.json and
  // the web panel stay the single home for it.
  abstract class FlagStore implements SettingStore {
    final String flag;
    FlagStore(String flag) { this.flag = flag; }
    public void write(String v) {
      if (featureFlagServer == null) return;
      featureFlagServer.applyBool(flag, v.equals("on"));
      featureFlagServer.saveToDisk();
    }
  }

  void add(Setting s) { all.put(s.key, s); }

  void profile(String name, String... keyValues) {
    java.util.HashMap<String, String> m = new java.util.HashMap<String, String>();
    for (int i = 0; i + 1 < keyValues.length; i += 2) m.put(keyValues[i], keyValues[i + 1]);
    profileValues.put(name, m);
  }

  // ── Reading ──────────────────────────────────────────────────────────
  synchronized void ensureLoaded() {
    if (loaded) return;
    loaded = true;
    java.io.File file = new java.io.File(userDataPath(FILE_NAME));
    if (file.isFile()) {
      try {
        String text = new String(java.nio.file.Files.readAllBytes(file.toPath()), "UTF-8");
        JSONObject saved = parseJSONObject(text);
        if (saved == null) throw new RuntimeException("not a JSON object");
        JSONObject stored = saved.hasKey("values") ? saved.getJSONObject("values") : new JSONObject();
        for (Setting s : all.values()) {
          if (s.store != null || !stored.hasKey(s.key)) continue;
          String v = stored.get(s.key).toString();
          if (s.indexOf(v) >= 0) values.put(s.key, v);   // unknown values fall back to the default
          else println("[Settings] " + s.key + "=" + v + " is not allowed, using " + s.defaultValue);
        }
      } catch (Exception broken) {
        println("[Settings] " + FILE_NAME + " unreadable (" + broken.getMessage() + "): using defaults");
        try {
          java.nio.file.Files.copy(file.toPath(), new java.io.File(file.getPath() + ".broken").toPath(),
            java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception ignored) { }
        values.clear();
      }
    }
    for (Setting s : all.values()) if (s.store == null) valuesAtLaunch.put(s.key, get(s.key));
  }

  // The value in force: environment variable, then the store or the file,
  // then the default.
  synchronized String get(String key) {
    ensureLoaded();
    Setting s = all.get(key);
    if (s == null) return "";
    String env = lockedBy(s) != null ? System.getenv(s.envName).trim() : null;
    if (env != null) return env;
    if (s.store != null) return s.store.read();
    String v = values.get(key);
    return v != null ? v : s.defaultValue;
  }

  boolean isOn(String key) { return get(key).equals("on"); }

  // The environment variable holding this setting, or null if none is set.
  String lockedBy(Setting s) {
    if (s.envName == null) return null;
    String env = System.getenv(s.envName);
    return env != null && !env.trim().isEmpty() ? s.envName : null;
  }

  boolean changedSinceLaunch(Setting s) {
    return s.needsRestart && !get(s.key).equals(valuesAtLaunch.get(s.key));
  }

  boolean anyRestartPending() {
    for (Setting s : all.values()) if (changedSinceLaunch(s)) return true;
    return false;
  }

  // ── Changing ─────────────────────────────────────────────────────────
  // step: -1 or +1 through the allowed values.
  void step(String key, int step) {
    Setting s = all.get(key);
    if (s == null || lockedBy(s) != null) return;
    int i = Math.max(0, s.indexOf(get(key)));
    String next = s.values[Math.floorMod(i + step, s.values.length)];
    if (key.equals("profile") && next.equals("custom"))   // Custom is reached by changing a value, not chosen
      next = s.values[Math.floorMod(i + 2 * step, s.values.length)];
    set(key, next);
  }

  synchronized void set(String key, String value) {
    ensureLoaded();
    Setting s = all.get(key);
    if (s == null || s.indexOf(value) < 0 || lockedBy(s) != null) return;
    if (s.store != null) { s.store.write(value); println("[Settings] " + key + " = " + value); return; }
    values.put(key, value);
    if (key.equals("profile")) {
      java.util.HashMap<String, String> p = profileValues.get(value);
      if (p != null) for (String k : p.keySet()) { values.put(k, p.get(k)); applyNow(k); }
    } else if (s.inProfile) {
      java.util.HashMap<String, String> p = profileValues.get(get("profile"));
      if (p == null || !value.equals(p.get(key))) values.put("profile", "custom");
    }
    applyNow(key);
    save();
    println("[Settings] " + key + " = " + value);
  }

  // Settings that can change while running do so here; the rest wait for
  // the next launch (the page says so).
  void applyNow(String key) {
    if (key.equals("frame_rate") && !SMOKE_TEST_MODE && !frameClock.isFixed()) frameRate(settingsDrawTarget(DEFAULT_DRAW_TARGET));
    if (key.equals("antialiasing")) sceneBufferRebuildWanted = true;   // rebuilt at the next frame, like a resize
  }

  // ── The web panel ────────────────────────────────────────────────────
  // Changes from the web arrive on the HTTP thread; they wait here and are
  // applied at the start of the next frame (frame rate needs the draw thread).
  final java.util.concurrent.ConcurrentLinkedQueue<String[]> webChanges =
    new java.util.concurrent.ConcurrentLinkedQueue<String[]>();

  void requestFromWeb(String key, String value) { webChanges.add(new String[] { key, value }); }

  void drainWebChanges() {
    for (String[] change = webChanges.poll(); change != null; change = webChanges.poll()) set(change[0], change[1]);
  }

  // Every setting the web panel does not already list as a flag.
  synchronized String webJson() {
    JSONArray list = new JSONArray();
    for (Setting s : all.values()) {
      if (s.webFlag || s.store instanceof FlagStore) continue;   // shown in the flag list already
      JSONObject o = new JSONObject();
      o.setString("key", s.key);
      o.setString("group", s.group);
      o.setString("label", s.label);
      o.setString("help", s.help);
      JSONArray options = new JSONArray();
      for (int i = 0; i < s.values.length; i++) {
        if (s.key.equals("profile") && s.values[i].equals("custom") && !get(s.key).equals("custom")) continue;
        JSONObject opt = new JSONObject();
        opt.setString("value", s.values[i]);
        opt.setString("label", s.valueLabels[i]);
        options.append(opt);
      }
      o.setJSONArray("options", options);
      o.setString("value", get(s.key));
      String locked = lockedBy(s);
      if (locked != null) o.setString("lockedBy", locked);
      o.setBoolean("nextLaunch", changedSinceLaunch(s));
      list.append(o);
    }
    JSONObject root = new JSONObject();
    root.setJSONArray("settings", list);
    return root.toString();
  }

  synchronized void save() {
    JSONObject out = new JSONObject();
    out.setInt("version", FILE_VERSION);
    JSONObject stored = new JSONObject();
    for (Setting s : all.values()) if (s.store == null && values.containsKey(s.key)) stored.setString(s.key, values.get(s.key));
    out.setJSONObject("values", stored);
    try {
      java.io.File file = new java.io.File(userDataPath(FILE_NAME));
      java.io.File temp = new java.io.File(file.getPath() + ".tmp");
      java.nio.file.Files.write(temp.toPath(), out.format(2).getBytes("UTF-8"));
      java.nio.file.Files.move(temp.toPath(), file.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING,
        java.nio.file.StandardCopyOption.ATOMIC_MOVE);
    } catch (Exception notSaved) {
      println("[Settings] not saved: " + notSaved.getMessage());
    }
  }
}

AppSettings appSettings = new AppSettings();

// ── What the rest of the program asks ───────────────────────────────────
final int DEFAULT_DRAW_TARGET = 999;   // vsync paces it to the screen
boolean sceneBufferRebuildWanted = false;   // read by the main loop's buffer-resize check

// Frame rate: a fixed number from the settings, else what the caller had.
int settingsDrawTarget(int otherwise) {
  String v = appSettings.get("frame_rate");
  return v.equals("auto") ? otherwise : Integer.parseInt(v);
}

// Window size from the settings, or null for "whole screen".
int[] settingsResolution() {
  String v = appSettings.get("resolution");
  if (v.equals("auto")) return null;
  String[] wh = v.split("x");
  return new int[] { Integer.parseInt(wh[0]), Integer.parseInt(wh[1]) };
}

// Smooth edges (MSAA) on the main picture buffer. Low power mode caps it.
void applySceneSmoothing(PGraphics pg) {
  String v = appSettings.get("antialiasing");
  if (v.equals("off")) { pg.noSmooth(); return; }
  int level = Integer.parseInt(v);
  if (config != null && config.LOW_POWER_MODE) level = Math.min(level, 2);
  pg.smooth(level);
}

// MilkDrop picture size, "WxH" (MV_MILK_SIZE still wins, see get()).
String settingsMilkSize() { return appSettings.get("milkdrop_size"); }
