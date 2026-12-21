# Lead handoff (living document)

## 2026-12-20 - GitHub pickup enabled

Use the GitHub issue card directly. T17 was archived when #40 became
the canonical card. Use --local for internal tickets only. Adding a ticket
without --local now creates a GitHub issue and requires publication approval.

On the lead host, mv-issue-pickup.timer runs one sandboxed Codex worker
at a time, checking again one minute after each run. The script lives in
~/.local/lib/agent-hub/mv-issue-pickup.py. It uses Agent Hub's author
permission check, claim lock and owner records. Keep the separate stock
dispatcher off for this project because its default brief includes a push.
Pause new starts with systemctl --user stop mv-issue-pickup.timer.

Open issues with status:todo as their only status and a trusted author
are eligible. Requeue existing claims via Agent Hub's To Do action so
it releases the claim. Inspect the worker checkout, including uncommitted
files, before accepting review. No automatic push, PR or merge.

Test #40 reached review once. Local codex/mv-issue-40 at aaba6ef moves
the example into config/ with a legacy fallback. No PR or merge yet.

## 2026-12-20 - Codex lead board cleanup

Agent Hub assigned lead-codex. Local develop d609c8b includes audio-stalls,
scene-review and hud-polish. Previous lead reported 492 smoke checks passed.
Push requires user approval. Eight old review cards were verified as
ancestors of d609c8b.
After integration, post a final merged status for each worker. Beginning
a done post with "ready to merge" puts it back in Doing on this board.

Local develop d79ddca matched candidate 5d728de exactly. Full smoke passed
8118 checks across 41 scenes. Post-merge compile and 492 quick checks passed.
No push. Check the physical controller, native renderer and display before a show.

- T11 merged locally in e689958. Includes PR #39 head b4e3cd3 and whitespace
  fix 65e4801. All 80 ratings are blank and in registry order. Check the PR
  after an approved develop push before taking any further merge action.
- T12 merged locally in d79ddca. See documentation/preset_lab.md for playback
  precedence. Speed differences were 1.3% MilkDrop and 1.2% Preset Lab.
  Original dirty codex/test-audio at b71669a preserved. Never apply the
  whole .git/test-audio-recovery.SLEAM1I5/changes.patch backup because its
  .gitignore contains scene code.
- T13 merged locally in 33e91d2. Short speed differences were 0.4% NZ and
  0.6% Canada. Visually check arch, kelp, hull waterline, crew and lure entry
  across orbit and snorkel views. See codex/reef-review:HANDOFF.md.
- T14 removed at user request. Keep milkdrop_triage.md for future reference.
- T15 and T16. Hardware retest and PR workflow decisions remain deferred.
  Review docs/pr-workflow-decisions before changing team instructions.
  Keep codex/ideas assets separate from the shipped emblem.

## 2026-12-20 - 3.12.0 released

emblem-claude acted as lead (user asked to release). Merged
scene/halo-emblem 917f3c3 (HaloEmblemScene, a vector redraw of scene 1
true to media/h3_emblem.jpg, a user-made emblem; emblem app icon from
tools/emblem_icon.py, window icon via PJOGL.setIcon in settings()) and
codex/afterglow c5a7b50 (Astra's AfterglowScene, confirmed final by the
afterglow agent; documentation/afterglow.md).

- Full smoke 41 scenes / 492 checks, speed PASS (Afterglow 3.3 %, Halo
  Emblem 2.7 %), lint 0, reserved OK, diagrams OK, export OK. .deb carries
  the hicolor menu icon. Release Build green (Linux, Windows, diagrams),
  Smoke Test green on master and develop, Mirror Code and Mirror Release
  green (develop mirror run cancelled by the shared queue, as in 3.11.2).
- codex/emblem is superseded by scene/halo-emblem (it rewrote scene 1 in
  place): do not merge, can be deleted.
- Left out: docs/claude-hub-post (agent instructions only, not reviewed
  for this release), codex/perf-combined (awaiting hardware retest).
- Open: scene 1 has the same global `w` clash (jumps to the loud Math Wave
  tone); installed .deb launcher icon and Windows icon untested.

## 2026-12-20 - 3.11.0 and 3.11.1 released

scout acted as lead (user asked to release). Bluetooth remotes and media
keys (MPRIS via bundled dbusjava library, documentation/media_keys.md),
pause no longer shuffles to a random song, SceneBufferPool + load-once
shaders (demo soak: 0 scenes making buffers/shaders per visit), licence
notices in every download (data/licenses/).

