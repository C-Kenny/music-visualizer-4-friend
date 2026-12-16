// TempoBench - replay audio through BeatClock.pde exactly like the live sketch
// and log what a scene would see, so tempo LOCK can be measured.
//
// Feed (same as scripts/beatbench/MinimBench.java and live capture):
//   - audio arrives in BUFFER_SIZE blocks, aligned to the stream;
//   - the sketch ticks at LOGIC_RATE_HZ and hands BeatClock the latest
//     COMPLETE block, so two ticks can see the same block.
// No look-ahead: BeatClock only ever sees the past.
//
// Usage: java -cp <minim jars>:<classes> TempoBench <out dir> <wav>...
//        java ... TempoBench <out dir> --pulse aligned|per-tick
// Live input (-Dfeed.agc=true, optional -Dfeed.level=0.3): copies Audio.forward()'s
// device-input path, where an automatic gain that changes every tick scales
// the block before BeatClock sees it, so the SAME block arrives with new values.
//   --pulse  the sketch's synthetic 120 BPM idle pulse (Audio.fillIdlePulseAt),
//            either block-aligned like a real stream, or generated fresh at
//            every tick the way Audio.pde does it (overlapping blocks).
//
// Writes per input <name>.beats ("predicted_time tick_time" per beat) and
// <name>.state (one line every STATE_EVERY_TICKS ticks:
// time bpm hasTempo confidence locked tempoChanges, then lock diagnostics).
// The lock fields are read by reflection so this also runs on older BeatClocks.
import java.io.File;
import java.io.PrintWriter;
import java.lang.reflect.Method;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;

public class TempoBench {
  static final int BUFFER_SIZE = 1024;
  static final double LOGIC_RATE_HZ = 60.0;
  static final float SAMPLE_RATE = 44100f;
  static final int STATE_EVERY_TICKS = 3;          // 20 lines per second
  static final double PULSE_SECONDS = 60;
  static final double PULSE_BEAT_SECONDS = 0.5;   // copied from Audio.pde
  static final double PULSE_KICK_HZ = 55, PULSE_KICK_LEVEL = 0.6, PULSE_KICK_DECAY = 9, PULSE_TONE_LEVEL = 0.12;
  static final double[] PULSE_TONES_HZ = { 220, 880, 3520 };
  static final double[] PULSE_SWELL_SECONDS = { 7, 11, 5 };

  public static void main(String[] args) throws Exception {
    File outDir = new File(args[0]);
    outDir.mkdirs();
    if (args.length > 2 && args[1].equals("--pulse")) {
      runPulse(outDir, args[2]);
      return;
    }
    long started = System.nanoTime();
    double audioSeconds = 0;
    for (int i = 1; i < args.length; i++) {
      File wav = new File(args[i]);
      float[] samples = readMono(wav);
      audioSeconds += samples.length / SAMPLE_RATE;
      run(samples, outDir, wav.getName().replace(".wav", ""));
    }
    double cpuSeconds = (System.nanoTime() - started) / 1e9;
    System.out.printf("[tempobench] %d files, %.0f s audio in %.1f s (%.2f%% of real time, incl. file reading)%n",
        args.length - 1, audioSeconds, cpuSeconds, 100 * cpuSeconds / Math.max(1, audioSeconds));
  }

  static Method optional(String name) {
    try { return BeatClock.class.getDeclaredMethod(name); } catch (Exception e) { return null; }
  }

  // Extra columns for tuning: internal parts of the lock score, when present.
  static final String[] DIAGNOSTIC_FIELDS = { "tempoAgreement", "phaseSteadiness", "lastPhaseErrorShare", "lastMeasuredPeriod" };

  static String diagnostics(BeatClock clock) {
    StringBuilder line = new StringBuilder();
    for (String name : DIAGNOSTIC_FIELDS) {
      double value = -1;
      try { value = BeatClock.class.getDeclaredField(name).getDouble(clock); } catch (Exception e) { }
      line.append(String.format(" %.3f", value));
    }
    return line.toString();
  }

  static double read(Method m, BeatClock clock) {
    if (m == null) return -1;
    try {
      Object v = m.invoke(clock);
      if (v instanceof Boolean) return ((Boolean) v) ? 1 : 0;
      return ((Number) v).doubleValue();
    } catch (Exception e) { return -1; }
  }

  // -Dbeat.<field>=<value> sets any non-final BeatClock field (tuning runs).
  static BeatClock newClock() throws Exception {
    BeatClock clock = new BeatClock(SAMPLE_RATE);
    for (String key : System.getProperties().stringPropertyNames()) {
      if (!key.startsWith("beat.")) continue;
      java.lang.reflect.Field field = BeatClock.class.getDeclaredField(key.substring(5));
      String value = System.getProperty(key);
      if (field.getType() == int.class) field.setInt(clock, Integer.parseInt(value));
      else if (field.getType() == boolean.class) field.setBoolean(clock, Boolean.parseBoolean(value));
      else field.setDouble(clock, Double.parseDouble(value));
    }
    return clock;
  }

