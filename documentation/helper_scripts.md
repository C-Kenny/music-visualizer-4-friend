
### Getting Vim + Processing 3 working together
- Get Oracle's Java running locally. Processing comes with it's own java installation, we don't want to use this.

  `$ ln -s /usr/lib/jvm/java-8-oracle/jre/bin/java ./java/bin/java`

- Make `processing-java` global:

  `$ sudo ln -s /home/<local_path/processing-3.4/processing-java /usr/local/bin/processing-java`

- Setup `vim-processing` https://github.com/sophacles/vim-processing

  `:make`

### Create video recording (.mp4) of Visualizer using OBS
```
$ obs --startrecording
```

Given that the scene + window capture is setup, this will boot the OBS GUI with
recording started. Use the output (usually in ~/videos) to create a .gif
of the Visualizer.


### Convert OBS captured .mp4 to .gif

```
$ ffmpeg \
  -i music_visualizer_preview.mp4 \
  -r 60 \
  -vf scale=420:-1 \
  music_visualizer_preview.gif
```

### Processing style audit (`.pde` files)

Run the naming/layout audit for Processing sources:

```bash
./scripts/pde_style_audit.sh
```

This reports probable style drift (warnings) and helps keep naming and
formatting consistent as scenes evolve.

### Maths documentation (`documentation/math/*.md`)

Builds the "how the scenes work" website and PDFs from one set of pages:

```bash
./scripts/gen_math_docs.py            # site + a PDF per page + one combined book
./scripts/gen_math_docs.py --no-pdf   # site only
./scripts/gen_math_docs.py --check    # parse every page, build nothing
```

Output goes to `docs-site/` (git-ignored). See `documentation/math/README.md`
for the page format and the checklist for adding a scene.

### Coast data (`scripts/make_coast.py`)

Builds or refreshes one coast file for the Coast Globe scene from real
coastline data (Natural Earth 10m land, public domain, downloaded once into
`scripts/.cache/`):

```bash
python3 scripts/make_coast.py --id japan_honshu --name "Japan - Honshu" \
    --lat 36 --lon 138 --half 9 --globe-lat 20 --globe-lon 90
```

It writes `Music_Visualizer_CK/data/coasts/<id>.json`. If the file already
exists only the outline is replaced, so hand-written colours, life amounts and
biology notes are kept. The scene has two coast slots (`COAST_SLOTS`).

### Frame metrics report (`scripts/frame_report.py`)

The sketch records how smoothly every scene ran (`FrameMetrics.pde`) into
`metrics/` in its user data folder. This summarises a session: scenes ranked
by 95th-percentile frame time, slow and hitch counts, each scene's heaviest
part of the frame, and the slowest frames.

```bash
python3 scripts/frame_report.py            # newest session
python3 scripts/frame_report.py --list     # every session found
```

Details in `documentation/performance_profiling.md`.
