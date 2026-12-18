# PR #343 review fixes, round 3

**Review**: `.claude/code-reviews/pr-343-review-round-3.md` (0 Critical, 0 High, 2 Medium, 8 Low). Round 3 is the last
review round: **no review has read these fixes**. Each is tagged in `.claude/plans/plan-cap-300-finish.md` (Expected
size; tasks 7, 8, 15, 16) before it was made. Closing commands ran at 2026-12-18T11:15:43Z on the fixed tree, from the
worktree root, against `.claude/skills/`.

## Fixed
- **M1** the report matcher takes the branch from `gh pr view {N}` in the same command, because nothing sets `BRANCH`.
  Probe with the finding's own input, `BRANCH` unset in a fresh shell: the old glob listed 132 entries; the new
  command lists only `plan-cap-300-finish-report.md` and `plan-cap-300-lines-report.md`.
  `grep -c 'BRANCH' piv-review-pr/SKILL.md` -> 0; `grep -c 'split("/") | last' piv-review-pr/SKILL.md` -> 1;
  task 15's checks still hold: `grep -c 'last segment'` -> 1, `grep -c 'line as planned'` -> 1. Same edit in
  email-hub (task 16).
- **M2** the Expected size history now follows the commits: `c71ca92` committed 8, `cf292a4` changed it to 6,
  `7b2386b` restored 8. The 8 carries `observed` with its run: `git show --numstat` gives 4 added lines to
  `piv-plan-implementation/SKILL.md` in taxi `c71ca92` and in email-hub `98bec5ba`.
  Value and noun sweep, after the fix:
  `grep -rn 'about 6\|no earlier figure\|no committed plan\|uncommitted draft' .claude/plans/plan-cap-300-finish.md
  .claude/reports/plan-cap-300-finish-report.md .claude/reports/pr-343-review-fixes*.md` -> one hit,
  `pr-343-review-fixes-round-2.md:13`, which is round 2's record and now carries a round-3 correction on line 15.
  PR body: the same grep -> 0 hits; its round-2 line is updated in this round's body to name round 3.
- From #537 round 3, applied here too because the two repos' skills carry the same text:
  - **M1** with no Deviations quote, the scope pass judges a task against the plan as first committed on the branch:
    `grep -c 'plan as first committed' piv-review-pr/SKILL.md` -> 1. The command it names,
    `git log --diff-filter=A -p -- .claude/plans/plan-cap-300-finish.md`, prints `c71ca92` and the plan as added.
  - **M2** an edit to a task's text after implementation starts goes under Deviations, quoting the line as planned:
    `grep -c "so does an edit to a task's text" piv-plan-implementation/SKILL.md` -> 1;
    `grep -c 'stay as approved'` -> 1.

## Not fixed
- **Lows** L1 to L8, reported per the owner's brief, as are round 2's open Lows and round 1's ten.
