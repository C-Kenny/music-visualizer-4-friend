// One disposable worker per preset. The sketch thread only exchanges buffers.
// Neither pipe I/O nor process startup holds the buffer lock.
//
// Frames stay as the helper's raw bottom-up BGRA bytes, in three direct
// buffers: the worker fills one, one waits ready, the sketch uploads one.
// The sketch hands its buffer straight to glTexSubImage2D, so the render
// thread does no per-pixel work: no row flip, no ARGB to RGBA conversion,
// no int[] copy. Those loops cost several ms a frame at 1080p and capped
// the usable MV_MILK_SIZE.
class MilkFramePipe extends Thread {
  final int cols, rows;
  final String binary;
  final java.nio.file.Path file;
  final byte[] pending = new byte[2048];
  java.nio.ByteBuffer writing, ready, shown;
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
    writing = frameBuffer();
    ready = frameBuffer();
    shown = frameBuffer();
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

  java.nio.ByteBuffer frameBuffer() {
    return java.nio.ByteBuffer.allocateDirect(cols * rows * 4).order(java.nio.ByteOrder.nativeOrder());
  }

  // Sketch thread: swap in the newest frame, if any. Pointer swap only.
  synchronized boolean takeFrame() {
    if (!fresh) return false;
    java.nio.ByteBuffer previous = shown;
    shown = ready;
    ready = previous;
    fresh = false;
    return true;
  }

  // The frame the sketch owns until its next takeFrame(): bottom-up BGRA rows.
  java.nio.ByteBuffer shownFrame() {
    shown.rewind();
    return shown;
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

  void readFully(java.nio.channels.ReadableByteChannel input, java.nio.ByteBuffer target) throws IOException {
    while (target.hasRemaining()) {
      if (input.read(target) < 0) throw new java.io.EOFException();
    }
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
      java.nio.ByteBuffer header = java.nio.ByteBuffer.allocate(4);
      try (java.nio.channels.ReadableByteChannel input = java.nio.channels.Channels.newChannel(child.getInputStream());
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
          header.clear();
          readFully(input, header);
          if (header.getInt(0) != 0x4d4c4b31) {
            failure = "Bad frame header. Rebuild helper";
            break;
          }
          writing.clear();
          readFully(input, writing);
          synchronized (this) {
            java.nio.ByteBuffer recycle = ready;
            ready = writing;
            writing = recycle;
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