- Full smoke 39 scenes / 7722 checks, speed PASS (1.7 %), lint 0, soak PASS,
  export OK. Release Build green, both mirrors green. Assets verified to
  contain data/licenses/ and the dbus jars.
- 3.11.1 hotfix (same app): CI library cache key now hashes the bundled
  zips (was fixed processing-libs-v2 and served a cache without dbusjava).
  Release Build, Smoke Test master + develop and both mirrors green.
- New bundled library: every machine running from source needs
  `bash scripts/build/ci-install-libs.sh` once; other agents'
  Docker images need `scripts/docker.sh build`.
- Security pass caught test-run settings.json (1920x1080, 1440p MilkDrop)
  swept into a commit by git add -A; restored before release. Runtime
  files now gitignored.
- Local snap Processing 4.5.8 launcher segfaults in setenv (even
  `processing cli --help`, clean env too), on and off since 2026-12-19
  13:22. Exported builds (show.sh, docker export) are unaffected.
- Open: NZReefScene +40 MB native per visit in soak; Windows media keys
  (SMTC) not started; branch/worktree cleanup proposed to user, awaiting OK.

## 2026-12-19 (evening) - 3.8.0 released

qol-scout acted as lead (user asked to release). Merged feat/milk-shuffle
(MilkDrop shuffle that spreads look-alike presets, A/F skip 10, X random,
Y shuffle; HUD badges share one width) and feat/settings (built on
feat/startup-screen: StartupScene, music library over every drive, green
Swing chooser in MatrixFileChooser.pde, settings engine AppSettings.pde
+ SettingsPage.pde, docs in documentation/settings.md).

- Full smoke 39 scenes / 468 checks, lint 0, reserved OK, export OK.
- First push was blocked by the hook: scene_list.md was stale (new
  StartupScene). Nothing had been pushed, so the local finish was redone
  with the regenerated list inside the release; the tag includes it.
  Lesson: run `python3 scripts/gen_scene_list.py --check` before
  `release finish` whenever a scene is added.
- Open: Windows untested (chooser look, drive list); controller cannot
  drive the Swing chooser window; web panel does not list the new
  settings; no Restart now button; Low quality not tried on the venue
  laptop yet. tool/qol-preview was a throwaway preview branch, can go.

## 2026-12-19 (afternoon) - 3.7.0 released

Claude Loom (scene/claude-loom, ClaudeLoomScene + ClaudeLoomPictures):
music-woven cloth, five picture styles, built-in emblem from Emblem.pde,
bring-your-own pictures in <user data>/loom/ (gitignored in dev). Page:
documentation/claude_loom.md. Also fixed fullscreen (DisplayManager): since
4205ba5 it only resized the window, so KDE kept title bar and taskbar; now
NEWT setFullscreen on the EDT. User confirmed fullscreen and the emblem on
screen; leaving fullscreen again not yet confirmed.

- Full smoke 39 scenes / 468 checks, speed PASS (2.1 %), lint 0, export OK.
  Push with hook 1:27; Release Build green (both builds); Smoke Test green
  on master and develop.
- Release notes now carry the changelog section with screenshots (raw
  links at the tag); earlier releases have empty notes.
- Committed the 3.6.0 lead notes above unchanged (706e697): they were left
  uncommitted on develop and blocked git flow.
- Open: a faint smooth song title drawn outside the loom (third screenshot
  of the session, far end of the cloth), source not found yet; embroidery
  (needle stitching outlines) idea parked.

## 2026-12-19 - 3.6.0 released

