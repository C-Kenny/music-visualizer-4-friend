/**
 * CaptureSong - a real song for scripts/test/capture-scene.sh, played by
 * pretend time instead of through the speakers.
 *
 * Test mode (MV_FIXED_FPS, see SpeedTestMode.pde) normally feeds every scene a
 * synthetic pulse, so speed-test runs can be compared. For judging how a scene
 * LOOKS, a pulse is not enough: it has to react to music. With MV_CAPTURE_SONG
 * set, the whole song is decoded into memory once and each logic tick hands
 * the analysis the slice of samples at that tick's pretend time. The picture
 * at pretend second 12 is then always what the scene draws 12 s into the song,
 * however slowly the headless renderer runs, and two runs of the same scene
 * and song give the same pictures.
 *
 * Environment:
 *   MV_CAPTURE_SONG        path of the song (anything Minim can load); unset = synthetic pulse
 *   MV_CAPTURE_SONG_START  seconds into the song that pretend time 0 maps to (default 0)
 *
 * A song that cannot be loaded quits the sketch instead of falling back to the
 * pulse: a picture that silently ignored the music would mislead whoever
 * judges it.
 */

final String CAPTURE_SONG_ENV       = "MV_CAPTURE_SONG";
final String CAPTURE_SONG_START_ENV = "MV_CAPTURE_SONG_START";
final int    CAPTURE_SONG_DECODE_BUFFER = 1024;   // Minim's playback buffer size; unused here, required by loadSample

class CaptureSong {
  final String path = System.getenv(CAPTURE_SONG_ENV);
  final double startSeconds;
  float[] monoSamples;          // whole song, left and right averaged
  float songSampleRate;
  boolean loadTried = false;
  boolean reportedEnd = false;

  CaptureSong() {
    double start = 0;
    try { start = Double.parseDouble(System.getenv(CAPTURE_SONG_START_ENV)); } catch (Exception notSet) {}
    startSeconds = Math.max(0, start);
  }

  boolean wanted() { return path != null && !path.trim().isEmpty(); }

  // Decodes the song on first use (Minim exists by then). Returns false, after
  // asking the sketch to quit, when the song cannot be read.
  boolean ensureLoaded(Minim minim) {
    if (monoSamples != null) return true;
    if (loadTried) return false;
    loadTried = true;
    AudioSample song = null;
    try { song = minim.loadSample(path, CAPTURE_SONG_DECODE_BUFFER); } catch (Exception unreadable) {}
    if (song == null) {
      println("[CAPTURE] ERROR: could not load the song for " + CAPTURE_SONG_ENV + ": " + path);
      exit();
      return false;
    }
    float[] left = song.getChannel(AudioSample.LEFT);
    float[] right = song.type() == Minim.STEREO ? song.getChannel(AudioSample.RIGHT) : left;
    monoSamples = new float[left.length];
    for (int i = 0; i < left.length; i++) monoSamples[i] = 0.5f * (left[i] + right[i]);
    songSampleRate = song.sampleRate();
    song.close();
    println("[CAPTURE] song loaded: " + nf(monoSamples.length / songSampleRate, 0, 1) + " s at "
            + (int) songSampleRate + " Hz, starting " + nf((float) startSeconds, 0, 1) + " s in");
    return true;
  }

  // Fills out[] with the song from bufferStartSeconds of pretend time onwards,
  // at the analysis sample rate (resampled by straight-line interpolation if
  // the song's own rate differs). Past the end of the song: silence.
  void fillAt(float[] out, int sampleCount, float outSampleRate, double bufferStartSeconds) {
    double songSamplesPerOutSample = songSampleRate / outSampleRate;
    double firstPosition = (startSeconds + bufferStartSeconds) * songSampleRate;
    int lastIndex = monoSamples.length - 1;
    for (int i = 0; i < out.length; i++) {
      double position = firstPosition + i * songSamplesPerOutSample;
      int before = (int) position;
      if (i >= sampleCount || before >= lastIndex) { out[i] = 0; continue; }
      float between = (float) (position - before);
      out[i] = lerp(monoSamples[before], monoSamples[before + 1], between);
    }
    if (!reportedEnd && firstPosition >= lastIndex) {
      reportedEnd = true;
      println("[CAPTURE] song ended at pretend " + nf((float) bufferStartSeconds, 0, 1) + " s; silence from here");
    }
  }
}

CaptureSong captureSong = new CaptureSong();
