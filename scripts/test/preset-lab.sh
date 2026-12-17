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
  class PGraphics { int pixelWidth,pixelHeight; void beginDraw(){} void endDraw(){} void background(int n){} }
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
cat Music_Visualizer_CK/src/{core/SceneParam,core/LabPreset,scenes/PresetLabScene}.pde
cat <<'JAVA'
  public static void main(String[] args) throws Exception {
    PresetLabScene scene = new LabTest().new PresetLabScene();
    scene.onEnter();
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
(cd "$tmp" && javac LabTest.java && java -ea LabTest)
python3 tools/preset_exchange.py "$tmp/output.json" "$tmp/output.milk" --allow-lossy
