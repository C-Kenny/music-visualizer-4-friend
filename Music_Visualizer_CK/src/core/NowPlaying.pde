// NowPlaying - in live (DEVICE) mode, show the artist and title of whatever
// music player is playing on this computer, the same way FILE mode shows the
// song name. Purely local: asks the desktop's own "now playing" interface, no
// audio fingerprinting and no internet.
//
// Linux: MPRIS over the D-Bus session bus. Spotify, VLC, Rhythmbox,
// Strawberry, browsers (YouTube etc.) and most other players publish there
// under org.mpris.MediaPlayer2.<name>. Read with `busctl --json=short`, so the
// result is JSON and titles with quotes in them parse safely.
// Windows (System Media Transport Controls) and macOS (Now Playing) are not
// wired yet: there, NowPlaying stays silent and the live label is shown.
//
// Threading: the asking happens on a daemon thread, every POLL_INTERVAL_MS,
// each command time-limited by runShellWithTimeout() (TimedShell.pde). The
// drawing thread only reads two volatile strings in applyToSongName(), so a
// slow or broken D-Bus can never stall a frame.

class NowPlaying {
  // How often to ask. Track changes show up within this time.
  static final long POLL_INTERVAL_MS = 2000;
  // One busctl call normally takes a few milliseconds.
  static final long BUS_TIME_LIMIT_MS = 1500;
  static final String MPRIS_PREFIX = "org.mpris.MediaPlayer2.";
  static final String MPRIS_PATH = "/org/mpris/MediaPlayer2";
  // Bus names go into a shell command: allow only the characters D-Bus
  // names can contain, so nothing else can ever reach the shell.
  static final String SAFE_BUS_NAME = "[A-Za-z0-9._-]+";

  // Written by the poll thread, read by the drawing thread.
  private volatile String latestTrack = null;      // "Artist - Title", or null if nothing is playing
  private volatile String latestPlayerName = null; // e.g. "Spotify"
  // Process id of the playing player (D-Bus owner of its MPRIS name), so
  // PlayerAudioCapture can find that app's own audio stream. -1 = none.
  private volatile long latestPlayerPid = -1;
  // When nothing plays: a paused/stopped player, so live mode can wait on it
  // (silence) instead of hearing every other app. -1 / null = none at all.
  private volatile long idlePlayerPid = -1;
  private volatile String idlePlayerName = null;
  // The same track split up, for the window title. latestArtist is "" when
  // the player sends no artist (a local file, a stream).
  private volatile String latestTitle = null;
  private volatile String latestArtist = null;
  // Set by the drawing thread: only ask while in DEVICE mode.
  private volatile boolean wanted = false;

  // Drawing-thread state: what we last put into config.SONG_NAME, and the
  // label it replaced, so it can be put back when the music stops.
  private String shownTrack = null;
  private String labelBeforeTrack = null;

  private String cachedBusName = null;
  private String cachedIdentity = null;

  void start() {
    if (config.OS_TYPE == null || !config.OS_TYPE.toLowerCase().contains("linux")) return;
    Thread poller = new Thread(new Runnable() {
      public void run() {
        while (true) {
          try {
            if (wanted) pollOnce();
            Thread.sleep(POLL_INTERVAL_MS);
          } catch (InterruptedException interrupted) {
            return;
          } catch (Throwable unexpected) {
            // Never let a parsing surprise kill the thread; try again next time.
            latestTrack = null;
          }
        }
      }
    }, "NowPlaying");
    // Daemon: must never keep the app from quitting.
    poller.setDaemon(true);
    poller.start();
  }

  /** Song title of the track on screen, or null when none is shown. */
  String shownTitle() {
    return shownTrack != null ? latestTitle : null;
  }

  /** Artist(s) of the track on screen; "" if the player sent none, null when no track is shown. */
  String shownArtist() {
    return shownTrack != null ? latestArtist : null;
  }

  /** "live from Spotify" style sub-line, or null when nothing is reported. */
  String sourceLine() {
    String player = latestPlayerName;
    if (shownTrack == null || player == null) return null;
    return "live from " + player;
  }

  /** Call once per frame on the drawing thread. Cheap: no I/O. */
  void applyToSongName() {
    boolean live = audio != null && audio.isDeviceInput();
    wanted = live;
    String track = live ? latestTrack : null;

    if (track != null) {
      // Anything else that set the label since (a device change, say)
      // becomes the label to restore later.
      if (shownTrack == null || !shownTrack.equals(config.SONG_NAME)) labelBeforeTrack = config.SONG_NAME;
      if (!track.equals(config.SONG_NAME)) {
        config.SONG_NAME = track;
        println("[NowPlaying] " + track + (latestPlayerName != null ? "  (" + latestPlayerName + ")" : ""));
      }
      shownTrack = track;
    } else if (shownTrack != null) {
      // Music stopped, or we left DEVICE mode: put the old label back, unless
      // something else has replaced the song name in the meantime.
      if (shownTrack.equals(config.SONG_NAME) && labelBeforeTrack != null) config.SONG_NAME = labelBeforeTrack;
      shownTrack = null;
      labelBeforeTrack = null;
    }
  }

  // ── poll thread ────────────────────────────────────────────────────────

  /** Process id of the player that is playing now, or -1. */
  long playingPlayerPid() { return latestPlayerPid; }
  /** A player that exists but is not playing (paused/stopped), or -1. */
  long idlePlayerPid() { return idlePlayerPid; }
  String idlePlayerName() { return idlePlayerName; }

