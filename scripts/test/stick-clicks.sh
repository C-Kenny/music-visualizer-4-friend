#!/usr/bin/env bash
# Exercise the sketch's actual input resolver without a display or controller.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp Music_Visualizer_CK/src/core/StickClicks.pde "$tmp/StickClicks.java"
cat > "$tmp/StickClicksTest.java" <<'JAVA'
class StickClicksTest {
  static final StickClicks clicks = new StickClicks();

  static void check(int t, int buttons, int expected, boolean fullscreen) {
    int actual = clicks.poll((buttons & 1) != 0, (buttons & 2) != 0, t);
    if (actual != expected || clicks.toggle != fullscreen)
      throw new AssertionError("Unexpected stick action at " + t + " ms");
  }

  public static void main(String[] args) {
    for (int first : new int[]{1, 2}) {
      clicks.reset();
      check(0, first, 0, false);
      check(80, 3, 0, true);
      check(500, 3, 0, false);
      check(520, first, 0, false);
      check(540, 3, 0, false);
      check(560, 0, 0, false);
      check(580, 3, 0, true);
      check(600, 0, 0, false);
      // A short single tap and a longer hold both reach the scene.
      check(620, first, 0, false);
      check(660, 0, first, false);
      check(680, 0, 0, false);
      check(700, first, 0, false);
      check(825, first, first, false);
      check(850, first, first, false);
      check(900, 0, 0, false);
      // Opposite, non-overlapping taps must not toggle fullscreen.
      check(920, first, 0, false);
      check(940, 3-first, first, false);
      check(960, 0, 3-first, false);
      check(980, first, 0, false);
      clicks.reset();
      check(1100, 0, 0, false);
    }
  }
}
JAVA
javac -d "$tmp" "$tmp"/*.java
java -cp "$tmp" StickClicksTest
echo "Stick click checks passed"
