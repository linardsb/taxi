# PR #343 review fixes, round 1

**Review**: `.claude/code-reviews/pr-343-review.md` (0 Critical, 0 High, 6 Medium, 10 Low) · **Also applied here**:
PR #537 (email-hub) H2, which names the same kind of sentence in this repo's `piv-implement`.
Each fix is tagged in `.claude/plans/plan-cap-300-finish.md` (tasks 7, 11, 13, 15, 17, 19) before it was made.
Closing commands ran at 2026-12-18T09:59:46Z on the fixed tree, from the worktree root, against `.claude/skills/`.

## Fixed
- **M1** `(blocks)` has one meaning: the template's Q1 line, a seam neither the ticket names nor the code has
  (`plan-cap-300-lines.md` D4); a Default does not answer it. The Report section and `piv-run-full-loop` point at it.
  `grep -c 'mark no other question so' piv-plan-implementation/SKILL.md` -> 1;
  `grep -c 'a Default does not answer it' piv-run-full-loop/SKILL.md` -> 1. **Not tried on a ticket**: it changes
  what a planner marks (round 2's #320 split marked five: `grep -c '(blocks' taxi-320-plan.md` -> 5).
- **M2** after implementation starts, Acceptance and Expected size stay as approved.
  `grep -c 'stay as approved' piv-plan-implementation/SKILL.md` -> 1. Correction, round 3 M2: `c71ca92` committed 8;
  this fix (`cf292a4`) changed it to 6; `7b2386b` restored 8, the figure `git show --numstat` gives.
- **M3** the phrase sits on one line, so `plan-cap-300-lines.md` task 5's check passes as written:
  `grep -c 'no task asked for' piv-fix-review-findings/SKILL.md` -> 1 (was 0).
- **M4** the constraint grep adds `must not` and `leave alone` and covers both formats:
  `grep -c 'leave alone' piv-review-pr/SKILL.md` -> 1.
- **M5** `piv-commit` lists each edit to a task's text under Deviations, with the line as planned:
  `grep -c 'with the line as planned' piv-commit/SKILL.md` -> 1.
- **M6** (with #537 H2): removal, as `piv-fix-review-findings` step 2 says for text no task asked for. Gone: the
  branch-segment report matcher and the "task points at another file" rule in `piv-review-pr`, and "add no test the
  table does not list" and "Take expected values from the table" in `piv-implement`.
  `grep -c 'points at another file\|last segment' piv-review-pr/SKILL.md` -> 0;
  `grep -c 'add no test\|Take expected values' piv-implement/SKILL.md` -> 0. Kept: the log-line exemption, which
  `plan-cap-300-lines.md` task 2 asks for ("Logging is added where the plan or `references/logging-standard.md` asks
  for it"). Follow-up for a later ticket: the restored `*{branch}*` glob never matches a prefixed branch.

## Not fixed (Lows, reported per the owner's brief)
L1 "SHARED BLOCKS" undefined in the repo · L2 report's "passed" claim (qualified anyway while fixing #537 M1) ·
L3 narrowing through Out of scope · L4 no wrap check in section 6 · L5 "the plan's size" ambiguous · L6 Markdown
deliverables not counted by the size flag · L7 Friction line omits "prefer the lowest count" · L8 template gate line
lacks `COMPOSE_PROJECT_NAME=taxi` · L9 ledger line moves · L10 slice-epic figures untagged. None was appended to an
epic ticket: the brief asks for Lows to be reported, not filed.

## Validation
The gate at the fixed head, the PR body's Validation block and CI are in the PR body after the push.
