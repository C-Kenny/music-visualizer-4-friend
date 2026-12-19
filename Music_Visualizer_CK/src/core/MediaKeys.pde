// MediaKeys - keyboard media keys and Bluetooth remotes control song playback.
//
// Play/Pause, Next and Previous on a keyboard, a headset or a Bluetooth
// remote never reach this window: the desktop grabs them and hands them to
// whichever app has registered as a media player. So the visualizer
// registers as one, through the operating system's own interface:
//
//   Linux    MPRIS over D-Bus (MediaKeysLinux.pde). Bluetooth remotes arrive
//            the same way: bluez's mpris-proxy turns their buttons into MPRIS.
//   Windows  not wired yet. A backend for System Media Transport Controls
//            plugs in behind MediaKeysBackend without touching this file.
//
// Only in FILE mode. In live mode the music comes from another app (Spotify,
// a browser), so the keys belong to that app: the visualizer steps aside and
// is not listed as a player at all.
//
// Threading: the operating system calls in on its own threads. Those only
// queue the command; poll() runs it on the drawing thread, like a key press.
// Registering and telling the desktop about play state happen on one
// background thread, so a slow or missing D-Bus can never stall a frame.

final String MEDIA_KEYS_BUS_NAME = "org.mpris.MediaPlayer2.musicvisualizer";
// Previous within this far into a song restarts it, like most music players.
final int RESTART_INSTEAD_OF_PREVIOUS_MS = 3000;

final String MEDIA_PLAY_PAUSE = "PlayPause";
final String MEDIA_PLAY       = "Play";
final String MEDIA_PAUSE      = "Pause";
final String MEDIA_STOP       = "Stop";
final String MEDIA_NEXT       = "Next";
final String MEDIA_PREVIOUS   = "Previous";

// One per operating system. Called only on MediaKeys' background thread.
interface MediaKeysBackend {
  // Connect. Throw (or return false) when this system has no such interface.
  boolean connect(MediaKeys keys) throws Exception;
  // Listed as a player or not, and what to show (title may be null).
  void publish(boolean listed, boolean playing, String title) throws Exception;
  void disconnect();
}

MediaKeys mediaKeys = new MediaKeys();

class MediaKeys {
  java.util.concurrent.ConcurrentLinkedQueue<String> pending = new java.util.concurrent.ConcurrentLinkedQueue<String>();
  java.util.concurrent.ExecutorService worker;
  MediaKeysBackend backend;
  volatile boolean connected = false;

  // What was last sent to the desktop, so only changes are sent.
  boolean sentListed = false, sentPlaying = false;
  String sentTitle = null;
  boolean sentOnce = false;

  void start() {
    if (SMOKE_TEST_MODE || System.getenv("MV_NO_MEDIA_KEYS") != null) return;
    String os = System.getProperty("os.name", "").toLowerCase();
    if (os.contains("linux")) backend = new MprisMediaKeys();
    if (backend == null) {
      println("[MediaKeys] not available on " + os + " yet");
      return;
    }
    worker = java.util.concurrent.Executors.newSingleThreadExecutor(new java.util.concurrent.ThreadFactory() {
      public Thread newThread(Runnable r) {
        Thread t = new Thread(r, "MediaKeys");
        t.setDaemon(true);
        return t;
      }
    });
    final MediaKeys self = this;
    worker.submit(new Runnable() {
      public void run() {
        try {
          connected = backend.connect(self);
          println(connected ? "[MediaKeys] media keys and Bluetooth remotes on" : "[MediaKeys] off: no session bus");
        } catch (Throwable t) {
          println("[MediaKeys] off: " + t);
        }
      }
    });
  }

  // Any thread: the operating system asked for a command.
  void receive(String command) {
    pending.add(command);
  }

  // Drawing thread, once per frame: run queued commands, then report changes.
  void poll() {
    if (worker == null) return;
    String command;
    while ((command = pending.poll()) != null) run(command);
    if (!connected) return;

    final boolean listed = audio != null && !audio.isUsingDeviceInput;
    final boolean playing = listed && config.SONG_PLAYING;
    final String title = listed ? currentSongTitle() : null;
    boolean titleChanged = (title == null) ? sentTitle != null : !title.equals(sentTitle);
    if (sentOnce && listed == sentListed && playing == sentPlaying && !titleChanged) return;
    sentOnce = true;
    sentListed = listed; sentPlaying = playing; sentTitle = title;
    worker.submit(new Runnable() {
      public void run() {
        try { backend.publish(listed, playing, title); }
        catch (Throwable t) { println("[MediaKeys] could not update the desktop: " + t); }
      }
    });
  }

  void run(String command) {
    println("[MediaKeys] " + command);
    // Live mode: the keys belong to the app making the music (see top).
    if (audio == null || audio.isUsingDeviceInput) return;
    if (command.equals(MEDIA_PLAY_PAUSE)) toggleSongPlaying();
    else if (command.equals(MEDIA_PLAY))  { if (!config.SONG_PLAYING) startSong(); }
    else if (command.equals(MEDIA_PAUSE) || command.equals(MEDIA_STOP)) { if (config.SONG_PLAYING) stopSong(); }
    else if (command.equals(MEDIA_NEXT))  nextSong();
    else if (command.equals(MEDIA_PREVIOUS)) previousSongOrRestart();
  }

  void previousSongOrRestart() {
    if (config.songList.size() == 0) return;
    if (audio.getPosition() > RESTART_INSTEAD_OF_PREVIOUS_MS) {
      audio.skip(-audio.getPosition());
      return;
    }
    int count = config.songList.size();
    config.currentSongIndex = (config.currentSongIndex - 1 + count) % count;
    loadSongByPath(config.songList.get(config.currentSongIndex));
  }

  // The file name without folder or extension: what the desktop's media
  // widget shows. Stays on this computer.
  String currentSongTitle() {
    if (config.songList.size() == 0) return null;
    int index = constrain(config.currentSongIndex, 0, config.songList.size() - 1);
    String name = new java.io.File(config.songList.get(index)).getName();
    int dot = name.lastIndexOf('.');
    return dot > 0 ? name.substring(0, dot) : name;
  }

  void stop() {
    if (backend == null || !connected) return;
    connected = false;
    try { backend.disconnect(); } catch (Throwable ignored) {}
  }
}
