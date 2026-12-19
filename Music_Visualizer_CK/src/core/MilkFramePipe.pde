// One worker per helper process. A helper that says it can switch (see
// switchTo) serves every preset of one folder; older helpers serve one
// preset each. The sketch thread only exchanges buffers.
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
  final java.nio.file.Path file;       // the preset the helper started with
  volatile java.nio.file.Path current;  // the preset it shows now
  // The helper answered "MLKR": it takes switch blocks (tools/milkplay/renderer.cpp).
  volatile boolean switchable;
  byte[] switchBlock;                  // guarded by this; sent instead of the next sound block
  final byte[] pending = new byte[2048];
  java.nio.ByteBuffer writing, ready, shown;
  boolean requested, fresh;
  volatile boolean stopped;
  volatile Process child;
  volatile String failure = "Renderer timed out";
  // Folder holding textures/ for presets that sample images, or null.
  volatile String dataDir;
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
    this(path, source, settingsMilkSize());   // MilkDrop detail setting; MV_MILK_SIZE still wins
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
    file = current = source;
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

  // Ask the running helper to load another preset in place: about 20 ms
  // instead of about 0.4 s for a fresh helper, and the last picture stays up
  // meanwhile. False when it cannot (older helper, not ready yet, another
  // folder, path too long): the caller starts a fresh helper as before.
  final byte[] SWITCH_MARKER = "MV-MILK-SWITCH-1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
  synchronized boolean switchTo(java.nio.file.Path next) {
    if (!switchable || stopped) return false;
    java.nio.file.Path wanted = next.toAbsolutePath(), now = current.toAbsolutePath();
    if (wanted.getParent() == null || !wanted.getParent().equals(now.getParent())) return false;
    byte[] path = wanted.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    if (path.length > pending.length - SWITCH_MARKER.length - 1) return false;
    byte[] block = new byte[pending.length];
    System.arraycopy(SWITCH_MARKER, 0, block, 0, SWITCH_MARKER.length);
    System.arraycopy(path, 0, block, SWITCH_MARKER.length, path.length);
    switchBlock = block;
    current = next;
    requestFrame();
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

  final int FRAME_IN_PIPE = 0x4d4c4b31;            // "MLK1" + pixels on the pipe
  final int FRAME_IN_SHARED_MEMORY = 0x4d4c4b32;   // "MLK2": pixels in sharedPath
  final int HELPER_CAN_SWITCH = 0x4d4c4b52;        // "MLKR", once, before any frame
  final int SWITCH_RESULT = 0x4d4c4b53;            // "MLKS" + int32: 0 loaded, else failed
  volatile java.nio.file.Path sharedPath;
  volatile boolean usingSharedMemory;  // true once a frame arrived without crossing the pipe

  // One frame of memory shared with the helper, in RAM (/dev/shm) where
  // available. Returns null if it cannot be made: the pipe still works.
  java.nio.ByteBuffer openSharedFrame() {
    try {
      java.nio.file.Path shm = java.nio.file.Paths.get("/dev/shm");
      java.nio.file.Path dir = java.nio.file.Files.isDirectory(shm) && java.nio.file.Files.isWritable(shm)
          ? shm : java.nio.file.Paths.get(System.getProperty("java.io.tmpdir"));
      sharedPath = java.nio.file.Files.createTempFile(dir, "mv-milk-", ".frame");
      // RandomAccessFile, not FileChannel.open: Processing's preprocessor rejects that name.
      try (java.io.RandomAccessFile frameFile = new java.io.RandomAccessFile(sharedPath.toFile(), "rw")) {
        long bytes = (long)cols * rows * 4;
        frameFile.setLength(bytes);
        return frameFile.getChannel().map(java.nio.channels.FileChannel.MapMode.READ_ONLY, 0, bytes);
      }
    } catch (IOException | RuntimeException unavailable) {
      deleteSharedFrame();
      return null;
    }
  }

  void deleteSharedFrame() {
    java.nio.file.Path path = sharedPath;
    sharedPath = null;
    if (path == null) return;
    try { java.nio.file.Files.deleteIfExists(path); } catch (IOException ignored) {}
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
      if (dataDir != null) builder.environment().put("MV_MILK_DATA", dataDir);
      java.nio.ByteBuffer sharedFrame = openSharedFrame();
      if (sharedFrame != null) builder.environment().put("MV_MILK_SHM", sharedPath.toString());
      builder.environment().put("EGL_PLATFORM", "surfaceless");
      builder.environment().put("MV_MILK_SWITCH", "1");
      builder.redirectError(ProcessBuilder.Redirect.DISCARD);
      child = builder.start();
      if (stopped) return; // finally closes a child started during cancellation.
      byte[] pcm = new byte[pending.length];
      java.nio.ByteBuffer header = java.nio.ByteBuffer.allocate(4);
      java.nio.ByteBuffer result = java.nio.ByteBuffer.allocate(4).order(java.nio.ByteOrder.nativeOrder());
      try (java.nio.channels.ReadableByteChannel input = java.nio.channels.Channels.newChannel(child.getInputStream());
           java.io.OutputStream output = child.getOutputStream()) {
        while (!stopped) {
          synchronized (this) {
            while (!requested && !stopped) wait();
            if (stopped) break;
            System.arraycopy(switchBlock != null ? switchBlock : pending, 0, pcm, 0, pcm.length);
            switchBlock = null;
            requested = false;
          }
          output.write(pcm);
          output.flush();
          header.clear();
          readFully(input, header);
          int tag = header.getInt(0);
          if (tag == HELPER_CAN_SWITCH) {
            switchable = true;
            header.clear();
            readFully(input, header);
            tag = header.getInt(0);
          }
          if (tag == SWITCH_RESULT) {
            result.clear();
            readFully(input, result);
            if (result.getInt(0) != 0) {
              failure = "Preset failed to load";
              break;
            }
            header.clear();
            readFully(input, header);
            tag = header.getInt(0);
          }
          writing.clear();
          if (tag == FRAME_IN_SHARED_MEMORY && sharedFrame != null) {
            // Safe without a lock: the helper writes only after our next request.
            sharedFrame.rewind();
            writing.put(sharedFrame);
            usingSharedMemory = true;
            // Both sides hold their mappings now, so drop the name: a crash
            // later cannot leave frame files behind in /dev/shm.
            deleteSharedFrame();
          } else if (tag == FRAME_IN_PIPE) {
            readFully(input, writing);
          } else {
            failure = "Bad frame header. Rebuild helper";
            break;
          }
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
      deleteSharedFrame();
    }
  }
}
