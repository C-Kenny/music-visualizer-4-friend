#!/usr/bin/env bash
# Run the actual scene's file and key handlers with a disposable user directory.
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../lib/python-env.sh" || exit 1
unset MV_MILK_FPS MV_MILK_SIZE
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 tools/preset_exchange.py examples/preset_exchange/orbit.milk "$tmp/import.json" --allow-lossy
{
cat <<'JAVA'
import java.io.*;
import java.nio.file.*;
import java.util.ArrayList;
class LabTest {
  boolean SMOKE_TEST_MODE, fixed;
  boolean isFixed(){return fixed;}
  String dataPath(String name){return "data/"+name;}
  String userDataDir() { return "."; }
  String settingsMilkSize() { return "640x360"; }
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
  int ARGB;
  class PImage {int[] pixels; int width,height; void updatePixels(){}}
  PImage createImage(int w,int h,int kind){PImage img=new PImage(); img.pixels=new int[w*h]; img.width=w; img.height=h; return img;}
  // No OpenGL here: the real upload lives in MilkTextureUpload.pde.
  int uploads;
  void uploadBgraTexture(PGraphics pg, PImage image, java.nio.ByteBuffer bgra, int w, int h){uploads++;}
  class PGraphics { int pixelWidth,pixelHeight,width,height;
    void imageMode(int m){} void image(PImage f,int x,int y,int w,int h){} void beginDraw(){} void endDraw(){} void background(int n){} void filter(PShader s){filters++;}
    // Text and box calls used by MilkDropScene's footer.
    void pushStyle(){} void popStyle(){} void textSize(float z){} void textAlign(int a,int b){} void rectMode(int m){}
    void noStroke(){} void fill(int... c){} void fill(int a,float b){} void fill(int a,int b,int c,float d){} void rect(float x,float y,float w,float h,float r){} void text(String t,float x,float y){}
    float textWidth(String t){return t.length()*7;} }
  int LEFT, TOP;
  class PShader { void set(String id, float... v){} }
  class Lane { boolean hit; }
  class TestPulse { float accentPulse; Lane kick=new Lane(); boolean isBeat, hasTempo; float bpm; }
  boolean beatOnce(){return analyzer.isBeat;}
  // The real sketch defines this in SpeedTestMode.pde; the harness has no
  // capture, so scene readouts are always allowed here (see hudAllowed()).
  boolean hudAllowed(){return true;}
  TestPulse analyzer=new TestPulse();
  class ShaderCanvas {
    float smoothBass,smoothMid,smoothHigh;
    void restartClock(){} void draw(PGraphics p,PShader s,Object o){}
  }
  class Controller { boolean bButton,bWasChorded,dpadLeftJustPressed,dpadRightJustPressed,xJustPressed,yJustPressed,lbButton,
    dpadLeftJustReleased,dpadRightJustReleased,dpadUpJustReleased,dpadDownJustReleased,
    dLeftWasChorded,dRightWasChorded,dUpWasChorded,dDownWasChorded,aJustPressed;
    float lx=960,ly=540,rx=960,ry=540,lt,rt; }   // sticks centred like the real controller
  int width=1920,height=1080;
  float TWO_PI=6.2831855f;
  float abs(float v){return Math.abs(v);}
  float ease(float k){return k;}
  float decay(float k){return k;}
  boolean newTick(){return true;}
  int filters;
  class ControllerLayout { ControllerLayout(String a,String b){} }
  PShader loadShader(String name){return new PShader();}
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
cat Music_Visualizer_CK/src/scenes/MilkDropScene.pde Music_Visualizer_CK/src/scenes/MilkFx.pde Music_Visualizer_CK/src/scenes/MilkVotes.pde
cat <<'JAVA'
  // A switching helper: only same-folder switches go in-band, and a preset
  // that fails to load ends the worker, so the scene falls back as before.
  void switchFailure() throws Exception {
    MilkFramePipe worker = new MilkFramePipe(Path.of("fault.py").toAbsolutePath().toString(), Path.of("switch"));
    worker.start();
    worker.submit(null);
    long start = System.nanoTime();
    while (worker.frameCount < 1 && System.nanoTime()-start < 3000000000L) Thread.sleep(5);
    assert worker.frameCount == 1 && worker.switchable : "helper did not offer switching";
    assert !worker.switchTo(Path.of("/elsewhere/x.milk")) : "another folder needs a fresh helper";
    assert worker.switchTo(Path.of("broken.milk")) && worker.current.equals(Path.of("broken.milk"));
    worker.join(3000);
    assert !worker.isAlive() && worker.unhealthy() && worker.failure.equals("Preset failed to load") : worker.failure;
    assert !worker.switchTo(Path.of("again.milk")) : "a stopped worker takes no switches";
  }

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

  MilkDropScene scannedScene() throws Exception {
    MilkDropScene scene = new MilkDropScene();
    scene.rescan();
    scene.scan.get(5, java.util.concurrent.TimeUnit.SECONDS);
    scene.finishScan();
    return scene;
  }

  // One scene, every preset reachable with J/K, wrapping both ways.
  void milkDropChecks() throws Exception {
    SMOKE_TEST_MODE=true;
    Files.createDirectories(Path.of("milkdrop"));
    Files.writeString(Path.of("milkdrop/shuffle.txt"), "off");
    MilkDropScene loading = new MilkDropScene();
    loading.scan = new java.util.concurrent.FutureTask<ArrayList<File>>(() -> new ArrayList<File>());
    loading.drawScene(new PGraphics());
    assert loading.effect == null : "Library scan flashed the Lab shader";
    MilkDropScene scene = scannedScene();
    assert !scene.needsWarmUp() && scene.inRotation() : "MilkDrop must be reachable with LB/RB";
    // 10 bundled + 2 bundled scene ports (data/milkdrop/Our scenes) + the
    // MV_MILK_DIR folder the script lists twice (scanned once).
    assert scene.library.size()==13 : "bundled + extra presets: "+scene.library.size();
    assert scene.pipe==null && scene.title.startsWith("1/13") && scene.title.endsWith("Orbit") : scene.title;
    assert scene.hudBadgeLines()[1].equals("Orbit") && scene.hudBadgeLines()[2].startsWith("1 of 13") : java.util.Arrays.toString(scene.hudBadgeLines());
    // Votes: saved before counted, summed again after a restart, keyed by content.
    assert scene.selectedSha != null && scene.selectedSha.length() == 64 : scene.selectedSha;
    scene.castVote(1); scene.castVote(1); scene.castVote(-1);
    assert scene.hudBadgeLines()[3].equals("votes: +1  (2 up, 1 down)") : scene.hudBadgeLines()[3];
    assert scene.voteNote.equals("Voted down   score +1") && scene.secondsSinceVote == 0 : scene.voteNote;
    MilkVotes reread = new MilkVotes(new File("milkdrop"));
    reread.load();
    assert reread.describe(scene.selectedSha).equals("votes: +1  (2 up, 1 down)") : reread.describe(scene.selectedSha);
    assert scene.claimsKey('+') && scene.claimsKey('=') && scene.claimsKey('-') && scene.claimsKey('_');
    // Vote filter: U cycles all -> unvoted -> voted -> all.
    File voted = scene.selected;
    assert scene.shaByFile.size() == 13 && scene.unvotedLeft == 12 : scene.shaByFile.size() + " " + scene.unvotedLeft;
    scene.cycleVoteFilter();
    assert scene.voteFilter == scene.VOTES_UNVOTED && scene.library.size() == 12 && !scene.library.contains(voted) : scene.library.size();
    File justVoted = scene.selected;
    scene.castVote(1);                       // voting keeps it on screen...
    assert scene.selected.equals(justVoted) && scene.unvotedLeft == 11;
    scene.selectPreset(1); scene.selectPreset(-1);   // ...but stepping skips it
    assert !scene.selected.equals(justVoted) && !scene.hasVotes(scene.selected) : scene.selected;
    scene.cycleVoteFilter();
    assert scene.voteFilter == scene.VOTES_VOTED && scene.library.size() == 2 : scene.library.size();
    scene.rescan();
    scene.scan.get(5, java.util.concurrent.TimeUnit.SECONDS);
    scene.finishScan();
    assert scene.library.size()==2;
    // A legacy saved filter must not restrict playback on re-entry.
    Files.writeString(Path.of("milkdrop/vote-filter.txt"), "voted");
    scene.onExit();
    scene.onEnter();
    scene.scan.get(5, java.util.concurrent.TimeUnit.SECONDS);
    scene.finishScan();
    java.util.Set<File> visited = new java.util.HashSet<>();
    for (int i=0; i<13; i++) { visited.add(scene.selected); scene.selectPreset(1); }
    assert visited.size()==13 : visited.size();
    assert scene.voteFilter == scene.VOTES_ALL && scene.library.size() == 13;
    assert scene.hudBadgeLines()[4].startsWith("showing all presets   11 not rated   0 favourites") : scene.hudBadgeLines()[4];
    // Diamonds: D toggles, counts as reviewed, own filter, survives a restart.
    scene.selectPreset(0);
    File gem = scene.selected;
    boolean gemWasReviewed = scene.hasVotes(gem);
    scene.toggleDiamond();
    assert scene.isDiamond(gem) && scene.hasVotes(gem) && scene.hudBadgeLines()[1].startsWith("*** FAVOURITE ***") : scene.hudBadgeLines()[1];
    assert scene.voteNote.equals("Added to favourites   1 in the list") : scene.voteNote;
    assert scene.unvotedLeft == (gemWasReviewed ? 11 : 10) : scene.unvotedLeft;
    MilkVotes rereadGems = new MilkVotes(new File("milkdrop"));
    rereadGems.load();
    assert rereadGems.isDiamond(scene.selectedSha) && rereadGems.diamonds.size() == 1;
    scene.voteFilter = scene.VOTES_VOTED;
    scene.cycleVoteFilter();
    assert scene.voteFilter == scene.VOTES_DIAMONDS && scene.library.size() == 1 && scene.library.get(0).equals(gem);
    scene.toggleDiamond();
    assert !scene.isDiamond(gem) && scene.unvotedLeft == 11 && scene.voteNote.startsWith("Removed from favourites");
    rereadGems = new MilkVotes(new File("milkdrop"));
    rereadGems.load();
    assert rereadGems.diamonds.isEmpty() && !new File("milkdrop/diamonds.tsv.tmp").exists();
    scene.voteFilter = scene.VOTES_ALL;
    scene.applyFilter();
    // Auto-advance: after AUTO_SECONDS the next preset comes by itself.
    analyzer.isBeat = true;
    frameSeconds = 1f;
    scene.selectPreset(0);
    int autoStart = scene.index, autoFrom = autoStart;
    for (int f = 0; f < 29; f++) { scene.autoAdvanceStep(); scene.landPendingStep(); }
    assert scene.index == autoFrom : "waits " + scene.AUTO_SECONDS + " s";
    for (int f = 0; f < 2; f++) { scene.autoAdvanceStep(); scene.landPendingStep(); }
    assert scene.index != autoFrom : "moves on by itself";
    scene.handleKey('Z');
    assert !scene.autoAdvance && scene.voteNote.startsWith("Auto-advance off");
    autoFrom = scene.index;
    for (int f = 0; f < 60; f++) { scene.autoAdvanceStep(); scene.landPendingStep(); }
    assert scene.index == autoFrom : "Z stops it";
    scene.handleKey('Z');
    assert scene.autoAdvance;
    analyzer.isBeat = false;
    scene.index = autoStart;
    scene.showIndex(false);
    // Switch on the beat: presses add up, land on the beat or after one beat.
    assert scene.switchOnBeat : "default is on the beat";
    scene.selectPreset(0);
    int before = scene.index;
    frameSeconds = 0.016f;
    scene.requestStep(1); scene.requestStep(1); scene.requestStep(1);
    assert scene.pendingSteps == 3 && scene.index == before : scene.pendingSteps + " " + scene.index;
    assert scene.hudBadgeLines()[2].endsWith("next: +3 on the beat") : scene.hudBadgeLines()[2];
    analyzer.isBeat = false;
    scene.landPendingStep();
    assert scene.index == before && scene.pendingSteps == 3 : "waits for the beat";
    analyzer.isBeat = true;
    scene.landPendingStep();
    assert scene.index == (before + 3) % scene.library.size() && scene.pendingSteps == 0 : scene.index;
    assert !scene.hudBadgeLines()[2].contains("next:") : scene.hudBadgeLines()[2];
    analyzer.isBeat = false;
    analyzer.hasTempo = true; analyzer.bpm = 120;   // one beat = 0.5 s
    scene.requestStep(-1);
    for (int f = 0; f < 20; f++) scene.landPendingStep();   // 0.32 s
    assert scene.pendingSteps == -1 : "still inside one beat";
    for (int f = 0; f < 20; f++) scene.landPendingStep();   // past 0.5 s
    assert scene.pendingSteps == 0 && scene.index == (before + 2) % scene.library.size() : "lands after one beat at most";
    analyzer.hasTempo = false; analyzer.bpm = 0;
    scene.toggleSwitchOnBeat();
    assert !scene.switchOnBeat && !scene.readSwitchOnBeat();
    scene.requestStep(1);
    assert scene.pendingSteps == 0 && scene.index == (before + 3) % scene.library.size() : "W off: at once";
    scene.toggleSwitchOnBeat();
    assert scene.switchOnBeat && scene.readSwitchOnBeat();
    // The browsing checks below (and the scenes they create, which read the
    // saved setting) test stepping, not timing: at once, from the first preset.
    scene.toggleSwitchOnBeat();
    scene.index = before;
    scene.showIndex(false);
    scene.handleKey('k');
    assert scene.title.startsWith("2/13") && scene.title.endsWith("Tide") : scene.title;
    scene.handleKey('j');
    scene.handleKey('j');
    assert scene.title.startsWith("13/13") && scene.title.endsWith("X / x") : scene.title;
    Controller pad = new Controller();
    pad.dpadRightJustReleased = true;
    scene.applyController(pad);
    assert scene.title.startsWith("1/13") : scene.title;
    assert scene.pipe==null : "smoke mode must not start the helper";
    scene.onExit();
    // A fetched pack: theme folders, a .git to skip, textures for the helper.
    Path orbit = Path.of("data/milkdrop/01 Orbit.milk");
    for (String f : new String[]{"milkdrop/A/a.milk", "milkdrop/B/b.milk", "milkdrop/.git/hidden.milk", "milkdrop/! Transition/fade.milk"}) {
      Files.createDirectories(Path.of(f).getParent());
      Files.copy(orbit, Path.of(f));
    }
    MilkDropScene browse = scannedScene();
    assert browse.library.size()==15 : "with pack: "+browse.library.size();
    assert browse.milkDataDir()==null;
    String[] forward = {"11/15", "13/15", "14/15", "15/15", "1/15"};
    String[] names = {"Our scenes / Shader Tunnel Trip", "A / a", "B / b", "X / x"};
    for (int i = 0; i < 5; i++) {
      browse.handleKey('K');
      assert browse.title.startsWith(forward[i]) && (i == 4 || browse.title.endsWith(names[i])) : browse.title;
    }
    for (int i = 3; i >= 0; i--) {
      browse.handleKey('J');
      assert browse.title.endsWith(names[i]) : browse.title;
    }
    browse.handleKey('J');
    assert browse.title.startsWith("1/15") : "back to the first bundled preset: "+browse.title;
    // MV_MILK_PRESET: part of a name (any case) or a 1-based number.
    assert browse.library.get(browse.startingIndex("tunnel trip")).getName().equals("Shader Tunnel Trip.milk");
    assert browse.startingIndex("2") == 1 && browse.startingIndex("999") == 14 && browse.startingIndex("no such") == 0;
    Files.createDirectories(Path.of("milkdrop/textures/textures"));
    assert browse.milkDataDir()!=null && browse.milkDataDir().endsWith("textures");
    browse.onExit();
    // Triage verdicts: a/a.milk broken for this engine (hidden), b/b.milk
    // broken only for another engine, x.milk broken but edited since (size
    // differs) and a working bucket: both stay visible.
    long size = Files.size(orbit);
    String a = Path.of("milkdrop/A/a.milk").toRealPath().toString();
    String b = Path.of("milkdrop/B/b.milk").toRealPath().toString();
    String x = Path.of(System.getenv("MV_MILK_DIR").split(":")[0], "X", "x.milk").toRealPath().toString();
    String first = Path.of("data/milkdrop/01 Orbit.milk").toRealPath().toString();
    Files.writeString(Path.of("milkdrop/triage.tsv"),
      "projectm-3.1.12\tshader_error\t" + size + "\t" + a + "\n"
      + "projectm-4.1.8\tblack\t" + size + "\t" + b + "\n"
      + "projectm-3.1.12\tblack\t" + (size + 1) + "\t" + x + "\n"
      + "projectm-3.1.12\tdim\t" + size + "\t" + first + "\n"
      + "not a row\n");
    MilkDropScene triaged = scannedScene();
    assert triaged.library.size()==14 && triaged.hiddenCount==1 : "hidden: "+triaged.hiddenCount;
    assert triaged.controls.endsWith("B show 1 broken") : triaged.controls;
    for (File f : triaged.library) assert !f.getName().equals("a.milk") : "broken preset still listed";
    triaged.handleKey('k');
    File kept = triaged.selected;
    triaged.handleKey('b');
    assert triaged.library.size()==15 && triaged.selected.equals(kept) && triaged.controls.endsWith("B hide broken");
    triaged.handleKey('B');
    assert triaged.library.size()==14 && triaged.selected.equals(kept) : triaged.title;
    triaged.onExit();
    Files.delete(Path.of("milkdrop/triage.tsv"));
    // An approved folder: only bundled + approved presets are listed; the user
    // folder's A/B packs and the MV_MILK_DIR folder are left out.
    Files.createDirectories(Path.of("milkdrop/approved/Pack"));
    Files.copy(orbit, Path.of("milkdrop/approved/Pack/p.milk"));
    MilkDropScene approved = scannedScene();
    assert approved.approvedOnly && approved.library.size()==13 : "approved: "+approved.library.size();
    for (File f : approved.library)
      assert !f.getName().equals("a.milk") && !f.getName().equals("x.milk") : "unapproved preset listed: "+f;
    assert approved.library.get(12).getName().equals("p.milk");
    approved.onExit();
    Files.delete(Path.of("milkdrop/approved/Pack/p.milk"));
    Files.delete(Path.of("milkdrop/approved/Pack"));
    Files.delete(Path.of("milkdrop/approved"));
    SMOKE_TEST_MODE=false;
    if (System.getenv("MV_MILK_RENDERER") != null) {
      MilkDropScene live = scannedScene();
      MilkFramePipe startedWith = live.pipe;
      for (int step=0; step<3; step++) {
        MilkFramePipe active = live.pipe;
        assert active != null && active.current.equals(live.selected.toPath());
        // Presets in one folder share a helper that switches in place.
        if (step > 0) assert active == startedWith && startedWith.switchable && startedWith.child.isAlive() : "switch restarted the helper";
        int framesBefore = active.frameCount;
        long start=System.nanoTime();
        while(!live.showingMilk && System.nanoTime()-start<6000000000L) {
          live.drawMilk(new PGraphics());
          Thread.sleep(10);
        }
        assert live.showingMilk && uploads>0 && active.frameCount > framesBefore;
        live.showingMilk=false;
        live.handleKey('k');
      }
      MilkFramePipe last = live.pipe;
      live.onExit();
      assert live.pipe==null && live.milkFrame==null;
      last.join(2000);
      assert !last.isAlive();
    }
    milkFxChecks();
    println("MilkDrop scene passed");
  }

  // Live effects: no pass while idle, a look or a trigger turns it on, A
  // resets, and the auto-pilot never drifts these knobs.
  void milkFxChecks() {
    frameSeconds = 1/60f;
    MilkFx f = new MilkFx();
    PGraphics pg = new PGraphics(); pg.width = 1920; pg.height = 1080;
    for (SceneParam p : f.getParams()) assert !p.drifts : p.id + " must not drift";
    int before = filters;
    f.applyController(new Controller());
    f.apply(pg);
    assert filters == before : "idle effects must not cost a pass";
    f.nextLook();
    assert f.LOOK_NAMES[f.look].equals("kaleidoscope") && f.pMirror.value == 6;
    f.apply(pg);
    assert filters == before + 1;
    Controller pad = new Controller();
    pad.lt = 1;
    for (int i = 0; i < 120; i++) f.applyController(pad);
    assert f.mirrorLive > 11 : "LT held: " + f.mirrorLive;
    pad.lt = 0; pad.ly = 0;                    // left stick fully up: zoom in
    float zoom = f.pZoom.value;
    f.applyController(pad); f.apply(pg);
    assert f.pZoom.value > zoom : "zoom " + zoom + " -> " + f.pZoom.value;
    pad.ly = 540; pad.aJustPressed = true;
    f.applyController(pad);
    assert f.look == 0 && f.pZoom.value == 1 && f.pMirror.value == 0;
    for (int i = 0; i < 400; i++) { pad.aJustPressed = false; f.applyController(pad); f.apply(pg); }
    int settled = filters;
    f.apply(pg);
    assert filters == settled : "after reset and release the pass stops again";
  }

  public static void main(String[] args) throws Exception {
    if (args.length == 1 && args[0].equals("launch")) {
      LabTest host = new LabTest();
      MilkDropScene milk = host.new MilkDropScene();
      milk.loadPlayback();
      assert milk.samplePeriod == 6944444L && milk.milkSize.equals(host.settingsMilkSize());
      milk.pipe = host.new MilkFramePipe("", Path.of("."), milk.milkSize);
      milk.report(milk.milkPlaying());
      assert milk.getCodeLines()[2].contains("640x360   144 fps cap");
      return;
    }
    new LabTest().milkDropChecks();
    PresetLabScene scene = new LabTest().new PresetLabScene();
    scene.onEnter();
    LabTest source=new LabTest();
    PresetLabScene flow=source.new PresetLabScene();
    flow.pipe = source.new MilkFramePipe("", Path.of("."));
    flow.onEnter();
    assert flow.pipe == null : "Lab re-entry retained MilkDrop playback";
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
    source.switchFailure();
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
      assert scene.samplePeriod==16666667L && scene.milkSize.equals(source.settingsMilkSize());
      assert scene.status.contains("Invalid playback");
    }
    Path env=Path.of(".env");
    Files.writeString(config,"size=960x540\nfps=30");
    Files.writeString(env,"# desktop\r\nMV_MILK_SIZE = 2560x1440 # quality\r\nMV_MILK_FPS=45\nUNRELATED=ignored");
    scene.loadPlayback();
    assert scene.milkSize.equals("2560x1440") && scene.samplePeriod==22222222L;
    Files.writeString(env,"MV_MILK_SIZE=3840x2160\nMV_MILK_FPS=0");
    scene.loadPlayback();
    assert scene.milkSize.equals("960x540") && scene.samplePeriod==33333333L;
    Files.writeString(env,"MV_MILK_SIZE=1920x1080\nMV_MILK_FPS=60");
    scene.loadPlayback();
    assert scene.milkSize.equals("1920x1080") && scene.samplePeriod==16666667L;
    Files.writeString(env,"MV_MILK_FPS=144\n" + "#".repeat(16384));
    scene.loadPlayback();
    assert scene.milkSize.equals("960x540") && scene.samplePeriod==33333333L;
    Files.delete(env);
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
        java.nio.ByteBuffer shown=scene.pipe.shownFrame();
        for(int i=0;i<shown.capacity();i+=4) if((shown.getInt(i)&0xffffff)!=0) lit++;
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
if mode == "switch":  # switching helper: one good frame, then every switch fails
    out = sys.stdout.buffer
    out.write(b"MLKR")
    out.flush()
    while len(block := sys.stdin.buffer.read(2048)) == 2048:
        out.write(b"MLKS" + (1).to_bytes(4, sys.byteorder) if block.startswith(b"MV-MILK-SWITCH-1")
                  else b"MLK1" + bytes(640 * 360 * 4))
        out.flush()
    sys.exit(0)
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
# An extra preset folder outside the user folder, listed twice to check it is scanned once.
mkdir -p "$tmp/extra/X"
cp tools/milkplay/orbit.milk "$tmp/extra/X/x.milk"
(cd "$tmp" && javac LabTest.java &&
  MV_MILK_FPS=144 java -ea LabTest launch &&
  MV_MILK_PRESET=1 MV_MILK_DIR="$tmp/extra:$tmp/extra" java -ea LabTest)
python3 tools/preset_exchange.py "$tmp/output.json" "$tmp/output.milk" --allow-lossy
if [[ -n "${MV_MILK_RENDERER:-}" ]]; then
  # Exercise exported waves in projectM, including the precision comment.
  for n in 1 2; do
    python3 tools/preset_exchange.py "examples/preset_lab/$n.json" "$tmp/$n.milk" --allow-lossy
  done
  EGL_PLATFORM=surfaceless MV_MILK_SIZE=640x360 python3 tools/milkplay/test-frames.py \
    "$MV_MILK_RENDERER" "$tmp/1.milk" "$tmp/2.milk"
fi
