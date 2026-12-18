#!/usr/bin/env bash
# Run the actual scene's file and key handlers with a disposable user directory.
set -eu
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 tools/preset_exchange.py examples/preset_exchange/orbit.milk "$tmp/import.json" --allow-lossy
{
cat <<'JAVA'
import java.io.*;
import java.nio.file.*;
class LabTest {
  boolean SMOKE_TEST_MODE, fixed;
  boolean isFixed(){return fixed;}
  String dataPath(String name){return "data/"+name;}
  String userDataDir() { return "."; }
  interface IScene {}
  int RGB, CORNER;
  LabTest audio=this;
  class AudioBuffer {
    float sample;
    AudioBuffer(float x){sample=x;}
    int size(){return 1;}
    float get(int i){return sample;}
  }
  boolean quiet;
  boolean liveQuiet(){return quiet;}
  boolean isDeviceInput(){return false;}
  AudioBuffer left(){return new AudioBuffer(2);}
  AudioBuffer right(){return new AudioBuffer(-2);}
  float[] analysisSamples(){return new float[512];}
  class PImage {int[] pixels; void updatePixels(){}}
  PImage createImage(int w,int h,int kind){PImage img=new PImage(); img.pixels=new int[w*h]; return img;}
  class PGraphics { int pixelWidth,pixelHeight,width,height;
    void imageMode(int m){} void image(PImage f,int x,int y,int w,int h){} void beginDraw(){} void endDraw(){} void background(int n){} }
  class PShader { void set(String id, float... v){} }
  class TestPulse { float accentPulse; }
  TestPulse analyzer=new TestPulse();
  class ShaderCanvas {
    float smoothBass,smoothMid,smoothHigh;
    void restartClock(){} void draw(PGraphics p,PShader s,Object o){}
  }
  class Controller {}
  class ControllerLayout { ControllerLayout(String a,String b){} }
  PShader loadShader(String name){return null;}
  void println(String msg){System.out.println(msg);}
  void routeParamsToSticks(Controller c,SceneParam[] p){}
  void handleParamKey(char k){}
  int selectedParamIndex;
  LabTest frameClock=this;
  float frameSeconds;
  float min(float a,float b){return Math.min(a,b);}
  float lerp(float a,float b,float t){return a+(b-a)*t;}
  int constrain(int v,int a,int b){return Math.max(a,Math.min(b,v));}
  float constrain(float v,float a,float b){return Math.max(a,Math.min(b,v));}
JAVA
cat Music_Visualizer_CK/src/{core/SceneParam,core/MilkFramePipe,core/LabPreset,scenes/PresetLabScene}.pde
cat Music_Visualizer_CK/src/scenes/Milk*Scene.pde
cat <<'JAVA'
  // Exercise the actual IO thread even when no GPU or native binary is available.
  void rendererFault(String mode, String reason) throws Exception {
    PresetLabScene scene = new PresetLabScene();
    scene.onEnter();
    String saved = scene.preset.encode();
    String binary = Path.of(mode.equals("missing") ? "absent" : "fault.py").toAbsolutePath().toString();
    MilkFramePipe worker = new MilkFramePipe(binary, Path.of(mode));
    scene.pipe = worker;
    worker.start();
    try {
      worker.submit(null);
      if (mode.equals("stall")) {
        long start = System.nanoTime();
        while (!Files.exists(Path.of("stalled")) && System.nanoTime()-start < 3000000000L)
          Thread.sleep(5);
        assert Files.exists(Path.of("stalled")) && worker.child.isAlive();
        synchronized (worker) {
          worker.pendingSince -= 6000000000L;
        }
      } else {
        worker.join(3000);
        assert !worker.isAlive() : mode;
      }
      assert worker.unhealthy() && worker.failure.startsWith(reason) : mode + ": " + worker.failure;
      assert worker.frameCount == 0 && !worker.fresh;
      assert !scene.drawMilk(new PGraphics()) && scene.pipe == null;
      assert saved.equals(scene.preset.encode());
      worker.join(2000);
      assert !worker.isAlive() : mode;
      if (worker.child != null) assert worker.child.waitFor(2, java.util.concurrent.TimeUnit.SECONDS);
      else assert mode.equals("missing");
    } finally {
      scene.onExit();
    }
  }

  void galleryChecks() throws Exception {
    MilkGalleryScene[] entries = {new MilkOrbitScene(), new MilkTideScene(), new MilkLanternScene(), new MilkHaloScene(), new MilkCometScene(), new MilkLotusScene(), new MilkHelixScene(), new MilkCompassScene(), new MilkCascadeScene(), new MilkEclipseScene()};
    int id=0;
    for(MilkGalleryScene entry:entries) {
      ++id;
      assert !entry.needsWarmUp() && !entry.inRotation();
      SMOKE_TEST_MODE=true;
      entry.onEnter();
      assert entry.pipe==null;
      entry.onExit();
      SMOKE_TEST_MODE=false;
      fixed=true;
      entry.onEnter();
      assert entry.pipe==null;
      entry.onExit();
      fixed=false;
      for(int visit=0;visit<2;visit++) {
        entry.onEnter();
        MilkFramePipe active=entry.pipe;
        try {
          if(System.getenv("MV_MILK_RENDERER")==null) {
            assert active==null;
            entry.drawScene(new PGraphics());
          } else {
            assert active.file.equals(Path.of("data/milkdrop/"+id+".milk"));
            long start=System.nanoTime();
            while(!entry.showingMilk && System.nanoTime()-start<6000000000L) {
              entry.drawMilk(new PGraphics());
              Thread.sleep(10);
            }
            assert entry.showingMilk && entry.milkFrame!=null;
          }
        } finally {
          entry.onExit();
          assert entry.pipe==null && entry.milkFrame==null;
          if(active!=null) {
            active.join(2000);
            assert !active.isAlive();
            active.child.waitFor(2,java.util.concurrent.TimeUnit.SECONDS);
            assert !active.child.isAlive();
          }
        }
      }
    }
    println("MilkDrop gallery lifecycle passed");
  }

  public static void main(String[] args) throws Exception {
    new LabTest().galleryChecks();
    PresetLabScene scene = new LabTest().new PresetLabScene();
    scene.onEnter();
    LabTest source=new LabTest();
    PresetLabScene flow=source.new PresetLabScene();
    flow.onEnter();
    PGraphics canvas=source.new PGraphics();
    for(int fps:new int[]{30,60,144}) {
      source.frameSeconds=1f/fps;
      float step=source.frameSeconds*flow.knobs[0].value;
      assert step>0;
      for(int frame=0; frame<14*fps; frame++) {
        source.quiet=frame>=fps && frame<13*fps;
        float before=flow.travel;
        flow.drawScene(canvas);
        assert Math.abs(flow.travel-before-step)<0.00001f : "motion jumped or stalled";
      }
    }
    source.rendererFault("missing", "Cannot start");
    source.rendererFault("header", "Bad frame header");
    source.rendererFault("partial", "Renderer stopped");
    source.rendererFault("stall", "Renderer timed out");
    MilkFramePipe test=source.new MilkFramePipe("",Path.of("."));
    Path config = Path.of("preset-lab/playback.properties");
    assert scene.samplePeriod == 16666667L;
    Files.writeString(config, "size=960x540\nfps=30");
    scene.onEnter();
    MilkFramePipe configured=source.new MilkFramePipe("", Path.of("."), scene.milkSize);
    assert configured.cols==960 && configured.rows==540 && scene.samplePeriod==33333333L;
    for (String bad : new String[]{"size=1280x720\nfps=0", "size=bad\nfps=30", "other=1", "#".repeat(1025)}) {
      Files.writeString(config, bad);
      scene.onEnter();
      assert scene.samplePeriod==16666667L && java.util.Objects.equals(scene.milkSize,System.getenv("MV_MILK_SIZE"));
      assert scene.status.contains("Invalid playback");
    }
    Files.delete(config);
    scene.onEnter();
    test.submitStereo(source.left(), source.right());
    java.nio.ByteBuffer pcm=java.nio.ByteBuffer.wrap(test.pending).order(java.nio.ByteOrder.LITTLE_ENDIAN);
    assert pcm.getShort(0)==32767 && pcm.getShort(1024)==-32767;
    assert pcm.getShort(2)==0 && pcm.getShort(1026)==0;
    test.submitStereo(null,source.right());
    assert pcm.getShort(0)==-32767 && pcm.getShort(1024)==-32767;
    test.submit(new float[]{0.5f});
    assert pcm.getShort(0)==16383 && pcm.getShort(1024)==16383;
    if (System.getenv("MV_MILK_RENDERER") != null) {
      LabTest host = new LabTest();
      PGraphics target = host.new PGraphics();
      scene.handleKey('B');
      assert scene.pipe != null;
      for(int pass=0;pass<2;pass++){
        long start=System.nanoTime();
        while(!scene.showingMilk && System.nanoTime()-start<6000000000L) {
          boolean painted=scene.drawMilk(target);
          if(pass==1) assert painted;
          Thread.sleep(5);
        }
        assert scene.showingMilk && scene.milkSlot==pass+1;
        int lit=0;
        for(int pixel:scene.milkFrame.pixels) if((pixel&0xffffff)!=0) lit++;
        assert lit>100;
        if(pass==0) scene.handleKey('K');
      }
      MilkFramePipe worker=scene.pipe;
      worker.child.toHandle().destroyForcibly();
      worker.submit(null);
      worker.join(2000);
      assert !scene.drawMilk(target) && scene.pipe==null;
      scene.handleKey('B');
      worker=scene.pipe;
      synchronized(worker) {
        worker.pendingSince=System.nanoTime()-6000000000L;
        assert !worker.unhealthy();
        worker.submit(null);
        worker.pendingSince-=6000000000L;
        worker.submit(null);
        assert worker.unhealthy();
        assert !scene.drawMilk(target) && scene.pipe==null;
      }
      assert !scene.drawMilk(target) && scene.pipe==null;
      worker.join(2000);
      assert !worker.isAlive();
      scene.handleKey('B');
      scene.onExit();
      assert scene.pipe==null;
    }
    String first = scene.preset.encode();
    String mixed = Files.readString(Path.of("blend.json"));
    scene.preset.decode(mixed);
    assert scene.preset.silkAmount() == 0.35f;
    scene.handleKey('Y');
    assert scene.preset.silkAmount() == 0.65f;
    String encoded = scene.preset.encode();
    scene.preset.decode(encoded);
    assert encoded.equals(scene.preset.encode());
    try {
      scene.preset.decode(mixed.replace("0.35","1.5"));
      throw new AssertionError("bad blend accepted");
    } catch (IllegalArgumentException expected) {}
    assert encoded.equals(scene.preset.encode());
    scene.preset.decode(first);
    assert scene.preset.silkAmount() == 0 && first.equals(scene.preset.encode());
    assert !scene.preset.alternate && scene.knobs[2].value == 12;
    scene.handleKey('K');
    assert scene.preset.alternate && scene.knobs[2].value == 7;
    scene.handleKey('Y');
    scene.handleKey('U');
    assert scene.slot == 3 && !scene.preset.alternate;
    String saved = scene.preset.encode();
    Path file = Path.of("preset-lab/3.json");
    assert Files.readString(file).equals(saved);
    for(String bad : new String[]{first.replace("0.9","3"), first.replace("12.0","NaN"),
        first.replace("{","{\"version\":1,"), first.replace("1.3","1e999"), "[]", " ".repeat(4097)}) {
      Files.writeString(file,bad);
      scene.handleKey('R');
      assert saved.equals(scene.preset.encode());
    }
    scene.handleKey('K');
    assert first.equals(scene.preset.encode());
    scene.preset.decode(Files.readString(Path.of("import.json")));
    Files.writeString(Path.of("output.json"),scene.preset.encode());
  }
}
JAVA
} >"$tmp/LabTest.java"
cat >"$tmp/fault.py" <<'PYTHON'
#!/usr/bin/env python3
from pathlib import Path
import sys
import time

