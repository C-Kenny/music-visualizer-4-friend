/*
Music Visualizer ♫ ♪♪
*/
import org.gicentre.handy.*;
import java.util.Map;
import garciadelcastillo.dashedlines.*;
import peasy.*;
import java.util.ArrayList;
import java.util.HashSet;

Config config;
Audio audio;
Controller controller;
FeatureFlagServer featureFlagServer;
WebController webController;
ControllerWebSocket controllerWS;
ClientRegistry clientRegistry;
WebQueueManager webQueueManager;
PinManager pinManager;
IScene[] scenes;
SceneSwitcher sceneSwitcher;
AudioSourceSwitcher audioSwitcher;
NowPlaying nowPlaying;  // live-mode artist/title from the desktop's music player (NowPlaying.pde)
PlayerAudioCapture playerCapture;  // live mode hears only that player, not the full mix (PlayerAudioCapture.pde)
AutoSwitcher   autoSwitcher;
ParamAutoPilot paramAutoPilot;
SceneGuard       sceneGuard;
FrameWatchdog    frameWatchdog;
KillSwitch       killSwitch;
StrobeSafety     strobeSafety;
TempoLock        tempoLock;
Setlist          setlist;
TextOverlay      textOverlay;
Recorder         recorder;
Streamer         streamer;
MidiBridge       midiBridge;
HelpOverlay      helpOverlay;
DisplayManager   displayManager;
DemoInputDriver  demoInput;
FrameBudget      frameBudget;
RenderGuard      renderGuard  = new RenderGuard();   // whole-frame crash containment
SessionState     sessionState = new SessionState();  // resume point for supervised restarts
// SCENE_COUNT and SCENE_ORDER are set by registerScenes() (SceneRegistry.pde).
int previousState = -1;
boolean isProjecting = false; // Prevents HUD/text from rendering when a scene is projected off-screen

AudioAnalyser analyzer;
SpatialAudio spatial;     // 8D-audio pan/orbit tracker - scenes read spatial.pan/azimuth
DropPredictor dropPredictor;
DropChoreographer dropChoreographer;  // global drop-flash, consumes dropPredictor's output
PFont monoFont;
PGraphics sceneBuffer;
PostFXStack postFX;


// UI scale: 1.0 at 1080p, grows proportionally for higher resolutions.
// Use uiScale() for textSize, strokeWeight, and HUD rect sizes.
float uiScale() { return max(1.0, min(width, height) / 1080.0); }

PImage h3_emblem;
PImage newHaloEmblem;

PShape xboxFrontSVG;

HandyRenderer h, h1, h2;
HandyRenderer[] HANDY_RENDERERS;
HandyRenderer CURRENT_HANDY_RENDERER;

int[] modes;
String[]modeNames;

PeasyCam cam;

void loadSongToVisualize() {
  logToStdout("Loading audio source (mode: " + config.AUDIO_INPUT_MODE + ")");
  
  if (config.AUDIO_INPUT_MODE.equals("DEVICE")) {
    // DEVICE INPUT MODE - auto-pick `default` entry on first entry so user
    // doesn't have to F1/F2 cycle past suspended USB mics.
    if (config.SELECTED_AUDIO_DEVICE_INDEX == 0) pickPreferredAudioDevice();
    audio = new Audio(this, "", config.bandsPerOctave, true, config.SELECTED_AUDIO_DEVICE_INDEX);
    config.SONG_PLAYING = (audio.audioInput != null);
    config.SONG_NAME = "Live Audio: " + config.audioDeviceSelector.getSelectedDeviceName();
    
    if (audio.audioInput == null) {
      boolean haveSongToPlay = config.SONG_TO_VISUALIZE != null && config.SONG_TO_VISUALIZE.length() > 0;
      if (!haveSongToPlay) {
        // No capture line and nothing to play instead: stay in DEVICE mode.
        // The instance we already have handles silence, and
        // retryMissingCaptureDevice() keeps trying to open the input.
        System.err.println("[Audio] Device init failed and no song is queued - waiting for an input.");
        config.SONG_PLAYING = true;
        config.SONG_NAME = "No audio input";
        return;
      }
      System.err.println("[Audio] Device init failed - falling back to FILE mode so the show keeps running.");
      audio.stop();
      config.AUDIO_INPUT_MODE = "FILE";
      audio = new Audio(this, config.SONG_TO_VISUALIZE, config.bandsPerOctave);
      config.SONG_PLAYING = (audio.player != null);
      config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
      if (audio.player == null) fallBackToLiveInputOrIdlePulse();
      return;
    }
    
    // Listen to the chosen source (e.g. the speaker monitor) by moving only
    // our own stream; the system default input is left alone.
    routeLiveCaptureToChosenSource();

    // Note: DropPredictor cannot scan live audio (it's real-time, not seekable)
    logToStdout("[Audio] Running in DEVICE mode - DropPredictor disabled (look-ahead not possible)");
    
  } else {
    // FILE INPUT MODE (original behavior)
    audio = new Audio(this, config.SONG_TO_VISUALIZE, config.bandsPerOctave);

    // If first pick failed (corrupt file etc.), walk through songList trying
    // each until one loads. Prevents a single bad WAV freezing the venue.
    if (audio.player == null && config.songList != null && config.songList.size() > 1) {
      int start = config.currentSongIndex;
      for (int step = 1; step < config.songList.size(); step++) {
        int idx = (start + step) % config.songList.size();
        String candidate = config.songList.get(idx);
        logToStdout("[Audio] Retrying with: " + candidate);
        audio = new Audio(this, candidate, config.bandsPerOctave);
        if (audio.player != null) {
          config.currentSongIndex = idx;
          config.SONG_TO_VISUALIZE = candidate;
          config.SONG_NAME = getSongNameFromFilePath(candidate, config.OS_TYPE);
          break;
        }
      }
    }

    config.SONG_PLAYING = (audio.player != null);
    
    // Only scan for drops in file mode (can't look ahead in live audio)
    if (dropPredictor != null && audio.player != null) {
      dropPredictor.scan(config.SONG_TO_VISUALIZE);
    }

    // Nothing playable: keep the picture up on live input (or the idle
    // pulse if there is no input either) rather than ending the show.
    if (audio.player == null) fallBackToLiveInputOrIdlePulse();
  }
}

// Last resort when no audio file can be played. Switches to live capture;
// if no capture line opens either, the same Audio instance still drives the
// scenes with silence or the optional idle pulse. Only gives up if even that cannot be built.
void fallBackToLiveInputOrIdlePulse() {
  System.err.println("[Audio] No playable audio file - switching to live input so the show keeps running.");
  if (audio != null) audio.stop();
  config.AUDIO_INPUT_MODE = "DEVICE";
  if (config.SELECTED_AUDIO_DEVICE_INDEX == 0) pickPreferredAudioDevice();
  audio = new Audio(this, "", config.bandsPerOctave, true, config.SELECTED_AUDIO_DEVICE_INDEX);
  config.SONG_PLAYING = true;
  config.SONG_NAME = (audio.audioInput != null)
    ? "Live Audio: " + config.audioDeviceSelector.getSelectedDeviceName()
    : "No audio source";
  if (audio.fft == null) {
    System.err.println("[FATAL] Could not set up any audio source at all. Exiting.");
    exit();
  }
}

// DEVICE mode with no capture line open (device missing at launch, or it
// failed to open): try again every CAPTURE_RETRY_INTERVAL_TICKS so plugging
// the interface in mid-show brings the visuals back without operator action.
final int CAPTURE_RETRY_INTERVAL_TICKS = 600;  // 10 s at the 60 Hz logic rate

void retryMissingCaptureDevice() {
  if (audio == null || !audio.isDeviceInput() || audio.audioInput != null) return;
  if (config.logicalFrameCount % CAPTURE_RETRY_INTERVAL_TICKS != 0) return;
  if (config.audioDeviceSelector == null) return;
  try {
    String wantedDevice = config.audioDeviceSelector.getSelectedDeviceName();
    config.audioDeviceSelector.refresh();
    int index = config.audioDeviceSelector.deviceNames.indexOf(wantedDevice);
    if (index >= 0) {
      config.audioDeviceSelector.selectDevice(index);
      config.SELECTED_AUDIO_DEVICE_INDEX = index;
    } else {
      pickPreferredAudioDevice();
    }
    audio.stop();
    audio = new Audio(this, "", config.bandsPerOctave, true, config.SELECTED_AUDIO_DEVICE_INDEX);
    if (audio.audioInput != null) {
      config.SONG_NAME = "Live Audio: " + config.audioDeviceSelector.getSelectedDeviceName();
      println("[Audio] capture device is back: " + config.SONG_NAME);
      routeLiveCaptureToChosenSource();
    }
  } catch (Throwable t) {
    logSubsystemCrash("capture-retry", t);
  }
}

void setupController() {
  controller = new Controller(this);
  if (controller.isConnected()) {
    config.USING_CONTROLLER = true;
    controller.debugPrintControls();
  }
  logToStdout("USING CONTROLLER? " + config.USING_CONTROLLER);
  
  // Initialize audio device selector
  healPulseDefaultSource();
  initializeAudioDeviceSelector();
}

// Heal Pulse routing if a previous crash left default-source on a monitor.
// That state can interfere with playback latency / focus on some systems.
void healPulseDefaultSource() {
  if (config.OS_TYPE == null || !config.OS_TYPE.toLowerCase().contains("linux")) return;
  // Every pactl call is time-limited: this runs inside setup() on the drawing
  // thread, and an unanswered pactl used to hang startup forever.
  String currentOutput = runShellWithTimeout("pactl get-default-source", PACTL_TIME_LIMIT_MS);
  if (currentOutput == null) return;
  String cur = currentOutput.trim();
  if (!cur.endsWith(".monitor")) return;
  String sourceList = runShellWithTimeout("pactl list short sources", PACTL_TIME_LIMIT_MS);
  if (sourceList == null) return;
  String fix = null;
  for (String line : sourceList.split("\n")) {
    String[] parts = line.split("\\s+");
    if (parts.length >= 2 && !parts[1].endsWith(".monitor")) { fix = parts[1]; break; }
  }
  if (fix != null && runShellWithTimeout("pactl set-default-source " + fix, PACTL_TIME_LIMIT_MS) != null) {
    println("[Audio] Healed Pulse default source: " + cur + " -> " + fix);
  }
}

void initializeAudioDeviceSelector() {
  config.audioDeviceSelector = new AudioDeviceSelector();
  config.audioDeviceSelector.refresh();

  if (config.audioDeviceSelector.getDeviceCount() > 0) {
    logToStdout("[Audio] Audio device selector initialized with " + config.audioDeviceSelector.getDeviceCount() + " devices");
  }
}

boolean hasDevAudioFlag() {
  String[] candidates = {
    sketchPath() + "/.devaudio",
    sketchPath() + "/../.devaudio",
    System.getProperty("user.dir") + "/.devaudio"
  };
  for (String path : candidates) {
    if (new java.io.File(path).exists()) return true;
  }
  return false;
}

// Snap selector to the first device whose name starts with "default" (Pulse/
// PipeWire-routable on Linux, "Primary Sound Capture Driver" on Windows).
// Falls through silently if no match - caller can still F1/F2.
void pickPreferredAudioDevice() {
  if (config.audioDeviceSelector == null) return;
  for (int i = 0; i < config.audioDeviceSelector.getDeviceCount(); i++) {
    String n = config.audioDeviceSelector.deviceNames.get(i);
    if (n != null && n.toLowerCase().startsWith("default")) {
      config.audioDeviceSelector.selectDevice(i);
      config.SELECTED_AUDIO_DEVICE_INDEX = i;
      return;
    }
  }
}

void initializeGlobals() {
  logToStdout("initializeGlobals");

  config = new Config();
  config.VERBOSE_LOG = isDevVerbose();
  dropPredictor = new DropPredictor();
  dropChoreographer = new DropChoreographer();

  ellipseMode(CENTER);
  blendMode(BLEND);


  HANDY_RENDERERS = new HandyRenderer[3];
  config.HANDY_RENDERERS_COUNT = HANDY_RENDERERS.length;
  config.MAX_HANDY_RENDERER_POSITION = config.HANDY_RENDERERS_COUNT -1;

  h = HandyPresets.createWaterAndInk(this);
  h1 = HandyPresets.createMarker(this);
  h2 = new HandyRenderer(this);

  HANDY_RENDERERS[0] = h;
  HANDY_RENDERERS[1] = h1;
  HANDY_RENDERERS[2] = h2;

  CURRENT_HANDY_RENDERER = HANDY_RENDERERS[config.CURRENT_HANDY_RENDERER_POSITION];

  modes = new int[]{
    BLEND, ADD, SUBTRACT, EXCLUSION,
    DIFFERENCE, MULTIPLY, SCREEN,
    REPLACE
  };
  
  modeNames = new String[]{
    "BLEND", "ADD", "SUBTRACT", "EXCLUSION",
    "DIFFERENCE", "MULTIPLY", "SCREEN",
    "REPLACE"
  };
}

boolean isDevMode() {
  // Check several locations - sketchPath() can vary depending on how Processing CLI is invoked
  String[] candidates = {
    sketchPath() + "/.devmode",
    sketchPath() + "/../.devmode",
    System.getProperty("user.dir") + "/.devmode",
    System.getProperty("user.home") + "/.devmode"
  };
  for (String path : candidates) {
    if (new java.io.File(path).exists()) {
      logToStdout("devmode active: " + path);
      return true;
    }
  }
  return false;
}

// Verbose stdout heartbeat (SCENE/CONTROLLER/FPS once per second).
// Off by default - drop a `.devverbose` file in the sketch dir to re-enable
// for debugging. HUD + /operator already show this info live.
boolean isDevVerbose() {
  String[] candidates = {
    sketchPath() + "/.devverbose",
    sketchPath() + "/../.devverbose",
    System.getProperty("user.dir") + "/.devverbose"
  };
  for (String path : candidates) if (new java.io.File(path).exists()) return true;
  return false;
}

// Explicit opt-in for frame preview saves - separate from devmode so it never
// runs unless you specifically need Claude to see the visuals.
// Enable:  touch Music_Visualizer_CK/.devpreview   (frames land in Music_Visualizer_CK/.vis_preview.png)
// Disable: rm Music_Visualizer_CK/.devpreview
boolean isDevPreview() {
  String[] candidates = {
    sketchPath() + "/.devpreview",
    sketchPath() + "/../.devpreview",
    System.getProperty("user.dir") + "/.devpreview"
  };
  for (String path : candidates) {
    if (new java.io.File(path).exists()) return true;
  }
  return false;
}

// Timed in milliseconds, not draws: at 144 fps "every 300 draws" was every
// 2 s instead of 5 s. The clock is checked first so isDevPreview()'s file
// checks run once per interval, not on every draw of a live show.
final int DEV_PREVIEW_INTERVAL_MS = 5000;
int lastDevPreviewCheckMs = 0;

void saveDevPreview() {
  int now = millis();
  if (now - lastDevPreviewCheckMs < DEV_PREVIEW_INTERVAL_MS) return;
  lastDevPreviewCheckMs = now;
  // Saved inside the sketch folder, not /tmp: the snap-packaged Processing gets a
  // private /tmp that other programs (and Claude) cannot read.
  if (isDevPreview()) saveFrame(sketchPath(".vis_preview.png"));
}

