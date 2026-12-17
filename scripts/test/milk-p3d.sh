#!/usr/bin/env bash
# Run with MV_AGENT=<your name> bash scripts/test/milk-p3d.sh.
# Real Processing P3D and scene code. A deterministic helper sends known
# BGRA quadrants so a row flip or channel swap cannot pass as "nonblack".
set -euo pipefail
if [[ ${1:-} != --container ]]; then
  cd "$(dirname "$0")/../.."
  exec scripts/docker.sh shell /src/scripts/test/milk-p3d.sh --container
fi
[[ -f /.dockerenv && -d /src/Music_Visualizer_CK ]]
tmp=$(mktemp -d)
cd "$tmp"
mkdir MilkTest preset-lab
mkdir MilkTest/data
cp /src/Music_Visualizer_CK/data/preset_lab.glsl MilkTest/data/
cp /src/Music_Visualizer_CK/src/{core/SceneParam,core/LabPreset,core/MilkFramePipe,scenes/PresetLabScene}.pde MilkTest/
cp /src/tools/milkplay/orbit.milk preset-lab/1.milk
export MV_MILK_RENDERER="$tmp/frames"
cat >frames <<'PY'
#!/usr/bin/env python3
import sys
top = bytes([0, 0, 255, 255]) * 320 + bytes([0, 255, 0, 255]) * 320
bottom = bytes([255, 0, 0, 255]) * 320 + bytes([255, 255, 255, 255]) * 320
frame = b"MLK1" + bottom * 180 + top * 180
while len(sys.stdin.buffer.read(1024)) == 1024:
    sys.stdout.buffer.write(frame)
    sys.stdout.buffer.flush()
PY
chmod +x frames
export MILK_TEST_HOME="$tmp"
cat >MilkTest/MilkTest.pde <<'PDE'
interface IScene {}
class Controller {}
class ControllerLayout { ControllerLayout(String a,String b){} }
void routeParamsToSticks(Controller c,SceneParam[] p){}
void handleParamKey(char k){}
int selectedParamIndex;
class ShaderCanvas {
  float smoothBass,smoothMid,smoothHigh;
  void restartClock(){}
  void draw(PGraphics pg,PShader effect,SceneParam[] p){}
}
class TestAudio {
  float frameSeconds=0.016f;
  float[] analysisSamples(){return new float[512];}
}
TestAudio audio=new TestAudio(),frameClock=audio;
String userDataDir(){return System.getenv("MILK_TEST_HOME");}
PresetLabScene lab;
PGraphics target;
void settings(){size(320,180,P3D);}
void setup(){
  target=createGraphics(320,180,P3D);
  lab=new PresetLabScene();
  lab.onEnter();
  lab.handleKey('B');
}
void draw(){
  if(lab.pipe==null || frameCount>180) throw new RuntimeException("No helper frame");
  target.beginDraw();
  lab.drawScene(target);
  target.endDraw();
  if(!lab.showingMilk) return;
  image(target,0,0);
  if(get(80,45)!=0xffff0000 || get(240,45)!=0xff00ff00 ||
     get(80,135)!=0xff0000ff || get(240,135)!=0xffffffff)
    throw new RuntimeException("P3D quadrants wrong");
  MilkFramePipe worker=lab.pipe;
  Process renderer=worker.child;
  lab.onExit();
  try {
    worker.join(2000);
    renderer.waitFor(2, java.util.concurrent.TimeUnit.SECONDS);
  } catch(InterruptedException e){throw new RuntimeException(e);}
  if(lab.pipe!=null || worker.isAlive() || renderer.isAlive())
    throw new RuntimeException("Scene exit leaked worker");
  println("MILK_P3D_PASS");
  exit();
}
PDE
export DISPLAY=:97
Xvfb "$DISPLAY" -screen 0 800x600x24 >/dev/null 2>&1 &
timeout 90 processing cli --sketch="$tmp/MilkTest" --force --run | tee result
grep -qx MILK_P3D_PASS result
