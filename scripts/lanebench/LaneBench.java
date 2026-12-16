// LaneBench - run the sketch's REAL InstrumentLanes code over bench excerpts.
//
// Fed exactly like the live sketch in FILE mode (same as beatbench/MinimBench):
// Minim refreshes the analysis buffer once per BUFFER_SIZE block, and the
// analyzer updates the lanes on the 60 Hz logic tick, so each tick sees the
// latest COMPLETE block and two ticks can see the same block.
//
// For every song with stems it runs four inputs:
//   mix        the real song
//   no_drums   the song with the drums stem taken out (sum of the other stems)
//   no_bass    the song without the bass stem
//   no_vocals  the song without the vocals stem
//   stems      all stems added back up (the fair partner for the "no_" inputs:
//              Demucs stems add up to slightly less than the real mix)
// The "no_" inputs show what a lane does when its instrument is absent.
//
// Writes <out>/<NN>_<input>.csv: one row per tick with time, then per lane
// level, hit (0/1) and confidence (if the lane code has that field).
//
// Usage: java -cp <minim.jar>:<classes> LaneBench <audio dir> <stems dir> <out dir> [ids...]
import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import java.io.File;
import java.io.PrintWriter;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class LaneBench {
  static final int BUFFER_SIZE = 1024;       // Minim's default player buffer
  static final double LOGIC_RATE_HZ = 60.0;  // the analyzer's tick rate
  static final float SAMPLE_RATE = 44100f;
  static final String[] LANE_NAMES = { "kick", "bassLine", "vocals", "snare", "hats" };
  static final String[] STEM_NAMES = { "drums", "bass", "vocals", "guitar", "piano", "other" };
  static final String[] REMOVED_STEMS = { "drums", "bass", "vocals" };

  public static void main(String[] args) throws Exception {
    File audioDir = new File(args[0]);
    File stemsDir = new File(args[1]);
    File outDir = new File(args[2]);
    List<String> wanted = Arrays.asList(Arrays.copyOfRange(args, 3, args.length));
    outDir.mkdirs();
    String[] songIds = stemsDir.list();
    Arrays.sort(songIds);
    for (String id : songIds) {
      if (!wanted.isEmpty() && !wanted.contains(id)) continue;
      File mixFile = new File(audioDir, id + ".wav");
      if (!mixFile.exists() || mixFile.length() < 1000) continue;
      float[][] stems = new float[STEM_NAMES.length][];
      boolean complete = true;
      for (int s = 0; s < STEM_NAMES.length; s++) {
        File stemFile = new File(stemsDir, id + "/" + STEM_NAMES[s] + ".wav");
        if (!stemFile.exists()) { complete = false; break; }
        stems[s] = readMono(stemFile);
      }
      if (!complete) continue;
      run(readMono(mixFile), new File(outDir, id + "_mix.csv"));
      // -Dlanebench.mixOnly=true: only the real mix (quicker, for trying settings).
      if (Boolean.getBoolean("lanebench.mixOnly")) { System.out.println("[lanebench] " + id); continue; }
      run(sumWithout(stems, "none"), new File(outDir, id + "_stems.csv"));
      for (String removed : REMOVED_STEMS) {
        run(sumWithout(stems, removed), new File(outDir, id + "_no_" + removed + ".csv"));
      }
      System.out.println("[lanebench] " + id);
    }
  }

  static float[] sumWithout(float[][] stems, String removed) {
    float[] sum = new float[stems[0].length];
    for (int s = 0; s < STEM_NAMES.length; s++) {
      if (STEM_NAMES[s].equals(removed)) continue;
      for (int i = 0; i < sum.length && i < stems[s].length; i++) sum[i] += stems[s][i];
    }
    return sum;
  }

  static void run(float[] samples, File out) throws Exception {
    LaneSketch sketch = new LaneSketch();
    LaneSketch.InstrumentLanes lanes = sketch.new InstrumentLanes();
    LaneSketch.Audio audio = sketch.new Audio();
    audio.sampleRate = SAMPLE_RATE;
    Object[] laneObjects = new Object[LANE_NAMES.length];
    for (int l = 0; l < LANE_NAMES.length; l++) laneObjects[l] = lanes.getClass().getDeclaredField(LANE_NAMES[l]).get(lanes);
    Class<?> laneClass = laneObjects[0].getClass();
    Field level = laneClass.getDeclaredField("level");
    Field hit = laneClass.getDeclaredField("hit");
    Field confidence = null;
    try { confidence = laneClass.getDeclaredField("confidence"); } catch (NoSuchFieldException absent) { }

    try (PrintWriter writer = new PrintWriter(out)) {
      StringBuilder header = new StringBuilder("t");
      for (String name : LANE_NAMES) {
        header.append(',').append(name).append("_level,").append(name).append("_hit");
        if (confidence != null) header.append(',').append(name).append("_confidence");
      }
      writer.println(header);
      double secondsPerTick = 1.0 / LOGIC_RATE_HZ;
      int ticks = (int) (samples.length / SAMPLE_RATE / secondsPerTick);
      for (int tick = 0; tick < ticks; tick++) {
        double t = tick * secondsPerTick;
        int completeBlocks = (int) (t * SAMPLE_RATE) / BUFFER_SIZE;
        if (completeBlocks < 1) { audio.block = null; } else {
          // A fresh array each tick, like AudioBuffer.toArray() live.
          audio.block = Arrays.copyOfRange(samples, (completeBlocks - 1) * BUFFER_SIZE, completeBlocks * BUFFER_SIZE);
        }
        lanes.update(audio);
        StringBuilder row = new StringBuilder(String.format("%.4f", t));
        for (Object lane : laneObjects) {
          row.append(',').append(String.format("%.4f", level.getFloat(lane)));
          row.append(',').append(hit.getBoolean(lane) ? 1 : 0);
          if (confidence != null) row.append(',').append(String.format("%.3f", confidence.getFloat(lane)));
        }
        writer.println(row);
      }
    }
  }

  static float[] readMono(File wav) throws Exception {
    try (AudioInputStream in = AudioSystem.getAudioInputStream(wav)) {
      AudioFormat format = in.getFormat();   // 16-bit PCM, mono (mixes) or stereo (stems)
      int channels = format.getChannels();
      byte[] bytes = in.readAllBytes();
      int frames = bytes.length / (2 * channels);
      float[] samples = new float[frames];
      boolean bigEndian = format.isBigEndian();
      for (int i = 0; i < frames; i++) {
        float sum = 0;
        for (int c = 0; c < channels; c++) {
          int at = 2 * (i * channels + c);
          int value = bigEndian ? ((bytes[at] << 8) | (bytes[at + 1] & 0xff)) : ((bytes[at + 1] << 8) | (bytes[at] & 0xff));
          sum += value / 32768f;
        }
        samples[i] = sum / channels;   // the sketch's mix buffer = average of left and right
      }
      return samples;
    }
  }
}
