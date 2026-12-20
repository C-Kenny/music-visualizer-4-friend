# MilkDrop render path: why it is blurry and slow, and the fix

Status 2026-12-18: pixels no longer cross the pipe or any Java loop
(shared-memory frames plus direct BGRA upload): 3 to 5 times faster, see
`tools/milkplay/performance.md`. GPU-only sharing (option A) is still
planned, not built.
Per-machine size: `config/performance.env` (see `config/performance.env.example`).

## What happens today

`MilkFramePipe.pde` starts one projectM helper process per preset.

1. projectM renders the preset on the GPU at `MV_MILK_SIZE` (default 640x360).
2. The helper reads the frame back to the CPU (`glReadPixels`).
3. Was: raw pixels went through a pipe (12.5 ms per 1080p frame).
   Now: the helper reads them into a `/dev/shm` file both sides map, and
   the pipe carries only a 4-byte reply.
4. Was: Java flipped rows into an `int[]`, copied it, and `updatePixels()`
   converted every pixel ARGB to RGBA on the render thread before upload.
   Now: the bytes land in a direct buffer on the worker thread and the
   render thread passes them unchanged to `glTexSubImage2D` (GL_BGRA, the
   texture's `invertedY` flag does the flip, mipmaps rebuilt on the GPU).
5. `pg.image()` stretches 640x360 to the screen: 4x on 1440p, so it looks soft.

So yes: MilkDrop is maths and lines, and it should be crisp. It is blurry
only because the frame is rendered small and stretched, and it is small
because every pixel crosses the CPU twice. Steps 2 to 4 are the cost;
projectM itself needs about 0.5 ms a frame at 1440p on the RX 6750 XT
(`tools/milkplay/direct/README.md`).

The separate process was chosen on purpose: a projectM crash or GL hang
kills the helper, not the live show.

## Options, best first

| Option | Copies per frame | Crash isolation | Risk |
|---|---|---|---|
| A. dma-buf share: helper renders into a GPU buffer the JVM also maps | none | kept | Needs EGL image import in Processing's context (GLX on X11) |
| B. projectM in-process (JNI) rendering into a Processing FBO | none | lost | projectM GL state leaks into P3D; a crash ends the show |
| C. Keep the pipe, raise size, async PBO readback, skip the Java flip | 2 | kept | Still bandwidth bound; 1080p ~500 MB/s |
| D. Port each preset to GLSL shaders in Processing (`milk-shader`) | none | n/a | Only our own presets, not arbitrary .milk files |

**Recommendation:** A, with C as the always-available fallback.

- The `milk-share` prototype (`tools/milkplay/share/`) already proved the
  helper side: GBM dma-buf, two processes, 1440p and 4K inside the 144 Hz
  budget, no CPU readback.
- Missing piece: a small adapter that receives the dma-buf fd over a Unix
  socket (`SCM_RIGHTS`), checks size/stride/format, and imports it into the
  *active* Processing context. The prototype showed a separate EGL display
  inside a GLX context crashes Mesa, so the import must use whatever API
  Processing's JOGL context really is (`GLX_EXT_texture_from_pixmap` or
  `EGL_EXT_image_dma_buf_import` + `GL_OES_EGL_image`). Probe it at startup
  and fall back to the pipe if unsupported.
- Sync: helper signals "frame done" after its fence; sketch draws the
  latest finished texture, never waits. Two buffers so neither side stalls.
- Windows needs a different share (D3D11 shared handle / `WGL_NV_DX_interop`),
  so keep C there.

Remaining wins for C: double-buffered PBO readback in the helper so
`glReadPixels` never stalls on the frame just rendered, and a PBO upload in
the sketch so the copy into the driver is asynchronous too.

## Tuning per machine now

If you already have a root-level `performance.env`, move it to
`config/performance.env`. The launchers still read the old file when the
new file is absent.

For a new setup, copy `config/performance.env.example` to `config/performance.env`. `run.sh` and
`show.sh` load it, the shell environment still wins. Today the only
render knob is `MV_MILK_SIZE`; new knobs should use the same `MV_` names
so the future settings UI can read the same file.
