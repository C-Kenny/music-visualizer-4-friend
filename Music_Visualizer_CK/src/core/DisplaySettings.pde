// Machine-specific draw target. Keep the original vsync-only pacing unless
// the user opts in. Smoke and fixed-time runs bypass the file entirely.
int startupDrawTarget(boolean benchmark) {
  final int defaultTarget = 999;
  if (benchmark) return defaultTarget;
  try {
    java.nio.file.Path file = java.nio.file.Path.of(userDataDir(), "display.properties");
    java.nio.file.LinkOption noLinks = java.nio.file.LinkOption.NOFOLLOW_LINKS;
    if (!java.nio.file.Files.isRegularFile(file, noLinks)) return defaultTarget;
    byte[] data;
    try (java.io.InputStream input = java.nio.file.Files.newInputStream(file, noLinks)) {
      data = input.readNBytes(1025);
    }
    if (data.length > 1024) throw new IllegalArgumentException();
    java.util.Properties options = new java.util.Properties();
    options.load(new java.io.ByteArrayInputStream(data));
    for (String key : options.stringPropertyNames()) {
      if (!key.equals("profile") && !key.equals("fps")) throw new IllegalArgumentException();
    }
    String profile = options.getProperty("profile", "auto");
    int target = defaultTarget;
    if (profile.equals("laptop")) target = 60;
    else if (profile.equals("desktop")) target = 144;
    else if (!profile.equals("auto")) throw new IllegalArgumentException();
    String fps = options.getProperty("fps");
    if (fps != null) {
      if (!fps.matches("[0-9]{2,3}")) throw new IllegalArgumentException();
      target = Integer.parseInt(fps);
      if (target < 30 || target > 240) throw new IllegalArgumentException();
    }
    if (target != defaultTarget) println("[Display] Drawing target " + target + " fps with vsync");
    return target;
  } catch (java.io.IOException | RuntimeException invalid) {
    println("[Display] Cannot read display.properties or invalid values. Using default pacing.");
    return defaultTarget;
  }
}
