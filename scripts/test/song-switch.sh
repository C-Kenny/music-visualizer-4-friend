#!/usr/bin/env bash
# Run the real sketch handoff code with a manually stepped audio worker.
# No sound devices, music library, sleeps or timing assumptions required.
set -euo pipefail
cd "$(dirname "$0")/../.."
sketch=Music_Visualizer_CK/Music_Visualizer_CK.pde
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{
cat <<'JAVA'
import java.util.ArrayDeque;
import java.util.ArrayList;
class SongSwitchTest {
  ArrayDeque<Runnable> jobs = new ArrayDeque<>();
  java.util.concurrent.Executor audioIO = jobs::add;
  boolean shutdownStarted, fallback;
  int rotations, shuffles;
  class Player {
    boolean playing;
    int rewinds, duration = -1, positionMs;
    int length() { return duration; }
    int position() { return positionMs; }
    boolean isPlaying() { return playing; }
    void play() { playing = true; }
    void pause() { playing = false; }
    void rewind() { rewinds++; }
  }
  class Audio {
    Object analysisOverride;
    Player player;
    Audio minim = this;
    boolean stopped;
    float volume = 0.25f;
    Audio(SongSwitchTest sketch) {}
    Player loadFile(String path) { return path.equals("bad") ? null : new Player(); }
    boolean isDeviceInput() { return false; }
    boolean isUsingDeviceInput;
JAVA
sed -n '/^  boolean isPlaybackComplete()/,/^  }$/p' Music_Visualizer_CK/src/core/Audio.pde
cat <<'JAVA'
    void stop() { stopped = true; }
    void setVolume(float v) { volume = v; }
    void configureFile(int bands) {}
    void applyDevVolume() {}
  }
  Audio audio = new Audio(this);
  SongSwitchTest config = this, webQueueManager = this, dropPredictor = this;
  ArrayList<String> songList = new ArrayList<>();
  String SONG_TO_VISUALIZE, SONG_NAME, OS_TYPE, AUDIO_INPUT_MODE = "FILE";
  boolean SONG_PLAYING = true;
  int bandsPerOctave;
  void rotate() { rotations++; }
  void scan(String path) {}
  void shuffleSong() { shuffles++; }
  String getSongNameFromFilePath(String path, String os) { return path; }
  void loadSongToVisualize() { fallback = true; }
  void println(String text) {}
JAVA
sed -n '/^final java.util.concurrent.atomic.AtomicReference<String> requestedSong =/,/^void nextSong()/ { /^void nextSong()/!p; }' "$sketch"
echo '  void checkEnd() {'
sed -n '/^      if (config.SONG_PLAYING && audio.analysisOverride/,/^      }$/p' "$sketch"
cat <<'JAVA'
  }
  void run() {
    Audio first = audio;
    first.player = new Player();
    first.player.play();
    first.volume = 0;
    requestSongLoad("one");
    drainPendingSongLoad();
    checkEnd();
    assert shuffles == 0;
    requestSongLoad("two");
    requestSongLoad("three");
    jobs.remove().run();
    Audio obsolete = preparingSong.join();
    drainPendingSongLoad();
    jobs.remove().run();
    assert obsolete.stopped && audio == first && first.player.playing;
    drainPendingSongLoad();
    SONG_PLAYING = false;
    jobs.remove().run();
    drainPendingSongLoad();
    assert SONG_NAME.equals("three") && !audio.player.playing && audio.volume == 0;
    assert !first.player.playing && rotations == 1;
    jobs.remove().run();
    assert first.stopped;
    songList.add("three");
    checkEnd();
    assert audio.player.rewinds == 0;
    SONG_PLAYING = true;
    audio.analysisOverride = new Object();
    checkEnd();
    assert audio.player.rewinds == 0;
    audio.analysisOverride = null;
    checkEnd();
    assert audio.player.rewinds == 1 && audio.player.playing && rotations == 2;
    checkEnd();
    assert audio.player.rewinds == 1;
    audio.player.duration = 10000;
    audio.player.positionMs = 9800;
    checkEnd();
    assert audio.player.rewinds == 2;
    songList.add("other");
    audio.player.duration = 0;
    audio.player.pause();
    checkEnd();
    assert shuffles == 1;
    requestSongLoad("stale");
    drainPendingSongLoad();
    Audio replacement = new Audio(this);
    audio = replacement;
    jobs.remove().run();
    drainPendingSongLoad();
    jobs.remove().run();
    assert audio == replacement && !fallback;
    requestSongLoad("bad");
    drainPendingSongLoad();
    jobs.remove().run();
    drainPendingSongLoad();
    assert fallback && jobs.isEmpty();
    System.out.println("Song switch checks passed");
  }
  public static void main(String[] args) { new SongSwitchTest().run(); }
}
JAVA
} > "$tmp/SongSwitchTest.java"
java -ea "$tmp/SongSwitchTest.java"