void setSongToVisualize() {
  logToStdout("Current song: " + config.SONG_TO_VISUALIZE);
  logToStdout("sketchPath() = " + sketchPath());
  logToStdout("user.dir     = " + System.getProperty("user.dir"));
  startupScreenPlanned = wantStartupScreen();   // StartupScene.pde

  // Relaunched by show.sh after a crash: go straight back to the audio
  // source we had. Must come first - a restart must never sit waiting on
  // the startup dialog with an audience watching.
  if (sessionState.resumeRequested() && sessionState.load()) {
    config.STATE = SCENE_ORIGINAL;
    if (sessionState.audioMode.equals("DEVICE")) {
      config.AUDIO_INPUT_MODE = "DEVICE";
      config.SONG_NAME = "Live Audio (pending device)";
      return;
    }
    java.io.File savedSong = new java.io.File(sessionState.songPath);
    if (savedSong.isFile()) {
      config.SONG_TO_VISUALIZE = savedSong.getAbsolutePath();
      config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
      config.songList.clear();
      collectSongs(savedSong.getParentFile(), config.songList);
      config.currentSongIndex = max(0, config.songList.indexOf(config.SONG_TO_VISUALIZE));
      return;
    }
    // Saved song is gone - fall through to the normal startup choices.
  }

  // Env-var or .devaudio override: skip dialog, start in DEVICE mode.
  String envMode = System.getenv("MV_AUDIO_MODE");
  if ("DEVICE".equalsIgnoreCase(envMode) || hasDevAudioFlag()) {
    config.AUDIO_INPUT_MODE = "DEVICE";
    config.STATE = SCENE_ORIGINAL;
    config.SONG_NAME = "Live Audio (pending device)";
    logToStdout("[Audio] Startup mode forced to DEVICE via env/flag");
    return;
  }

  // Dev / smoke-test shortcuts - skip the dialog
  devPlaybackDiagnostics = isDevMode() && !SMOKE_TEST_MODE;
  if (devPlaybackDiagnostics || SMOKE_TEST_MODE) {
    try {
      java.io.File devSongFile = new java.io.File(sketchPath(".devsong"));
      if (devSongFile.exists()) {
        String devSongPath = join(loadStrings(devSongFile.getAbsolutePath()), "").trim();
        if (new java.io.File(devSongPath).exists()) {
          config.SONG_TO_VISUALIZE = devSongPath;
          config.SONG_NAME = getSongNameFromFilePath(devSongPath, config.OS_TYPE);
          // The rest of its folder, as when a saved session resumes: without
          // it Next / Previous (keys, media keys, remotes) had nothing to step to.
          config.songList.clear();
          collectSongs(new java.io.File(devSongPath).getAbsoluteFile().getParentFile(), config.songList);
          config.currentSongIndex = max(0, config.songList.indexOf(new java.io.File(devSongPath).getAbsolutePath()));
          config.STATE = SCENE_ORIGINAL;
          logToStdout("Dev song: " + config.SONG_TO_VISUALIZE);
          return;
        }
      }
    } catch (Exception e) { /* ignore */ }

    java.io.File musicDir = new java.io.File(System.getProperty("user.home"), "Music");
    if (config.songList.size() == 0) collectSongs(musicDir, config.songList);
    if (config.songList.size() > 0) {
      config.currentSongIndex = (int) random(config.songList.size());
      config.SONG_TO_VISUALIZE = config.songList.get(config.currentSongIndex);
      logToStdout("Random song selected: " + config.SONG_TO_VISUALIZE);
      config.STATE = SCENE_ORIGINAL;
      config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
      return;
    }
    // Smoke-test fallback: bundled silent wav so headless CI never hits the
    // JOptionPane dialog (which would block forever with no display input).
    if (SMOKE_TEST_MODE) {
      String fallback = sketchPath("data/smoke-test.wav");
      if (new java.io.File(fallback).exists()) {
        config.SONG_TO_VISUALIZE = fallback;
        config.SONG_NAME = "smoke-test";
        config.STATE = SCENE_ORIGINAL;
        logToStdout("[SMOKE TEST] Using bundled silent wav: " + fallback);
        return;
      }
    }
    logToStdout("No songs found in ~/Music, falling back to file picker");
    // fall through to dialog
  }

  // The startup screen offers these choices itself, with music already playing.
  if (startupScreenPlanned && pickRandomStartupSong()) return;

  // Show a startup dialog: Random Song vs Browse vs Live Audio
  int choice = javax.swing.JOptionPane.showOptionDialog(
    null,
    "How would you like to source audio?",
    "Music Visualizer",
    javax.swing.JOptionPane.DEFAULT_OPTION,
    javax.swing.JOptionPane.QUESTION_MESSAGE,
    null,
    new String[]{ "Random Song", "Browse...", "Live Audio Device" },
    "Random Song"
  );

  if (choice == 2) {
    // Live audio device - no mp3 will be loaded.
    config.AUDIO_INPUT_MODE = "DEVICE";
    config.STATE = SCENE_ORIGINAL;
    config.SONG_NAME = "Live Audio (pending device)";
    logToStdout("[Audio] User selected DEVICE mode at startup");
    return;
  }

  if (choice == 0) {
    // Random song from ~/Music
    java.io.File musicDir = new java.io.File(System.getProperty("user.home"), "Music");
    if (config.songList.size() == 0) collectSongs(musicDir, config.songList);
    if (config.songList.size() > 0) {
      config.currentSongIndex = (int) random(config.songList.size());
      config.SONG_TO_VISUALIZE = config.songList.get(config.currentSongIndex);
      logToStdout("Random song selected: " + config.SONG_TO_VISUALIZE);
      config.STATE = SCENE_ORIGINAL;
      config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
      return;
    }
    logToStdout("No songs found in ~/Music, falling back to file picker");
  }

  // Browse (choice == 1, or random had no songs)
  selectInput("Select song to visualize", "fileSelected");
  while (config.SONG_TO_VISUALIZE == "") {
    delay(1);
  }
  config.STATE = SCENE_ORIGINAL;
  logToStdout("SONG TO VISUALIZE: " + config.SONG_TO_VISUALIZE);
  config.SONG_NAME = getSongNameFromFilePath(config.SONG_TO_VISUALIZE, config.OS_TYPE);
}

// One paused player in preparation and one latest request. Key repeats and
// picker callbacks cannot build an unbounded queue of open audio devices.
final java.util.concurrent.atomic.AtomicReference<String> requestedSong =
  new java.util.concurrent.atomic.AtomicReference<String>();
java.util.concurrent.CompletableFuture<Audio> preparingSong;
Audio preparingFor;
String preparingPath;
boolean playingAtRequest;

void requestSongLoad(String path) {
  requestedSong.set(path);
}

void loadSongByPath(String path) {
  requestSongLoad(path);
}

Audio prepareSong(String path) {
  Audio candidate = new Audio(this);
  try {
    candidate.player = candidate.minim.loadFile(path);
    if (candidate.player != null) return candidate;
  } catch (Exception failed) {
    println("[Audio] Could not prepare the requested file");
  }
  candidate.stop();
  return null;
}

void drainPendingSongLoad() {
  if (audio == null || audio.analysisOverride != null || shutdownStarted) return;
  if (preparingSong == null) {
    if (requestedSong.get() == null) return;
    String path = requestedSong.getAndSet(null);
    if (path == null) return;
    preparingPath = path;
    preparingFor = audio;
    playingAtRequest = config.SONG_PLAYING;
    preparingSong = java.util.concurrent.CompletableFuture.supplyAsync(() -> prepareSong(path), audioIO);
    return;
  }
  if (!preparingSong.isDone()) return;
  Audio candidate = null;
  try { candidate = preparingSong.join(); }
  catch (java.util.concurrent.CompletionException failed) { println("[Audio] File preparation failed"); }
  preparingSong = null;
  boolean stale = preparingFor != audio || requestedSong.get() != null || !config.AUDIO_INPUT_MODE.equals("FILE");
  preparingFor = null;
  if (stale) {
    if (candidate != null) retirePlayer(candidate);
    return;
  }

  config.SONG_TO_VISUALIZE = preparingPath;
  config.SONG_NAME = getSongNameFromFilePath(preparingPath, config.OS_TYPE);
  if (candidate == null) {
    // An exclusive device may require closing first. Keep the existing
    // corrupt-file retry and live-input fallback in that case too.
    audio.stop();
    loadSongToVisualize();
  } else {
    Audio previous = audio;
    candidate.setVolume(previous.volume);
    candidate.configureFile(config.bandsPerOctave);
    if (previous.isDeviceInput()) candidate.applyDevVolume();
    if (previous.player != null) previous.player.pause();
    audio = candidate;
    // Next starts a track even from pause, but honour a pause during loading.
    config.SONG_PLAYING = !playingAtRequest || config.SONG_PLAYING;
    if (config.SONG_PLAYING) audio.player.play();
    retirePlayer(previous);
    if (dropPredictor != null) dropPredictor.scan(preparingPath);
  }
  if (webQueueManager != null) webQueueManager.rotate();
}

void retirePlayer(Audio previous) {
  audioIO.execute(() -> previous.stop());
}

void nextSong() {
  if (config.songList.size() == 0) return;
  config.currentSongIndex = (config.currentSongIndex + 1) % config.songList.size();
  loadSongByPath(config.songList.get(config.currentSongIndex));
}

void shuffleSong() {
  if (config.songList.size() == 0) return;
  int newIndex;
  do {
    newIndex = (int) random(config.songList.size());
  } while (config.songList.size() > 1 && newIndex == config.currentSongIndex);
  config.currentSongIndex = newIndex;
  loadSongByPath(config.songList.get(config.currentSongIndex));
}

void collectSongs(java.io.File dir, ArrayList<String> songs) {
  if (dir == null || !dir.exists()) return;
  java.io.File[] files = dir.listFiles();
  if (files == null) return;
  for (java.io.File f : files) {
    if (f.isDirectory()) {
      collectSongs(f, songs);
    } else {
      String name = f.getName().toLowerCase();
      if (name.endsWith(".mp3") || name.endsWith(".wav") || name.endsWith(".aiff")) {
        songs.add(f.getAbsolutePath());
      }
    }
  }
}

void folderSelected(File selection) {
  if (selection == null) {
    logToStdout("[FolderPicker] cancelled / null selection");
    return;
  }
  logToStdout("[FolderPicker] raw selection: " + selection.getAbsolutePath()
            + " isDir=" + selection.isDirectory() + " isFile=" + selection.isFile());

  // Linux GTK selectFolder sometimes returns the highlighted *file* inside the
  // folder rather than the folder itself. If that happens, fall back to its
  // parent directory so the picker still does the obvious thing.
  File dir = selection;
  if (!dir.isDirectory()) {
    File parent = dir.getParentFile();
    if (parent != null && parent.isDirectory()) {
      logToStdout("[FolderPicker] selection was a file - falling back to parent: " + parent.getAbsolutePath());
      dir = parent;
    } else {
      logToStdout("[FolderPicker] selection is not a folder and has no usable parent. Aborting.");
      return;
    }
  }

  config.songList.clear();
  collectSongs(dir, config.songList);
  logToStdout("[FolderPicker] scanned " + dir.getAbsolutePath() + " -> " + config.songList.size() + " song(s)");
  if (config.songList.size() == 0) {
    logToStdout("[FolderPicker] no playable .mp3 / .wav / .aiff under that folder.");
    return;
  }

  int idx = (int) random(config.songList.size());
  config.currentSongIndex = idx;
  String path = config.songList.get(idx);
  config.SONG_TO_VISUALIZE = path;
  config.SONG_NAME = getSongNameFromFilePath(path, config.OS_TYPE);
  logToStdout("[FolderPicker] enqueue first track: " + path);
  if (audio != null) requestSongLoad(path);
  else logToStdout("[FolderPicker] WARN: audio is null at request time");
}

void fileSelected(File selection) {
  if (selection == null) {
    logToStdout("No file selected. Window might have been closed/cancelled");
    return;
  }
  String path = selection.getAbsolutePath();
  logToStdout("File selected: " + path);
  config.SONG_TO_VISUALIZE = path;
  config.SONG_NAME = getSongNameFromFilePath(path, config.OS_TYPE);
  // Always rescan parent folder so n/N works with the new location
  config.songList.clear();
  collectSongs(selection.getParentFile(), config.songList);
  config.currentSongIndex = config.songList.indexOf(path);
  if (config.currentSongIndex < 0) config.currentSongIndex = 0;

  // At runtime (audio already exists) enqueue - the picker callback runs on
  // AWT-EDT, so doing the Minim teardown/init here would race the draw thread.
  // At startup the setSongToVisualize() while-loop picks up SONG_TO_VISUALIZE instead.
  if (audio != null) {
    requestSongLoad(path);
  }
}

String discoverOperatingSystem() {
  String os = System.getProperty("os.name");
  if (os.contains("Windows")) {
    return "win";
  } else if (os.contains("Mac")) {
    return "mac";
  } else if (os.contains("Linux")) {
    return "linux";
  } else {
    return "other";
  }
}

String getSongNameFromFilePath(String song_path, String osType) {
  logToStdout("Getting song name from file path, where osType is: " + osType);
  String[] file_name_parts;
  if (osType == "linux") {
    file_name_parts = split(song_path, "/");
  } else if (osType == "win") {
    file_name_parts = split(song_path, "\\");
  } else {
    file_name_parts = split(song_path, "\\");
  }
  config.SONG_NAME = file_name_parts[file_name_parts.length-1];
  logToStdout("SONG_NAME: " + config.SONG_NAME);
  return config.SONG_NAME;
}

// Scenes with a slow first frame (the 3D reefs) do that work in the first few
// frames after the window opens, one scene per frame, behind a loading screen,
// so switching to them mid-show is instant and startup is never a long black
// window. A scene that fails here just warms up the normal way, on first use.
int warmUpNextScene = 0;          // next scene index to look at
int warmUpPending = -1;           // the scene the loading screen is showing; warmed next frame
boolean warmUpDone = false;
int warmUpStarted = -1;
int warmUpFadeOut = -1;
final int EMBLEM_FADE_MS = 350;

int findNextWarmUp() {
  while (warmUpNextScene < scenes.length) {
    int i = warmUpNextScene++;
    if (scenes[i] != null && scenes[i].needsWarmUp()) return i;
  }
  return -1;
}

// Also used by the startup screen, which warms scenes between its own frames.
void warmUpScene(int id) {
  IScene sc = scenes[id];
  int sceneStarted = millis();
  try {
    sc.warmUp(sceneBuffer);
  } catch (Throwable t) {
    if (isThreadStopSignal(t)) throw (Error) t;
    println("[WARMUP] " + sc.getClass().getSimpleName() + " failed, it will load on first use: " + t);
  }
  println("[WARMUP] " + sc.getClass().getSimpleName() + " " + (millis() - sceneStarted) + " ms");
}

// One step per frame. Returns true while still loading (draw() shows nothing else).
boolean warmUpStep() {
  if (warmUpDone) return false;
  if (warmUpStarted < 0) warmUpStarted = millis();
  // Each asset can block the render thread for several frames. Keep the
  // emblem still during that work and animate only the two short bookends.
  int fadeMs = frameClock.isFixed() ? 0 : EMBLEM_FADE_MS;
  int elapsed = millis() - warmUpStarted;
  if (elapsed < fadeMs) {
    drawLoadingScreen(elapsed / (float) fadeMs);
    return true;
  }
  if (warmUpPending >= 0) warmUpScene(warmUpPending);
  if (warmUpFadeOut < 0) warmUpPending = findNextWarmUp();
  if (warmUpPending < 0) {
    if (warmUpFadeOut < 0) warmUpFadeOut = millis();
    elapsed = millis() - warmUpFadeOut;
    if (elapsed < fadeMs) {
      drawLoadingScreen(1 - elapsed / (float) fadeMs);
      return true;
    }
    warmUpDone = true;
    sceneBuffer.beginDraw();
    sceneBuffer.background(0);
    sceneBuffer.endDraw();
    // Warming up enters and leaves a scene; if that was the one on screen, enter it again.
    if (config.STATE >= 0 && config.STATE < SCENE_COUNT && scenes[config.STATE] != null
        && scenes[config.STATE].needsWarmUp()) {
      scenes[config.STATE].onEnter();
    }
    println("[WARMUP] done in " + (millis() - warmUpStarted) + " ms");
    return false;
  }
  drawLoadingScreen(1);
  return true;
}

