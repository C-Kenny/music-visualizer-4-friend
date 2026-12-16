# Handover: README refresh (2026-12-16)

For the next agent or person picking this up. Read this, then `AGENTS.md`.

## Where it is

- **Branch:** `docs/readme`, worktree `.worktrees/readme`, pushed to origin.
- **Preview:** https://github.com/C-Kenny/music-visualizer-4-friend/blob/docs/readme/README.md
  (hard-refresh: GitHub caches images).
- **Status:** ready for review, **not merged**. The lead merges into `develop`
  once the user signs off. No shared-file claims held.
- **Checks last run (green):** compile, smoke (38 scenes), `speed OriginalScene`,
  lint 0, `gen_controls_doc.py --check`, `gen_scene_list.py --check`, pre-push.

## What the user asked for

The README had grown into a developer/agent manual. Goal: a short, good-looking
page for **users**, with developer and agent material moved out. Show off
three things: the new scenes, that it reacts to **your input** (not just the
music), and **phone control**.

## Done

| Area | Result | Files |
|------|--------|-------|
| README | ~80 lines: scene grid, You play it too, install, controls, phone, guides | `README.md` |
| Full controls | keyboard table generated from `HelpOverlay.pde` (CI checks it) | `documentation/controls.md`, `scripts/gen_controls_doc.py` (was `gen_readme_controls.py`), `.github/workflows/smoke-test.yml` |
| Dev material | run from source, bundled libraries, folder map, dev overrides, tests, preview recipes | `documentation/development.md` |
| Live-show list | moved to the VJ guide | `documentation/guide_vj.md` |
| Scene previews | animated WebP (about 1/4 the size of GIF), headless capture | `media/previews/*.webp` |
| Controller picture | all inputs labelled, coloured A B X Y, triggers shown "behind" with dashed lines | `media/readme/controller-basics.svg`, `scripts/dev/make_controller_basics_svg.py` |
| Input demo | one synced animation: four scenes (Original, Mirror Tide, Astra, Meridian) in a 2x2 grid, one see-through lit-up controller, a third of the width, over the middle | `media/previews/input/you-play-it.webp`, `scripts/dev/input-clip.sh`, `scripts/dev/make_input_overlays.py` |
| Scripted pad | `MV_DEMO_SCRIPT="3:lup,5.5:lleft,8:a,10.5:x"`, on scene time, off unless set | `Music_Visualizer_CK/src/core/DemoInputDriver.pde` |
| Phone picture | real pages from a headless sketch in two phone frames | `media/readme/phone-ui.webp` |
| Changelog | 3.1.0 entry shows the four new scenes | `CHANGELOG.md` |
| Bug fix | Original scene: fin outlines showed through the black pillarbox (P3D strokes beat the depth test). Pillarbox now drawn with depth test off | `src/scenes/OriginalScene.pde` |

## Open: needs the user

1. **Visual check of the Original fix** with `./run.sh` (project rule; only
   when the user says the monitor is free). Push the left stick, watch the
   square's edges.
2. **A B X Y label wording.** Now "effects, per scene". Offered: "tricks,
   different in every scene", "effects, press i", or no action text at all.
3. **Phone UI redesign** (not started, product change). User finds the green
   terminal look hard to love in previews and mentioned mobile-game style
   see-through joysticks and "different UI options". Proposal waiting for a
   yes: a "Touch" layout (floating translucent sticks, big round A B X Y,
   landscape, no tabs), keep "Classic" for operators, a corner toggle.
   Suggested first step: a static mockup page for the user to judge.
4. **Old GIFs** in `media/previews/scene_*.{gif,mp4}` (up to 50 MB each) are
   no longer used by the README. Deleting them only shrinks clones if history
   is rewritten: ask before doing either.

## Open: for the lead at merge

- The branch holds two **code** changes besides docs: `DemoInputDriver.pde`
  (new opt-in mode) and `OriginalScene.pde` (fix). Commits are separate
  (`feat(demo)`, `fix(original)`) if they need to land apart.
- `gen_readme_controls.py` was renamed to `gen_controls_doc.py`; CI step
  updated. Anyone with the old name in muscle memory: see `development.md`.
- `CLAUDE.md` library section was already fixed by the lead on `develop`.

## How to resume

```bash
cd .worktrees/readme && git merge develop        # pick up anything new
python3 scripts/dev/make_controller_basics_svg.py   # edit labels at the bottom, rerun
scripts/dev/input-clip.sh capture OriginalScene,MirrorTideScene,AstraScene,MeridianScene
scripts/dev/input-clip.sh grid .docker-out/capture/OriginalScene \
  .docker-out/capture/MirrorTideScene .docker-out/capture/AstraScene \
  .docker-out/capture/MeridianScene media/previews/input/you-play-it.webp
```

Static scene previews and the phone screenshots: recipes in
`documentation/development.md`, section "README previews".

## Gotchas found on the way

- **Never open a phone page on a port you didn't verify.** A sketch on the
  host may own 8080/8081; opening its `controller.html` drives the live
  session. Run the Docker sketch with `--network host` (it walks to free
  ports) and `curl` the page to check the injected `WS_PORT` first. Use the
  `capture` entrypoint, not `vnc` (password-less VNC on the LAN).
- `controller.html` blocks headless Chrome with `prompt()`: seed
  `vis.nickname`/`vis.pin` in localStorage via DevTools before load (Node 20
  needs `--experimental-websocket`). The admin page shows a PIN and QR: keep
  it out of public pictures.
- Captures always land in `.docker-out/capture/<Scene>/` (`CAPTURE_OUT` is not
  honoured through the entrypoint); a later capture of the same scene
  overwrites the earlier one.
- Older scenes draw debug text in corners: crop `814:458:73:62` for previews.
- GitHub tables always render a header row; use HTML `<table>` for picture
  grids. ImageMagick's SVG renderer is not GitHub's: check SVGs in headless
  Chrome.
- Previews never show song names: captures use the synthetic test beat.

## User preferences learned this session

Minimal text in pictures, no counts that go stale ("See all scenes", not
"60 more"), polished consumer look over terminal look in user-facing
material, show rather than tell (input demo), one image beats four for sync.
