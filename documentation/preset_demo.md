# Two demoscene studies for Preset Lab

The [1989 Union Demo walkthrough, sections 5.1.1 and 5.1.2](https://marincomics.com/project-demoscene-exceptions/chapter-05.html) describes sine distortion on the opening screen and scrolling layers on the menu. Silk applies those ideas to a stack of luminous ribbons. Vault wraps periodic lines around a moving vanishing point. Both effects use original equations and need no external textures.

Try these values with [preset_lab.glsl](../Music_Visualizer_CK/data/preset_lab.glsl). The names below refer to shader inputs.

| Mode | Hue | Density | Twist | Glow | Listen for |
|---|---:|---:|---:|---:|---|
| 0 Vault | 0.53 | 12 | 1.3 | 0.9 | Bass moves rings forward, mids light the rails and treble picks out intersections. |
| 1 Silk | 0.85 | 7 | -1.7 | 0.75 | Bass lifts folds, mids widen them and treble outlines their edges. |

Vault rounds density to an integer so its ribs meet across the angle seam. Silk uses continuous density for the stripes inside each fold. Set twist to zero in Vault to straighten the ribs. Glow zero retains a dim base image.

Both modes read elapsed animation seconds from `uTime`. Integrate speed in the host so changing it does not jump back to a different phase. Pass the actual render target size in pixels to `uResolution`, including any resolution scaling.

## Verification

From the repository root run `glslangValidator --glsl-version 120 -S frag Music_Visualizer_CK/data/preset_lab.glsl`. On hardware check the tunnel at maximum density for shimmer near the center and the ribbon highlights on a bright display. Test both modes at quiet and loud passages.
