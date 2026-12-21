# Working together: the process for every agent

Several agents work on this repo at the same time. This file is the process that keeps
them from overwriting each other. Read it before your first edit. Project facts (how to
run, scenes, audio) are in `CLAUDE.md`.

## Roles

- **User**: decides what gets built, does visual checks on the real screen, approves pushes.
- **Lead**: one agent at a time. Coordinates tasks, and is the **only one who
  merges into `develop`**. Works in the main folder.
- **Worker**: any other agent. Works only inside its own worktree, on its own branch.

## Branches vs worktrees (short version)

A **branch** is a line of commits. A **worktree** is an extra folder holding a checkout of
the same repo. One repo can have many worktrees, each with a different branch checked out at
the same time. They share one history: a commit made in any worktree is visible to all of
them at once, no push or pull needed.

Without worktrees, all agents share one folder, so switching branches or editing a file
changes it for everyone. With one worktree per agent, every agent has its own files, and git
merges the branches afterwards.

```
music-visualizer-4-friend/            main folder, branch develop    (lead only)
music-visualizer-4-friend/.worktrees/
    astra/                            branch scene/astra             (worker "astra")
    hud-rects/                        branch fix/hud-rects           (worker "hud-rects")
```

Rule of git: a branch can be checked out in only one worktree at a time.

## The rules

1. **One worker, one worktree, one branch.** Never edit files in the main folder or in
   another agent's worktree. Read them if you like.
2. **Only the lead merges into `develop`, through a pull request.** Workers never
   `git merge` into, commit to, push to or reset `develop` or `master`. Workers may push
   **their own branch** and open a PR into `develop` (see "Pull requests").
3. **Commit early and often on your own branch.** Uncommitted work can't be merged and is
   lost if a worktree is removed. A small commit beats a big pile at the end.
4. **Shared files need a claim.** These files are touched by many tasks:
   `Music_Visualizer_CK/Music_Visualizer_CK.pde`, `src/core/SceneRegistry.pde`,
   `src/core/Config.pde`, `CLAUDE.md`, `AGENTS.md`, `CHANGELOG.md`, `run.sh`, `show.sh`,
   `scripts/docker.sh`. Before editing one, post a claim on the board
   (`--task "claim: Config.pde for X"`) and keep the change small. A new scene needs none of
   them except its one registry line (see "Adding a New Scene" in `CLAUDE.md`).
5. **Never use `git stash`.** The stash list is shared by all worktrees, so you could pop
   another agent's work. To set work aside, make a WIP commit on your branch.
6. **No sketch window while the user is at the main monitor.** Use the headless Docker
   checks (`scripts/docker.sh ...`). Only run `./run.sh` when the user asks for a visual check.
7. **No song names, artists or personal data** in commits, screenshots, logs or board posts.
8. **No em dashes** in code, docs or strings. Use a plain hyphen.

## When you are blocked (or about to be)

Blockers happen; staying silent about one is the real failure. Raise it the moment you
know, not when your ETA runs out.

**Blocked** = you cannot make progress without someone else (the user, the lead, another
agent, Docker, hardware). **Waiting** = you can still do useful work meanwhile.

1. **Post it on the board** with all three parts:
   ```bash
   agent-hub post --project music-visualizer --agent <name> --state blocked \
     --task "<what you were doing>" \
     --blocker "WHAT: <what is stuck>. WHY: <cause, with file/line or error text>. FIX: <the solution you propose, and who has to act>"
   ```
   `blocked` alerts the user's desktop by itself.
2. **Message whoever can unblock you directly**: `agent-hub msg --from <name> --to <agent|lead> "..."`.
   If the cause is in another agent's files, tell that agent, not just the lead.
3. **Keep working on whatever is not blocked** and post `waiting` instead, if there is anything.
4. **When it clears, post `working` again**, saying what fixed it, so others know.