// Share the antialiased scene buffer during warm-up. It is cleared on exit.
final Emblem loadingEmblem = new Emblem();
void drawLoadingScreen(float visibility) {
  pushStyle();
  colorMode(RGB, 255);
  background(0);
  blendMode(BLEND);
  imageMode(CENTER);
  float side = min(width * 0.92, height * 0.80);
  tint(255, 255 * visibility * visibility * (3 - 2 * visibility));
  sceneBuffer.beginDraw();
  sceneBuffer.resetMatrix();
  sceneBuffer.camera();
  sceneBuffer.background(#636162);
  loadingEmblem.drawLayers(sceneBuffer, sceneBuffer.width * 0.5, sceneBuffer.height * 0.5,
                           side * sceneBuffer.height / height, 0, 0, 0);
  sceneBuffer.endDraw();
  image(sceneBuffer, width * 0.5, height * 0.5, width, height);
  popStyle();
}

void settings() {
  // Some sandboxed environments (e.g. Flatpak-packaged Processing blocking the
  // AWT/X11 portal call) can't query the display at settings()-time and report
  // 0x0 here. size() only works in settings() - if we let a 0 through, the OS
  // clamps it to a tiny sliver window for the whole run. Fall back to a sane
  // default so at least the window is usable; see documentation for the real
  // fix (running a non-sandboxed Processing install).
  int fallbackW = 1920, fallbackH = 1080;
  int w = (displayWidth  > 0) ? displayWidth  : fallbackW;
  int h = (displayHeight > 0) ? displayHeight : fallbackH;
  int[] windowSize = chooseWindowSize(w, h);   // --resolution=WxH or .resolution; see RenderResolution.pde
  size(windowSize[0], windowSize[1], P3D);
  // Window / taskbar icon: the emblem, drawn by tools/emblem_icon.py.
  // OpenGL windows take it only here (surface.setIcon just warns).
  File appIcon = new File(dataPath("icon.png"));
  if (appIcon.exists()) PJOGL.setIcon(appIcon.getAbsolutePath());
  boolean useFancy = false;
  if (args != null) {
    for (String arg : args) {
      if (arg.equals("--fancy")) useFancy = true;
    }
  }
  
  if (useFancy) {
    smooth(2);
  } else {
    noSmooth();
  }
}

void setup() {
  installShutdownHook();   // first, so a quit during a slow start still tidies up
  config = new Config();
  config.VERBOSE_LOG = isDevVerbose();
  pinManager = new PinManager();
  clientRegistry = new ClientRegistry();
  webQueueManager = new WebQueueManager();
  featureFlagServer = new FeatureFlagServer();
  featureFlagServer.start();
  webController = new WebController();
  // Pick a free WS port too (default 8081) and tell the FF server so it can
  // inject it into controller.html. Otherwise a stale JVM holding 8081 silently
  // breaks the phone connection.
  int wsPort = featureFlagServer.findFreePort(8081, 10);
  if (wsPort < 0) wsPort = 8081;  // fall back; .start() will log the bind failure
  controllerWS = new ControllerWebSocket(wsPort);
  controllerWS.start();
  featureFlagServer.wsPort = wsPort;
  println("[DIAG] displayWidth=" + displayWidth + " displayHeight=" + displayHeight + " width=" + width + " height=" + height);
  sceneBuffer = createGraphics(sceneBufferRenderWidth(), sceneBufferRenderHeight(), P3D);
  applySceneSmoothing(sceneBuffer);   // Smooth edges setting (AppSettings.pde)
  println("[DIAG] sceneBuffer=" + sceneBuffer.width + "x" + sceneBuffer.height);
  sceneBuffer.beginDraw(); sceneBuffer.background(0); sceneBuffer.endDraw();
  background(200);
  analyzer = new AudioAnalyser();
  spatial = new SpatialAudio();
  logToStdout("canvas spawned");
  initializeGlobals();
  // Detect smoke test early so setSongToVisualize() skips the file picker
  if (isSmokeTestMode()) {
    SMOKE_TEST_MODE = true;
    println("[SMOKE TEST] Detected - will exercise every scene in rotation");
  }
  setSongToVisualize();
  surface.setTitle(startupWindowTitle());
  setupController();
  sessionState.restoreAudioDevice();
  applyLaunchListenChoice();  // `./run.sh live`: listen to what this computer plays
  loadSongToVisualize();
  // Supervised restart in FILE mode: pick the track up where it was cut off.
  if (sessionState.resumed && audio != null && !audio.isDeviceInput() && audio.player != null
      && sessionState.songPositionMs > 0 && sessionState.songPositionMs < audio.player.length()) {
    audio.player.cue(sessionState.songPositionMs);
  }
  // ── PostFX stack ────────────────────────────────────────────────────────
  postFX = new PostFXStack();
  postFX.add(new BloomFX());               // G → cycle: index 0
  postFX.add(new ChromaticAberrationFX()); // G → cycle: index 1
  postFX.add(new ScanlinesFX());           // G → cycle: index 2
  postFX.add(new VignetteFX());            // G → cycle: index 3
  postFX.add(new PixelSortFX());           // G → cycle: index 4
  // Honour --fancy flag: start with bloom on
  if (config.BLOOM_ENABLED) postFX.setActive(0);

  // Every scene, SCENE_COUNT and SCENE_ORDER come from SceneRegistry.pde.
  registerScenes();

  // SceneSwitcher - must be created AFTER scenes[] is populated
  sceneSwitcher  = new SceneSwitcher(SCENE_ORDER);
  audioSwitcher  = new AudioSourceSwitcher();
  autoSwitcher   = new AutoSwitcher();
  paramAutoPilot = new ParamAutoPilot();
  featureFlagServer.loadFromDisk();  // after autoSwitcher so AUTO_SWITCH_MODE applies
  sceneSwitcher.setReviewAll(featureFlagServer.reviewAllScenes);
  sceneGuard     = new SceneGuard();
  frameWatchdog  = new FrameWatchdog();
  if (!SMOKE_TEST_MODE) frameWatchdog.start();
  killSwitch     = new KillSwitch();
  strobeSafety   = new StrobeSafety();
  strobeSafety.loadPref();
  tempoLock      = new TempoLock();
  setlist        = new Setlist();
  setlist.load();
  textOverlay    = new TextOverlay();
  recorder       = new Recorder();
  streamer       = new Streamer();
  // .devstream = "venue" starts the stream in low-bandwidth profile (weak WiFi)
  try {
    java.io.File devStreamFile = new java.io.File(sketchPath(".devstream"));
    if (devStreamFile.exists()) {
      String raw = join(loadStrings(devStreamFile.getAbsolutePath()), "").trim();
      if (raw.equalsIgnoreCase("venue")) streamer.profile = Streamer.PROFILE_VENUE;
    }
  } catch (Exception e) { /* ignore - missing or malformed file */ }
  midiBridge     = new MidiBridge();
  nowPlaying     = new NowPlaying();
  nowPlaying.start();
  mediaKeys.start();   // media keys + Bluetooth remotes (MediaKeys.pde)
  playerCapture  = new PlayerAudioCapture(PLAYER_CAPTURE_SAMPLE_RATE);
  playerCapture.start();
  helpOverlay    = new HelpOverlay();
  displayManager = new DisplayManager();
  demoInput      = new DemoInputDriver();
  frameBudget    = new FrameBudget();
  displayManager.initFromPrefs();

  // Initialise smoke test runner after all scenes exist
  if (SMOKE_TEST_MODE) {
    smokeTestRunner = new SmokeTestRunner();
    println("[SMOKE TEST] Runner initialised - starting on next draw()");
    runAudioModeTests(smokeTestRunner);
  }

  monoFont = createFont("Monospaced", 15, true);
  // Dev shortcut: if .devscene exists in the sketch dir, start on that scene.
  // Must be resolved BEFORE onEnter() so the correct scene receives the call.
  // The file may hold a number OR a scene name (whichever you can remember):
  //   echo 54        > Music_Visualizer_CK/.devscene
  //   echo SimCube   > Music_Visualizer_CK/.devscene
  //   echo sim_cube  > Music_Visualizer_CK/.devscene
  try {
    java.io.File devScene = new java.io.File(sketchPath(".devscene"));
    if (devScene.exists()) {
      String raw = join(loadStrings(devScene.getAbsolutePath()), "").trim();
      int sceneIndex = resolveDevScene(raw);
      if (sceneIndex >= 0 && sceneIndex < scenes.length && scenes[sceneIndex] != null) {
        config.STATE = sceneIndex;
        println("DEVSCENE: starting on " + sceneIndex + " = "
                + scenes[sceneIndex].getClass().getSimpleName());
      }
    }
  } catch (Exception e) { /* ignore - missing or malformed file */ }

  // Supervised restart: come back on the scene that was on screen.
  int sceneToRestore = sessionState.sceneToRestore();
  if (sceneToRestore >= 0 && sceneToRestore < scenes.length && scenes[sceneToRestore] != null) {
    config.STATE = sceneToRestore;
  }
  config.STATE = startupStartState(config.STATE);   // StartupScene.pde: the startup screen, when planned

  // Initial lifecycle trigger (skipped in smoke test - runner manages this)
  previousState = config.STATE;
  if (!SMOKE_TEST_MODE) enterSceneSafely(config.STATE);
  // load Halo 3 emblem used as reference for colors and texture
  h3_emblem = loadImage("../media/h3_emblem.jpg");

  if (Config.CONTROLLER_GUIDE_ENABLED) {
    xboxFrontSVG = loadShape("controller/front.svg");
    if (xboxFrontSVG != null) xboxFrontSVG.disableStyle();
  }
}

// Resolve a .devscene value to a scene index. Accepts a plain number ("54") or
// a scene name in any casing/spacing ("SimCube", "sim_cube", "SimCubeScene",
// even "SCENE_SIM_CUBE"). Returns -1 if nothing matches, and lists the valid
// names to the console so the right spelling is one glance away.
int resolveDevScene(String raw) {
  if (raw == null) return -1;
  raw = raw.trim();
  if (raw.length() == 0) return -1;

  // A bare number is taken as the index directly.
  try { return Integer.parseInt(raw); } catch (NumberFormatException notANumber) { }

  // Otherwise match by name. Normalise both sides so punctuation and casing
  // don't matter; prefer an exact match, fall back to a partial one.
  String wanted = normalizeSceneName(raw);
  int exactMatch = -1, partialMatch = -1;
  for (int i = 0; i < scenes.length; i++) {
    if (scenes[i] == null) continue;
    String name = normalizeSceneName(scenes[i].getClass().getSimpleName());
    if (name.equals(wanted)) { exactMatch = i; break; }
    if (partialMatch < 0 && (name.contains(wanted) || wanted.contains(name))) partialMatch = i;
  }
  int found = (exactMatch >= 0) ? exactMatch : partialMatch;

  if (found < 0) {
    println("DEVSCENE: no scene matches \"" + raw + "\". Available scenes:");
    for (int i = 0; i < scenes.length; i++)
      if (scenes[i] != null) println("  " + i + " = " + scenes[i].getClass().getSimpleName());
  }
  return found;
}

// Lower-case, strip anything that isn't a letter or digit, and drop a trailing
// "scene" so "SimCubeScene", "sim_cube" and "Sim Cube" all become "simcube".
String normalizeSceneName(String name) {
  String cleaned = name.toLowerCase().replaceAll("[^a-z0-9]", "");
  String suffix = "scene";
  if (cleaned.endsWith(suffix)) cleaned = cleaned.substring(0, cleaned.length() - suffix.length());
  return cleaned;
}

// Quitting. Processing 4 calls dispose() on exit (Q, window close, the smoke
// test's exit()); it never calls stop(), which only means "pause". A plain
// system stop (SIGTERM from show.sh, Ctrl+C, logout) skips dispose() too, so a
// shutdown hook runs the same tidy-up. Both end in shutdownCleanly().
public void dispose() {
  shutdownCleanly("dispose");
  super.dispose();
}

final long SHUTDOWN_DEADLINE_MS = 3000;
final int  WEB_SOCKET_CLOSE_WAIT_MS = 500;   // phone controllers get a proper close
volatile boolean shutdownStarted = false;

void installShutdownHook() {
  Runtime.getRuntime().addShutdownHook(new Thread(new Runnable() {
    public void run() { shutdownCleanly("system stop"); }
  }, "CleanShutdownHook"));
  quitLikeQOnStopSignals();
}

// SIGTERM / Ctrl+C: quit the way Q does, instead of the JVM's default.
//
// Why: on a plain system stop, JOGL's own shutdown hook kills the animation
// thread with Thread.stop(). That throws (ThreadDeath, rethrown by
// PSurfaceJOGL), and under ./run.sh the Processing CLI's debugger suspends
// EVERY thread to report it, including our tidy-up, so the process never
// exits (seen 3 of 3 times, proven with gdb on 2026-12-13). Processing's
// exit() stops the animation loop first, then dispose() -> shutdownCleanly(),
// so JOGL has no running thread left to kill.
//
// Safety net: if the drawing thread is stuck and exit() cannot finish, a
// normal System.exit() follows after STOP_SIGNAL_GRACE_MS.
final long STOP_SIGNAL_GRACE_MS = 5000;

void quitLikeQOnStopSignals() {
  String[] stopSignals = { "TERM", "INT" };
  for (final String signalName : stopSignals) {
    try {
      sun.misc.Signal.handle(new sun.misc.Signal(signalName), new sun.misc.SignalHandler() {
        public void handle(sun.misc.Signal received) {
          println("[Exit] SIG" + signalName + " - quitting like Q");
          Thread safetyNet = new Thread(new Runnable() {
            public void run() {
              try { Thread.sleep(STOP_SIGNAL_GRACE_MS); } catch (InterruptedException ignored) {}
              println("[Exit] still running " + STOP_SIGNAL_GRACE_MS + " ms after SIG" + signalName + " - exiting directly");
              System.exit(0);
            }
          }, "StopSignalSafetyNet");
          safetyNet.setDaemon(true);
          safetyNet.start();
          exit();
        }
      });
    } catch (Throwable unsupported) {
      // Some JVMs or platforms refuse a signal (Windows has no TERM). The
      // shutdown hook above still tidies up there.
      println("[Exit] cannot handle SIG" + signalName + " here (" + unsupported.getMessage() + ") - shutdown hook only");
    }
  }
}

// Close audio lines, stop ffmpeg/MediaMTX child processes and the web/MIDI
// helpers so nothing outlives the window or holds the sound device for the
// next launch. Runs once, however many quit paths fire. The work happens on a
// helper thread with a deadline: a stuck audio driver must never stop the app
// from closing.
void shutdownCleanly(String reason) {
  synchronized (this) {
    if (shutdownStarted) return;
    shutdownStarted = true;
  }
  println("[Exit] shutting down (" + reason + ")");
  Thread tidyUp = new Thread(new Runnable() {
    public void run() {
      try { if (sessionState != null) sessionState.persist(); } catch (Throwable ignored) {}
      try { if (recorder != null && recorder.running) recorder.stop(); } catch (Throwable ignored) {}
      try { if (streamer != null && streamer.running) streamer.stop(); } catch (Throwable ignored) {}
      try { if (midiBridge != null && midiBridge.enabled) midiBridge.stop(); } catch (Throwable ignored) {}
      try { if (playerCapture != null) playerCapture.stop(); } catch (Throwable ignored) {}
      try { mediaKeys.stop(); } catch (Throwable ignored) {}
      try { if (featureFlagServer != null) featureFlagServer.stop(); } catch (Throwable ignored) {}
      try { if (controllerWS != null) controllerWS.stop(WEB_SOCKET_CLOSE_WAIT_MS); } catch (Throwable ignored) {}
      try { if (frameWatchdog != null) frameWatchdog.stop(); } catch (Throwable ignored) {}
      try {
        if (preparingSong != null) preparingSong.thenAccept(candidate -> {
          if (candidate != null) candidate.stop();
        });
        audioIO.shutdown();
      } catch (Throwable ignored) {}
      try { if (audio != null) audio.stop(); } catch (Throwable ignored) {}
    }
  }, "CleanShutdown");
  tidyUp.setDaemon(true);
  tidyUp.start();
  try { tidyUp.join(SHUTDOWN_DEADLINE_MS); } catch (InterruptedException ignored) {}
  if (tidyUp.isAlive()) println("[Exit] tidy-up still running after " + SHUTDOWN_DEADLINE_MS + "ms, quitting anyway");
  else                  println("[Exit] tidy-up done");
}

// Buffer-resize path disabled pending scene refactor - scenes draw in display
// coords (width/height globals), so a smaller buffer makes geometry centre at
// (display_w/2, display_h/2) which lands at the buffer's bottom-right corner.
// MSAA reduction + bloom-off still apply in LOW_POWER_MODE.
int sceneBufferRenderWidth()  { return width;  }
int sceneBufferRenderHeight() { return height; }

void toggleHandDrawn(){
  config.APPEAR_HAND_DRAWN = !config.APPEAR_HAND_DRAWN;
  h.setIsHandy(config.APPEAR_HAND_DRAWN);
}

void toggleHandDrawn3(){
  config.APPEAR_HAND_DRAWN = !config.APPEAR_HAND_DRAWN;
  h.setIsHandy(config.APPEAR_HAND_DRAWN);
}

void toggleSongPlaying(){
   if (config.SONG_PLAYING) {
    stopSong();
  } else {
    startSong();
  }
}

void stopSong(){
  audio.pause();
  config.SONG_PLAYING = false;
}

void startSong(){
  audio.play();
  config.SONG_PLAYING = true;
}

void toggleAudioInputMode() {
  if (config.AUDIO_INPUT_MODE.equals("FILE")) {
    config.AUDIO_INPUT_MODE = "DEVICE";
    pickPreferredAudioDevice();
    println("[Audio] Switched to DEVICE input mode. Use F1/F2 to select device.");
    if (config.OS_TYPE != null && config.OS_TYPE.toLowerCase().contains("linux")) {
      println("[Audio] LINUX TIP: to capture YT/Spotify, run `scripts/audio/loopback.sh on` then pick `default`. `scripts/audio/loopback.sh off` to restore mic.");
    }
  } else {
    config.AUDIO_INPUT_MODE = "FILE";
    println("[Audio] Switched to FILE input mode. Press 'o' to select a song file.");
  }
  
  // Stop current audio and reload with new mode
  if (audio != null) audio.stop();
  loadSongToVisualize();
  println("[Audio] Input mode: " + config.AUDIO_INPUT_MODE + " | Song: " + config.SONG_NAME);
}

// True only while a mouse click is passed on as a Space key press (below), so
// scenes where Space means something else (the instrument lab: start/stop
// the loop) can tell a click from a real Space press.
boolean clickForwardedAsSpace = false;

void mousePressed() {
  if (paramAutoPilot != null) paramAutoPilot.noteActivity();
  clickForwardedAsSpace = true;
  try {
    scenes[config.STATE].handleKey(' '); // reuse handleKey for simple click-bursts if scene desires
  } finally {
    clickForwardedAsSpace = false;
  }
  scenes[config.STATE].handleMousePressed(mouseButton, mouseX, mouseY);
}

void mouseDragged() {
  if (paramAutoPilot != null) paramAutoPilot.noteActivity();
  scenes[config.STATE].handleMouseDragged(mouseButton, mouseX, mouseY);
}

void mouseReleased() {
  scenes[config.STATE].handleMouseReleased(mouseButton);
}

void keyReleased() {
  if (config.STATE >= 0 && config.STATE < SCENE_COUNT) scenes[config.STATE].handleKeyReleased(key);
}

void mouseWheel(MouseEvent event) {
  if (paramAutoPilot != null) paramAutoPilot.noteActivity();
  if (config.STATE >= 0 && config.STATE < SCENE_COUNT) {
    scenes[config.STATE].handleMouseWheel(event.getCount());
  }
}

// Key handlers run on the render thread, so an exception here would stop the
// whole sketch just like one in draw(). Contain it and carry on.
void keyPressed() {
  try {
    handleKeyPressed();
  } catch (Throwable t) {
    if (isThreadStopSignal(t)) throw (Error) t;
    System.err.println("[GUARD] key handler failed: " + t);
    logSubsystemCrash("key-handler", t);
  }
}

void handleKeyPressed() {
  // Any keystroke means a human is at the desk - pause autopilot drift.
  if (paramAutoPilot != null) paramAutoPilot.noteActivity();

  // Capture printable shortcuts before global dispatch only while composing.
  if (!sceneSwitcher.isOpen && (audioSwitcher == null || !audioSwitcher.isOpen)
      && config.STATE >= 0 && config.STATE < SCENE_COUNT
      && scenes[config.STATE] instanceof PrismCodexScene
      && (keyEvent == null || (!keyEvent.isAltDown() && !keyEvent.isControlDown()))
      && ((PrismCodexScene)scenes[config.STATE]).composeKey(key)) return;

  // Tab always toggles scene switcher (checked before anything else)
  if (key == TAB) { sceneSwitcher.toggle(); return; }

  // +/- nudge DEVICE input gain manually; ` 0 ` (zero) re-enables AGC.
  // A scene that claims these keys keeps them (MilkDrop votes with +/-).
  boolean sceneClaimsKey = config.STATE >= 0 && config.STATE < SCENE_COUNT && scenes[config.STATE].claimsKey(key);
  if (audio != null && audio.isDeviceInput() && !sceneClaimsKey) {
    if (key == '+' || key == '=') { audio.nudgeDeviceGain(1.5f); return; }
    if (key == '-' || key == '_') { audio.nudgeDeviceGain(1.0f / 1.5f); return; }
  }

  // ' (apostrophe) toggles audio source switcher. F-keys are unreliable - 
  // many WMs (GNOME/KDE) grab F10/F11 for menu/fullscreen before the sketch.
  if (audioSwitcher != null && key == '\'') {
    audioSwitcher.toggle();
    return;
  }
  if (audioSwitcher != null && audioSwitcher.isOpen) {
    audioSwitcher.handleKey(key, keyCode);
    return;
  }

  // While switcher is open, route ALL keys to it and suppress everything else
  if (sceneSwitcher.isOpen) {
    sceneSwitcher.handleKey(key, keyCode);
    return;
  }

  // Esc fires the emergency kill switch (fade-to-black). Q quits.
  if (key == ESC) {
    key = 0; // suppress Processing's default ESC→exit behaviour
    killSwitch.toggle();
    return;
  }

  // F11 toggles "fill current display" mode (borderless-style fullscreen).
  // Auto-enables strobe safety on the way into fullscreen (venue assumption);
  // leaves it untouched when leaving fullscreen so manual overrides stick.
  if (keyCode == java.awt.event.KeyEvent.VK_F11) {
    toggleShowFullscreen();
    return;
  }

  // Alt+Enter does the same, as in most games and players: desktops often
  // keep F11 for themselves before the sketch sees it.
  if (keyCode == java.awt.event.KeyEvent.VK_ENTER
      && keyEvent != null && keyEvent.isAltDown() && !keyEvent.isControlDown()) {
    toggleShowFullscreen();
    return;
  }

  // Ctrl+Enter: "showtime" macro - flip everything safety-relevant on at once.
  // Idempotent: re-pressing is safe. Pairs with Esc kill switch for emergencies.
  if (keyCode == java.awt.event.KeyEvent.VK_ENTER
      && keyEvent != null && keyEvent.isControlDown()) {
    if (displayManager != null && !displayManager.fullscreen) displayManager.toggleFullscreen();
    if (strobeSafety != null && !strobeSafety.enabled)        strobeSafety.setEnabled(true);
    println("[SHOWTIME] fullscreen + strobe safety enabled");
    return;
  }

  // F4 toggles MIDI bridge (auto-scans inputs on enable).
  if (keyCode == java.awt.event.KeyEvent.VK_F4) {
    if (midiBridge != null) midiBridge.toggle();
    return;
  }

  // F5 toggles mp4 recording (downscaled, ffmpeg-piped).
  if (keyCode == java.awt.event.KeyEvent.VK_F5) {
    if (recorder != null) recorder.toggle();
    return;
  }

  // Stream toggle: F6 OR F7 - F6 gets eaten by some WMs (GNOME).
  // If both fail, use the operator dashboard button (no auth needed on localhost).
  if (keyCode == java.awt.event.KeyEvent.VK_F6 || keyCode == java.awt.event.KeyEvent.VK_F7) {
    boolean shift = (keyEvent != null && keyEvent.isShiftDown());
    if (shift) {
      // Shift+F6/F7 - cycle stream bandwidth profile NORMAL <-> VENUE (weak WiFi)
      if (streamer != null) streamer.cycleProfile();
    } else {
      println("[STREAM] toggle hotkey pressed (key=" + key + " code=" + keyCode + ")");
      if (streamer != null) streamer.toggle();
      else                  println("[STREAM] streamer is null!");
    }
    return;
  }

  // F3 toggles live text overlay (DJ name / track title); Shift+F3 cycles layout.
  if (keyCode == java.awt.event.KeyEvent.VK_F3) {
    if (textOverlay != null) {
      boolean shift = (keyEvent != null && keyEvent.isShiftDown());
      if (shift) textOverlay.cycleLayout();
      else       textOverlay.toggle();
    }
    return;
  }

  if (key == CODED && keyCode == java.awt.event.KeyEvent.VK_F2) {
    if (keyEvent != null && keyEvent.isShiftDown()) {
      if (transitions.previous >= 0) switchScene(transitions.previous);
    } else transitions.cycle();
    return;
  }

  // F8 toggles per-phase frame budget HUD (perf diagnostic).
  if (keyCode == java.awt.event.KeyEvent.VK_F8) {
    if (frameBudget != null) frameBudget.toggle();
    return;
  }

  // F12 toggles strobe safety cap (photosensitive-seizure protection).
  if (keyCode == java.awt.event.KeyEvent.VK_F12) {
    if (strobeSafety != null) {
      strobeSafety.toggle();
      println("[STROBE] " + (strobeSafety.enabled ? "ON" : "OFF"));
    }
    return;
  }

  // F9 toggle auto-switcher; Shift+F9 cycle mode
  if (keyCode == java.awt.event.KeyEvent.VK_F9) {
    boolean shift = (keyEvent != null && keyEvent.isShiftDown());
    if (shift) {
      autoSwitcher.cycleMode();
      println("AUTO: mode -> " + autoSwitcher.MODE_LABELS[autoSwitcher.mode]);
    } else {
      autoSwitcher.toggleEnabled();
      println("AUTO: " + (autoSwitcher.enabled ? "ON (" + autoSwitcher.MODE_LABELS[autoSwitcher.mode] + ")" : "OFF"));
    }
    return;
  }

  // `:` toggles knob autopilot (idle drift for sit-back, no-operator viewing)
  if (key == ':') {
    paramAutoPilot.toggleEnabled();
    println("PILOT: " + (paramAutoPilot.enabled ? "ON (drifts after "
            + (int) paramAutoPilot.IDLE_SECONDS_BEFORE_ENGAGE + "s idle)" : "OFF"));
    return;
  }

// Ctrl+1..9 moves window to that display (1-indexed in UI, 0-indexed internally).
  if (keyEvent != null && keyEvent.isControlDown() && key >= '1' && key <= '9') {
    displayManager.moveTo(key - '1');
    return;
  }

  // 1. Delegate to current scene first. A scene that claims the key keeps it
  //    from the global shortcuts below.
  if (config.STATE >= 0 && config.STATE < SCENE_COUNT) {
    scenes[config.STATE].handleKey(key);
    if (scenes[config.STATE].claimsKey(key)) return;
  }

  // 2. Global Shortcuts
  if (key == 'h') cycleHandDrawn();
  if (key == 'H') {
    config.APPEAR_HAND_DRAWN = !config.APPEAR_HAND_DRAWN;
    CURRENT_HANDY_RENDERER.setIsHandy(config.APPEAR_HAND_DRAWN);
  }
  if (key == 's' || key == 'S') toggleSongPlaying();
  if (key == 'n') nextSong();
  if (key == 'N') shuffleSong();
  if (key == 'o') selectInput("Select song to visualize", "fileSelected");
  // selectInput uses the native GTK picker on Linux (has bookmarks); selectFolder
  // falls back to Swing (no bookmarks). So we use selectInput for both - the
  // folder version asks for any song *inside* the desired folder, and
  // folderSelected() walks up to the parent directory.
  if (key == 'O') selectInput("Pick any song in the folder to shuffle", "folderSelected");
  if (key == 'l' || key == 'L') config.LOGGING_ENABLED = !config.LOGGING_ENABLED;
  if (key == 'm' || key == 'M') config.SHOW_METADATA = !config.SHOW_METADATA;
  if (key == 'V') config.SHOW_VOLUME_HUD = !config.SHOW_VOLUME_HUD;
  if (key == 'z') { if (dropChoreographer != null) dropChoreographer.toggle(); }
  if (key == '`') config.SHOW_CODE = !config.SHOW_CODE;
  if (Config.CONTROLLER_GUIDE_ENABLED && (key == 'i' || key == 'I'))
    config.SHOW_CONTROLLER_GUIDE = !config.SHOW_CONTROLLER_GUIDE;
  // G cycles PostFX stack (enable next effect); Shift+G disables all
  if (key == 'g') { if (postFX != null) postFX.cycleNext(); }
  if (key == 'G') { if (postFX != null) postFX.disableAll(); }
  if (key == 'c' || key == 'C') controller.calibrate();
  if (key == 'q' || key == 'Q') exit();   // dispose() -> shutdownCleanly() does the tidy-up

  // Scene Switching: 1-9 → SCENE_ORDER[0..8], 0 → SCENE_ORDER[9]
  if ((key >= '1' && key <= '9') || key == '0') {
    int pos = (key == '0') ? 9 : ((int) key - 49);
    if (pos >= 0 && pos < SCENE_ORDER.length) {
      switchScene(SCENE_ORDER[pos]);
    }
  }

  // Keyboard equivalent of controller LB/RB. Use '<' / '>' as primary - 
  // ASCII keys can't be intercepted by the WM. PageUp/PageDown also work
  // when available; we accept multiple keyCode aliases because Processing's
  // NEWT backend uses 11/12 while AWT uses 33/34 (and X11 may map differently).
  if (key == '<') switchScene(prevActiveScene());
  if (key == '>') switchScene(nextActiveScene());
  if (key == CODED) {
    if (keyCode == 11 || keyCode == java.awt.event.KeyEvent.VK_PAGE_UP)
      switchScene(prevActiveScene());
    if (keyCode == 12 || keyCode == java.awt.event.KeyEvent.VK_PAGE_DOWN)
      switchScene(nextActiveScene());
  }

  // ? toggles stage hotkey help overlay
  if (key == '?') { if (helpOverlay != null) helpOverlay.toggle(); return; }

  // Setlist: ] advance, [ back, } toggle auto, { reload from disk
  if (key == ']') { if (setlist != null) setlist.advance(); return; }
  if (key == '[') { if (setlist != null) setlist.back();    return; }
  if (key == '}') { if (setlist != null) setlist.toggleAuto(); return; }
  if (key == '{') { if (setlist != null) setlist.load();      return; }

  // Tap tempo: `\` = tap (4 taps to lock), `|` (Shift+\) = clear lock
  if (key == '\\') {
    if (tempoLock != null) tempoLock.tap();
  }
  if (key == '|') {
    if (tempoLock != null) tempoLock.clear();
  }

  // Global background toggles
  if (key == 't' || key == 'T') {
    config.DRAW_TUNNEL = !config.DRAW_TUNNEL;
    if (config.DRAW_TUNNEL) enableOneBackgroundAndDisableOthers("tunnel");
  }
  // Hotkey-only scenes (excluded from rotation order)
  if (key == 'w') { switchSceneDirect(SCENE_MATH_WAVE); return; }
  if (key == 'v') { switchSceneDirect(SCENE_EXPLAINER); return; }
  if (key == '/') { switchSceneDirect(SCENE_BEAT_DEBUG); return; }
  if (key == '~') { switchSceneDirect(SCENE_INSTRUMENT_LAB); return; }

  if (key == 'p') {
    config.DRAW_PLASMA = !config.DRAW_PLASMA;
    if (config.DRAW_PLASMA) enableOneBackgroundAndDisableOthers("plasma");
  }
  if (key == 'P') {
    config.DRAW_POLAR_PLASMA = !config.DRAW_POLAR_PLASMA;
    if (config.DRAW_POLAR_PLASMA) enableOneBackgroundAndDisableOthers("polar_plasma");
  }

  if (key == CODED) {
    if (keyCode == LEFT)  audio.skip(-10000);
    if (keyCode == RIGHT) audio.skip(10000);
    // Volume via Audio.volume/DevVolumeEffect, not player.setGain() - see
    // Audio.pde's volume field comment for why setGain() is unreliable here.
    if (keyCode == UP)   audio.nudgeVolume(5);
    if (keyCode == DOWN) audio.nudgeVolume(-5);
  }
}

void enableOneBackgroundAndDisableOthers(String backgroundToEnable) {
  config.DRAW_TUNNEL = false;
  config.DRAW_PLASMA = false;
  config.DRAW_POLAR_PLASMA = false;
  
  switch(backgroundToEnable) {
    case "tunnel":
      config.DRAW_TUNNEL = true;
      break;
    case "plasma":
      config.DRAW_PLASMA = true;
      break;
    case "polar_plasma":
      config.DRAW_POLAR_PLASMA = true;
      break;
  }
}

void cycleHandDrawn() {
  config.CURRENT_HANDY_RENDERER_POSITION += 1;
  config.CURRENT_HANDY_RENDERER_POSITION = config.CURRENT_HANDY_RENDERER_POSITION % config.HANDY_RENDERERS_COUNT;
}

void reset(){
  logToStdout("reset");
  audio.stop();
  config.SONG_TO_VISUALIZE = "";
  setSongToVisualize();
  loadSongToVisualize();
}

void logToStdout(String messageToLog) {
  if (config.LOGGING_ENABLED) {
    println(messageToLog);
  }
}



void toggleShowFullscreen() {
  boolean wasFullscreen = displayManager.fullscreen;
  displayManager.toggleFullscreen();
  if (!wasFullscreen && displayManager.fullscreen && strobeSafety != null && !strobeSafety.enabled) {
    strobeSafety.setEnabled(true);
    println("[STROBE] auto-enabled with fullscreen");
  }
}

public void getUserInput() {
  // Always read (handles hot-plug retry inside Controller.read()).
  // Update the flag each frame so scenes react as soon as the device appears.
  controller.read();
  if (controller.stickClicks.toggle) toggleShowFullscreen();
  if (webController != null) webController.applyTo(controller);
  if (demoInput != null) demoInput.applyTo(controller);
  // USING_CONTROLLER counts physical OR web-driven OR demo-synthetic input as
  // "connected" so scenes that gate behind it still receive input.
  config.USING_CONTROLLER = controller.isConnected() || webController.isActive()
                            || (demoInput != null && demoInput.isActive());
  killSwitch.pollController(controller);
  if (!config.USING_CONTROLLER) return;

  // 1. Delegate to active scene
  if (config.STATE >= 0 && config.STATE < SCENE_COUNT) {
    scenes[config.STATE].applyController(controller);
  }

  // 2. Global Controller Shortcuts
  // D-Pad Toggles (Backgrounds): Fired on Release to allow D-pad chords if needed.
  // A scene that uses the D-pad itself says so (IScene.claimsDpad()).
  if (config.STATE != SCENE_TUNNEL_YANTRA && !scenes[config.STATE].claimsDpad()) {
    if (controller.dpadUpJustReleased && !controller.dUpWasChorded) {
      config.DRAW_TUNNEL = !config.DRAW_TUNNEL;
      if (config.DRAW_TUNNEL) enableOneBackgroundAndDisableOthers("tunnel");
    }
    if (controller.dpadLeftJustReleased && !controller.dLeftWasChorded) {
      config.DRAW_PLASMA = !config.DRAW_PLASMA;
      if (config.DRAW_PLASMA) enableOneBackgroundAndDisableOthers("plasma");
    }
    if (controller.dpadRightJustReleased && !controller.dRightWasChorded) {
      config.DRAW_POLAR_PLASMA = !config.DRAW_POLAR_PLASMA;
      if (config.DRAW_POLAR_PLASMA) enableOneBackgroundAndDisableOthers("polar_plasma");
    }
    if (controller.dpadDownJustReleased && !controller.dDownWasChorded) {
      config.DRAW_TUNNEL = false;
      config.DRAW_POLAR_PLASMA = false;
      config.DRAW_PLASMA = false;
    }
  }

  // Scene Switching: Fired on RELEASE. If LB was used as a modifier (chorded),
  // then lbWasChorded will be true and no scene switch will occur.
  if (!controller.chord(controller.lbButton, controller.rbButton)) {
    if (controller.lbJustReleased && !controller.lbWasChorded) {
      if (config.VERBOSE_LOG) println("CONTROLLER: LB released -> switching prev");
      switchScene(prevActiveScene());
    }
    if (controller.rbJustReleased && !controller.rbWasChorded) {
      if (config.VERBOSE_LOG) println("CONTROLLER: RB released -> switching next");
      switchScene(nextActiveScene());
    }
  }
  
  // L3 toggle auto-switch, R3 cycle mode (on Release)
  if (controller.leftStickClickJustReleased && !controller.l3WasChorded) {
    autoSwitcher.toggleEnabled();
    println("AUTO: " + (autoSwitcher.enabled ? "ON (" + autoSwitcher.MODE_LABELS[autoSwitcher.mode] + ")" : "OFF"));
  }
  if (controller.rightStickClickJustReleased && !controller.r3WasChorded) {
    autoSwitcher.cycleMode();
    println("AUTO: mode -> " + autoSwitcher.MODE_LABELS[autoSwitcher.mode]);
  }

  // PostFX chords: LB held + Y = cycle, LB held + X = clear.
  // LB is the modifier. Pressing Y/X marks LB as 'chorded', preventing scene switch on release.
  if (postFX != null) {
    if (controller.lbButton) {
      if (controller.yJustPressed) {
        postFX.cycleNext();
        controller.lbWasChorded = true;
        println("PostFX: " + (postFX.anyEnabled() ? postFX.getActiveBadge() : "OFF"));
      }
      if (controller.xJustPressed) {
        postFX.disableAll();
        controller.lbWasChorded = true;
        println("PostFX: OFF");
      }
    }
  }

  if (controller.backJustReleased && !controller.backWasChorded) {
    if (config.VERBOSE_LOG) println("CONTROLLER: BACK released -> stopping");
    stopSong();
  }
  if (controller.startJustReleased && !controller.startWasChorded) {
    if (config.VERBOSE_LOG) println("CONTROLLER: START released -> starting");
    startSong();
  }
}
// ── Active scene list ─────────────────────────────────────────────────────────
// Fan-favourite original scenes, in display order. Only scenes in rotation are
// reachable via LB/RB cycling or keyboard number keys. registerScenes() builds
// SCENE_ORDER from this list plus every new scene whose inRotation() is true,
// so a new scene never needs an edit here.
// Scenes 3 (SHAPES_3D) and 9 (HALO2_LOGO) are kept in code but excluded for now.
final int[] CURATED_SCENE_ORDER = {
  SCENE_ORIGINAL,
  SCENE_MAZE_PUZZLE,
  SCENE_LISSAJOUS_KNOT,
  // SCENE_TABLE_TENNIS,
  SCENE_TABLE_TENNIS_3D,
  // SCENE_TT_SIM_LAB,         // hidden from cycling: a tuning tool, not a show scene; reach it via the web picker or .devscene
  SCENE_SIM_CUBE,
  SCENE_PRISM_CODEX,
  SCENE_GRAVITY_STRINGS,
  SCENE_NEURAL_WEAVE,
  SCENE_FRACTAL,
  SCENE_SHADER,
  SCENE_WORM,
  SCENE_RECURSIVE_MANDALA,
  // SCENE_KALEIDOSCOPE,       // hidden 2026-12-19: needs fixing, see KaleidoscopeScene.pde
  SCENE_VOID_BLOOM,
  // SCENE_CIRCUIT_MAZE,        // disabled - dynamic circuit maze, revisit later
  // SCENE_HOURGLASS,          // hidden 2026-12-19 at the user's request, code kept
  SCENE_SACRED_GEOMETRY,
  // SCENE_MATH_WAVE - hotkey-only ('w'), excluded from rotation
  SCENE_TORUS_KNOT,
  SCENE_ROSE_CURVE,
  // SCENE_SRI_YANTRA,          // disabled, revisit later
  // SCENE_NET_OF_BEING,        // disabled, revisit later
  SCENE_PSYCHEDELIC_EYE,
  SCENE_COSMIC_LATTICE,
  // SCENE_DOT_MANDALA,         // disabled, revisit later
  SCENE_MERKABA_STAR,
  SCENE_PENTAGONAL_VORTEX,
  // SCENE_TUNNEL_YANTRA,       // disabled - combo layer scene, revisit later
  // SCENE_CHLADNI_PLATE,       // disabled - chladni skybox, revisit later
  SCENE_STRANGE_ATTRACTOR,
  SCENE_HYPERSPACE_BLOOM,
  SCENE_FABLE_MURMURATION,
  // SCENE_SPATIAL_ORBIT,      // hidden 2026-12-19 at the user's request, code kept
  SCENE_PARALYZED,
  SCENE_SACRED_FRACTALS,
  SCENE_KART_RACE,
  SCENE_SHADER_TUNNEL,
  SCENE_COAST_GLOBE,
  // SCENE_SPRITE_LAB stays available via .devscene for sprite debugging.
  SCENE_NZ_REEF,
  SCENE_CANADA_REEF,
  // SCENE_EXPLAINER - hotkey-only ('v'), excluded from rotation
  // SCENE_BEAT_DEBUG - hotkey-only ('/'), excluded from rotation
  // SCENE_INSTRUMENT_LAB - hotkey-only ('~'), excluded from rotation
  // SCENE_THEY_DONT_KNOW,      // disabled, revisit later
  // SCENE_LIVE_CODE,           // disabled - live code console, revisit later
  // SCENE_SILHOUETTE_PAINTING  // disabled, revisit later
};

int _sceneOrderIndex(int state) {
  for (int i = 0; i < SCENE_ORDER.length; i++) {
    if (SCENE_ORDER[i] == state) return i;
  }
  return 0; // default to first if current scene not in list
}

int nextActiveScene() {
  int n = sceneSwitcher.activeOrder.size();
  int cur = config.STATE;
  for (int i = 0; i < n; i++) {
    cur = sceneSwitcher.nextScene(cur);
    if (sceneGuard == null || !sceneGuard.isBlacklisted(cur)) return cur;
  }
  return sceneSwitcher.nextScene(config.STATE);
}
int prevActiveScene() {
  int n = sceneSwitcher.activeOrder.size();
  int cur = config.STATE;
  for (int i = 0; i < n; i++) {
    cur = sceneSwitcher.prevScene(cur);
    if (sceneGuard == null || !sceneGuard.isBlacklisted(cur)) return cur;
  }
  return sceneSwitcher.prevScene(config.STATE);
}

// ── Scene crossfade ───────────────────────────────────────────────────────────
// When a scene switch happens, the outgoing scene's last picture is kept as a
// frozen snapshot and mixed with the incoming scene before strobe safety.
// This gives a smooth dissolve without needing two live render buffers.
//
// The snapshot is copied on the graphics card (beginCrossfade): get() read the
// whole window back into Java memory, which stalls the GPU pipeline and makes
// an 8 MB image at 1080p, a visible hitch on every switch. The fade is timed in
// seconds, not frames, so it lasts the same at 60 and 144 Hz.

PGraphics crossfadeBuffer    = null;  // reused window-size copy of the outgoing scene
PGraphics lastShownBuffer    = null;  // what the last frame put on screen: sceneBuffer or a post-FX buffer
boolean   crossfadeActive    = false;
float     crossfadeSeconds   = 0;     // time since the fade began
long      crossfadeLastNanos = -1;
final float CROSSFADE_SECONDS = 0.75;

// A reusable copy of a buffer, for drawing on top of a frame without
// touching the original (the drop flash over sceneBuffer). GPU copy only.
PGraphics displayCopyBuffer = null;
PGraphics copyForDisplay(PGraphics source) {
  if (displayCopyBuffer == null || displayCopyBuffer.width != source.width || displayCopyBuffer.height != source.height) {
    displayCopyBuffer = createGraphics(source.width, source.height, P2D);
    displayCopyBuffer.noSmooth();   // the source is already antialiased
  }
  displayCopyBuffer.beginDraw();
  displayCopyBuffer.blendMode(REPLACE);
  displayCopyBuffer.image(source, 0, 0);
  displayCopyBuffer.blendMode(BLEND);
  displayCopyBuffer.endDraw();
  return displayCopyBuffer;
}

// Freeze the picture on screen as the crossfade's starting image. Scene only:
// HUDs and overlays are drawn fresh on top every frame, so they don't ghost.
TransitionEngine transitions = new TransitionEngine();

void beginCrossfade() {
  crossfadeActive = false;
  if (!transitions.start()) return;
  PGraphics source = lastShownBuffer != null ? lastShownBuffer : sceneBuffer;
  if (source == null) return;
  if (crossfadeBuffer == null || crossfadeBuffer.width != width || crossfadeBuffer.height != height) {
    crossfadeBuffer = createGraphics(width, height, P2D);
    crossfadeBuffer.noSmooth();   // a plain copy: multisampling would only cost memory
  }
  crossfadeBuffer.beginDraw();
  crossfadeBuffer.blendMode(REPLACE);   // same as the window blit: copy, don't blend
  crossfadeBuffer.image(source, 0, 0, width, height);
  crossfadeBuffer.endDraw();
  crossfadeActive    = true;
  crossfadeSeconds   = 0;
  crossfadeLastNanos = -1;
}

// ── Beat-synced scene queue ───────────────────────────────────────────────────
// Scene changes requested via switchScene() are held here and executed on the
// next beat onset. If no beat fires within MAX_BEAT_WAIT logical frames (~1 s)
// the switch executes anyway so the UI never feels unresponsive.
int pendingScene     = -1;
int pendingFrameCount = 0;
final int MAX_BEAT_WAIT = 60; // logical frames before giving up on beat timing

void switchScene(int newState) {
  if (SMOKE_TEST_MODE) return; // runner manages scene state directly
  // Allow any scene in the switcher's active order (or direct calls from switcher itself)
  if (!sceneSwitcher.isInRotation(newState) && newState != config.STATE) {
    // Also allow direct jumps - just let it through if it's a valid scene index
    if (newState < 0 || newState >= SCENE_COUNT) return;
  }
  if (config.STATE == newState) return;
  // Queue for beat-timed execution
  pendingScene      = newState;
  pendingFrameCount = 0;
}

// Execute a queued scene switch - captures snapshot and updates state.
void commitPendingScene() {
  if (pendingScene < 0) return;
  beginCrossfade();
  config.STATE      = pendingScene;
  pendingScene      = -1;
  pendingFrameCount = 0;
}

// Walks the active rotation forward from `from`, returning the first scene
// that isn't blacklisted by SceneGuard. Falls back to `from` when every scene
// in rotation is blacklisted (pathological - caller should render a card).
int nextNonBlacklistedScene(int from) {
  if (sceneSwitcher == null) return from;
  int n = sceneSwitcher.activeOrder.size();
  if (n == 0) return from;
  int cur = from;
  for (int i = 0; i < n; i++) {
    cur = sceneSwitcher.nextScene(cur);
    if (!sceneGuard.isBlacklisted(cur)) return cur;
  }
  return from;
}

// Direct switch called from SceneSwitcher - bypasses rotation guard
void switchSceneDirect(int newState) {
  if (SMOKE_TEST_MODE) return;
  if (newState < 0 || newState >= SCENE_COUNT) return;
  if (config.STATE == newState) return;
  beginCrossfade();
  config.STATE = newState;
  // Run the lifecycle now, not on the next frame: a switch from key input
  // would otherwise draw the new scene once before its onEnter().
  applySceneChange();
}

// The one place a scene change runs onExit()/onEnter(). It also records the
// change in previousState, so the per-frame check in drawFrame() does not see
// it again. (Before, direct switches ran exit+enter twice: scenes opened a
// second sound output, saved an already-muted volume, leaked buffers.)
void applySceneChange() {
  exitSceneSafely(previousState);
  previousState = config.STATE;
  enterSceneSafely(config.STATE);
  // ── Clean render state on every scene switch ─────────────────────────
  sceneBuffer.beginDraw();
  sceneBuffer.blendMode(BLEND);
  sceneBuffer.background(0);
  sceneBuffer.endDraw();
  config.BACKGROUND_ENABLED = true;
  config.CURRENT_BLEND_MODE_INDEX = 0;
  blendMode(BLEND);
}

// Scene lifecycle hooks are scene code, so they get the same containment as
// drawScene(). A failing onEnter() counts against the scene (it will show
// the recovery card and can be blacklisted); a failing onExit() is only
// logged, since that scene is already on its way off screen.
void enterSceneSafely(int sceneId) {
  if (sceneId < 0 || sceneId >= SCENE_COUNT || scenes[sceneId] == null) return;
  try {
    scenes[sceneId].onEnter();
  } catch (Throwable t) {
    if (sceneGuard != null) sceneGuard.recordFailure(sceneId, t);
    else logSubsystemCrash("scene-enter", t);
  }
}

void exitSceneSafely(int sceneId) {
  if (sceneId < 0 || sceneId >= SCENE_COUNT || scenes[sceneId] == null) return;
  try {
    scenes[sceneId].onExit();
  } catch (Throwable t) {
    if (isThreadStopSignal(t)) throw (Error) t;
    logSubsystemCrash("scene-exit", t);
  }
}

long lastLogicalFrame = 0;  // System.nanoTime() of the previous draw
final int VERBOSE_LOG_INTERVAL_MS = 1000;  // .devverbose heartbeat
int lastVerboseLogMs = 0;
// Tick-loop diagnostics count logic ticks (60 a second), not draws: frameCount
// can skip a multiple between ticks at 144 fps, or repeat it when one draw
// runs several ticks.
final int STATE_LOG_EVERY_TICKS = 480;     // 8 s
boolean devPlaybackDiagnostics;
final int AUTO_ADVANCE_LOG_EVERY_TICKS = 240;  // 4 s
float accumulator = 0;

// Everything a frame does lives in drawFrame(). This wrapper is the last
// line of defence: an exception escaping draw() stops Processing's render
// thread for good, which on stage means a frozen picture until someone
// restarts the laptop.
void draw() {
  try {
    drawFrame();
    renderGuard.frameSucceeded();
    sessionState.capture();
  } catch (Throwable t) {
    renderGuard.frameFailed(t);
  } finally {
    if (frameBudget != null) frameBudget.drawReturnedNs = System.nanoTime();
  }
}

// Lock draw() to the display's refresh (vsync), so it runs once per screen
// refresh (60, 144...) instead of up to 999 times a second redrawing a picture
// nobody sees. Must run on the GL thread, so it happens on the first draw().
boolean vsyncTried = false;
void enableVsync() {
  vsyncTried = true;
  try {
    PJOGL pgl = (PJOGL) ((PGraphicsOpenGL) g).pgl;
    pgl.gl.setSwapInterval(1);
    println("[VSYNC] on (swap interval " + pgl.gl.getSwapInterval() + ")");
  } catch (Throwable t) {
    println("[VSYNC] could not turn on, frames are paced by frameRate() only: " + t);
  }
}

void drawFrame() {
  sceneSwitcher.setReviewAll(featureFlagServer.reviewAllScenes);
  if (!vsyncTried) {
    // NEWT resize and Processing's animator restart need the GL lock.
    // Request them after setup releases it, especially on slow audio probes.
    if (!SMOKE_TEST_MODE) surface.setResizable(true);
    boolean benchmarkClock = SMOKE_TEST_MODE || frameClock.isFixed();
    frameRate(benchmarkClock ? startupDrawTarget(true) : settingsDrawTarget(startupDrawTarget(false)));
    enableVsync();
  }
  if (frameBudget != null) frameBudget.frameStart();
  mediaKeys.poll();
  if (frameWatchdog != null) frameWatchdog.tick(config.STATE);
  // The startup screen warms heavy scenes between its own frames (StartupScene.pde);
  // anywhere else they warm behind the loading screen.
  if (!SMOKE_TEST_MODE && !warmUpDone && warmUpBehindStartupScreen()) warmUpOneBehindStartupScreen();
  else if (!SMOKE_TEST_MODE && !warmUpDone) {           // loading screen while heavy scenes prepare
    if (frameWatchdog != null) frameWatchdog.loadingScreen = true;
    boolean stillLoading = warmUpStep();
    if (frameWatchdog != null) {
      frameWatchdog.forgiveLoadingFrame(config.STATE);
      frameWatchdog.loadingScreen = stillLoading;
    }
    if (stillLoading) return;
  }
  // ── Smoke test fast-path ─────────────────────────────────────────────────
  if (SMOKE_TEST_MODE) {
    // Keep audio ticking so FFT data is valid (scenes read it in drawScene)
    audio.forward();
    audio.beat.detect(audio.player.mix);
    analyzer.update(audio);
    spatial.update(audio);
    smokeTestRunner.tick(sceneBuffer);
    blendMode(REPLACE);
    imageMode(CORNER);
  image(sceneBuffer, 0, 0, width, height);
    return;
  }
  // ────────────────────────────────────────────────────────────────────────
  // Per-second SCENE/CONTROLLER/FPS heartbeat removed - same info is in the HUD
  // and on /operator. Set .devverbose in the sketch dir to re-enable.
  // Once a second of real time, whatever the frame rate.
  if (config.VERBOSE_LOG && millis() - lastVerboseLogMs >= VERBOSE_LOG_INTERVAL_MS) {
    lastVerboseLogMs = millis();
    println("SCENE: " + config.STATE + " | CONTROLLER: " + config.USING_CONTROLLER + " | FPS: " + int(frameRate));
  }
  saveDevPreview();
  if (webQueueManager != null) webQueueManager.tick();

  if (setlist != null) setlist.tick();
  if (midiBridge != null) midiBridge.drainPending();
  appSettings.drainWebChanges();   // settings changed in the web panel

  // ── Frame-stall recovery ─────────────────────────────────────────────────
  // Watchdog flagged a >2s render gap. Charge the failure to the scene that
  // was on screen when the stall began; SceneGuard will blacklist it after
  // repeated offenses. Force-switch to a non-blacklisted scene now.
  // Not in test mode (MV_FIXED_FPS): there the clock is pretend and a slow
  // software-rendered frame is no stall.
  if (frameWatchdog != null && !frameClock.isFixed() && frameWatchdog.consumeStall()) {
    int suspect = frameWatchdog.stallSceneId;
    if (suspect >= 0 && suspect < SCENE_COUNT) {
      sceneGuard.recordFailure(suspect,
        new RuntimeException("frame stall " + frameWatchdog.stallDurationMs + "ms"));
      int safe = nextNonBlacklistedScene(suspect);
      if (safe != suspect) switchSceneDirect(safe);
    }
  }
  
  // 1. Scene Lifecycle Management
  // Changes made by setting config.STATE directly (number keys, the
  // rotation) land here; switchSceneDirect() has already applied its own.
  if (config.STATE != previousState) applySceneChange();

  // Calculate Delta Time for Fixed Update Loop
  // Test mode (MV_FIXED_FPS, see FrameClock): every draw is exactly one
  // pretend frame long, so logic ticks land at the same pretend moments in
  // every run whatever the machine manages.
  float dtMs;
  if (frameClock.isFixed()) {
    accumulator = 0;   // the tick count comes from the draw number, see FrameClock
    dtMs = frameClock.fixedModeMillisThisDraw();
  } else {
    // nanoTime, not millis(): scenes slide drawings ahead by how far into the
    // next tick we are (tickProgress), and whole milliseconds made that wobble.
    long now = System.nanoTime();
    if (lastLogicalFrame == 0) lastLogicalFrame = now;
    dtMs = (now - lastLogicalFrame) / (float) NANOS_PER_MILLI;
    lastLogicalFrame = now;
    dtMs = frameClock.liveStepMillis(dtMs);
  }
  accumulator += dtMs;
  
  boolean didRenderScene = false;

  // Fixed 60Hz Timestep for all Physics and Logic
  while (accumulator >= 16.666667) {
    accumulator -= 16.666667;
    config.logicalFrameCount++;

    // 2. Continuous Logic Updates
    if (config.logicalFrameCount % STATE_LOG_EVERY_TICKS == 0) logToStdout("Draw state=" + config.STATE);

    // Service any cross-thread song-load requests (file picker on AWT-EDT)
    // here on the draw thread so Minim teardown/setup doesn't race with
    // audio.forward() reading player.mix.
    drainPendingSongLoad();

    // Auto-advance to next track only in FILE mode. DEVICE input never "ends".
    // Uses isPlaybackComplete() not isPlaying() because Minim's isPlaying()
    // doesn't reliably flip at EOF.
    if (!audio.isDeviceInput() && config.songList.size() > 0) {
      // Periodic diagnostic (~every 4s at 60fps logical) so we can see why
      // auto-advance might not fire.
      if ((devPlaybackDiagnostics || config.LOGGING_ENABLED)
          && config.logicalFrameCount % AUTO_ADVANCE_LOG_EVERY_TICKS == 0) {
        int pos = (audio.player != null) ? audio.player.position() : -1;
        int len = (audio.player != null) ? audio.player.length()   : -1;
        boolean playing = (audio.player != null) && audio.player.isPlaying();
        println("[AutoAdvance] pos=" + pos + "/" + len + " playing=" + playing
                  + " songPlaying=" + config.SONG_PLAYING
                  + " complete=" + audio.isPlaybackComplete()
                  + " queued=" + (requestedSong.get() != null)
                  + " preparing=" + (preparingSong != null)
                  + " override=" + (audio.analysisOverride != null)
                  + " scene=" + currentSceneDisplayName());
      }
      // Only while the song is meant to play: a paused player also reads as
      // "complete" (not playing), and pausing used to jump to a random song.
      if (config.SONG_PLAYING && audio.analysisOverride == null && preparingSong == null
          && requestedSong.get() == null && audio.isPlaybackComplete()) {
        // Instrument Lab deliberately pauses the player while it owns analysis.
        // A single-track playlist already has the right decoder and output.
        if (config.songList.size() == 1 && audio.player != null
            && config.songList.get(0).equals(config.SONG_TO_VISUALIZE)) {
          audio.player.rewind();
          audio.player.play();
          if (webQueueManager != null) webQueueManager.rotate();
        } else {
          shuffleSong();
        }
      }
    }

    if (frameBudget != null) frameBudget.begin(FrameBudget.P_AUDIO);
    retryMissingCaptureDevice();
    nowPlaying.applyToSongName();  // live mode only: "Artist - Title" from the music player
    playerCapture.setWanted(audio.isDeviceInput() && chosenCaptureSource != null && chosenCaptureSource.endsWith(".monitor"));
    speedTest.feedTestSignal(audio);   // test mode only (SpeedTestMode.pde)
    audio.forward();
    audio.detectBeat();
    analyzer.update(audio);
    recordLiveTrace();
    spatial.update(audio);
    if (dropChoreographer != null && audio.player != null) {
      dropChoreographer.update(audio.player.position());
    }
    // Several analysis ticks can precede one draw. Contain a scene error
    // here so it cannot skip controller polling or the rest of this tick.
    if (!sceneGuard.isRecovering() && !sceneGuard.isBlacklisted(config.STATE)
        && config.STATE >= 0 && config.STATE < SCENE_COUNT && scenes[config.STATE] != null) {
      try {
        scenes[config.STATE].onAudioTick();
      } catch (Throwable t) {
        sceneGuard.recordFailure(config.STATE, t);
      }
    }
    if (frameBudget != null) frameBudget.end();

    if (frameBudget != null) frameBudget.begin(FrameBudget.P_INPUT);
    // Runs the active scene's applyController(), so charge failures to it.
    try {
      getUserInput();
    } catch (Throwable t) {
      sceneGuard.recordFailure(config.STATE, t);
    }
    if (autoSwitcher != null) autoSwitcher.tick();
    if (paramAutoPilot != null && !audio.liveQuiet()) paramAutoPilot.tick(controller);
    // The pickers read the controller's JustPressed edges, which last a whole
    // logic tick. Polled once per draw, one press fired 2 or 3 times at 144 fps
    // (X toggled a favourite on and off again, LB/RB/Y moved a scene 2-3 rows),
    // so they update here, once per controller read. Drawing stays per draw.
    if (audioSwitcher != null && audioSwitcher.isOpen) audioSwitcher.update();
    if (sceneSwitcher.isOpen) sceneSwitcher.update();
    if (frameBudget != null) frameBudget.end();

    didRenderScene = true;
  } // End Fixed Timestep

  // 3. Render Active Scene to Buffer - once per display frame (after all logic ticks)
  // Scenes render on the 60 Hz logic ticks, or on every screen refresh if they
  // can animate by elapsed time (IScene.rendersEveryFrame). didRenderScene still
  // means "a logic tick ran" for the beat-timed switch and crossfade below.
  boolean renderEveryFrame = config.STATE >= 0 && config.STATE < SCENE_COUNT
                             && scenes[config.STATE] != null
                             && (scenes[config.STATE].rendersEveryFrame() || speedTest.forcesEveryFrame());
  if ((didRenderScene || renderEveryFrame) && config.STATE >= 0 && config.STATE < SCENE_COUNT) {
    int targetW = sceneBufferRenderWidth();
    int targetH = sceneBufferRenderHeight();
    if (sceneBuffer.width != targetW || sceneBuffer.height != targetH || sceneBufferRebuildWanted) {
      sceneBufferRebuildWanted = false;   // Smooth edges changed (AppSettings.pde)
      hudRoundRects.forget(sceneBuffer);   // its cached HUD boxes go with it
      sceneBuffer = createGraphics(targetW, targetH, P3D);
      applySceneSmoothing(sceneBuffer);   // Smooth edges setting (AppSettings.pde)
      sceneBuffer.beginDraw(); sceneBuffer.background(0); sceneBuffer.endDraw();
    }

    sceneBuffer.beginDraw();
    sceneBuffer.colorMode(PConstants.RGB, 255);
    sceneBuffer.rectMode(PConstants.CORNER);
    sceneBuffer.ellipseMode(PConstants.CENTER);
    sceneBuffer.imageMode(PConstants.CORNER);
    sceneBuffer.hint(PConstants.ENABLE_DEPTH_TEST);

    if (monoFont != null) sceneBuffer.textFont(monoFont);

    boolean sceneThrew = false;
    int     skipTarget = -1;
    try {
      sceneBuffer.pushStyle();
      sceneBuffer.pushMatrix();
      try {
        if (sceneGuard.isRecovering()) {
          sceneGuard.drawRecoveryCard(sceneBuffer);
          if (sceneGuard.tickRecovery()) {
            if (sceneGuard.isBlacklisted(config.STATE)) {
              skipTarget = nextNonBlacklistedScene(config.STATE);
            }
            sceneGuard.clearRecovery();
          }
        } else if (sceneGuard.isBlacklisted(config.STATE)) {
          sceneBuffer.background(0);
          skipTarget = nextNonBlacklistedScene(config.STATE);
        } else {
          if (frameBudget != null) frameBudget.begin(FrameBudget.P_SCENE);
          // Re-arm the watchdog with the scene about to draw: a switch made in
          // the tick loop above would otherwise charge a stall in the new
          // scene's first frame to the old scene.
          if (frameWatchdog != null) frameWatchdog.tick(config.STATE);
          frameClock.beginSceneFrame(config.STATE);
          scenes[config.STATE].drawScene(sceneBuffer);
          if (frameBudget != null) { frameBudget.end(); frameBudget.markRendered(); }
        }
      } finally {
        try { sceneBuffer.popMatrix(); } catch (Throwable ignored) {}
        try { sceneBuffer.popStyle();  } catch (Throwable ignored) {}
      }
    } catch (Throwable t) {
      sceneThrew = true;
      sceneGuard.recordFailure(config.STATE, t);
    }
    try { sceneBuffer.endDraw(); } catch (Throwable ignored) {}

    if (sceneThrew) {
      // P3D renderer state may be corrupt mid-draw - recreate buffer fresh.
      hudRoundRects.forget(sceneBuffer);   // its cached HUD boxes go with it
      sceneBuffer = createGraphics(sceneBufferRenderWidth(), sceneBufferRenderHeight(), P3D);
      applySceneSmoothing(sceneBuffer);   // Smooth edges setting (AppSettings.pde)
      sceneBuffer.beginDraw(); sceneBuffer.background(0); sceneBuffer.endDraw();
    }
    if (skipTarget >= 0 && skipTarget != config.STATE) {
      switchSceneDirect(skipTarget);
    }
  }

  speedTest.afterDraw(sceneBuffer);   // test mode only: capture at pretend moments

  // ── Beat-timed pending scene commit ─────────────────────────────────────
  // Fires once per rendered frame so pendingFrameCount tracks logical frames.
  if (pendingScene >= 0 && didRenderScene) {
    pendingFrameCount++;
    if (analyzer.isBeat || pendingFrameCount >= MAX_BEAT_WAIT) {
      commitPendingScene();
    }
  }

  // 4. Post-Processing & Final Output (Runs Unlocked at >144FPS)
  blendMode(REPLACE); // Massive Performance improvement for laptops
  imageMode(CORNER);
  // Run enabled PostFX (CPU in-place, then GLSL ping-pong). Returns the
  // final buffer to blit - may be sceneBuffer itself or a temp FX buffer.
  if (frameBudget != null) frameBudget.begin(FrameBudget.P_POSTFX);
  // A failing effect (shader compile, lost GL buffer) is switched off and
  // the plain scene is shown instead - never a dead frame.
  PGraphics toDisplay;
  try {
    toDisplay = postFX.process(sceneBuffer);
  } catch (Throwable t) {
    if (isThreadStopSignal(t)) throw (Error) t;
    System.err.println("[GUARD] post-FX failed, effects disabled: " + t);
    logSubsystemCrash("postfx", t);
    try { postFX.disableAll(); } catch (Throwable ignored) {}
    toDisplay = sceneBuffer;
  }
  if (frameBudget != null) frameBudget.end();
  if (frameBudget != null) frameBudget.begin(FrameBudget.P_COMPOSE);

  // Drop-flash: must composite into toDisplay itself (not the window canvas)
  // BEFORE the blit below, so strobeSafety.maybeDampen() - which samples
  // luma straight off toDisplay - can see and cap it like any other bright
  // moment. Compositing after the blit would let it bypass the safety cap.
  // With post-FX off, toDisplay IS sceneBuffer. Painting the flash into it
  // would leave it in the scene's own picture: scenes that fade old frames
  // instead of clearing would carry it into later frames (2.4x as much per
  // second at 144 Hz), and a scene that did not redraw this frame would get
  // it stamped again. So the flash goes onto a display copy instead.
  if (dropChoreographer != null && dropChoreographer.flashStrength > 0.01) {
    if (toDisplay == sceneBuffer) toDisplay = copyForDisplay(sceneBuffer);
    toDisplay.beginDraw();
    try {
      dropChoreographer.drawFlash(toDisplay);
    } catch (Throwable t) {
      if (isThreadStopSignal(t)) throw (Error) t;
      logSubsystemCrash("drop-flash", t);
      dropChoreographer.flashStrength = 0;
    } finally {
      toDisplay.endDraw();   // never leave the display buffer mid-draw
    }
  }

  toDisplay = transitions.compose(toDisplay, didRenderScene);
  image(toDisplay, 0, 0, width, height);

  // Strobe safety cap - measures luma jumps + flash rate on the final
  // composite, blends prior frame back over to flatten unsafe spikes.
  if (strobeSafety != null) {
    strobeSafety.maybeDampen(toDisplay, width, height);
    strobeSafety.snapshot(toDisplay);
  }
  // The crossfade's starting picture if a switch comes next: what the
  // audience actually saw, so a switch while the strobe limiter is holding
  // doesn't start from the undamped frame.
  lastShownBuffer = (strobeSafety != null) ? strobeSafety.shownPicture(toDisplay) : toDisplay;

  // mp4 capture - pipes the post-FX composite to ffmpeg via worker thread.
  // Excludes HUDs and text overlay (they sit on top of the window blit).
  // Guarded independently: a PGraphics/GL failure in either subsystem must
  // disable that subsystem only, never crash the render loop mid-show.
  if (recorder != null) {
    try { recorder.tick(toDisplay); }
    catch (Throwable t) {
      logSubsystemCrash("recorder", t);
      try { recorder.stop(); } catch (Throwable ignored) {}
    }
  }
  if (streamer != null) {
    try { streamer.tick(toDisplay); }
    catch (Throwable t) {
      logSubsystemCrash("streamer", t);
      streamer.lastError = t.getClass().getSimpleName() + ": " + t.getMessage();
      try { streamer.stop(); } catch (Throwable ignored) {}
    }
  }

  // Headache-free wash: dim brightness + soft warm tint to round off harshness.
  // Applied in window space so it covers anything in the scene chain. HUD/overlays
  // draw on top unaffected so controls stay readable.
  if (config.HEADACHE_FREE_MODE) {
    blendMode(BLEND);
    noStroke();
    fill(20, 14, 30, 110);
    rect(0, 0, width, height);
    fill(255, 200, 160, 18);
    rect(0, 0, width, height);
  }
  if (frameBudget != null) frameBudget.end(); // close P_COMPOSE

  // 5. Global overlays (UI drawn at native res, over the buffer)
  blendMode(BLEND);
  if (frameBudget != null) frameBudget.begin(FrameBudget.P_HUD);

  // Live text overlay (DJ name / track title). Drawn before HUD so HUD reads
  // on top, hidden in demo capture and when no text file is present.
  if (textOverlay != null) textOverlay.draw(width, height, monoFont);

  // Demo capture mode hides every HUD/badge so the recorded gif is pure scene.
  boolean hideHuds = (demoInput != null && demoInput.isActive());

  // HUD Badges (Bottom-Right Stack)
  if (!hideHuds) {
    float nextHudY = height - 10 * uiScale();
    nextHudY = drawAudioSourceBadge(nextHudY);
    nextHudY = drawSceneInfoBadge(nextHudY);
    if (autoSwitcher != null) nextHudY = drawAutoSwitcherBadge(nextHudY);
    if (paramAutoPilot != null) nextHudY = drawAutoPilotBadge(nextHudY);
    if (postFX != null && postFX.anyEnabled()) nextHudY = drawPostFXBadge(nextHudY);
    if (strobeSafety != null && strobeSafety.enabled) nextHudY = drawStrobeSafetyBadge(nextHudY);
    if (tempoLock != null && (tempoLock.isLocked() || tempoLock.taps.size() > 0)) nextHudY = drawTempoLockBadge(nextHudY);
    if (setlist != null && setlist.isActive()) nextHudY = drawSetlistBadge(nextHudY);
    if (recorder != null && recorder.running)  nextHudY = drawRecorderBadge(nextHudY);
    if (streamer != null && streamer.running)  nextHudY = drawStreamerBadge(nextHudY);
    if (midiBridge != null && midiBridge.enabled) nextHudY = drawMidiBadge(nextHudY);
    if (sceneGuard != null) {
      ArrayList<String> bl = sceneGuard.blacklistedNames();
      if (!bl.isEmpty()) nextHudY = drawBlacklistBadge(nextHudY, bl);
    }

    drawWebControlBadge(); // Bottom-Left (doesn't stack)
  }

  if (!hideHuds && config.STATE >= 0 && config.STATE < SCENE_COUNT
      && !sceneGuard.isBlacklisted(config.STATE) && !sceneGuard.isRecovering()) {
    if (config.SHOW_CODE) {
      try { drawCodeOverlay(scenes[config.STATE].getCodeLines()); }
      catch (Throwable ignored) {}
    }
    if (Config.CONTROLLER_GUIDE_ENABLED && config.SHOW_CONTROLLER_GUIDE) {
      try {
        ControllerLayout[] layout = scenes[config.STATE].getControllerLayout();
        if (layout != null) drawControllerGuide(layout);
      } catch (Throwable ignored) {}
    }
  }

  addFPSToTitleBar();

  if (config.SHOW_METADATA && !hideHuds) {
    drawMetadataOverlay();
  }

  // Input for both pickers is handled in the logic tick loop above.
  if (audioSwitcher != null && audioSwitcher.isOpen) {
    audioSwitcher.drawOverlay();
  }

  // Scene switcher overlay - drawn last so it always floats on top
  if (sceneSwitcher.isOpen) {
    sceneSwitcher.drawOverlay();
  }

  // Stage hotkey help (?) - sits above HUDs but below kill switch fade.
  if (helpOverlay != null) helpOverlay.draw(width, height, monoFont);

  if (frameBudget != null) frameBudget.end(); // close P_HUD

  // KillSwitch composites a black quad over EVERYTHING - must be the very last draw.
  killSwitch.tick();
  killSwitch.draw();

  if (frameBudget != null) {
    frameBudget.frameEnd();
    frameBudget.draw();
  }
}

// ── Unified terminal-style HUD panel ──────────────────────────────────────────
// All on-screen HUDs route through this so they share the SYSTEM METADATA look:
// black 200-alpha bg, 2px bright-green border, 8px corners, bright-green mono text,
// auto-sized box. Pass anchor = "TL" | "TR" | "BL" | "BR" or specific x/y via
// drawTerminalPanelAt().
//
// Every terminal panel has the same width, whatever scene is on, so the boxes
// read as one product and never jump in size as values change. HUD_TEXT_W is
// the *interior* width (text region inside the padding). Lines wider than it
// are wrapped on spaces, or hard-broken if a single word is too long, so text
// always stays inside its box.
final float HUD_TEXT_W = 460;
final float HUD_TEXT_SIZE = 15;   // same size as monoFont is created at
// The top-left scene panel keeps at least this many rows (title included),
// so switching scenes doesn't make the box grow and shrink.
final int HUD_SCENE_MIN_ROWS = 6;

// Min and max interior width: both the same, so every panel is one width.
float[] hudWidthBounds() { return new float[] { HUD_TEXT_W * uiScale(), HUD_TEXT_W * uiScale() }; }

// The one HUD font, on the main canvas or a scene's buffer. Wrapping must
// measure with the same font and size it is drawn with, or lines overflow.
void useHudFont(PGraphics target) {
  target.textFont(monoFont);
  target.textSize(HUD_TEXT_SIZE * uiScale());
  target.textAlign(LEFT, BASELINE);
}

String[] wrapHUDLines(String[] lines, float maxTextW) {
  return wrapHUDLines(g, lines, maxTextW);
}

// Wraps using the font currently set on `target`.
String[] wrapHUDLines(PGraphics target, String[] lines, float maxTextW) {
  ArrayList<String> out = new ArrayList<String>();
  for (String raw : lines) {
    if (raw == null) { out.add(""); continue; }
    if (target.textWidth(raw) <= maxTextW) { out.add(raw); continue; }
    // Split on spaces, greedily pack onto current line.
    String[] words = raw.split(" ");
    String cur = "";
    for (String w : words) {
      String candidate = cur.length() == 0 ? w : (cur + " " + w);
      if (target.textWidth(candidate) <= maxTextW) {
        cur = candidate;
      } else if (cur.length() == 0) {
        // Single token wider than maxTextW - hard-break by characters.
        String chunk = "";
        for (int i = 0; i < w.length(); i++) {
          String next = chunk + w.charAt(i);
          if (target.textWidth(next) > maxTextW && chunk.length() > 0) {
            out.add(chunk);
            chunk = "" + w.charAt(i);
          } else chunk = next;
        }
        cur = chunk;
      } else {
        out.add(cur);
        cur = w;
      }
    }
    if (cur.length() > 0) out.add(cur);
  }
  return out.toArray(new String[0]);
}

void drawTerminalPanel(String[] rawLines, String anchor) {
  blendMode(BLEND);
  pushStyle();
  useHudFont(g);

  float lineH = 18 * uiScale();
  float pad   = 14 * uiScale();
  float[] b   = hudWidthBounds();
  float minTextW = b[0], maxTextW = b[1];

  String[] lines = wrapHUDLines(rawLines, maxTextW);
  float maxW = 0;
  for (String l : lines) { float w = textWidth(l); if (w > maxW) maxW = w; }
  float textW = constrain(maxW, minTextW, maxTextW);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + lines.length * lineH;
  float margin = 12 * uiScale();
  float boxX, boxY;
  if (anchor.equals("TR"))      { boxX = width - boxW - margin; boxY = margin; }
  else if (anchor.equals("BL")) { boxX = margin;                 boxY = height - boxH - margin; }
  else if (anchor.equals("BR")) { boxX = width - boxW - margin; boxY = height - boxH - margin; }
  else                          { boxX = margin;                 boxY = margin; }
  drawTerminalPanelAt(lines, boxX, boxY, boxW, boxH, pad, lineH);
  popStyle();
}

void drawTerminalPanelAt(String[] lines, float boxX, float boxY,
                         float boxW, float boxH, float pad, float lineH) {
  fill(0, 200);
  stroke(0, 255, 0);
  strokeWeight(2);
  hudRoundRect(boxX, boxY, boxW, boxH, 8);

  fill(0, 255, 0);
  noStroke();
  float ty = boxY + pad + lineH * 0.8;
  for (int i = 0; i < lines.length; i++) {
    text(lines[i], boxX + pad, ty);
    ty += lineH;
  }
}

void drawMetadataOverlay() {
  String[] lines = {
    "=== SYSTEM METADATA ===",
    "FPS (Render)    : " + int(frameRate),
    "Scene Index     : " + config.STATE,
    "Scene Name      : " + scenes[config.STATE].getClass().getSimpleName(),
    "Logical Frames  : " + config.logicalFrameCount,
    "",
    "=== AUDIO METADATA ===",
    "Song Name       : " + (config.SONG_NAME.length() > 30 ? config.SONG_NAME.substring(0, 30) + "\u2026" : config.SONG_NAME),
    "Playing         : " + config.SONG_PLAYING,
    "Controller Match: " + config.USING_CONTROLLER
  };

  drawTerminalPanel(lines, "TR");
}

// ── Standard top-left matrix-green HUD used by all scenes ──────────────────
// title : scene name (first row, bright green)
// lines : info/control rows (dim green)
void sceneHUD(PGraphics pg, String title, String[] lines) {
  if (isProjecting) return;
  if (speedTest.hidesHud()) return;   // capture-scene.sh: scene picture only
  if (demoInput != null && demoInput.isActive()) return;
  // Unified terminal style - matches SYSTEM METADATA / WEB CONTROL / AUDIO HUDs.
  // Title is "=== TITLE ===" centered as the first row of the lines block.
  String[] composed = new String[lines.length + 1];
  composed[0] = "=== " + title.toUpperCase() + " ===";
  for (int i = 0; i < lines.length; i++) composed[i + 1] = lines[i];

  pg.pushStyle();
  useHudFont(pg);

  float lineH = 18 * uiScale();
  float pad   = 14 * uiScale();
  float textW = HUD_TEXT_W * uiScale();
  // Measure on pg, the buffer we draw into: the main canvas may have any
  // other font set at this point, which made long lines overflow the box.
  String[] wrapped = wrapHUDLines(pg, composed, textW);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + max(wrapped.length, HUD_SCENE_MIN_ROWS) * lineH;
  float boxX = 12 * uiScale();
  float boxY = 12 * uiScale();

  pg.rectMode(CORNER);
  pg.fill(0, 200);
  pg.stroke(0, 255, 0);
  pg.strokeWeight(2);
  hudRoundRect(pg, boxX, boxY, boxW, boxH, 8);

  pg.fill(0, 255, 0);
  pg.noStroke();
  float ty = boxY + pad + lineH * 0.8;
  for (int i = 0; i < wrapped.length; i++) {
    pg.text(wrapped[i], boxX + pad, ty);
    ty += lineH;
  }
  pg.popStyle();
}

// Generic right-side terminal HUD - used by worm scenes (and any future scene).
void drawSceneControlsHUD(String[] rawLines) {
  blendMode(BLEND);
  pushStyle();
  useHudFont(g);

  float lineH = 18 * uiScale();
  float pad   = 14 * uiScale();
  float[] b = hudWidthBounds();
  String[] lines = wrapHUDLines(rawLines, b[1]);
  float maxW = 0;
  for (String l : lines) { float w = textWidth(l); if (w > maxW) maxW = w; }
  float textW = constrain(maxW, b[0], b[1]);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + lines.length * lineH;
  float boxX = width - boxW - 12 * uiScale();
  float boxY = (height - boxH) / 2.0;
  drawTerminalPanelAt(lines, boxX, boxY, boxW, boxH, pad, lineH);
  popStyle();
}

// Draws a terminal-style code overlay showing the formulas a scene uses.
// Each scene passes in plain-English lines explaining its maths.
// Controls HUD for scene 1 - shown on the right side when ` is pressed.
// Toggle with the backtick key (`).
void drawCodeOverlay(String[] lines) {
  // Unified terminal style - left-anchored, vertically centered.
  blendMode(BLEND);
  pushStyle();
  useHudFont(g);
  float lineH = 18 * uiScale();
  float pad   = 14 * uiScale();
  float[] b = hudWidthBounds();
  String[] wrapped = wrapHUDLines(lines, b[1]);
  float maxW = 0;
  for (String l : wrapped) { float w = textWidth(l); if (w > maxW) maxW = w; }
  float textW = constrain(maxW, b[0], b[1]);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + wrapped.length * lineH;
  float boxX = 12 * uiScale();
  float boxY = (height - boxH) / 2.0;
  drawTerminalPanelAt(wrapped, boxX, boxY, boxW, boxH, pad, lineH);
  popStyle();
}

// Bottom-left HUD: shows LAN URLs and the venue PIN so the operator can read
// them out / let people scan instead of ssh'ing to check the terminal.
void drawWebControlBadge() {
  if (featureFlagServer == null) return;
  boolean haveUrls = featureFlagServer.lanUrls != null && featureFlagServer.lanUrls.size() > 0;
  boolean haveErr  = featureFlagServer.startError != null && featureFlagServer.startError.length() > 0;
  if (!haveUrls && !haveErr) return;
  // Unified terminal style - bottom-left anchored.
  pushStyle();
  useHudFont(g);
  int urlCount = haveUrls ? featureFlagServer.lanUrls.size() : 0;
  String pinLine = pinManager == null ? "" : ("PIN  " + pinManager.masterPin);
  String errLine = haveErr ? ("SERVER FAIL: " + featureFlagServer.startError) : "";

  ArrayList<String> lineList = new ArrayList<String>();
  lineList.add("=== WEB CONTROL ===");
  for (int i = 0; i < urlCount; i++) lineList.add(featureFlagServer.lanUrls.get(i));
  if (pinLine.length() > 0) lineList.add(pinLine);
  if (haveErr) lineList.add(errLine);
  float lineH = 18 * uiScale();
  float pad   = 14 * uiScale();
  float[] b = hudWidthBounds();
  String[] lines = wrapHUDLines(lineList.toArray(new String[0]), b[1]);
  float maxW  = 0;
  for (String l : lines) { float w = textWidth(l); if (w > maxW) maxW = w; }
  // Reserve room for the LOCKDOWN pill next to the title if active.
  boolean lockdown = (clientRegistry != null && clientRegistry.lockdownMode);
  float pillW = lockdown ? textWidth("LOCKDOWN") + 10 + 8 : 0;
  float contentW = max(maxW, textWidth(lines[0]) + pillW);
  float textW = constrain(contentW, b[0], b[1]);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + lines.length * lineH;
  float margin = 12 * uiScale();
  float boxX = margin;
  float boxY = height - boxH - margin;

  // Body - bright-green border + bright-green text on black, like SYSTEM METADATA.
  fill(0, 200);
  stroke(0, 255, 0);
  strokeWeight(2);
  rectMode(CORNER);
  hudRoundRect(boxX, boxY, boxW, boxH, 8);

  noStroke();
  float ty = boxY + pad + lineH * 0.8;
  for (int i = 0; i < lines.length; i++) {
    if (i > 0 && errLine.length() > 0 && lines[i].equals(errLine)) fill(255, 80, 80);
    else fill(0, 255, 0);
    text(lines[i], boxX + pad, ty);
    ty += lineH;
  }

  // LOCKDOWN pill on the title row.
  if (lockdown) {
    String pill = "LOCKDOWN";
    float pillX = boxX + pad + textWidth(lines[0]) + 8;
    float pillY = boxY + pad - lineH * 0.2;
    float pillH = lineH * 0.95;
    fill(180, 30, 30);
    noStroke();
    hudRoundRect(pillX, pillY, textWidth(pill) + 10, pillH, 3);
    fill(255);
    text(pill, pillX + 5, pillY + pillH * 0.78);
  }
  popStyle();
}

// Three seconds at the 60 Hz analysis rate. Only levels and event flags
// are retained. The speaker monitor is a reference, never mixed into the trace.
final int TRACE_TICKS = 180;
float[] inputTrace = new float[TRACE_TICKS];
int[] eventTrace = new int[TRACE_TICKS];
int traceWrite;
Audio traceSource;
void recordLiveTrace() {
  if (audio == null || !audio.isDeviceInput()) return;
  if (audio != traceSource) {
    traceSource = audio;
    java.util.Arrays.fill(inputTrace, 0);
    java.util.Arrays.fill(eventTrace, 0);
  }
  inputTrace[traceWrite] = constrain(1 + 20*log(max(audio.rawRms, 0.0001f))/log(10)/80, 0, 1);
  eventTrace[traceWrite] = audio.liveQuiet() || audio.idlePulseActive ? 0 :
    ((analyzer.kick.hit ? 1 : 0) | (analyzer.isBeat ? 2 : 0));
  traceWrite = (traceWrite+1)%TRACE_TICKS;
}

String inputDb(float amplitude) {
  return amplitude < 0.00001f ? "quiet" : round(20*log(amplitude)/log(10)) + " dB";
}

void drawLiveTrace(float x, float y, float w, float h) {
  noStroke();
  fill(10, 26, 28);
  rect(x,y,w,h);
  float dx = w/TRACE_TICKS;
  for (int i=0; i<TRACE_TICKS; i++) {
    int index = (traceWrite+i)%TRACE_TICKS;
    float xx = x+i*dx;
    float level = inputTrace[index]*(h-12);
    fill(47, 201, 147);
    if (level > 0) rect(xx, y+h-6-level, max(1,dx), level);
    if ((eventTrace[index]&1)!=0) { fill(255,192,64); rect(xx,y,3,6); }
    if ((eventTrace[index]&2)!=0) { fill(80,195,255); rect(xx,y+h-6,3,6); }
  }
}

// Bottom-right HUD: current audio mode + source. RMS bar shows live signal so
// silence (black-screen scenes) can't be confused with a broken mic.
float drawAudioSourceBadge(float startY) {
  if (audio == null) return startY;
  pushStyle();
  useHudFont(g);

  String mode = audio.isDeviceInput() ? "DEVICE" : "FILE";
  String src;
  if (audio.isDeviceInput()) {
    src = config.audioDeviceSelector != null ? config.audioDeviceSelector.getSelectedDeviceName() : "default";
    // Routed to a Pulse source (PulseRouting.pde): say what it actually hears.
    if (chosenCaptureSource != null) {
      if (playerCapture != null && playerCapture.isFollowing()) src = playerCapture.followedPlayerName() + " only (not other apps)";
      else src = chosenCaptureSource.endsWith(".monitor") ? "what this computer plays (" + chosenCaptureSource + ")" : chosenCaptureSource;
    }
  } else {
    src = config.SONG_NAME != null ? config.SONG_NAME : "-";
  }
  String l1 = "AUDIO  " + mode;
  if (audio.isDeviceInput()) {
    l1 += "  ×" + nf(audio.deviceInputGain, 0, 1) + (audio.manualGainLock ? " (manual)" : " (auto)");
  }
  String l2 = src;
  String l3 = audio.isDeviceInput() ? "'  source    +/-  gain" : "'  open source picker";
  if (audio.isDeviceInput()) l3 = (audio.liveQuiet() ? "QUIET" : "INPUT " + inputDb(audio.rawRms)) + "   M details   ' source";
  if (audio.idlePulseActive) l3 = "NO SIGNAL - idle pulse running  ( '  pick source )";

  // Volume icon row - toggle with 'V'. Folded into this badge rather than
  // living as its own box (file-mode only; device-mode has no player gain).
  boolean showVol  = config.SHOW_VOLUME_HUD && !audio.isDeviceInput();
  float   iconH    = 20 * uiScale();
  float   volRowH  = showVol ? (iconH + 14 * uiScale()) : 0;

  float pad   = 14 * uiScale();
  float lineH = 18 * uiScale();
  float[] b = hudWidthBounds();
  String title = audio.isDeviceInput() ? "=== AUDIO DEVICE ===" : "=== AUDIO FILE ===";
  boolean trace = audio.isDeviceInput() && config.SHOW_METADATA;
  float traceH = trace ? 52*uiScale() : 0;
  String[] raw = { title, l1, l2, l3 };
  if (trace) {
    String state = audio.idlePulseActive ? "Synthetic fallback" : audio.liveQuiet() ? "Quiet - beat gated" :
      analyzer.hasTempo ? (analyzer.tempoLocked ? "Locked " : "Estimate ") + nf(analyzer.bpm,0,1) + " BPM" : "Finding tempo";
    String levels = "Raw RMS " + inputDb(audio.rawRms) + "   Peak " + inputDb(audio.rawPeak);
    String monitor = audio.selectedPlayer ? "Full mix " + inputDb(audio.mixRms) + " (reference only)" : "Device signal before gain";
    String stream = audio.selectedPlayer && playerCapture != null ? playerCapture.captureStatus() :
      (audio.audioInput == null ? "Device unavailable" : "Device open");
    raw = new String[]{title,l1,l2,l3,stream,levels,monitor,state,"3s   Kick above   Beat below"};
  }
  String[] lines = wrapHUDLines(raw, b[1]);
  float maxW = 0;
  for (String l : lines) { float w = textWidth(l); if (w > maxW) maxW = w; }
  // Same width as the scene badge stacked above, so both edges line up.
  float textW = constrain(max(maxW, sceneInfoBadgeWidest(b[1])), b[0], b[1]);
  float boxW = textW + pad * 2;
  float boxH = pad * 2 + lines.length * lineH + 12 + volRowH + traceH; // +12 for RMS bar
  float boxX = width - boxW - 12 * uiScale();
  float boxY = startY - boxH;
  lastAudioBadgeTextW = textW;

  // Unified terminal style - bright green border + text, black bg.
  fill(0, 200);
  stroke(0, 255, 0);
  strokeWeight(2);
  rectMode(CORNER);
  hudRoundRect(boxX, boxY, boxW, boxH, 8);

  fill(0, 255, 0);
  noStroke();
  textAlign(LEFT, BASELINE);
  float ty = boxY + pad + lineH * 0.8;
  for (int i = 0; i < lines.length; i++) {
    text(lines[i], boxX + pad, ty);
    ty += lineH;
  }

  if (showVol) {
    float rowTop = ty - lineH * 0.8 + 5 * uiScale();
    drawSpeakerVolumeIcon(boxX + pad, rowTop + iconH, iconH, audio.volume);
  }

  if (trace) drawLiveTrace(boxX+pad, boxY+pad+lines.length*lineH, textW, traceH);
  // File meter uses FFT energy. Live meter uses the selected pre-gain samples.
  float rms = 0;
  if (audio.fft != null) {
    int n = audio.fft.avgSize();
    for (int i = 0; i < n; i++) rms += audio.fft.getAvg(i);
    rms = n > 0 ? rms / n : 0;
  }
  float barW = boxW - pad * 2;
  float barH = 4 * uiScale();
  float barX = boxX + pad;
  float barY = boxY + boxH - barH - pad * 0.4;
  fill(40);
  hudRoundRect(barX, barY, barW, barH, 2);
  float fill01 = audio.isDeviceInput() ? constrain(audio.rawRms*4,0,1) : constrain(rms / 5.0, 0, 1);
  fill(fill01 > 0.02 ? color(0, 255, 0) : color(120, 90, 90));
  hudRoundBar(barX, barY, barW * fill01, barH, 2);

  popStyle();
  return boxY - 10 * uiScale(); // Return Y position for next badge above
}

// Speaker glyph + a right-triangle "ramp" that fills in as volume rises - 
// a similar triangle scaled by volFrac, so it visibly grows rather than
// just a bar/percentage. (x, yBottom) is the icon's bottom-left corner;
// `h` is its full height. volume is linear 0..2.0 (1.0 = 100%), display
// caps visual growth at 100% since the ramp reads as "full" there.
void drawSpeakerVolumeIcon(float x, float yBottom, float h, float volume) {
  pushStyle();
  noStroke();
  float bodyW = h * 0.30, bodyH = h * 0.62;
  float midY  = yBottom - h * 0.5;

  // Speaker body + cone (dim green when muted, bright otherwise).
  boolean muted = volume < 0.02;
  fill(muted ? color(90, 90, 90) : color(0, 220, 0));
  rectMode(CORNER);
  rect(x, midY - bodyH / 2, bodyW, bodyH, 1);
  triangle(x + bodyW, midY - bodyH / 2, x + bodyW, midY + bodyH / 2, x + bodyW * 2.3, midY);

  // Ramp: dim outline at full height, bright fill scaled by volume fraction
  // (uniform scale keeps it a similar triangle - grows in both W and H).
  // Gap after the cone tip keeps the two glyphs visually distinct.
  float rampX0 = x + bodyW * 2.3 + h * 0.22;
  float rampW  = h * 2.3;
  float frac   = constrain(volume, 0, 1); // ramp reads "full" at 100%

  noFill();
  stroke(0, 110, 0);
  strokeWeight(1);
  triangle(rampX0, yBottom, rampX0 + rampW, yBottom, rampX0 + rampW, yBottom - h);

  if (!muted) {
    noStroke();
    fill(0, 255, 0);
    triangle(rampX0, yBottom, rampX0 + rampW * frac, yBottom, rampX0 + rampW * frac, yBottom - h * frac);
  }

  // Boost past 100% shown as a small overshoot mark above the ramp.
  if (volume > 1.0) {
    float boostFrac = constrain(volume - 1.0, 0, 1);
    stroke(0, 255, 0);
    strokeWeight(2);
    line(rampX0 + rampW, yBottom - h, rampX0 + rampW, yBottom - h - h * 0.4 * boostFrac);
  }

  popStyle();
}

float lastAudioBadgeTextW = 0;   // set each frame by drawAudioSourceBadge()

// What the scene itself is showing now (MilkDrop: the preset), straight
// above the AUDIO badge and in the same terminal style, so a preset reads
// like the song does. Scenes opt in with IScene.hudBadgeLines().
// The scene's badge lines, or null when it shows none (or must not now).
String[] sceneInfoBadgeLines() {
  if (config.STATE < 0 || config.STATE >= SCENE_COUNT) return null;
  if (sceneGuard != null && (sceneGuard.isBlacklisted(config.STATE) || sceneGuard.isRecovering())) return null;
  String[] raw;
  try { raw = scenes[config.STATE].hudBadgeLines(); }
  catch (Throwable ignored) { return null; }   // a scene bug must never take the HUD down
  return raw == null || raw.length == 0 ? null : raw;
}

// Widest wrapped line of the scene badge in the current font, 0 if none.
// The AUDIO badge below uses it so the two boxes share one width.
float sceneInfoBadgeWidest(float maxTextW) {
  String[] raw = sceneInfoBadgeLines();
  if (raw == null) return 0;
  float widest = 0;
  for (String l : wrapHUDLines(raw, maxTextW)) widest = max(widest, textWidth(l));
  return widest;
}

float drawSceneInfoBadge(float startY) {
  String[] raw = sceneInfoBadgeLines();
  if (raw == null) return startY;
  pushStyle();
  useHudFont(g);
  float pad   = 14 * uiScale();
  float lineH = 18 * uiScale();
  float[] widthBounds = hudWidthBounds();
  String[] lines = wrapHUDLines(raw, widthBounds[1]);
  float widest = 0;
  for (String l : lines) widest = max(widest, textWidth(l));
  widest = max(widest, lastAudioBadgeTextW);   // line up with the AUDIO badge below
  float boxW = constrain(widest, widthBounds[0], widthBounds[1]) + pad * 2;
  float boxH = pad * 2 + lines.length * lineH;
  float boxX = width - boxW - 12 * uiScale();
  float boxY = startY - boxH;
  rectMode(CORNER);
  textAlign(LEFT, BASELINE);
  drawTerminalPanelAt(lines, boxX, boxY, boxW, boxH, pad, lineH);
  popStyle();
  return boxY - 10 * uiScale();   // same gap the AUDIO badge leaves
}

float drawAutoSwitcherBadge(float startY) {
  String line = autoSwitcher.hudLine();
  if (line == null) return startY;
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);
  // Fixed width sized for longest possible line ("AUTO FAVS WEIGHTED cd 999s  ").
  float tw    = textWidth("AUTO FAVS WEIGHTED cd 999s  ");
  float boxH  = ts + 10;
  float boxW  = tw + 16;
  float pad   = 10 * uiScale();
  float boxX  = width - pad - boxW;
  float boxY  = startY - boxH;
  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);
  fill(0, 255, 120);
  text(line, boxX + 8, boxY + 5);
  popStyle();
  return boxY - 6 * uiScale();
}

