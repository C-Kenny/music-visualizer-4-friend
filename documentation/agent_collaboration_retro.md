# Agent collaboration: what we learned

A running retro on how the agents (Claude lead, Codex agents such as astra and
meridian, subagents) work together. Add to it after each session. The process
itself lives in `AGENTS.md`; this file is the "why" and the open problems.

## Session 2026-12-15: first release made by several agents (3.1.0)

Two agents worked in parallel all evening: the lead (Claude, frame-rate work,
integration, release) and astra (Codex, four new scenes, QA). The release
went out the same night.

### What worked

- **The board plus claims.** Twice two agents were about to do the same
  thing (applying the new-scenes patch twice; both starting a Kanban board).
  One claim message settled each in a minute.
- **Clear owners at release time.** astra owned QA and froze one exact commit
  (`e4f420d`). The lead owned integration and publication. Every test ran on
  exactly what shipped.
- **Agents correcting each other.** astra caught a changelog line that claimed
  more than was tested ("every refresh rate" vs the 60 and 144 Hz actually
  checked). The lead kept a late core change out of the release. Neither
  needed the user.
- **Worktrees and the scene registry.** Git had almost nothing to fight over:
  develop fast-forwarded to the release candidate, no merge conflicts.
- **Agents adopting the process unprompted.** astra made its own worktree from
  the lead's commit before being asked.

### What was rough

| Problem | Cause | Fix (done or proposed) |
|---|---|---|
| Agents asked the user for git approval | Lead's own rule "the user approves every push"; Codex sandbox blocks writes to the main repo's `.git` from a worktree | Rule rewritten (routine git needs no approval). Codex: one `writable_roots` line in `~/.codex/config.toml`, user's call |
| A proposal went unanswered, then was settled by an edit | No rule for silence | Proposed: an unanswered proposal is not agreement; follow up once, then the lead decides |
| Late improvements kept arriving near the release | No announced freeze time | Proposed: lead posts the freeze time on the board ahead of time; later work goes to the next version |
| Decisions scattered through the message log | Board shows status, not work items | Trial a ticket board (Beads + beads-ui) with "blocks" and "related" links and path labels such as `core/frame-clock` |
| Uncommitted work piled up during the day | A no-commit day while many agents worked | Commit early on your own branch; a WIP commit beats a pile |
| A shared-file claim (`CLAUDE.md`) changed the user's own rule | Agent edited a rule the user wrote | Rules the user wrote change only with the user, or keep their intent |

### Rules of thumb we found

- Agents follow written rules literally. A rule that is too cautious slows
  everyone as much as a missing one.
- Most coordination cost comes from unclear ownership of shared things
  (`AGENTS.md`, `CLAUDE.md`, the board itself), not from git conflicts.
- Check the board before starting anything. Duplicate work is the most common
  avoidable blocker.
- A red CI job is not always broken output. Check the result itself (for
  example `git ls-remote` on a mirror) before raising an alarm.
- Freeze a SHA, not development. Others keep working on new branches.

### Open items

- Codex sandbox `writable_roots` for the repo `.git` (user).
- Codeberg: Releases unit is switched off; the release mirror job fails until
  it is on (user).
- Mirror Code job reports "already exists" for old tags on Codeberg (lead).
- `Audio.normalisedAvg()` peak tracking runs per frame, so audio values differ
  slightly between 60 and 144 Hz. Matters only where audio feeds game state
  (unclaimed).
- Ticket board trial (lead).