**Avoid blockers before they happen:**
- Claim a shared file before editing it (rule 4). If it is already claimed, message the owner
  with the change you need instead of waiting silently or editing over the claim.
- Before starting a task, check `agent-hub status` for an agent already doing it. Two agents
  doing the same work is a blocker waiting to happen.
- Preserve uncommitted files. Ask the owner to commit their work or use a fresh worktree.
- When you see a problem in someone else's work, tell them (`msg`) with the file, line and a
  suggested fix. Don't fix it in their files.

### Standing authorization for local work

Routine, reversible local Git work has project approval. Create your own
worktree and branch, inspect history, commit, resolve conflicts on your
branch and integrate agreed dependencies without asking again. The lead can
combine reviewed branches locally. Keep the lead-only rule for develop and
the existing approval rules for pushes, tags and publication.

Settle claims and technical decisions directly with the owner and lead via
Agent Hub. If an owner is unavailable, isolate the change on a separate
branch and keep testing. Use waiting while useful work remains. Reserve
desktop alerts for cases where nobody can progress. Escalate to the user
for security concerns, fundamental compatibility breaks or material risk
such as losing others' work or disrupting a live show. State the impact,
safe fallback and decision needed. Respect platform permission controls.
If an operation is denied, share the failure with the lead and try a
permitted alternative.

**Lead:** keep `agent-hub watch --project music-visualizer --for lead` running. Answer
`blocked` posts first, before anything else. If the user must decide, ask them right away.

## Starting a task

Workers can create their own worktree after posting a claim. For the repository helper use

```bash
scripts/dev/new-worktree.sh <name> <type>      # e.g. scripts/dev/new-worktree.sh astra scene
```

That makes `.worktrees/<name>` on a new branch `<type>/<name>` from the current `develop`,
and copies the gitignored dev settings (`.devvolume` etc.). Without `.devvolume` a sketch
plays at full volume. Branch types: `scene`, `feat`, `fix`, `perf`, `docs`, `tool`.

Then the worker:

```bash
cd .worktrees/<name>      # do all work from here, with absolute paths or from this folder
agent-hub post --project music-visualizer --agent <name> --parent lead --state working \
  --task "starting: <one line>" --eta 1h
```

