// PlayerAudioCapture - in live mode, listen ONLY to the music player.
//
// Live mode normally hears the speakers' monitor: everything the computer
// plays, so Discord voices, game sounds and notification pings all reach the
// beat detection. This follows the player NowPlaying reports as playing
// (Spotify, VLC, a browser, ...) and records just that app's own audio
// stream with PipeWire's `pw-record --target`. Read-only: nothing is moved or
// re-routed and what you hear does not change.
//
// Linux + PipeWire only. With no player found (or no pw-record), live mode
// keeps hearing the full mix as before. MV_FOLLOW_PLAYER=0 turns this off.
//
// Sticky: once a player has been followed, a pause keeps following it
// (silence) instead of falling back to the full mix, so other apps don't
// leak back in whenever the music stops. Another player starting takes over.
//
// Threads: a "PlayerAudioCapture" thread picks the stream every
// CHECK_INTERVAL_MS; a reader thread copies pw-record's raw float samples
// into a ring buffer. The draw thread only copies whole blocks out.
final int PLAYER_CAPTURE_CHECK_INTERVAL_MS = 2000;
final long PLAYER_CAPTURE_DUMP_TIME_LIMIT_MS = 1500;
final int PLAYER_CAPTURE_RING_SECONDS = 2;
// After this long without new samples the player is treated as silent.
final int PLAYER_CAPTURE_SILENCE_MS = 300;
final String PLAYER_CAPTURE_LATENCY = "10ms";
final int PLAYER_CAPTURE_SAMPLE_RATE = 44100;   // = Audio's FALLBACK_SAMPLE_RATE, the live line's rate

class PlayerAudioCapture {
  private volatile boolean wanted = false;
  private final boolean enabled;
  private final int sampleRate;

  // The stream being recorded, and who it belongs to.
  private volatile String followedPlayer = null;   // e.g. "Spotify"
  private volatile String followedSerial = null;
  private long followedPid = -1;
  private Process recorder = null;

  // Ring buffer filled by the reader thread.
  private final float[] ring;
  private volatile long samplesWritten = 0;
  private volatile long lastSampleMillis = 0;

  PlayerAudioCapture(int sampleRate) {
    this.sampleRate = sampleRate;
    ring = new float[sampleRate * PLAYER_CAPTURE_RING_SECONDS];
    String choice = System.getenv("MV_FOLLOW_PLAYER");
    boolean optedOut = choice != null && (choice.trim().equals("0") || choice.trim().equalsIgnoreCase("off"));
    enabled = isLinuxForPulse() && !optedOut && runShellWithTimeout("command -v pw-record", PACTL_TIME_LIMIT_MS) != null;
    if (optedOut) println("[Audio] MV_FOLLOW_PLAYER=0: live mode hears the full mix");
  }

  void start() {
    if (!enabled) return;
    Thread chooser = new Thread(new Runnable() {
      public void run() {
        while (true) {
          try {
            if (wanted) chooseStream();
            else if (recorder != null) stopRecording("live mode off");
            Thread.sleep(PLAYER_CAPTURE_CHECK_INTERVAL_MS);
          } catch (InterruptedException interrupted) {
            return;
          } catch (Throwable unexpected) {
            println("[Audio] player capture check failed: " + unexpected);
          }
        }
      }
    }, "PlayerAudioCapture");
    chooser.setDaemon(true);
    chooser.start();
  }

  // Draw thread, every tick: should we be following a player right now?
  void setWanted(boolean live) { wanted = live && enabled; }

  boolean isFollowing() { return wanted && followedPlayer != null; }
  String captureStatus() {
    String serial = followedSerial;
    long age = millis() - lastSampleMillis;
    if (serial == null || samplesWritten == 0) return "Waiting for player samples";
    return "Stream " + serial + (age > PLAYER_CAPTURE_SILENCE_MS ? "   No fresh samples" : "   Receiving samples");
  }
  String followedPlayerName() { return followedPlayer; }

