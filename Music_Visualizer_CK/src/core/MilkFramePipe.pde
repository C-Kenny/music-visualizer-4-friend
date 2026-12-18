// One disposable worker per preset. The sketch thread only exchanges buffers.
// Neither pipe I/O nor process startup holds the buffer lock.
class MilkFramePipe extends Thread {
  final int cols, rows;
  final String binary;
  final java.nio.file.Path file;
  final byte[] pending = new byte[2048];
  int[] ready;
  boolean requested, fresh;
  volatile boolean stopped;
  volatile Process child;
  volatile String failure = "Renderer timed out";
  volatile int frameCount;
  // A paused host can go arbitrarily long without asking for another frame.
  long pendingSince;
  boolean outstanding;

  void requestFrame() {
    if (!outstanding) pendingSince = System.nanoTime();
    outstanding = requested = true;
    notifyAll();
  }

  MilkFramePipe(String path, java.nio.file.Path source) {
    this(path, source, System.getenv("MV_MILK_SIZE"));
  }

  MilkFramePipe(String path, java.nio.file.Path source, String sizeSetting) {
    cols = "3840x2160".equals(sizeSetting) ? 3840 :
           "2560x1440".equals(sizeSetting) ? 2560 :
           "1920x1080".equals(sizeSetting) ? 1920 :
           "1280x720".equals(sizeSetting) ? 1280 : "960x540".equals(sizeSetting) ? 960 : 640;
    rows = cols * 9 / 16;
    ready = new int[cols * rows];
    binary = path;
    file = source;
    setDaemon(true);
  }

  synchronized void submit(float[] samples) {
    encode(samples, 0);
    System.arraycopy(pending, 0, pending, 1024, 1024);
    requestFrame();
  }

  synchronized void submitStereo(AudioBuffer left, AudioBuffer right) {
    encodeChannel(left != null ? left : right, 0);
    encodeChannel(right != null ? right : left, 1024);
    requestFrame();
  }

  void encodeChannel(AudioBuffer source, int offset) {
    int count = source == null ? 0 : Math.min(512, source.size());
    for (int i = 0; i < 512; i++) encodeSample(i < count ? source.get(i) : 0, offset + i*2);
  }

  void encode(float[] samples, int offset) {
    int count = samples == null ? 0 : Math.min(512, samples.length);
    for (int i = 0; i < 512; i++) encodeSample(i < count ? samples[i] : 0, offset + i*2);
  }

  void encodeSample(float sample, int offset) {
    int v = (int)(Math.max(-1f, Math.min(1f, sample)) * 32767);
    pending[offset] = (byte)v;
    pending[offset+1] = (byte)(v >> 8);
  }

  synchronized boolean copyFrame(int[] dest) {
    if (!fresh) return false;
    System.arraycopy(ready, 0, dest, 0, ready.length);
    fresh = false;
    return true;
  }

  synchronized boolean unhealthy() {
    return stopped || (outstanding && System.nanoTime() - pendingSince > 5000000000L);
  }

  void shutdown() {
    stopped = true;
    interrupt();
    Process p = child;
    if (p != null && p.isAlive()) p.toHandle().destroyForcibly();
  }

  public void run() {
    // A fast preset switch can cancel this worker before it is scheduled.
    if (stopped) return;
    try {
      // Older mono helpers require exactly one argument. Fail closed on mismatch.
      ProcessBuilder builder = new ProcessBuilder(binary, file.toAbsolutePath().toString(), "--stereo");
      builder.environment().put("MV_MILK_SIZE", cols + "x" + rows);
      builder.environment().put("EGL_PLATFORM", "surfaceless");
      builder.redirectError(ProcessBuilder.Redirect.DISCARD);
      child = builder.start();
      if (stopped) return; // finally closes a child started during cancellation.
      byte[] pcm = new byte[pending.length];
      byte[] raw = new byte[cols * rows * 4];
      int[] back = new int[cols * rows];
      java.nio.IntBuffer pixels = java.nio.ByteBuffer.wrap(raw).order(java.nio.ByteOrder.LITTLE_ENDIAN).asIntBuffer();
      try (java.io.DataInputStream input = new java.io.DataInputStream(child.getInputStream());
           java.io.OutputStream output = child.getOutputStream()) {
        while (!stopped) {
          synchronized (this) {
            while (!requested && !stopped) wait();
            if (stopped) break;
            System.arraycopy(pending, 0, pcm, 0, pcm.length);
            requested = false;
          }
          output.write(pcm);
          output.flush();
          if (input.readInt() != 0x4d4c4b31) {
            failure = "Bad frame header. Rebuild helper";
            break;
          }
          input.readFully(raw);
          pixels.rewind();
          for (int row = rows-1; row >= 0; row--) pixels.get(back, row*cols, cols);
          synchronized (this) {
            int[] recycle = ready;
            ready = back;
            back = recycle;
            frameCount++;
            fresh = true;
            outstanding = requested;
            if (requested) pendingSince = System.nanoTime();
          }
        }
      }
    } catch (IOException unavailable) {
      failure = child == null ? "Cannot start renderer" : "Renderer stopped or short frame. Check helper version";
    } catch (InterruptedException cancelled) {
      // Scene exit or preset change.
    } finally {
      shutdown();
    }
  }
}
