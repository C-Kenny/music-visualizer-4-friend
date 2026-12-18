#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'JAVA'
import java.nio.file.*;
class CheckDisplay {
  String userDataDir() { return "."; }
  void println(String message) {}
JAVA
cat Music_Visualizer_CK/src/core/DisplaySettings.pde
cat <<'JAVA'
  Path file = Path.of("display.properties");
  void check(String text, int expected) throws Exception {
    Files.writeString(file, text);
    assert startupDrawTarget(false) == expected : text;
    assert startupDrawTarget(true) == 999;
  }
  public static void main(String[] args) throws Exception {
    CheckDisplay test = new CheckDisplay();
    assert test.startupDrawTarget(false) == 999;
    test.check("profile=auto", 999);
    test.check("profile=desktop", 144);
    test.check("profile=laptop", 60);
    test.check("profile=laptop\nfps=30", 30);
    test.check("fps=240", 240);
    for (String bad : new String[]{"profile=typo\nfps=60", "profile=laptop\nfps=29",
        "fps=241", "fps=1.5", "profile=desktop\nunknown=yes", "fps=60\n#" + "x".repeat(1024)})
      test.check(bad, 999);
    Files.move(test.file, Path.of("other"));
    Files.writeString(Path.of("other"), "fps=60");
    Files.createSymbolicLink(test.file, Path.of("other"));
    assert test.startupDrawTarget(false) == 999;
  }
}
JAVA
} > "$tmp/CheckDisplay.java"
(cd "$tmp" && javac CheckDisplay.java && java -ea CheckDisplay)
echo "Display settings passed"
