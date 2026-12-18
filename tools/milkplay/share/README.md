# Two-process projectM benchmark

The parent allocates one linear ARGB8888 GBM surface on the Linux render
node /dev/dri/renderD128. It exports a dma-buf, then forks before either
process creates GL state. Each process imports the inherited descriptor
into its own EGL context as a framebuffer attachment.

The parent sends 512 planar stereo PCM samples over a local socket.
The child renders projectM directly into the shared texture and waits
for GPU completion. After acknowledgment, the parent blits the shared
texture into its pbuffer at the same size, waits for GPU completion and
only then allows the next overwrite. This deliberately serial design
does not need a frame queue. The timed path never reads pixels back
to the CPU. Warmup readbacks check for light and motion. The viewport
adjustment in [feedback.hpp](../feedback.hpp) is specific to projectM
3.1.12. See [direct rendering](../direct/README.md) for the reason.

Use the dependencies in the [setup guide](../README.md), plus Linux
GBM and EGL development headers. Run on an idle hardware renderer.
The default input is the bundled reference. Additional arguments should
be absolute paths to trusted files. Do not compile with assertions disabled.

```sh
MV_BENCH_PACED=1 MV_BENCH_FRAMES=720 bash tools/milkplay/share/run.sh
```

The prototype demonstrates a Linux driver path with two native processes.
The live JVM cannot simply inherit this file descriptor after startup.
The next step is a small adapter to receive the descriptor over a local
socket, validate its dimensions, stride and format, and import it using
the actual Processing GL context. Verify support for that context before
choosing an EGL or GLX import mechanism. Keep the existing pipe available.
Test lost contexts, helper death, re-entry and resize, and measure the
actual presentation cadence with effects and overlays enabled. Do not
fork the multithreaded JVM or install benchmark GL wrappers in the app.

## Java consumer experiment

Run `bash tools/milkplay/share/jogl.sh` from the repository root on the
Linux development desktop. Set PREFIX as for the C++ probe. Requires
JDK 21, an X display and Processing's JOGL 2.6 jars with Linux natives.
Set PROCESSING_LIBS to the directory containing these jars if the snap
is absent. No visible window is created. Only the bundled reference runs.

The benchmark starts a separate projectM producer and replaces the parent
with a disposable JVM. The GPU buffer and control socket survive exec.
Java supplies synthetic stereo audio and waits for a completion byte.
JOGL blits the shared image down to a 320x180 offscreen target and
finishes before allowing the next write. Every tenth image is sampled
for light and changes. This is a compatibility check, not a frame-rate
measurement. The 1440p and 4K inputs each passed with 18 lit samples and
17 changes on the RX 6750 XT.

Keep this outside the sketch. Importing an EGL image using a separate
EGL display in a desktop GLX context crashed the Mesa driver in the
test JVM. The probe now requires GLES3 with GL_OES_EGL_image and uses
only the current EGL context and display. Do not force an import if
those checks fail. Processing P3D can use GLX, so this result does not
establish compatibility with its active context. A live design also
needs nonblocking synchronization, fallback and texture cleanup across
scene switches. The existing CPU pipe remains available independently.
