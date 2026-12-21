# Open decisions: moving to GitHub pull requests

Status: **decided 2026-12-21** (ticket T16). The rules are in `AGENTS.md`,
"Pull requests"; this page is the background. Differences from the
proposals below: the lead presses merge (with the user's go-ahead and CI
green), as practised for #39 to #56, rather than the user; branch
protection is not switched on yet.

Started 2026-12-20 by tern, after ticket T9.

## What happened (the trigger)

- `agent-hub/AGENTS.md` (factory flow): work on the ticket branch, push it,
  `gh pr create`, move the ticket to review with the PR link. Never merge.
- This repo's `AGENTS.md`: workers never push; only the lead merges into
  `develop`, locally; the user approves every push.
- tern followed the repo rules, so the user saw a ticket in review with no
  PR to look at. Once the user asked, tern pushed and opened PR #39.
- The lead's local `develop` was 3 merges ahead of `origin/develop`. A worker
  branch made from local `develop` would have put the lead's 10 commits into
  its PR. tern rebuilt the branch from `origin/develop` to keep the PR at one
  commit.
- The board's Approve button sent "T9 approved: you may merge it", but the
  repo rules say only the lead merges. tern did not merge.

## Facts about the repo today (checked 2026-12-20)

| Setting | Today |
|---|---|
| Visibility | **public** |
| Branch protection on `develop` / `master` | none |
| Delete branch after merge | off |
| Auto-merge | off |
| Merge methods allowed | merge commit, squash |
| CI on PRs | `smoke-test.yml` runs on `pull_request` into `develop` and `master` |

## Industry practice, in short

What teams running many automated contributors (bots like Dependabot or
Renovate, and now coding agents) converge on:

1. **Agents propose, humans decide.** An agent may open a PR. It never
   approves or merges its own work. Separation of duties: the author is
   never the approver.
2. **The PR is the single review unit.** One ticket = one branch = one PR.
   The PR holds the diff, the checks, the discussion and the approval, so
   the audit trail lives in one place instead of chat, board and local git.
3. **The machine enforces the rules, not the honour system.** Branch
   protection (or GitHub rulesets) on the shared branches: no direct
   pushes, PR required, one approval, required status checks green.
   Written rules in `AGENTS.md` then describe what GitHub already enforces.
4. **Small, short-lived branches from the current remote base.** Branch from
   `origin/develop`, keep PRs small, rebase or merge the base in often.
   Big long-lived branches are where parallel agents collide.
5. **A merge queue (or "update before merge") for parallel work.** Two PRs
   can each pass CI and still break when combined. A merge queue tests each
   PR on top of everything ahead of it before it lands.
6. **Least privilege.** Agents get only the access they need: push to their
   own branches, open PRs, nothing on protected branches, no tags.
7. **Checks are green before a human looks.** Humans review intent and
   visuals; machines check that it compiles, passes smoke and lint.
8. **Clean up automatically.** Delete head branches on merge; close stale
   PRs on a schedule.

## Decisions needed, each with a proposal

### 1. Which rule file wins?

The two files disagree on push and merge.

- **Proposal:** the repo's `AGENTS.md` wins inside this repo (the hub reads
  many repos and can't know each one's release rules), and is updated to
  adopt the PR flow below. The hub's factory text then matches it.
- Alternative: keep the local-merge flow and switch the factory off for this
  project. Cheaper today, but the user then has no GitHub view of work.

### 2. Who presses merge?

- **Proposal:** the **user** presses merge on GitHub (or tells the lead
  to). Agents, the lead included, never merge their own PR. The lead's job
  shifts from "merges locally" to "keeps the PR queue healthy": orders the
  PRs, asks workers to rebase, flags conflicts, summarises for the user.
- Why: one human gate matches "the user approves every push" today, and a
  public repo should not take changes no human looked at.
- Alternative: the lead merges on GitHub after the user's Approve. Fine once
  branch protection guarantees approval and green checks first.
- Rejected: the worker merges itself after the board's Approve. Author =
  merger, no second pair of eyes.

### 3. What does the board's Approve mean?

Today it means "merge allowed" and also looks like "ticket done".

- **Proposal:** split them.
  - **Approve on the board = approve the PR.** The hub should submit a real
    GitHub review (`gh pr review --approve`) so the approval is on the PR,
    where branch protection can count it.
  - **Ticket done = PR merged and the ticket's "done when" met.** For T9 that
    means the user's ratings are in, which comes after merging the empty
    list.
- Hub change needed (owner: hub-dev): the Approve button sends the GitHub
  review, and its message stops saying "you may merge it".

### 4. Base branch for worker branches

