#!/usr/bin/env bash
# Run with MV_AGENT=<your name> bash scripts/test/milk-p3d.sh.
# Real Processing P3D and scene code. A deterministic helper sends known
# BGRA quadrants so a row flip or channel swap cannot pass as "nonblack".
set -euo pipefail
if [[ ${1:-} != --container ]]; then
  cd "$(dirname "$0")/../.."
  if [[ ${1:-} == --native ]]; then
    # Keep hardware GL on the host, and the actual P3D sketch in Xvfb.
    # The two private FIFOs carry only fixed-length PCM and frame bytes.
    export MV_MILK_SIZE=${MV_MILK_SIZE:-640x360}
    case "$MV_MILK_SIZE" in
      640x360|960x540|1280x720|1920x1080|2560x1440|3840x2160) ;;
      *) echo "Unsupported renderer size" >&2; exit 2 ;;
    esac
    helper=${MV_MILK_RENDERER:?Set MV_MILK_RENDERER to the built helper}
    [[ -x "$helper" ]]
    mkdir -p .docker-out
    bridge=$(mktemp -d .docker-out/milk-test-XXXXXX)
    mkfifo "$bridge/pcm" "$bridge/frames"
    trap 'rm -f "$bridge/pcm" "$bridge/frames"; rmdir "$bridge"' EXIT
    timeout 110 bash -c 'export EGL_PLATFORM=surfaceless
      exec "$1" "$PWD/tools/milkplay/orbit.milk" --stereo <"$2/pcm" >"$2/frames"' _ "$helper" "$bridge" &
    child=$!
    scripts/docker.sh shell /src/scripts/test/milk-p3d.sh --container "/out/${bridge##*/}" "$MV_MILK_SIZE"
    wait "$child" || [[ $? == 141 ]] # Closing an in-flight frame may raise SIGPIPE.
    exit 0
  fi
  exec scripts/docker.sh shell /src/scripts/test/milk-p3d.sh --container
fi
[[ -f /.dockerenv && -d /src/Music_Visualizer_CK ]]
tmp=$(mktemp -d)
cd "$tmp"
mkdir MilkTest preset-lab
mkdir MilkTest/data
cp /src/Music_Visualizer_CK/data/preset_lab.glsl MilkTest/data/
cp /src/Music_Visualizer_CK/src/{core/SceneParam,core/LabPreset,core/MilkFramePipe,core/MilkTextureUpload,scenes/PresetLabScene}.pde MilkTest/
cp /src/tools/milkplay/orbit.milk preset-lab/1.milk
export MV_MILK_RENDERER="$tmp/frames"
cat >frames <<'PY'
#!/usr/bin/env python3
import os
import sys
assert sys.argv[2:] == ["--stereo"]
if os.getenv("MILK_BRIDGE"):
    root = os.environ["MILK_BRIDGE"]
    width, height = map(int, os.environ["MV_MILK_SIZE"].split("x"))
    stride = 4 + width * height * 4
    with open(root+"/pcm","wb") as pcm, open(root+"/frames","rb") as frames:
        while len(block := sys.stdin.buffer.read(2048)) == 2048:
            pcm.write(block)
            pcm.flush()
            frame = frames.read(stride)
            if len(frame) != stride:
                sys.exit(1)
            sys.stdout.buffer.write(frame)
            sys.stdout.buffer.flush()
    sys.exit()
top = bytes([0, 0, 255, 255]) * 320 + bytes([0, 255, 0, 255]) * 320
bottom = bytes([255, 0, 0, 255]) * 320 + bytes([255, 255, 255, 255]) * 320
pixels = bottom * 180 + top * 180
shared = None
if os.getenv("MV_MILK_SHM"):
    # Same contract as renderer.cpp: pixels in the sketch's file, "MLK2" on the pipe.
    import mmap
    with open(os.environ["MV_MILK_SHM"], "r+b") as f:
        shared = mmap.mmap(f.fileno(), len(pixels))
while len(block := sys.stdin.buffer.read(2048)) == 2048:
    assert block[:2] == b"\xff\x7f" and block[1024:1026] == b"\x01\x80"
    if shared is not None:
        shared[:] = pixels
        sys.stdout.buffer.write(b"MLK2")
    else:
        sys.stdout.buffer.write(b"MLK1" + pixels)
    sys.stdout.buffer.flush()