// Knob autopilot badge - visible only while drift is actually moving knobs,
// so the operator can tell at a glance why params are changing on their own.
float drawAutoPilotBadge(float startY) {
  String line = paramAutoPilot.hudLine();
  if (line == null) return startY;
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);
  float tw    = textWidth("PILOT drifting 100%  ");
  float boxH  = ts + 10;
  float boxW  = tw + 16;
  float pad   = 10 * uiScale();
  float boxX  = width - pad - boxW;
  float boxY  = startY - boxH;
  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);
  fill(120, 200, 255);
  text(line, boxX + 8, boxY + 5);
  popStyle();
  return boxY - 6 * uiScale();
}

// ── PostFX HUD badge ─────────────────────────────────────────────────────────
// Bottom-right, stacked ABOVE the AutoSwitcher badge.
// Shows active FX names; hidden when no effects are enabled.
// Keyboard: g=cycle next, G=clear all. Controller: LB+RB+Y=cycle, LB+RB+X=clear.
float drawBlacklistBadge(float startY, ArrayList<String> names) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[GUARD] " + names.size() + " scene(s) disabled this session";
  String joined = "";
  for (int i = 0; i < names.size(); i++) {
    if (i > 0) joined += ", ";
    joined += names.get(i);
  }
  String line2 = joined;

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(255, 120, 100);
  text(line1, boxX + pad, boxY + pad);
  fill(255, 200, 200);
  text(line2, boxX + pad, boxY + pad + lineH);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawMidiBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[MIDI] F4=toggle";
  String line2 = midiBridge.openDevices.size() + " device(s) - pad note 36+ -> scene order";

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(160, 220, 255);
  text(line1, boxX + pad, boxY + pad);
  fill(200, 240, 255);
  text(line2, boxX + pad, boxY + pad + lineH);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawStreamerBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts  = 13 * uiScale();
  float tsBig = 18 * uiScale();
  textAlign(LEFT, TOP);

  String streamUrl = "http://?:8080/stream.html";
  if (featureFlagServer != null && featureFlagServer.lanUrls != null && featureFlagServer.lanUrls.size() > 0) {
    String base = featureFlagServer.lanUrls.get(0);
    if (base.endsWith("/")) streamUrl = base + "stream.html";
    else                    streamUrl = base + "/stream.html";
  }

  String line1 = "[STREAM]  F6=stop  +Shift=" + (streamer.profile == Streamer.PROFILE_VENUE ? "normal" : "venue");
  String line2 = streamer.statusLabel();
  String line3 = "TV / phone:";
  String line4 = streamUrl;

  float pad      = 10 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float bigH     = tsBig + 4;
  textSize(ts);
  float w1 = textWidth(line1), w2 = textWidth(line2), w3 = textWidth(line3);
  textSize(tsBig);
  float w4 = textWidth(line4);
  float boxW = max(max(w1, w2), max(w3, w4)) + pad * 2;
  float boxH = lineH * 3 + bigH + pad + 8;
  float boxX = width  - outerPad - boxW;
  float boxY = startY - boxH;

  noStroke();
  fill(0, 200);
  hudRoundRect(boxX, boxY, boxW, boxH, 6);
  stroke(80, 220, 120);
  strokeWeight(1.5);
  noFill();
  hudRoundRect(boxX, boxY, boxW, boxH, 6);

  // Pulsing green dot to signal "live"
  noStroke();
  float pulse = 0.6 + 0.4 * sin(millis() * 0.005);
  fill(50, 255 * pulse, 120);
  ellipse(boxX + pad + 5, boxY + pad + ts * 0.5, 8, 8);

  textSize(ts);
  fill(180, 255, 200);
  text(line1, boxX + pad + 16, boxY + pad);
  fill(220, 255, 230);
  text(line2, boxX + pad, boxY + pad + lineH);
  fill(140, 220, 160);
  text(line3, boxX + pad, boxY + pad + lineH * 2 + 4);
  textSize(tsBig);
  fill(120, 255, 180);
  text(line4, boxX + pad, boxY + pad + lineH * 3 + 4);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawRecorderBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[REC]  F5=stop";
  String line2 = recorder.statusLabel();

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  // Pulsing red dot
  float pulse = 0.6 + 0.4 * sin(millis() * 0.005);
  fill(255 * pulse, 50, 50);
  ellipse(boxX + pad + 5, boxY + pad + ts * 0.5, 8, 8);

  fill(255, 200, 200);
  text(line1, boxX + pad + 16, boxY + pad);
  fill(255, 240, 240);
  text(line2, boxX + pad, boxY + pad + lineH);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawSetlistBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[SETLIST " + (setlist.cursor + 1) + "/" + setlist.size()
               + (setlist.autoAdvance ? " AUTO" : "") + "]  ]=next [=back }=auto {=reload";
  String line2 = "now: "  + setlist.nowLabel();
  String line3 = "next: " + setlist.nextLabel();

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(max(textWidth(line1), textWidth(line2)), textWidth(line3)) + pad * 2;
  float boxH     = lineH * 3 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(255, 200, 120);
  text(line1, boxX + pad, boxY + pad);
  fill(220, 240, 200);
  text(line2, boxX + pad, boxY + pad + lineH);
  fill(160, 200, 160);
  text(line3, boxX + pad, boxY + pad + lineH * 2);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawTempoLockBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[TEMPO]  \\=tap  |=clear";
  String line2 = tempoLock.statusLabel();

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(140, 220, 255);
  text(line1, boxX + pad, boxY + pad);
  if (tempoLock.isLocked()) fill(120, 255, 160); else fill(255, 220, 120);
  text(line2, boxX + pad, boxY + pad + lineH);

  // Metronome pulse - visible verification that locked BPM matches the track.
  if (tempoLock.isLocked() && tempoLock.beatPeriodMs > 0) {
    long elapsed = System.currentTimeMillis() - tempoLock.lockEpochMs;
    float phase  = (elapsed % tempoLock.beatPeriodMs) / (float) tempoLock.beatPeriodMs;
    float pulse  = 1.0 - constrain(phase * 4, 0, 1);
    float r      = 6 * uiScale() * (1 + pulse);
    fill(120, 255, 160, 200);
    noStroke();
    ellipse(boxX + boxW - pad - 8 * uiScale(), boxY + pad + ts * 0.5, r, r);
  }

  popStyle();
  return boxY - 6 * uiScale();
}

