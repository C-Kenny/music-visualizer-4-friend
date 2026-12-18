# MilkDrop render path: why it is blurry and slow, and the fix

Status 2026-12-18: research and plan only. The shipped path is unchanged
apart from `performance.env` (see `performance.env.example`).

## What happens today

`MilkFramePipe.pde` starts one projectM helper process per preset.

1. projectM renders the preset on the GPU at `MV_MILK_SIZE` (default 640x360).
2. The helper reads the frame back to the CPU (`glReadPixels`).
3. Raw pixels go through a pipe to the JVM (55 MB/s at 360p, 221 MB/s at 720p).
4. Java flips the rows into an `int[]`, `updatePixels()` uploads them to the GPU again.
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

Cheap wins for C while A is built: render at the display size divided by
`MV_MILK_SIZE`'s choice, upload with `PBO` + `glTexSubImage2D` directly
(no `PImage` pixel loop), and let the helper flip rows on the GPU.

## Tuning per machine now

Copy `performance.env.example` to `performance.env`. `run.sh` and
`show.sh` load it, the shell environment still wins. Today the only
render knob is `MV_MILK_SIZE`; new knobs should use the same `MV_` names
so the future settings UI can read the same file.
