# Maths documentation

One page per scene, plus a shared page on how the music becomes numbers. Each page is
plain Markdown with LaTeX maths, and `scripts/gen_math_docs.py` turns the same file into a
web page (maths drawn by KaTeX) and a PDF (typeset by `pdflatex`).

```bash
./scripts/gen_math_docs.py          # build everything into docs-site/
open docs-site/index.html           # or any browser; the maths needs internet for KaTeX
```

## Pages

| File | Covers |
|------|--------|
| `00_audio_analysis.md` | FFT, log bands, normalising, bass/mid/high, beat, smoothing |
| `10_shader_tunnel.md` | fragment shaders, polar coordinates, perspective depth, adaptive resolution |
| `20_torus_knot.md` | parametric curves, torus knots, camera orbit, the beat swell |
| `30_kaleidoscope.md` | ray marching, signed distance fields, kaleidoscopic folds, lighting |
| `40_strange_attractor.md` | dynamical systems, chaos, Euler steps, morphing vector fields |
| `50_fractal_tree.md` | recursion, similarity dimension, symmetry groups, the zoom trick |
| `60_radial_fft.md` | frequency spokes, gain compression, mirrored rays and beat glow |

## Page format

```
---
title: Torus Knot
scene: TorusKnotScene
source: Music_Visualizer_CK/src/scenes/TorusKnotScene.pde
summary: One line for the contents page.
---
## Section heading
Text with inline maths like $x_n$, `code` and **bold**.

$$
\dot{x} = \sigma (y - x)
$$
```

Also supported: `###` sub-headings, `-` and `1.` lists, `>` notes, `|` tables, and fenced
code blocks (keep lines under 78 characters). The script stops with a message on:
non-ASCII characters (no em dashes, no curly quotes; use LaTeX for symbols), a missing front
matter field, or a code line that would run off the PDF page.

Avoid a bare `*` in prose (it starts italics); write multiplication as `\cdot` or `\times`
inside `$...$`.

## Adding a scene

1. Read the scene's code. Write what it does, not what a tidy textbook version would do.
2. Check every number you quote (run the arithmetic; where it comes from a library, ask the
   library). Pages have already caught real bugs this way.
3. Name the file `NN_name.md` with the next free number.
4. Run `./scripts/gen_math_docs.py`, open the PDF, and look at it.

## Conventions

- Plain English first, then the formula. A reader who has not studied maths should be able
  to follow the words and trust the symbols.
- End with a "Try it yourself" list of things to change in the code and observe.
- Use a `> **Worth knowing.**` note for observations that the code does something other
  than its name suggests. These are leads for tuning, not complaints.