  // Fills `block` with the newest COMPLETE block of block.length samples,
  // aligned to block boundaries like Minim's buffers, so beat detection sees
  // each block once at the real block rate. Silence when the player is quiet.
  void copyLatestBlock(float[] block) {
    int size = block.length;
    long written = samplesWritten;
    boolean quiet = millis() - lastSampleMillis > PLAYER_CAPTURE_SILENCE_MS;
    long completeBlocks = written / size;
    if (quiet || completeBlocks == 0 || size > ring.length) {
      java.util.Arrays.fill(block, 0);
      return;
    }
    long start = (completeBlocks - 1) * size;
    for (int i = 0; i < size; i++) block[i] = ring[(int) ((start + i) % ring.length)];
  }

  void stop() { stopRecording("quit"); }

  // ── chooser thread ──

  private void chooseStream() {
    long playingPid = nowPlaying != null ? nowPlaying.playingPlayerPid() : -1;
    String playingName = nowPlaying != null ? nowPlaying.playingPlayerName() : null;
    if (playingPid <= 0 && playingName == null) {
      // Nothing playing. Never followed anyone: the full mix stays on.
      // Otherwise stay on the last player (sticky); if its stream went away,
      // look for it again so it is back as soon as it plays.
      // Exception: an app pinned in the ' picker (NowPlaying) that is paused.
      // Sticking to the last player would keep e.g. Firefox; wait on the
      // pinned app in silence instead.
      String pinned = nowPlaying != null ? nowPlaying.pinnedPlayer() : null;
      String idleName = nowPlaying != null ? nowPlaying.idlePlayerName() : null;
      boolean pinnedIsWaiting = pinned != null && pinned.equalsIgnoreCase(idleName);
      if (pinnedIsWaiting && !pinned.equalsIgnoreCase(followedPlayer)) {
        if (recorder != null) stopRecording("pinned " + pinned);
        followedPlayer = null;
        followedSerial = null;
        followedPid = -1;
      }
      if (followedPlayer != null && recorder != null && recorder.isAlive()) return;
      if (followedPlayer != null) {
        playingPid = followedPid;
        playingName = followedPlayer;
      } else {
        // Never followed anyone yet: wait on a paused player if there is one
        // (silence until it plays) rather than hear Discord, games, ...
        playingPid = nowPlaying != null ? nowPlaying.idlePlayerPid() : -1;
        playingName = nowPlaying != null ? nowPlaying.idlePlayerName() : null;
        if (playingPid <= 0 && playingName == null) return;   // no player at all: full mix
      }
    }
    String[] stream = findPlayerStream(playingPid, playingName);
    if (stream == null) {
      // The player has no audio stream yet: wait on it in silence (checked
      // again next time) rather than fall back to every other app.
      if (followedPlayer == null && playingName != null) {
        followedPlayer = playingName;
        followedPid = playingPid;
        println("[Audio] waiting for " + playingName + " to play (other apps are not heard)");
      }
      return;
    }
    String serial = stream[0];
    if (serial.equals(followedSerial) && recorder != null && recorder.isAlive()) return;
    startRecording(serial, playingName != null ? playingName : stream[1], playingPid);
  }

