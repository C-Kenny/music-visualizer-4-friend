#!/usr/bin/env bash
# Exercise the production live pacing rule with the same float maths as draw().
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{
  echo 'class FrameCatchup {'
  sed -n '/^final float LOGIC_TICK_MS /p; /^  float liveStepMillis(/,/^  }/p' Music_Visualizer_CK/src/core/FrameClock.pde
  cat <<'JAVA'
  public static void main(String[] args) {
    new FrameCatchup().test();
  }
  void test() {
    for (int hz : new int[] {30, 60, 90, 120, 144, 240}) {
      float dt = 1000f / hz;
      assert liveStepMillis(dt) == dt;
    }
    assert liveStepMillis(33.34f) == 2 * LOGIC_TICK_MS;
    assert liveStepMillis(100.01f) == LOGIC_TICK_MS;
    for (int phase = 0; phase < 100; phase++) {
      for (int ms = 0; ms <= 1000; ms++) {
        float debt = phase * LOGIC_TICK_MS / 100 + liveStepMillis(ms);
        int ticks = 0;
        while (debt >= LOGIC_TICK_MS) { debt -= LOGIC_TICK_MS; ticks++; }
        assert ticks <= 2;
        if (ms >= 34 && ms <= 100) assert ticks == 2;
      }
    }
    System.out.println("Live catch-up checks passed");
  }
}
JAVA
} > "$tmp/FrameCatchup.java"
java -ea "$tmp/FrameCatchup.java"