  /** Name of the player that is playing now (e.g. "Spotify"), or null. */
  String playingPlayerName() { return latestPlayerPid > 0 || latestTrack != null ? latestPlayerName : null; }

  private void pollOnce() {
    String playing = findPlayingPlayer();
    latestPlayerPid = (playing == null) ? -1 : readOwnerPid(playing);
    if (playing == null) {
      String idle = findAnyPlayer();
      idlePlayerPid = (idle == null) ? -1 : readOwnerPid(idle);
      idlePlayerName = (idle == null) ? null : readIdentity(idle);
    }
    String[] artistAndTitle = (playing == null) ? null : readTrack(playing);
    if (artistAndTitle == null) {
      latestTrack = null;
      latestPlayerName = null;
      latestTitle = null;
      latestArtist = null;
      return;
    }
    latestPlayerName = readIdentity(playing);
    latestArtist = artistAndTitle[0];
    latestTitle = artistAndTitle[1];
    // Written last: applyToSongName() reads it first, so the parts above are
    // already in place whenever a new track appears.
    latestTrack = artistAndTitle[0].length() > 0 ? artistAndTitle[0] + " - " + artistAndTitle[1] : artistAndTitle[1];
  }

  // Any MPRIS player at all, playing or not.
  private String findAnyPlayer() {
    String busList = runShellWithTimeout("busctl --user list --no-legend", BUS_TIME_LIMIT_MS);
    if (busList == null) return null;
    for (String line : busList.split("\n")) {
      String busName = line.trim().split("\\s+")[0];
      if (busName.startsWith(MPRIS_PREFIX) && busName.matches(SAFE_BUS_NAME)) return busName;
    }
    return null;
  }

  // D-Bus knows which process owns a bus name: "u 12345" -> 12345.
  private long readOwnerPid(String busName) {
    String reply = runShellWithTimeout("busctl --user call org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus GetConnectionUnixProcessID s " + busName, BUS_TIME_LIMIT_MS);
    if (reply == null) return -1;
    String[] parts = reply.trim().split("\\s+");
    if (parts.length < 2) return -1;
    try { return Long.parseLong(parts[1]); } catch (NumberFormatException notANumber) { return -1; }
  }

  // First player whose PlaybackStatus is "Playing". Paused or stopped players
  // are skipped: their music is not what the visuals are reacting to.
  private String findPlayingPlayer() {
    String busList = runShellWithTimeout("busctl --user list --no-legend", BUS_TIME_LIMIT_MS);
    if (busList == null) return null;
    for (String line : busList.split("\n")) {
      String busName = line.trim().split("\\s+")[0];
      if (!busName.startsWith(MPRIS_PREFIX) || !busName.matches(SAFE_BUS_NAME)) continue;
      JSONObject status = readProperty(busName, "org.mpris.MediaPlayer2.Player", "PlaybackStatus");
      if (status != null && "Playing".equals(status.getString("data", ""))) return busName;
    }
    return null;
  }

  // { artists, title }, or null. Artists are a list in MPRIS (a track can have
  // several); some players send only a title (a local file, a stream), in
  // which case artists is "".
  private String[] readTrack(String busName) {
    JSONObject metadata = readProperty(busName, "org.mpris.MediaPlayer2.Player", "Metadata");
    if (metadata == null) return null;
    if (!metadata.hasKey("data")) return null;
    JSONObject fields = metadata.getJSONObject("data");
    if (fields == null) return null;

    String title = stringField(fields, "xesam:title");
    if (title.length() == 0) return null;

    String artists = "";
    JSONObject artistField = fields.hasKey("xesam:artist") ? fields.getJSONObject("xesam:artist") : null;
    if (artistField != null && artistField.hasKey("data")) {
      JSONArray names = artistField.getJSONArray("data");
      if (names != null) {
        for (int i = 0; i < names.size(); i++) {
          String name = names.getString(i, "").trim();
          if (name.length() == 0) continue;
          artists += (artists.length() > 0 ? ", " : "") + name;
        }
      }
    }
    return new String[] { artists, title };
  }

  // The player's own display name ("Spotify", "VLC media player"). Only asked
  // again when a different player starts playing.
  private String readIdentity(String busName) {
    if (busName.equals(cachedBusName)) return cachedIdentity;
    JSONObject identity = readProperty(busName, "org.mpris.MediaPlayer2", "Identity");
    String name = identity != null ? identity.getString("data", "").trim() : "";
    cachedBusName = busName;
    cachedIdentity = name.length() > 0 ? name : busName.substring(MPRIS_PREFIX.length());
    return cachedIdentity;
  }

  private String stringField(JSONObject fields, String key) {
    if (!fields.hasKey(key)) return "";
    JSONObject field = fields.getJSONObject(key);
    if (field == null) return "";
    return field.getString("data", "").trim();
  }

  // busctl answers {"type": "...", "data": ...}; null if anything went wrong.
  private JSONObject readProperty(String busName, String interfaceName, String property) {
    String json = runShellWithTimeout("busctl --user --json=short get-property " + busName + " "
      + MPRIS_PATH + " " + interfaceName + " " + property, BUS_TIME_LIMIT_MS);
    if (json == null) return null;
    try {
      return parseJSONObject(json.trim());
    } catch (Exception notJson) {
      return null;
    }
  }
}
