# Approved MilkDrop presets

**Decision (2026-12-18, the user):** the MilkDrop scene takes community
presets only from one folder of approved presets, `<user data>/milkdrop/approved/`.
Our own presets in `data/milkdrop/` (the bundled ten and the scene ports in
`Our scenes/`) are always shown as well.

## What "approved" means

A preset is approved when, in triage (`tools/milkplay/triage`, see
`documentation/handoff/milkdrop_triage.md`), it drew a picture on the engine
the app ships with, **projectM 3.1.12**, hearing the same generated reference
track as every other preset. That is the buckets `ok`, `dim`, `static` and
`slow`. Left out: `black`, `shader_error`, `load_error`, `crash`, `timeout`.

First build (2026-12-18), from 10,389 triaged presets:

| | Presets |
|---|---|
| Approved | 9,203 |
| Left out (draw nothing on 3.1.12) | 1,200, about 1 in 9 |

By origin: 8,669 from projectM's Cream of the Crop
(`github.com/projectM-visualizer/presets-cream-of-the-crop`), 497 from the
Milkdrop original pack (`github.com/projectM-visualizer/presets-milkdrop-original`),
37 from the user's downloaded martin and Yohei Nishitsuji packs (no git origin,
recorded as a local folder).

## Why

- **No black screens at a show.** About 1 in 9 community presets draws
  nothing on our engine. Paging past them live looks broken. 9,203 working
  presets is plenty to work with; if we need more, the left-out ones are the
  pool (engine upgrade, fixes), see "Revisit".
- **One known set.** The scene shows exactly what was checked. Presets added
  or edited later in the source folders do not reach the show until they are
  triaged and approved again.
- **Always traceable to the original.** The folder holds byte-for-byte
  copies. `SOURCES.tsv` beside them names, for every copy, the original file,
  its SHA-256, the collection's origin, and the triage engine, bucket and
  date. Originals are never edited: to change a preset, change or replace
  the original, rerun triage, rebuild the folder.
- **Licence.** Community presets stay their authors' (Cream of the Crop: the
  authors keep copyright). The approved folder is built on each machine and
  is gitignored, like skyboxes: never commit it, ship it or put its pictures
  in public material without the author's permission.

Rejected: reading the source folders in place with broken ones hidden. It
works (`triage.tsv` and `B` still do this with `MV_MILK_LIBRARY=all`) but the
show would change whenever a source folder changes, and nothing records which
exact files were checked.

## How to build or rebuild it

```bash
# 1. triage (resumable; only new or changed presets run again)
python3 tools/milkplay/triage/triage.py --helper .docker-out/milkplay/renderer \
  --textures Music_Visualizer_CK/milkdrop/textures --jobs 4 <preset folders>
# 2. copy the presets that draw into the approved folder, with SOURCES.tsv
python3 tools/milkplay/triage/approve.py      # --to <user data>/milkdrop/approved elsewhere
```

`approve.py` builds into `approved.new` and swaps it in, so a failed run
leaves the old folder intact. It refuses presets whose file changed since
triage (SHA-256 differs). The images a pack keeps beside its presets are
copied too.

In the app: present `approved/` means approved-only. `MV_MILK_LIBRARY=all`
reads the user folder and `MV_MILK_DIR` folders as before (debugging, triage);
the approved copies are then skipped so nothing shows twice.

## Revisit when

- **The engine changes.** If the app moves to projectM 4, triage with it and
  rebuild with `approve.py --engine projectm-4.1.8`: it draws many presets
  3.1.12 cannot, and fails a few that 3.1.12 draws.
- **We need more presets.** The 1,200 left out are the pool: projectM 4,
  load-time fix-ups (for example split per-frame lines), or a second pass with
  a longer clip for slow starters (`triage.py --recheck`).
- **The dim ones disappoint.** `dim` is approved because many presets are
  dark by design. If a venue finds them too dark, approve only `ok`.
- **An author gives permission**, so a preset could be bundled in
  `data/milkdrop/` and shipped.