The status board (http://127.0.0.1:8765) and its rules are in
`/home/xdd/Documents/code/agent-hub/AGENTS.md`: post at least every 15 minutes and on
every state change; `blocked` alerts the user's desktop.

## Coordinating across tools

Use this file for every client. A managed worktree outside .worktrees/ is fine.
Record its absolute path, branch and base SHA on the same board. Check the
project status and your inbox before claiming work. If a client cannot reach
localhost, have the lead mirror its claim and handoff. A private chat does
not reserve a file.

- Claim the smallest unit (file and function, registry class name or asset
  directory). State the interface you need and who depends on it. Different
  registry lines may proceed in parallel. Use class names in cues.
- If two claims overlap, the first active owner handles the shared edit.
  Agree on signatures or a small prerequisite commit, then continue separate
  callers, assets or tests. Queue a proposed diff for the owner if necessary.
  A missed update prompts a check-in. Only the lead reassigns a stale claim.
- Use separate build outputs, ports and test data. Coordinate GPU benchmarks
  on the board so competing runs do not distort performance results.
- Release claims explicitly at handoff. Include a reproducible failure and
  the smallest decision needed if blocked. Other tasks can continue.

Example board handoff (substitute real values):

    ready | branch@SHA | base SHA | depends on SHA or none | claims released
    changed paths | checks and results | untested hardware | rollback unit

## Processes: who owns what is running

Every visualizer launch is recorded with its owner, so nobody has to ask whose
a process is. Set your board name on **every** command that runs the sketch:

```bash
export MV_AGENT=<your-name>          # once per shell; unset means "user"
MV_PURPOSE="preview Astra for the user" ./run.sh
scripts/docker.sh smoke              # containers are labelled with MV_AGENT too
scripts/dev/procs.py                 # list everything running, with owner and purpose
```

`procs.py` lists desktop runs (`run.sh`), live shows (`show.sh`) and Docker
containers, each with OWNER, NEEDED and PURPOSE:

| NEEDED | Meaning | Who may stop it |
|---|---|---|
| until its owner closes it | a desktop preview (`run.sh`) | its owner; anyone else with `--force` |
| YES - live show, never stop | `show.sh` on stage | its owner only |
| no - exits by itself | a Docker check, removed when it ends | its owner; anyone else with `--force` |

Rules:

- **Stop only your own**: `scripts/dev/procs.py stop <PID|container>`. For someone
  else's it refuses; `--force` stops it and tells the owner on the board. Use
  that only when it is in your way and the owner has not answered.
- **One desktop visualizer at a time** (they fight over the audio device and the
  controller). `run.sh` replaces only its owner's earlier run. If another
  owner's is running it stops and names them. Use the headless Docker checks
  instead, or `MV_REPLACE=1 ./run.sh` (the owner is told).
- **Never `pkill`/`kill` a visualizer by pattern.** Patterns match other agents'
  and the user's runs. Use `procs.py stop` with the exact PID or container.
- "unregistered (probably the user)" means it was started outside these
  scripts: treat it as the user's.
- Docker checks run side by side without clashing, so they need no claim.

The registry lives in `~/.local/state/music-visualizer/procs/` (shared by all
worktrees; dead entries are cleaned up on every call).

## Commits

**While you work, commit as messily as you like.** WIP commits are your
safety net (see "Handing over and taking over"). **Before you post "done",
tidy the branch** into a few logical commits, so develop's history reads as a
list of decisions, not of attempts.

### Messages say why

The code shows *what* changed. Git is the only place that remembers *why*,
and most of what is not in the code lives there: what the user asked for,
the business decision behind it, what was rejected, what is still unknown.

```
fix(table-tennis-3d): serve from in front of the bat, never through it

The user saw the ball start inside the bat on every serve, which is not a
legal serve. Real rules: ball rests on the open palm, is tossed at least
16 cm, and is struck on the way down. The toss is now 16-24 cm and the
bat swings back first, so the strike reads as a hit.

The bat is solid now: face and rim both collide. Rejected: a proper
physics engine (too heavy for a visualizer; faking it looks the same).
Untested: physical controller in serve-receive mode.
```

- **Subject**: a conventional prefix and scope (`fix(worm):`, `feat(astra):`,
  `perf(hud):`), then what changed, short enough to read in `git log --oneline`.
- **Body** (skip it only when the why is obvious): why the change is needed,
  who asked for it, the decision and what was rejected, what is unknown or
  untested. Wrap at about 72 characters.
- **One topic per commit.** A scene change and a core change are two commits.
- No co-author lines, no song names, no em dashes.

### Tidying a branch before "done"

Squash the attempts into logical commits. Rebase needs an editor, which most
agents do not have, so reset and recommit instead:

```bash
git fetch -q; git merge develop                 # first, so the tidy branch is current
git tag tidy-backup-<name>                      # a safety net: the messy history stays reachable
git reset --soft "$(git merge-base HEAD develop)"   # keep every change, drop the commits
git restore --staged .                          # unstage, then commit in logical groups:
git add <files for topic 1> && git commit       # message with a why body
git add <files for topic 2> && git commit
git diff tidy-backup-<name>                     # must print nothing: same code as before
```

Delete the tag once the lead has merged. If the messy branch was already
pushed, push the tidy one under a new name (`<branch>-tidy`) and name it in
your "done" post, rather than force-pushing. **Never rewrite develop or
master**: once something is merged its history is shared.

The lead merges with `--no-ff`, so each branch appears in develop as one
merge with its tidy commits under it. The merge message says what the
branch delivers.

## Staying up to date

`develop` moves while you work. Before handing off, and whenever another branch you depend
on lands, bring it into your branch:

```bash
git merge develop          # from your worktree; fix any conflicts in your own branch
```

Resolving conflicts in your branch means the lead's merge is clean.

## Handing off ("done")

1. All checks pass in your worktree (headless, safe on the main monitor).
   Start with `scripts/test/affected.py`: it reads what the branch changed
   and runs only the checks that covers (a README needs no smoke test, one
   scene needs that scene's smoke, core code gets the full run; `--plan`
   prints the plan). The full set, for core changes and before a merge:
   ```bash
   python3 scripts/check_reserved_names.py
   scripts/docker.sh compile
   scripts/docker.sh smoke --scenes <YourScene>      # or plain smoke for core changes
   scripts/docker.sh speed <YourScene>               # scene changes
   scripts/docker.sh lint
   ```
2. Everything is committed (`git status` is clean), `develop` is merged in, and the
   branch is tidied into logical commits with why-messages (see "Commits").
3. Post `--state done --task "ready to merge: <branch> @ <short sha>, <one-line summary>"`.
   Say what the user should look at visually, if anything.

## Handing over and taking over

Any agent can stop at any moment: out of tokens, out of budget, a crash, the
user switching models. Another agent, maybe from another company, picks the
work up with only what is written down: commits, the board, files in the
repo. Private memory (Claude's memory folder, Codex's notes) is invisible to
everyone else, so anything the next agent needs goes in the repo.

### Leave work so a stranger can continue it

Write the handover you would want to inherit if the author were unreachable
for two months. The test: could someone with none of your context take the
next step within ten minutes, without repeating a dead end?

- **Commit small and often**, WIP commits included (`wip: half-done X, Y not
  wired yet`). You will rarely know when you are about to stop.
- **Every 15-minute board post is a mini-handover**: done, half done, next.
- **Keep `HANDOFF.md` on your branch**: `scripts/dev/handoff.py` writes it.
  It fills in the facts (commits, changed and uncommitted files, your running
  processes, your last post) and leaves you nine questions: goal, state, next
  steps, how to check it, decisions and why, dead ends, traps and unknowns,
  blockers, reuse. Refresh and commit it at each natural break, and whenever
  your budget runs low. `handoff.py --check` says which sections are empty.
- **Say what you did not test** ("physical controller untested", "never seen
  at 144 Hz"). Unknown unknowns are the expensive part of picking up work.
- **Write down rejected approaches**, so the next agent does not "fix" a
  deliberate choice back into a bug.
- If you notice you are near your limit: stop starting things, commit, run
  `handoff.py`, fill it in, commit, post `--state done --task "handing over:
  <branch> @ <sha>, see HANDOFF.md"`.

The lead's own state (what waits on the user, what to merge next) is in
`documentation/handoff/lead.md`; the lead updates it before stopping.

### Taking over someone else's branch

1. **Check it is really stopped**: its last post says so, or it has been
   silent past 15 minutes and does not answer a message (`hub.py msg`).
2. **Ask the lead to reassign the claim** (the lead may decide alone).
3. **Read first**: `HANDOFF.md`, the board history, `git log -p develop..`.
4. **Branch from its tip, do not commit onto it**:
   `scripts/dev/new-worktree.sh <name> <type> <their-branch>`. If the
   original agent comes back, nothing of theirs is overwritten.
5. **Uncommitted work in its worktree**: copy it out (`git diff > file`,
   copy new files) and commit it on your branch. Never reset, clean or remove
   another agent's worktree; the lead does that after the work is safe.
6. Post that you took over, and from which commit.

### Continue, or start again?

Picking up someone else's half-finished work is sometimes slower than
writing it yourself: another style, another approach, things they knew and
did not write down. Stakes here are low, so decide quickly:

- **Continue** when the handover is clear, the checks pass or nearly pass,
  and the approach is one you would defend.
- **Start again** when you cannot explain how it works after reading it for a
  while, or you would change the approach anyway. Then keep what is good:
  their tests, their notes on dead ends, the shared modules they wrote.
  Say on the board that you are restarting and why; nobody takes offence.
- Either way, **read their dead ends first**: they are the cheapest part to
  reuse.

### Build things others can reuse

The swarm pays off when agents build on each other. Before writing something
new, look in `documentation/shared_modules.md`. When you write a piece another
scene could use (a physics trick, a drawing helper, an audio signal), give it
its own file with a plain-words header, add it to that list, and mention it
in your handoff. Project lessons that are not in any one file (traps, gotchas)
go in `documentation/known_issues_and_learnings.md`, never only in your own
memory.

## Pull requests

Decided 2026-12-21 (ticket T16; background in
`documentation/handoff/pr_workflow_decisions.md`):

- One ticket or issue = one branch = one PR into `develop`. Branch from
  `origin/develop`, never from a local `develop`. Name it
  `<type>/<ticket>-<slug>` (e.g. `fix/42-process-launch`); dispatcher
  branches `codex/mv-issue-N` are fine too.
- Workers push their own branch and open the PR (a draft is fine while
  work continues). They never merge, approve their own PR or push tags.
- The PR body lists what changed, the checks run and their results, and
  what was not tested (hardware, visuals).
- The lead merges once CI is green (the Smoke Test workflow; it skips the
  smoke job itself for PRs without app code) and, for visible changes,
  after the user's visual check or go-ahead. Merge commits, not squash,
  so each PR shows as one unit.
- Releases (`master`, tags) only when the user asks for one.
- GitHub deletes a PR's branch when it is merged; the lead removes the
  worktree and the local branch.
- Bugs and features the user files are GitHub issues, shown on the hub
  board. Hub-only tickets (T-numbers) are for internal chores.

## Merging (lead only)

Merge PRs on GitHub (`gh pr merge N --merge`) once CI is green. To test a
batch together first, or for a local-only branch, use an integration
worktree, one branch at a time:

```bash
git merge --no-ff <branch>           # --no-ff keeps the branch visible as one unit in history
python3 scripts/check_reserved_names.py && scripts/docker.sh compile && scripts/docker.sh smoke
```

Test a proposed batch in an isolated integration worktree first. Never
reset a shared checkout to undo a failed test. Leave the failed candidate
intact for diagnosis and start a fresh candidate from the last green SHA
with the failed change and its dependents omitted.
If the branch has a `HANDOFF.md`, remove it in the merge (`git rm HANDOFF.md`
before committing the merge): it describes a branch, and develop is not one.
Move anything still true into the docs first.
After a merge, post on the board so other workers can `git merge develop`.

## Cleaning up

When a branch is merged:

```bash
git worktree remove .worktrees/<name>
git branch -d <type>/<name>          # -d refuses if the branch is not merged: good
```

`git worktree list` shows every worktree and its branch.

## Releases

Release steps (git flow, tags, changelog) are in `CLAUDE.md` under "Releasing". Only the lead
does them, with the user's approval.

### One release can contain several features

1. The lead records the base, ordered branch SHAs, dependencies, owner and
   fallback build on the board. Freeze these SHAs, not development. Later
   commits go to the next batch unless explicitly included and retested.
2. Integrate prerequisites first, then independent scenes. Regenerate the
   scene list once after combining registry edits. Run the handoff checks,
   full smoke, relevant speed comparisons, and a soak for long shows.
   Compare the runtime scene count and rotation with the generated list.
3. Export from the tested commit with `scripts/docker.sh export`. Record
   SHA, checksums, tests and exceptions together. A changed SHA needs a new
   build and verification. A candidate stays local until approved.
4. Rehearse that artifact on the show laptop with the actual output, audio,
   controller and scene transitions. Keep the last working package available.
   If rehearsal fails, use the known-good build and file the failing steps.
   Lead posts the accepted version and any deferred work to the board.
