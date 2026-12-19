# Architecture diagrams

Pictures of how the visualizer works, for people and agents new to the code.
Every diagram is [Mermaid](https://mermaid.js.org): plain text inside the
Markdown, so it lives in git, shows up in diffs and is edited like code.
GitHub, GitLab, Codeberg and VS Code (with a Mermaid preview extension) draw
it automatically.

**No Mermaid in your viewer?** Every diagram is also a PNG in
[`images/`](images/), with a plain gallery page,
[`images/index.html`](images/index.html), that opens in any browser.

| Page | Answers |
|------|---------|
| [01 Big picture](01_big_picture.md) | What runs where: the app, its inputs, its outputs, the phones |
| [02 Build pipeline](02_build_pipeline.md) | How `.pde` files become a running program, a `.tar.gz`, a `.zip` or a `.deb` |
| [03 Sound to numbers](03_sound_to_numbers.md) | How music becomes `bass`, `kick.hit`, `beatPhase`, with a worked example |
| [04 Frame loop](04_frame_loop.md) | What `draw()` does every frame, in order, and why logic runs at 60 Hz |
| [05 Phones and network](05_phones_and_network.md) | How a phone joins, controls scenes, and watches the stream |
| [06 Local toolchain](06_local_toolchain.md) | Which Processing runs the sketch, why the project brings its own copy in `.tools/`, Docker for agents |

The maths behind the audio numbers is in [`documentation/math/`](../math/README.md);
these pages show the *flow*, the math pages show the *formulas*.

## Keeping them current

These pages are only useful while they match the code. When you change one
of the things below, update the page in the same change:

| If you change... | Update |
|------------------|--------|
| `run.sh`, `show.sh`, `scripts/build/*`, `docker/*`, `.github/workflows/release.yml` | 02 |
| `Audio.pde`, `AudioAnalyser.pde`, `InstrumentLanes.pde`, `BeatClock*.pde`, `PitchTracker.pde` | 03 |
| `draw()` / `drawFrame()` in `Music_Visualizer_CK.pde`, `PostFXStack.pde`, crossfade | 04 |
| `FeatureFlagServer.pde`, `ControllerWebSocket.pde`, `WebController.pde`, `Streamer.pde`, `web/remote/*` | 05 |
| `scripts/dev/processing.sh`, `scripts/dev/install-processing.sh`, the Processing version anywhere | 06 |
| A new input, output or subsystem | 01, plus the page it belongs to |

Each page starts with a `source:` list of the files it describes.
`python3 scripts/check_architecture_docs.py` checks that every file a page
names still exists, so a rename or move that leaves a page behind is caught.

### PNG copies

After changing a diagram, render the pictures again and commit them with it:

```bash
python3 scripts/render_diagrams.py           # only diagrams that changed (~2 s each)
python3 scripts/render_diagrams.py --force   # everything
python3 scripts/render_diagrams.py --check   # stale? (no browser, used by release checks)
```

It needs Node.js and Chrome/Chromium; the pinned Mermaid CLI is fetched by
`npx` on first use. Pictures are named `<page>--<heading>.png`, so renaming a
heading renames its picture. `images/diagrams.json` holds a fingerprint of
each diagram's text: that is how `--check` knows a picture is stale without
drawing anything. A version tag is refused (pre-push hook and `release.yml`)
while any picture is stale.

Draw.io files saved as `documentation/architecture/*.drawio` are rendered
the same way when the draw.io desktop app (`drawio` command) is installed.

### Writing rules for diagrams

- Put every label in double quotes: `A["Audio.pde<br/>FFT"]`. Unquoted
  parentheses, colons or slashes break Mermaid's parser.
- Use real names from the code (class, method, file) in the label, so a
  reader can search for them.
- One idea per diagram. A second idea gets a second diagram.
- Plain hyphens only, no em dashes (repo rule).
- Preview before committing: VS Code preview, or paste into
  <https://mermaid.live>.

### Wanting draw.io instead?

draw.io imports Mermaid: *Arrange > Insert > Advanced > Mermaid*, paste a
block, and it becomes editable shapes. Good for a one-off poster or slide.
Keep the Mermaid here as the source, so the diagram stays next to the code
it describes and agents can update it as text.