  // The player's playback stream from `pactl -f json list sink-inputs`:
  // { serial, app name }. Prefers a stream owned by the player's process (or
  // one of its child processes), then one whose app name matches the player;
  // a playing stream wins over a paused ("corked") one (Spotify keeps two).
  // (pw-dump is not used: its JSON repeats keys, which the parser rejects.)
  private String[] findPlayerStream(long playerPid, String playerName) {
    String listing = runShellWithTimeout("LC_ALL=C.UTF-8 pactl -f json list sink-inputs 2>/dev/null", PLAYER_CAPTURE_DUMP_TIME_LIMIT_MS);
    if (listing == null || !listing.trim().startsWith("[")) return null;
    JSONArray streams;
    try { streams = parseJSONArray(listing); } catch (RuntimeException unreadable) { return null; }
    if (streams == null) return null;
    String[] best = null;
    int bestScore = 0;
    for (int i = 0; i < streams.size(); i++) {
      JSONObject stream = streams.getJSONObject(i);
      if (stream == null || !stream.hasKey("properties") || stream.isNull("properties")) continue;
      JSONObject props = stream.getJSONObject("properties");
      String serial = props.getString("object.serial", "");
      if (!serial.matches("[0-9]+")) continue;
      int score = 0;
      long streamPid = parseLongOr(props.getString("application.process.id", ""), -1);
      if (playerPid > 0 && streamPid > 0 && isSameOrChildProcess(streamPid, playerPid)) score += 4;
      String appName = props.getString("application.name", "");
      String binary = props.getString("application.process.binary", "");
      if (playerName != null && (appName.equalsIgnoreCase(playerName) || binary.equalsIgnoreCase(playerName))) score += 2;
      if (score == 0) continue;
      boolean paused = stream.hasKey("corked") && stream.getBoolean("corked", false);
      if (!paused) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = new String[] { serial, appName };
      }
    }
    return best;
  }

  private long parseLongOr(String text, long fallback) {
    try { return Long.parseLong(text.trim()); } catch (Exception notANumber) { return fallback; }
  }

  // Walks up the process tree: browsers and Spotify play audio from a child
  // process of the one that talks to D-Bus.
  private boolean isSameOrChildProcess(long pid, long ancestor) {
    java.util.Optional<ProcessHandle> handle = ProcessHandle.of(pid);
    while (handle.isPresent()) {
      if (handle.get().pid() == ancestor) return true;
      handle = handle.get().parent();
    }
    return false;
  }

  private void startRecording(String serial, String playerName, long playerPid) {
    stopRecording(null);
    try {
      ProcessBuilder builder = new ProcessBuilder("pw-record", "--raw", "--target", serial,
        "--format", "f32", "--rate", String.valueOf(sampleRate), "--channels", "1",
        "--latency", PLAYER_CAPTURE_LATENCY, "-");
      builder.redirectError(ProcessBuilder.Redirect.DISCARD);
      final Process process = builder.start();
      recorder = process;
      followedSerial = serial;
      followedPid = playerPid;
      followedPlayer = playerName;
      println("[Audio] listening only to " + playerName + " (stream " + serial + "), not the full mix");
      Thread reader = new Thread(new Runnable() {
        public void run() { readSamples(process); }
      }, "PlayerAudioCapture-reader");
      reader.setDaemon(true);
      reader.start();
    } catch (Exception failed) {
      println("[Audio] could not start pw-record: " + failed.getMessage());
      recorder = null;
      followedSerial = null;
    }
  }

  private void readSamples(Process process) {
    final int BYTES_PER_SAMPLE = 4;
    byte[] chunk = new byte[4096];
    int carried = 0;   // bytes of a half-read sample kept from the last read
    try {
      java.io.InputStream in = process.getInputStream();
      while (true) {
        int read = in.read(chunk, carried, chunk.length - carried);
        if (read < 0) break;
        int available = carried + read;
        int whole = available / BYTES_PER_SAMPLE;
        long written = samplesWritten;
        for (int i = 0; i < whole; i++) {
          int at = i * BYTES_PER_SAMPLE;
          int bits = (chunk[at] & 0xff) | (chunk[at + 1] & 0xff) << 8 | (chunk[at + 2] & 0xff) << 16 | (chunk[at + 3] & 0xff) << 24;
          ring[(int) (written % ring.length)] = Float.intBitsToFloat(bits);
          written++;
        }
        samplesWritten = written;
        if (whole > 0) lastSampleMillis = millis();
        carried = available - whole * BYTES_PER_SAMPLE;
        System.arraycopy(chunk, whole * BYTES_PER_SAMPLE, chunk, 0, carried);
      }
    } catch (Exception ended) {
      // Stream closed (player quit, or we stopped it): the chooser restarts it.
    }
  }

  private void stopRecording(String reason) {
    if (recorder == null) return;
    recorder.destroy();
    recorder = null;
    if (reason != null) {
      println("[Audio] stopped following " + followedPlayer + " (" + reason + ")");
      followedPlayer = null;
      followedSerial = null;
      followedPid = -1;
    }
  }
}