mode = Path(sys.argv[1]).name
assert sys.argv[2] == "--stereo" and len(sys.stdin.buffer.read(2048)) == 2048
sys.stdout.buffer.write(b"BAD!" if mode == "header" else b"MLK1" + bytes(16))
sys.stdout.buffer.flush()
if mode == "stall":
    Path("stalled").touch()
    time.sleep(15)  # Long enough to detect a failed kill, bounded if the JVM exits.
PYTHON
chmod +x "$tmp/fault.py"
cp examples/blend/4.json "$tmp/blend.json"
mkdir "$tmp/data"
cp -r Music_Visualizer_CK/data/milkdrop "$tmp/data/"
cp -r examples/preset_lab "$tmp/preset-lab"
for n in 1 2; do cp tools/milkplay/orbit.milk "$tmp/preset-lab/$n.milk"; done
(cd "$tmp" && javac LabTest.java && java -ea LabTest)
python3 tools/preset_exchange.py "$tmp/output.json" "$tmp/output.milk" --allow-lossy
if [[ -n "${MV_MILK_RENDERER:-}" ]]; then
  # Exercise exported waves in projectM, including the precision comment.
  for n in 1 2; do
    python3 tools/preset_exchange.py "examples/preset_lab/$n.json" "$tmp/$n.milk" --allow-lossy
  done
  EGL_PLATFORM=surfaceless MV_MILK_SIZE=640x360 python3 tools/milkplay/test-frames.py \
    "$MV_MILK_RENDERER" "$tmp/1.milk" "$tmp/2.milk"
fi
