# Lead handoff (living document)

## 2026-12-18 local candidate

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
