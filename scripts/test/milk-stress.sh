#!/usr/bin/env bash
# Exercise the real MilkFramePipe using disposable Python children. No GPU required.
# bash scripts/test/milk-stress.sh [cycles [frames-per-cycle]] (JDK 17+)
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/helper" <<'PY'
#!/usr/bin/env python3
import sys, time
from pathlib import Path

mode = Path(sys.argv[1]).name
frame = b"MLK1" + bytes((11, 22, 33, 255)) * (640 * 360)
while len(sys.stdin.buffer.read(2048)) == 2048:
    if mode == "broken":
        sys.stdout.buffer.write(b"MLK1x")
        break
    if mode == "stall":
        Path("waiting").touch()
        time.sleep(20)
        break
    sys.stdout.buffer.write(frame)
    sys.stdout.buffer.flush()
PY
chmod +x "$tmp/helper"
{
cat <<'JAVA'
import java.io.*;
import java.nio.file.*;

class Stress {
  interface AudioBuffer { int size(); float get(int i); }
JAVA
cat Music_Visualizer_CK/src/core/MilkFramePipe.pde
cat <<'JAVA'

  MilkFramePipe worker(String mode) {
    return new MilkFramePipe(Path.of("helper").toAbsolutePath().toString(), Path.of(mode), "640x360");
  }

  void close(MilkFramePipe p) throws Exception {
    p.shutdown();
    p.join(3000);
    assert !p.isAlive() : "worker leaked";
    if (p.child != null)
      assert p.child.waitFor(3, java.util.concurrent.TimeUnit.SECONDS) : "child leaked";
  }

  void cycle(String mode, int frames) throws Exception {
    MilkFramePipe p = worker(mode);
    p.start();
    try {
      p.submit(null);
      if (mode.equals("broken")) {
        p.join(3000);
        assert !p.isAlive() && p.failure.contains("short frame");
      } else if (mode.equals("stall")) {
        Path marker = Path.of("waiting");
        long start = System.nanoTime();
        while (!Files.exists(marker) && System.nanoTime()-start < 3000000000L) Thread.sleep(1);
        assert Files.deleteIfExists(marker) && p.child.isAlive();
      } else if (mode.equals("play")) {
        for (int i=0; i<frames; i++) {
          if (i>0) p.submit(null);
          while (!p.takeFrame()) {
            assert !p.unhealthy() : p.failure;
            Thread.sleep(1);
          }
          java.nio.ByteBuffer shown = p.shownFrame();
          assert shown.getInt(0)==0xff21160b && shown.getInt(shown.capacity()-4)==shown.getInt(0);
        }
        assert p.frameCount==frames;
      }
    } finally {
      close(p);
    }
  }

  public static void main(String[] args) throws Exception {
    Stress s = new Stress();
    int cycles=Integer.parseInt(args[0]), frames=Integer.parseInt(args[1]);
    assert cycles>0 && frames>0;
    for (int i=0; i<cycles; i++) {
      s.cycle("rapid",0);
      s.cycle("broken",0);
      s.cycle("stall",0);
      s.cycle("play",frames);
    }
    // Simulate a scene exit before the new worker receives its first CPU slice.
    MilkFramePipe cancelled=s.worker("cancelled");
    cancelled.shutdown();
    cancelled.start();
    s.close(cancelled);
    assert cancelled.child==null : "cancelled worker launched renderer";
    assert ProcessHandle.current().children().noneMatch(ProcessHandle::isAlive);
    System.out.println("PASS cycles="+cycles+" frames="+(long)cycles*frames);
  }
}
JAVA
} > "$tmp/Stress.java"
cd "$tmp"
javac Stress.java
java -ea -Xmx96m Stress "${1:-20}" "${2:-120}"