float drawStrobeSafetyBadge(float startY) {
  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[STROBE-SAFE]  F12=toggle";
  String line2 = strobeSafety.lastDampAlpha > 0.02
                 ? "dampening: " + nf(strobeSafety.lastDampAlpha, 1, 2)
                 : "ok";

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(255, 180, 80);
  text(line1, boxX + pad, boxY + pad);
  if (strobeSafety.lastDampAlpha > 0.02) fill(255, 100, 100); else fill(120, 220, 140);
  text(line2, boxX + pad, boxY + pad + lineH);

  popStyle();
  return boxY - 6 * uiScale();
}

float drawPostFXBadge(float startY) {
  String badge = postFX.getActiveBadge();
  if (badge.length() == 0) return startY;

  pushStyle();
  textFont(monoFont);
  float ts = 12 * uiScale();
  textSize(ts);
  textAlign(LEFT, TOP);

  String line1 = "[FX]  g=next  G=clear  |  LB+RB+Y=next  LB+RB+X=clear";
  String line2 = badge;

  float pad      = 8 * uiScale();
  float outerPad = 10 * uiScale();
  float lineH    = ts + 4;
  float boxW     = max(textWidth(line1), textWidth(line2)) + pad * 2;
  float boxH     = lineH * 2 + pad;

  float boxX  = width  - outerPad - boxW;
  float boxY  = startY - boxH;

  noStroke();
  fill(0, 180);
  hudRoundRect(boxX, boxY, boxW, boxH, 4);

  fill(180, 130, 255);   // purple label row
  text(line1, boxX + pad, boxY + pad);
  fill(230, 200, 255);   // lighter purple - active effects
  text(line2, boxX + pad, boxY + pad + lineH);

  popStyle();
  return boxY - 6 * uiScale();
}