User assigned Codex as lead for 3.6.0. Integrated codex/relaunch daf3fd9
on 53cfcba, tested separately at 83a6d59. Release candidate 8050211,
master and tag d6650dd, develop 48b11df all share tree 10e3cd59.
Fallback 3.5.0. [Downloads](https://github.com/C-Kenny/music-visualizer-4-friend/releases/tag/3.6.0).

- Names, lint, compile, docs, launcher and live beat checks passed.
  Rotation matches all 38 entries. Full smoke passed 7524 checks in 208 s.
  All four changed scenes passed 60/144 fps comparisons.
- Linux export took 28 s, stamped push 4.4 s and Release Build 85 s.
  GitHub Actions runs 50431168332 (release) and 50431316359 (mirrors).
- User tested the clock and typing. Final stick fix, stronger lines and
  disabled controller guide were checked headlessly. Physical sticks,
  real midnight and venue hardware remain unverified.
- The controller diagram remains gated off in Config until repaired.
  The removed glass shader can be retrieved from 774becd.
- GitHub asset SHA-256 digests

```
2fc2cb80ef57aa68d170a1455171447ee8c9814e5d59081b538f4d270496d6ea  music-visualizer_3.6.0_amd64.deb
b010cfb83919ce4f5b3ef8afeae0064a248c6dff91a8bb5c55b61d9a67eb30b7  MusicVisualizer-linux-amd64.tar.gz
cdae83e0893badac668e0bedc4bd7e7219477003ce30ea05a2dfeb6ee0736be5  MusicVisualizer-windows-amd64.zip
```

## 2026-12-19 (late night) - 3.4.1 and 3.5.0 released

3.4.1: help screen lists Alt+Enter (3.4.0's Smoke Test failed its
docs-sync check). 3.5.0: build and release speed-ups, all green.

- Push of a release whose smoke + export ran once by hand: 4 s (was ~2
  min). Passes are stamped by git tree + image in .docker-out/stamps/.
- Release Build 1.5 min (was 4.4). Mirrors moved to mirror-release.yml,
  run after it (workflow_run), optional: a failure no longer reds the
  release; re-run by hand with the tag. First real run on 3.5.0 passed.
- .deb is zstd level 3: Debian 12+ / Ubuntu 22.04+ only (user approved);
  README has a Supported systems table.
- Left: Windows still downloads Processing each release (tag runs cannot
  reuse their own caches); Codeberg upload ~1.5 min, now off the path.

## 2026-12-19 (night) - 3.4.0 released

Tagged and pushed (master, develop, tag). Contents: feat/alt-enter
(Alt+Enter = fullscreen), scene/maze-vis (Maze reacts to the music) and a
table tennis fix: the receiver could touch the serve before its bounce
(rally volleys were already faulted; TableTennis3DScene inherits gravity
and rules from TableTennisScene, unlike the Sim Lab port). Full smoke 456
checks, export and pre-push passed. The user asked to release without
waiting for a screen check.

- Still not seen on screen: Alt+Enter, new Maze look, Sim Cube nets,
  OctaveEarth, live-mode app picker (' key).
- Unmerged docs-only branches: codex/ideas, codex/reef-coasts,
  codex/test-audio.
- bug.txt (L3+R3 crash, old 3.1.1 segfault) unverified on current build.

## 2026-12-19 (later) - on develop, not released

All headless checks pass. Seen and approved on screen by the user:
beat-timed MilkDrop switching, Gravity Strings auto show ("amazing"),
PrismCodex letters (framed + gliding take turns, song-title spelling, Y).
Not yet confirmed on screen: Sim Cube table tennis and nets, OctaveEarth.

- MilkDrop: presets change on the beat (W toggles), Geiss tip #1.
- OctaveEarth: sine lookup table (src/core/FastSine.pde), 3.4x cheaper maths.
- Sim Lab / Sim Cube: real table tennis (gravity was missing from flight,
  volleyed serves, instant-loss serves, unaimed shots) and visible nets.
  The main TableTennis3DScene was not checked for the same volley problem.
- Gravity Strings: hands-off show (phrase director, loudness gravity,
  per-instrument plucks); sticks steer only while in use.
- PrismCodex: letters every 16 beats, framed in the ring and from all nodes
  taking turns (X = now); spells the song title once per song (Y = now).
- App picker for live mode (' key) still needs a live test with ./run.sh live.
- Open: Kaleidoscope "needs fixing" note still lacks what is wrong; 8-bit
  trail-fade ghosting (ideas.txt, Geiss tip #2) is a suspect.

## 2026-12-19 - 3.2.0 and 3.2.1 released

Both tagged and pushed; master, develop and tags are on origin. 3.2.0 =
the 3.1.2 candidate plus the MilkDrop scene (feature/milkdrop-controls),
now in LB/RB. Kaleidoscope (needs a fix, note in its file), Hourglass,
Spatial Orbit and Museum are hidden from rotation, code kept. 3.2.1 adds
MilkDrop preset rating: + / - vote, D diamond (favourite), U filter
(all / unvoted / voted / diamonds), all in gitignored files next to the
approved presets (`votes.tsv`, `diamonds.tsv`, `vote-filter.txt`);
`tools/milkplay/votes.py [--diamonds]` reads them. Preset name moved to
a bottom-right HUD badge (`IScene.hudBadgeLines()`). Screen time per
scene: `python3 scripts/scene_time.py` (local only).

- The user is now voting through the 9,203 approved presets to find the
  diamonds. Offered next step, not started: rank unvoted presets from
  triage metrics joined on SHA-256 (`.milk-triage/results.jsonl`).
- Mirror Code fixed the same night: GitHub, GitLab and Codeberg match
  (see known_issues_and_learnings.md). After any history rewrite, run it
  once by hand with accept_rewrite. Ask whether GitLab force push on
  master/develop was switched back off.
- The main checkout has a real copy of `approved/` (scan skips symlinks)
  and a `performance.env` pointing MV_MILK_RENDERER at the worktree helper.
- Open: what exactly is wrong with Kaleidoscope (ask the user); the
  projectM 4 items in documentation/handoff/milkdrop.md.

## 2026-12-18 - 3.1.2 release candidate

Use local develop at merge 48b52d8. Its tree matches export e121e61.
Fallback is tag 3.1.1. No release tag or push yet. Keep changes frozen
until the user confirms the screen check and approves publication.
Run the release steps in CLAUDE.md, date the changelog and verify the
final tagged artifacts. Do not stage unrelated local files.

The local Linux archive, Debian package, SHA256SUMS, captures and test
reports are under .docker-out/3.1.2-rc-e121e61 in the main checkout.
The untagged version is 0.0.0-20261218-e121e61. The optional native
projectM helper requires a separate build. See documentation/preset_lab.md.

- Full input smoke at 70d6911 passed 8118 checks on 41 rotation scenes.
  The subsequent fullscreen fix passed its queue harness. Quick smoke
  passed 492 checks on 4aa2e7b and again after merge. The final packaging
  fix drains dpkg help output. Reserved names, generated list, lint,
  compile, export, 3 cycles on 5 scenes and Maze speed (0.3%) passed.
- 75 scenes, 41 in rotation. Preset Lab is manual. On a fresh Maze
  press 2, then W Space J Space, then S S L W Space W. Wait for each
  move. Check L3+R3, live sound, transitions and display recovery.
  A short soak does not establish long-show stability.
- Keep the separate gallery preview, unfinished audio startup, venue
  LAN and skybox work outside this release. Recovery snapshots live in
  codex/recover, codex/recover-venue-lan and codex/recover-skybox.
  Preserve ignored settings and uncommitted files in older worktrees.
  The earlier candidate notes below are historical.

## 2026-12-18 earlier local candidate

The older release notes below predate 3.1.1. Develop is at 6ee62a2.
Review codex/stable-lab at runtime commit a74c554. The audio follow-up adds live silence gating, kick response and an M overlay. Run bash scripts/test/live-beat.sh and check in-place highlights on beats and continuous motion when Firefox pauses. Application settings,
preset blending, worker stress tests and the isolated GPU probe are in
this candidate. Full smoke passed twice. Keep the desktop on the standard
shader and optional CPU pipe. The JOGL shared image test requires EGL.
Do not load it into the running sketch. See HANDOFF.md before integration.
Visual and laptop checks remain. No publication or develop merge performed.

## Earlier notes

Who this is for: whoever takes over as **lead** next (any model, or a human).
The lead merges into `develop`, keeps the board healthy and makes the calls
workers cannot. Read `AGENTS.md` first; this file is only "where we are".

- **Updated:** 2026-12-16 ~01:30 NZDT, by the Claude Code lead (out of tokens).
- **develop:** `eb2c014`, green (compile, 38-scene smoke, pre-push all pass).
- **Last release:** `3.1.0` (2026-12-15). Next: `3.1.1`.

## Start here (10 minutes)

1. `git log --first-parent --oneline -15 develop`: what landed recently.
2. `python3 ~/Documents/code/agent-hub/hub.py status --project music-visualizer`
   and the board at http://127.0.0.1:8765: who is working on what.
3. Watch the board for the lead (re-arm it every 30 min if your tool times out):
   `python3 -u ~/Documents/code/agent-hub/hub.py watch --project music-visualizer --for lead`
4. `export MV_AGENT=lead`, then `scripts/dev/procs.py`: what is running and whose.
5. Post `--state working` so the workers know there is a lead again.

## What landed in the last session (2026-12-15/16)

All on develop, each merge has why-messages:

- Multi-agent process: `AGENTS.md` (worktrees, claims, blockers, processes,
  handovers, tidy commits), `scripts/dev/new-worktree.sh`.
- Release 3.1.0 (four new scenes, 144 Hz smoothness).
- Table tennis: score at the top (3D), fake ball spin (`scenes/games/BallSpin.pde`,
  issue #38), Sim Lab ball no longer falls through the table, Sim Lab hidden
  from scene cycling (still on the web picker and via `.devscene`), legal 3D
  serve with a solid bat and bat tilt.
- Process ownership: `scripts/dev/procs.py`; `run.sh` no longer kills other
  owners' visualizers.
- Handovers: `scripts/dev/handoff.py`, `documentation/shared_modules.md`,
  lessons in `documentation/known_issues_and_learnings.md`.
- Retro: `documentation/agent_collaboration_retro.md`.

## Waiting on the user

| What | Why it needs them |
|---|---|
| Visual check of the 3D table tennis serve and bat (develop `63f6402`+) | CLAUDE.md rule: user confirms every feature by eye. Not yet confirmed. |
| Review `docs/readme` @ `e10b595` (readme agent) | README rewrite, controls/development docs, input clips, Original-scene pillarbox fix. Ready to merge once approved. |
| Turn on Releases on Codeberg, then `gh run rerun 49512808828 --failed` | 3.1.0's Codeberg release mirror failed only because Releases are switched off there. |
| Optional: Codex `writable_roots` in `~/.codex/config.toml` | Stops Codex asking the user on every commit. Claude's safety check refused to edit it; the user decides. |

## Open work, in suggested order

1. **Merge `codex/astra-30hz` @ `00bb5d3`** when astra posts done: core audio
   tick callback, makes 30 Hz behave like 60 (difference 33% -> 7%). First
   3.1.1 candidate. Core change: full smoke + speed before merging.
2. **Merge `docs/readme`** once the user approves.
3. **Core bug, unclaimed:** `Audio.normalisedAvg()` updates its peak tracking
   every frame, so `analyzer.spectrum` differs between 60 and 144 Hz. Scenes
   whose game logic reads it diverge (table tennis was fixed locally with a
   constant). Fix: update the peaks per audio block or per tick.
4. **Mirror Code jobs fail** on GitLab ("fetch first", queued runs) and
   Codeberg ("already exists" for tags 2.10.0/3.0.0/3.1.0, likely lightweight
   vs annotated). Refs on Codeberg are correct (`git ls-remote`). Cosmetic but
   noisy.
5. **AGENTS.md additions agreed but not written:** "an unanswered proposal is
   not agreement: follow up once, then the lead decides"; "the lead announces
   the release freeze time ahead".
6. **Old worktrees to review** (pre-date this process, may hold unmerged
   work: check each with `git -C <wt> status` and `git log develop..`, never
   delete without backing up): `.worktrees/{audio,fps,refactor,skybox,
   startup-deadline,stems,readme}`, `.claude/worktrees/auto-scene-switch`.
   Unmerged branches: `bugfix/audio-startup-deadline` (parked fix for the
   sound-server stall, known risk), `feature/dynamic-skyboxes`,
   `feature/controls-docs`.
7. **Ticket board:** agent-hub now has tickets (`hub.py ticket ...`), and the
   board is empty. Putting items 1-6 on it is a good first step. (A Beads
   trial was considered; the hub's own tickets may be enough.)

## Ideas offered, not requested

- Sim Lab "Ghost Rally": turn the tuning tool into a show scene (trails of
  past rallies). Only if the user asks.

## Decisions to respect

- Escalate to the user only for security, fundamental breaking or risky
  changes (tags, releases, master, force-push, deleting remote branches).
  Routine git is fine without asking.
- One desktop visualizer at a time; never start `./run.sh` unless the user
  says so (one shared monitor). Use the Docker checks.
- No song names anywhere, no em dashes in the repo.

## Unknowns

- Table tennis serve and bat: never checked with a physical controller or
  at 144 Hz on real hardware; only headless captures and the speed test.
- The process registry has only been exercised by the lead; the other
  agents have not used `MV_AGENT` yet. Containers labelled
  "unlabelled (older docker.sh)" mean an agent has not merged develop.
