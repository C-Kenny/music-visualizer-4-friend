// Runs the desktop's own classes on the test input. parity.mjs appends BeatClock
// and FlashLimiter from the .pde files to this file, unchanged, before running it.
import java.io.*;
import java.nio.*;
import java.nio.file.*;

public class Parity {
  static final double TICKS_PER_SECOND = 60;

  public static void main(String[] args) throws Exception {
    Path folder = Path.of(args[0]);
    int sampleRate = Integer.parseInt(args[1]), blockSize = Integer.parseInt(args[2]);
    int width = Integer.parseInt(args[3]), height = Integer.parseInt(args[4]);
    beats(folder, sampleRate, blockSize);
    flashes(folder, width, height);
  }

  static ByteBuffer read(Path file) throws IOException {
    return ByteBuffer.wrap(Files.readAllBytes(file)).order(ByteOrder.LITTLE_ENDIAN);
  }

  static void beats(Path folder, int sampleRate, int blockSize) throws IOException {
    FloatBuffer sound = read(folder.resolve("sound.f32")).asFloatBuffer();
    float[] samples = new float[sound.remaining()];
    sound.get(samples);
    BeatClock clock = new BeatClock(sampleRate);
    ddf.minim.analysis.FFT fft = new ddf.minim.analysis.FFT(blockSize, sampleRate);
    fft.logAverages(22, 4);
    try (PrintWriter out = new PrintWriter(folder.resolve("beats.csv").toFile())) {
      for (int tick = 1; ; tick++) {
        double now = tick / TICKS_PER_SECOND;
        int end = (int) Math.floor(now * sampleRate / blockSize) * blockSize;
        if (end > samples.length) break;
        if (end < blockSize) continue;
        float[] block = java.util.Arrays.copyOfRange(samples, end - blockSize, end);
        clock.update(block.clone(), now);
        fft.forward(block.clone());
        out.print(tick + "," + (clock.isBeat() ? 1 : 0) + "," + clock.beatPeriodSeconds + "," + clock.confidence + "," + (clock.isLocked() ? 1 : 0));
        for (int band = 0; band < fft.avgSize(); band++) out.print("," + fft.getAvg(band));
        out.println();
      }
    }
  }

  static void flashes(Path folder, int width, int height) throws IOException {
    ByteBuffer pixels = read(folder.resolve("frames.rgba"));
    LongBuffer times = read(folder.resolve("times.i64")).asLongBuffer();
    FlashLimiter limiter = new FlashLimiter(width, height);
    int[] argb = new int[width * height];
    try (PrintWriter out = new PrintWriter(folder.resolve("holds.csv").toFile())) {
      while (times.hasRemaining()) {
        for (int i = 0; i < argb.length; i++) {
          int red = pixels.get() & 255, green = pixels.get() & 255, blue = pixels.get() & 255;
          pixels.get();
          argb[i] = 0xff000000 | red << 16 | green << 8 | blue;
        }
        out.println(limiter.decide(argb, times.get()));
      }
    }
  }
}