// Window title, refreshed every TITLE_REFRESH_MS (cheap: one string per
// refresh; timed in milliseconds so 144 fps doesn't refresh it more often),
// in human-readable form:
//   Music Visualizer CK | fps: 130 | scene: Canada Reef | song: <title> - artist: <artist>
// The artist part only appears when a music player reports one (live mode,
// NowPlaying.pde). A plain file shows its name, as it always has.
final int TITLE_REFRESH_MS = 1667;   // what 100 frames at 60 fps used to be
int lastTitleRefreshMs = 0;

void addFPSToTitleBar() {
  int now = millis();
  if (now - lastTitleRefreshMs < TITLE_REFRESH_MS) return;
  lastTitleRefreshMs = now;
  // Startup screen: no scene or song yet, so keep the build title.
  if (warmUpBehindStartupScreen()) { surface.setTitle(startupWindowTitle()); return; }
  surface.setTitle("Music Visualizer CK | fps: " + int(frameRate)
    + " | scene: " + currentSceneDisplayName() + " | " + titleBarSongPart()
    + (devBuildLabel() != null ? " | dev: " + devBuildLabel() : ""));
}

// Shown while the app starts and scenes load, before the live title
// (fps, scene, song) takes over: just what build this is.
String startupWindowTitle() {
  String title = "Music Visualizer CK";
  String build = FrameMetrics.RELEASE_BUILD_ID;   // the tag in a release, "development" from source
  if (!build.equals("development")) title += " | " + build;
  if (devBuildLabel() != null) title += " | dev: " + devBuildLabel();
  return title + " | loading...";
}