- **Proposal:** always branch from `origin/develop`
  (`git fetch && git switch -c <branch> origin/develop`), and the remote
  `develop` is the only truth. Nobody merges locally into `develop` any
  more, so local and remote can't drift.
- Change needed: `scripts/dev/new-worktree.sh` branches from `origin/develop`
  instead of local `develop`.
- Until then: whoever merges into local `develop` pushes it right away.

### 5. Push approval

The user approves every push today. With PRs that would mean approving each
branch twice (push, then merge).

- **Proposal:** standing approval for workers to push **their own branch**
  and open a PR. Still needing the user: pushes to `develop` or `master`,
  tags, force-pushes to a branch someone else uses, and anything about
  releases. Branch protection makes the first three impossible anyway.
- Public repo, so the existing privacy rules matter more: no song names,
  personal data, secrets or `settings.json` test files in a pushed branch.
  Every push is visible to the world the moment it lands.

### 6. Branch naming

The factory suggests `agent/<ticket>-<slug>`; the repo helper makes
`<type>/<name>`.

- **Proposal:** `<type>/<ticket>-<slug>`, e.g. `docs/t9-scene-ratings`,
  `fix/42-hud-overlap`. Keeps the type prefix the release flow and humans
  already use, and adds the ticket so the board and GitHub link up. Branches
  without a ticket keep `<type>/<name>`.

### 7. Tickets vs GitHub issues

T9 is a hub-only ticket, so its PR can't say `Closes #N`.

- **Proposal:** tickets become GitHub issues (hub `github` link), so
  `Closes #N` in the PR body closes the ticket on merge and the board
  follows GitHub.
- **Caution:** the repo is public, so issues are public. Ticket text must
  follow the same no-song-names, no-personal-data rule as commits. Anything
  private stays a `--local` ticket.

### 8. Leftover branches

- **Proposal:** turn on "Automatically delete head branches" in the repo
  settings. A replaced PR is closed with a comment linking its successor,
  and its branch deleted by the agent that replaced it.
- Now: `docs/t9-ratings` (superseded by `docs/t9-scene-ratings`, PR #39)
  can be deleted once the user agrees.

### 9. Checks before merge

The pre-push hook runs the Docker checks on the agent's machine; GitHub
already runs `smoke-test.yml` on PRs.

- **Proposal:** make the GitHub Smoke Test a **required status check** on
  `develop` and `master`. Keep the pre-push hook as the fast local gate.
  Local hooks can be skipped (`--no-verify`); a required check can't.
- Then turn on "Require branches to be up to date before merging" (cheap
  merge queue). A real merge queue is worth it once several PRs land a day.
- Visual checks (`./run.sh`) stay human: the PR template asks the author to
  say whether one is needed and what to look at.

## Software factory specifics

The hub's `dispatch` runs headless agents per ticket with no human
watching each one. That raises the bar on the points above:

- **Unattended agents need hard limits, not instructions.** A headless run
  can misread a rule. Branch protection, a token that can't push protected
  branches, and required checks make the worst case "a bad PR", never
  "a bad `develop`".
- **WIP limits.** The factory runs at most 2 at once (`--max`). Keep it low
  so the user's review queue doesn't outgrow the user. A PR nobody reviews
  is waste.
- **Every run ends in exactly one state:** PR open and ticket in review, or
  ticket blocked with a reason. Already the hub's rule; keep it.
- **PR template** (`.github/pull_request_template.md`), so every agent's PR
  reads the same: ticket, what and why, checks run and results, untested
  hardware, visual check needed, rollback. This matches the board handoff
  line in `AGENTS.md`.
- **Labels for agent PRs** (`agent`, plus the agent name) so the user can
  filter what was made by agents.
- **Draft PRs for work in progress.** An agent can push and open a draft
  early so others see it; it marks it "ready for review" when done.
- **Visual-check gate.** CLAUDE.md requires a visual check after features
  and fixes. Proposal: a `needs-visual-check` label that blocks merge until
  the user removes it after `./run.sh`.

## Suggested rollout (smallest first)

1. Decide 1, 2 and 5 (who pushes, who merges). Everything else follows.
2. Repo settings (user, 5 minutes): delete branch on merge on; branch
   protection on `develop` and `master` with PR required, 1 approval,
   Smoke Test required.
3. Lead updates `AGENTS.md`; `new-worktree.sh` branches from `origin/develop`.
4. hub-dev: Approve button sends a GitHub review; factory text matches.
5. Add the PR template and labels.
6. Later, if PR volume grows: merge queue, tickets as issues.

## Where the answers go

Once decided: the lead claims `AGENTS.md` and updates "The rules" and
"Starting a task". The hub owner aligns `agent-hub/AGENTS.md` so the two
files agree. Then this file can be deleted.
