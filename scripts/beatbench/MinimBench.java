// MinimBench - run the visualizer's CURRENT beat detector over bench excerpts.
//
// Same detector and settings as Audio.pde: `new BeatDetect()` (sound-energy
// mode, whole spectrum), fed like FILE mode feeds it live:
//   - Minim's audio thread refreshes `player.mix` once per BUFFER_SIZE block;
//   - draw() calls beat.detect(...) at LOGIC_RATE_HZ and reads isOnset().
// So each call sees the latest COMPLETE block at that moment, and two calls
// can see the same block. Detections are written as times in seconds.
//
// Usage: java -cp <minim jars>:. MinimBench <audio dir> <out dir> [minim|clock]
//   minim  Minim's BeatDetect, the detector before BeatClock
//   clock  BeatClock.pde (compiled from the sketch source by run.sh);
//          tunables via -Dbeat.broadWeight= -Dbeat.phaseCorrection= -Dbeat.lead=
//          -Dbeat.preferredBpm= -Dbeat.periodCorrection=
import ddf.minim.analysis.BeatDetect;

import javax.sound.sampled.AudioFormat;
import javax.sound.sampled.AudioInputStream;
import javax.sound.sampled.AudioSystem;
import java.io.File;
import java.io.PrintWriter;
import java.util.Arrays;

public class MinimBench {
  static final int BUFFER_SIZE = 1024;       // Minim's default player buffer
  static final double LOGIC_RATE_HZ = 60.0;  // draw()'s audio tick rate

  public static void main(String[] args) throws Exception {
    File audioDir = new File(args[0]);
    File outDir = new File(args[1]);
    String detector = args.length > 2 ? args[2] : "minim";
    outDir.mkdirs();
    File[] wavs = audioDir.listFiles((dir, name) -> name.endsWith(".wav"));
    Arrays.sort(wavs);
    for (File wav : wavs) {
      float[] samples = readMono(wav);
      float sampleRate = 44100f;
      BeatDetect beat = new BeatDetect();  // default: SOUND_ENERGY, as Audio.pde had it
      // Live calls are ~16 ms apart, above the default 10 ms refractory time;
      // offline they come back-to-back in wall-clock time, so turn the
      // wall-clock refractory check off to match live behaviour.
      beat.setSensitivity(0);
      BeatClock clock = new BeatClock(sampleRate);
      clock.broadWeight = Double.parseDouble(System.getProperty("beat.broadWeight", String.valueOf(clock.broadWeight)));
      clock.phaseCorrection = Double.parseDouble(System.getProperty("beat.phaseCorrection", String.valueOf(clock.phaseCorrection)));
      clock.analysisLeadSeconds = Double.parseDouble(System.getProperty("beat.lead", String.valueOf(clock.analysisLeadSeconds)));
      clock.preferredBpm = Double.parseDouble(System.getProperty("beat.preferredBpm", String.valueOf(clock.preferredBpm)));
      clock.periodCorrection = Double.parseDouble(System.getProperty("beat.periodCorrection", String.valueOf(clock.periodCorrection)));
      clock.maxCorrectionShare = Double.parseDouble(System.getProperty("beat.maxCorrection", String.valueOf(clock.maxCorrectionShare)));
      clock.tempoSwitchChecks = Integer.parseInt(System.getProperty("beat.tempoSwitchChecks", String.valueOf(clock.tempoSwitchChecks)));
      clock.octaveSwitchChecks = Integer.parseInt(System.getProperty("beat.octaveSwitchChecks", String.valueOf(clock.octaveSwitchChecks)));
      boolean useClock = detector.equals("clock");
      float[] block = new float[BUFFER_SIZE];
      String id = wav.getName().replace(".wav", "");
      try (PrintWriter out = new PrintWriter(new File(outDir, id + ".txt"))) {
        int detections = 0;
        double secondsPerCall = 1.0 / LOGIC_RATE_HZ;
        for (double t = 0; t < samples.length / sampleRate; t += secondsPerCall) {
          int completeBlocks = (int) (t * sampleRate) / BUFFER_SIZE;
          if (completeBlocks < 1) continue;
          int blockStart = (completeBlocks - 1) * BUFFER_SIZE;
          System.arraycopy(samples, blockStart, block, 0, BUFFER_SIZE);
          boolean onset;
          if (useClock) {
            clock.update(block, t);
            onset = clock.isBeat();
          } else {
            beat.detect(block);
            onset = beat.isOnset();
          }
          if (onset) {
            out.printf("%.4f%n", t);
            detections++;
          }
        }
        System.out.println("[" + detector + "] " + id + " " + detections + " detections"
            + (useClock ? String.format(" (%.1f BPM at the end)", clock.beatsPerMinute()) : ""));
      }
    }
  }

  static float[] readMono(File wav) throws Exception {
    try (AudioInputStream in = AudioSystem.getAudioInputStream(wav)) {
      AudioFormat format = in.getFormat();  // prepare.py writes 16-bit mono
      byte[] bytes = in.readAllBytes();
      int frames = bytes.length / 2;
      float[] samples = new float[frames];
      boolean bigEndian = format.isBigEndian();
      for (int i = 0; i < frames; i++) {
        int low = bytes[2 * i] & 0xff, high = bytes[2 * i + 1];
        int value = bigEndian ? ((bytes[2 * i] << 8) | (bytes[2 * i + 1] & 0xff)) : ((high << 8) | low);
        samples[i] = value / 32768f;
      }
      return samples;
    }
  }
}