// "Canada Reef" for CanadaReefScene: the same friendly names the scene picker shows.
String currentSceneDisplayName() {
  if (sceneSwitcher != null && config.STATE >= 0 && config.STATE < sceneSwitcher.SCENE_NAMES.length
      && sceneSwitcher.SCENE_NAMES[config.STATE] != null) {
    return sceneSwitcher.SCENE_NAMES[config.STATE];
  }
  return "Scene " + config.STATE;
}

String titleBarSongPart() {
  boolean live = audio != null && audio.isDeviceInput();
  if (live && nowPlaying != null && nowPlaying.shownTitle() != null) {
    String artist = nowPlaying.shownArtist();
    String songPart = "song: " + nowPlaying.shownTitle();
    if (artist != null && artist.length() > 0) songPart += " - artist: " + artist;
    return songPart;
  }
  return "song: " + (config.SONG_NAME != null ? config.SONG_NAME : "-");
}

float pulseValBetweenRange(float currentVal, float minVal, float maxVal) {
  currentVal += config.PULSE_VALUE;
  if (currentVal > maxVal) {
    config.PULSE_VALUE = -40;
  } else if (currentVal <= minVal) {
    config.PULSE_VALUE = 40;
  }
  return currentVal;
}

void drawSongNameOnScreen(PGraphics pg, String song_name, float nameLocationX, float nameLocationY) {
  if (isProjecting) return;
  if (speedTest.hidesHud()) return;   // capture-scene.sh: scene picture only
  if (demoInput != null && demoInput.isActive()) return;
  pg.pushStyle();
  pg.textSize(24 * uiScale());
  pg.textAlign(CENTER);
  pg.fill(0);
  
  pg.text(song_name, nameLocationX + 2, nameLocationY + 2);
  
  pg.fill(255);
  pg.text(song_name, nameLocationX, nameLocationY);

  // Small line below the song name: the file path in FILE mode (as always);
  // in live mode with a player reporting, which player it is.
  String subLine = config.SONG_TO_VISUALIZE;
  if (audio != null && audio.isDeviceInput() && nowPlaying != null && nowPlaying.sourceLine() != null) {
    subLine = nowPlaying.sourceLine();
  }
  pg.textSize(11 * uiScale());
  pg.fill(0);
  pg.text(subLine, nameLocationX + 1, nameLocationY + 18 * uiScale() + 1);
  pg.fill(180, 180, 180, 180);
  pg.text(subLine, nameLocationX, nameLocationY + 18 * uiScale());
}

void mouseClicked() {
  config.ANIMATED = !config.ANIMATED;
}

void changeBlendMode() {
  if (config.CURRENT_BLEND_MODE_INDEX == modes.length - 1) {
    config.CURRENT_BLEND_MODE_INDEX = 0;
  } else {
    config.CURRENT_BLEND_MODE_INDEX += 1;
  }
  blendMode(config.CURRENT_BLEND_MODE_INDEX);
}

void changeFinRotation() {
  config.finRotationClockWise = !config.finRotationClockWise;
  config.canChangeFinDirection = false;
}


