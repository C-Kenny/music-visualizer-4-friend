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
  boolean isDeviceInput(){return false;}
  AudioBuffer left(){return new AudioBuffer(2);}
  AudioBuffer right(){return new AudioBuffer(-2);}
  float[] analysisSamples(){return new float[512];}
  class PImage {int[] pixels; void updatePixels(){}}
  PImage createImage(int w,int h,int kind){PImage img=new PImage(); img.pixels=new int[w*h]; return img;}
  class PGraphics { int pixelWidth,pixelHeight,width,height;
    void imageMode(int m){} void image(PImage f,int x,int y,int w,int h){} void beginDraw(){} void endDraw(){} void background(int n){} }
  class PShader { void set(String id, float... v){} }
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
cat <<'JAVA'
  public static void main(String[] args) throws Exception {
    PresetLabScene scene = new LabTest().new PresetLabScene();
    scene.onEnter();
    LabTest source=new LabTest();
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
cp -r examples/preset_lab "$tmp/preset-lab"
for n in 1 2; do cp tools/milkplay/orbit.milk "$tmp/preset-lab/$n.milk"; done
(cd "$tmp" && javac LabTest.java && java -ea LabTest)
python3 tools/preset_exchange.py "$tmp/output.json" "$tmp/output.milk" --allow-lossy
