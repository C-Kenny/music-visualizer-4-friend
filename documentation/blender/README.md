# Blender notes

Start with [`../blender_pipeline.md`](../blender_pipeline.md): what the 3D
words mean, how agents build assets for the visualizer, budgets and a
checklist.

Per-asset notes and preview renders:

| Folder | Asset | Generator |
|---|---|---|
| [`ghost_band/`](ghost_band/) | Ghost Band stage kit (drums, cymbals, speakers, mic); file format in `ghost_band/mesh_format.md` | `tools/ghost_band.py`, checked by `tools/ghost_band_check.py` |

Other Blender-made assets without a folder here:

- Astra heart: `Music_Visualizer_CK/data/models/heart_crown.obj`, built by
  `tools/heart_crown.py`.
- Meridian hourglass: `Music_Visualizer_CK/data/meridian/*.obj`. No generator
  script; the likely source `Hourglass.blend` sits outside the repo (see
  "Every asset ships with its source" in the pipeline guide).
