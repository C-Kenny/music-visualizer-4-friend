// One disposable worker per preset. The sketch thread only exchanges buffers.
// Neither pipe I/O nor process startup holds the buffer lock.
class MilkFramePipe extends Thread {
  final String sizeSetting = System.getenv("MV_MILK_SIZE");
  final int cols = "1280x720".equals(sizeSetting) ? 1280 : "960x540".equals(sizeSetting) ? 960 : 640;
  final int rows = cols * 9 / 16;
  final String binary;
  final java.nio.file.Path file;
  final byte[] pending = new byte[1024];
  int[] ready = new int[cols * rows];
  boolean requested, fresh;
  volatile boolean stopped;
  volatile Process child;
  volatile String failure = "Renderer timed out";
  volatile int frameCount;
  volatile long lastFrame = System.nanoTime();

  MilkFramePipe(String path, java.nio.file.Path source) {
    binary = path;
    file = source;
    setDaemon(true);
  }

  synchronized void submit(float[] samples) {
    int count = samples == null ? 0 : Math.min(512, samples.length);
    for (int i = 0; i < 512; i++) {
      int v = i < count ? (int)(Math.max(-1f, Math.min(1f, samples[i])) * 32767) : 0;
      pending[i*2] = (byte)v;
      pending[i*2+1] = (byte)(v >> 8);
    }
    requested = true;
    notifyAll();
  }

  synchronized boolean copyFrame(int[] dest) {
    if (!fresh) return false;
    System.arraycopy(ready, 0, dest, 0, ready.length);
    fresh = false;
    return true;
  }

  boolean unhealthy() {
    return stopped || System.nanoTime() - lastFrame > 5000000000L;
  }

  void shutdown() {
    stopped = true;
    interrupt();
    Process p = child;
    if (p != null && p.isAlive()) p.toHandle().destroyForcibly();
  }

  public void run() {
    try {
      ProcessBuilder builder = new ProcessBuilder(binary, file.toAbsolutePath().toString());
      builder.environment().put("MV_MILK_SIZE", cols + "x" + rows);
      builder.environment().put("EGL_PLATFORM", "surfaceless");
      builder.redirectError(ProcessBuilder.Redirect.DISCARD);
      child = builder.start();
      byte[] pcm = new byte[1024];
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
            lastFrame = System.nanoTime();
          }
        }
      }
    } catch (IOException unavailable) {
      failure = child == null ? "Cannot start renderer" : "Renderer stopped or returned a short frame";
    } catch (InterruptedException cancelled) {
      // Scene exit or preset change.
    } finally {
      shutdown();
    }
  }
}