PY
chmod +x frames
export MILK_TEST_HOME="$tmp"
if [[ -n ${2:-} ]]; then export MILK_BRIDGE="$2" MV_MILK_SIZE="$3"; fi
cat >MilkTest/MilkTest.pde <<'PDE'
interface IScene {}
class Controller {}
class ControllerLayout { ControllerLayout(String a,String b){} }
void routeParamsToSticks(Controller c,SceneParam[] p){}
void handleParamKey(char k){}
int selectedParamIndex;
class TestPulse { float accentPulse; }
  TestPulse analyzer=new TestPulse();
  class ShaderCanvas {
  float smoothBass,smoothMid,smoothHigh;
  void restartClock(){}
  void draw(PGraphics pg,PShader effect,SceneParam[] p){}
}
class AudioBuffer {
  float sample;
  AudioBuffer(float value){sample=value;}
  int size(){return 512;}
  float get(int i){return sample;}
}
class TestAudio {
  boolean liveQuiet(){return false;}
  boolean isDeviceInput(){return System.getenv("MILK_BRIDGE")!=null;}
  AudioBuffer left(){return new AudioBuffer(1);}
  AudioBuffer right(){return new AudioBuffer(-1);}
  float frameSeconds=0.016f;
  float[] analysisSamples(){
    float[] samples=new float[512];
    if(lab.pipe.frameCount>=18)
      for(int i=0;i<512;i++) samples[i]=0.7f*sin(TWO_PI*i/128);
    return samples;
  }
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
int observed,quietArea,peakArea;
float firstCenter,maxTravel;
void draw(){
  if(lab.pipe==null || frameCount>1200) throw new RuntimeException("No helper frame");
  target.beginDraw();
  lab.drawScene(target);
  target.endDraw();
  if(!lab.showingMilk) return;
  image(target,0,0);
  if(System.getenv("MILK_BRIDGE")!=null){
    int current=lab.pipe.frameCount;
    if(observed==current) return;
    observed=current;
    loadPixels();
    int area=0,totalX=0;
    for(int i=0;i<pixels.length;i++){
      int rgb=pixels[i];
      if(((rgb>>8)&255)>180 && ((rgb>>16)&255)<40){
        area++;
        totalX+=i%pixelWidth;
      }
    }
    if(area==0) throw new RuntimeException("No green shape");
    float cx=totalX/(float)area;
    if(quietArea==0) firstCenter=cx;
    maxTravel=max(maxTravel,abs(cx-firstCenter));
    if(current<15) quietArea=max(quietArea,area);
    if(current>20) peakArea=max(peakArea,area);
    if(current<40) return;
    println("Native P3D input="+lab.pipe.cols+"x"+lab.pipe.rows+" quiet="+quietArea+" pulse="+peakArea+" travel="+maxTravel);
    if(quietArea==0 || peakArea<quietArea*2 || maxTravel<40)
      throw new RuntimeException("Expected motion and bass response");
  } else if(get(80,45)!=0xffff0000 || get(240,45)!=0xff00ff00 ||
     get(80,135)!=0xff0000ff || get(240,135)!=0xffffffff)
    throw new RuntimeException("P3D quadrants wrong: "+hex(get(80,45))+" "+hex(get(240,45))+" "
      +hex(get(80,135))+" "+hex(get(240,135))+" want FFFF0000 FF00FF00 FF0000FF FFFFFFFF");
  MilkFramePipe worker=lab.pipe;
  Process renderer=worker.child;
  lab.onExit();
  try {
    worker.join(2000);
    renderer.waitFor(2, java.util.concurrent.TimeUnit.SECONDS);
  } catch(InterruptedException e){throw new RuntimeException(e);}
  if(lab.pipe!=null || worker.isAlive() || renderer.isAlive())
    throw new RuntimeException("Scene exit leaked worker");
  if(System.getenv("MILK_BRIDGE")==null && (!worker.usingSharedMemory || worker.sharedPath!=null))
    throw new RuntimeException("Frames did not use shared memory, or its file was left behind");
  println("MILK_P3D_PASS");
  exit();
}
PDE
export DISPLAY=:97
Xvfb "$DISPLAY" -screen 0 800x600x24 >/dev/null 2>&1 &
timeout 90 processing cli --sketch="$tmp/MilkTest" --force --run | tee result
grep -qx MILK_P3D_PASS result