  // Audio.forward() device-input gain (AGC), copied: aims the recent peak at 0.85.
  static final boolean AGC = Boolean.getBoolean("feed.agc");
  static final float INPUT_LEVEL = Float.parseFloat(System.getProperty("feed.level", "1"));
  static float recentPeak = 0, inputGain = 1;

  static void applyLiveGain(float[] block) {
    float framePeak = 0;
    for (int i = 0; i < block.length; i++) { block[i] *= INPUT_LEVEL; framePeak = Math.max(framePeak, Math.abs(block[i])); }
    recentPeak = Math.max(framePeak, recentPeak * 0.995f);
    if (recentPeak > 0.0005f) inputGain += (0.85f / recentPeak - inputGain) * 0.2f;
    inputGain = Math.max(1.0f, Math.min(200.0f, inputGain));
    for (int i = 0; i < block.length; i++) block[i] *= inputGain;
  }

  static void run(float[] samples, File outDir, String id) throws Exception {
    BeatClock clock = newClock();
    recentPeak = 0;
    inputGain = 1;
    Method confidence = optional("tempoConfidence"), locked = optional("isLocked"), changes = optional("tempoChanges");
    float[] block = new float[BUFFER_SIZE];
    double secondsPerTick = 1.0 / LOGIC_RATE_HZ;
    try (PrintWriter beats = new PrintWriter(new File(outDir, id + ".beats"));
         PrintWriter state = new PrintWriter(new File(outDir, id + ".state"))) {
      long tick = 0;
      for (double t = 0; t < samples.length / SAMPLE_RATE; t = (++tick) * secondsPerTick) {
        int completeBlocks = (int) (t * SAMPLE_RATE) / BUFFER_SIZE;
        if (completeBlocks < 1) continue;
        System.arraycopy(samples, (completeBlocks - 1) * BUFFER_SIZE, block, 0, BUFFER_SIZE);
        if (AGC) applyLiveGain(block);
        step(clock, block, t, beats);
        if (tick % STATE_EVERY_TICKS == 0) {
          state.printf("%.4f %.3f %d %.3f %.0f %.0f%s%n", t, clock.beatsPerMinute(), clock.hasTempo() ? 1 : 0,
              read(confidence, clock), read(locked, clock), read(changes, clock), diagnostics(clock));
        }
      }
    }
  }

  static void step(BeatClock clock, float[] block, double t, PrintWriter beats) {
    double predicted = clock.nextBeatTime;
    clock.update(block, t);
    if (clock.isBeat()) beats.printf("%.4f %.4f%n", predicted > 0 && predicted <= t ? predicted : t, t);
  }

  static void runPulse(File outDir, String how) throws Exception {
    BeatClock clock = newClock();
    boolean perTick = how.equals("per-tick");
    float[] block = new float[BUFFER_SIZE];
    try (PrintWriter beats = new PrintWriter(new File(outDir, "pulse_" + how + ".beats"))) {
      long tick = 0;
      for (double t = 0; t < PULSE_SECONDS; t = (++tick) * (1.0 / LOGIC_RATE_HZ)) {
        double blockStart;
        if (perTick) {
          blockStart = t;   // Audio.fillIdlePulse: a fresh block starting "now" every tick
        } else {
          long completeBlocks = (long) (t * SAMPLE_RATE) / BUFFER_SIZE;
          if (completeBlocks < 1) continue;
          blockStart = (completeBlocks - 1) * BUFFER_SIZE / (double) SAMPLE_RATE;
        }
        for (int i = 0; i < BUFFER_SIZE; i++) block[i] = (float) pulseSample(blockStart + i / (double) SAMPLE_RATE);
        step(clock, block, t, beats);
      }
    }
    System.out.printf("[tempobench] pulse %s: %.1f BPM (true 120)%n", how, clock.beatsPerMinute());
  }

  static double pulseSample(double seconds) {
    double intoBeat = seconds % PULSE_BEAT_SECONDS;
    double sample = PULSE_KICK_LEVEL * Math.exp(-intoBeat * PULSE_KICK_DECAY) * Math.sin(2 * Math.PI * PULSE_KICK_HZ * intoBeat);
    for (int tone = 0; tone < PULSE_TONES_HZ.length; tone++) {
      double swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * seconds / PULSE_SWELL_SECONDS[tone]);
      sample += PULSE_TONE_LEVEL * swell * Math.sin(2 * Math.PI * PULSE_TONES_HZ[tone] * seconds);
    }
    return sample;
  }

  static float[] readMono(File wav) throws Exception {
    try (AudioInputStream in = AudioSystem.getAudioInputStream(wav)) {
      boolean bigEndian = in.getFormat().isBigEndian();   // 16-bit mono (prepare.py, transitions.py)
      byte[] bytes = in.readAllBytes();
      float[] samples = new float[bytes.length / 2];
      for (int i = 0; i < samples.length; i++) {
        int value = bigEndian ? ((bytes[2 * i] << 8) | (bytes[2 * i + 1] & 0xff)) : ((bytes[2 * i + 1] << 8) | (bytes[2 * i] & 0xff));
        samples[i] = value / 32768f;
      }
      return samples;
    }
  }
}
