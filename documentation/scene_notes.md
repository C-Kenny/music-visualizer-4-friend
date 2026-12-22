# Scenes outside the rotation

Use the web picker to visit these scenes directly.

## Original 3D (40)

[Original 3D](../Music_Visualizer_CK/src/scenes/Original3DScene.pde) rebuilt
the flat Original mandala with depth while keeping its palette and audio
response. Watch the silhouette as the camera turns. The four diamonds have
pyramid tips on both sides, the fins curve out of the plane and the purple
circle becomes a wireframe torus. The waveform winds around it as a helix.

![Original 3D, 6 s into the test pulse (headless capture, 2026-12-23)](images/original_3d.png)

Recapture with `scripts/docker.sh capture Original3DScene`.

## Live Code

Open Live Code and save a copy of your existing `live_code.java` first.
The file lives in the sketch directory in dev mode or the
[per-user data directory](../Music_Visualizer_CK/src/core/UserPaths.pde)
in an installation. Replace its contents with one example at a time.
Save to reload, or press Y to force a reload. A compile error leaves
the last working demo running. Restore your copy when finished.

### Bass pulse

Turn up Audio boost to enlarge the bass pulse. High frequencies brighten
the blue disc. This demo ignores the clock, so Time speed has no effect.

```java
import processing.core.PGraphics;

public class LiveCode {
  public void draw(PGraphics pg, float t, float bass, float mid, float high) {
    pg.background(8, 12, 28);
    pg.noStroke();
    float size = Math.min(pg.width, pg.height) * (0.15f + 0.7f * Math.min(bass, 1f));
    pg.fill(45, 110 + 145 * Math.min(high, 1f), 255);
    pg.ellipse(pg.width / 2f, pg.height / 2f, size, size);
  }
}
```

### Travelling wave

Change Time speed to adjust how quickly the wave travels. Midrange energy
increases its height. Even in silence a shallow wave keeps moving.

```java
import processing.core.PGraphics;

public class LiveCode {
  public void draw(PGraphics pg, float t, float bass, float mid, float high) {
    pg.background(16, 12, 32);
    pg.noStroke();
    float amplitude = pg.height * (0.08f + 0.3f * Math.min(mid, 1f));
    float step = pg.width / 48f;
    for (int i = 0; i < 48; i++) {
      float y = pg.height / 2f + amplitude * (float)Math.sin(i * 0.25f - t * 3);
      pg.fill(255, 90 + 3 * i, 100);
      pg.ellipse((i + 0.5f) * step, y, step * 0.8f, step * 0.8f);
    }
  }
}
```

## Museum

This optical illusion gallery uses a fixed viewpoint. The doors close
between exhibits to hide the change in perspective. Set Gallery to 0
for the tour (14 seconds per room by default, adjustable from 6 to 36).
Select 1 through 5 to hold a single exhibit in view, in order of Ames
room, impossible steps, peripheral drift, eye sculpture and Droste
recursion. Try holding the last room and following the repeating frames
toward the centre.

## TT Sim Lab (53)

Each of the 32 courts tests different physics settings for Table Tennis 3D.
Green indicates a better score. Red flags settings that can produce
runaway shots, illegal serves or implausible rallies. Check the bottom
panel for average rally length and server win rate alongside the percentage
of runaway shots (moon %). A stable court can still favour the server.

Bass speeds up play. Once enough simulation steps have elapsed, a beat
or timeout starts the next generation. The eight best settings survive
and mutated copies replace weaker candidates. The lab displays the best
settings found so far. It does not apply them to the show scene.

Use A to advance a generation, B to toggle the panel and X to start
a fresh population.
