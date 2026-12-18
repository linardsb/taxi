# PR #343 review fixes, round 2

**Review**: `.claude/code-reviews/pr-343-review-round-2.md` (0 Critical, 2 High, 3 Medium, 11 Low). Round 2 is the
last review round: **no review has read these fixes**. Each is tagged in `.claude/plans/plan-cap-300-finish.md`
(tasks 7, 11, 15, 17, 19) before it was made. Closing commands ran at 2026-12-18T10:21:01Z on the fixed tree, from
the worktree root, against `.claude/skills/`.

## Fixed
- **H1** the full loop's Final Summary lists every Open question with the Default the build followed and marks each
  that does less than, or other than, the ticket; the loop still does not stop on them (`plan-cap-300-lines.md` D4).
  `grep -c 'Default the build followed' piv-run-full-loop/SKILL.md` -> 1.
- **H2** "Watch wins" is removed from `piv-implement`: `grep -c 'Watch line forbids' piv-implement/SKILL.md` -> 0.
- **M1** the finish plan's Expected size says 8, set after the fix, and that no earlier figure was committed; the
  finish report and round 1's fix report no longer claim a "value before the fix". Correction, round 3 M2: an
  earlier figure was committed, `cf292a4`'s 6; `c71ca92` committed 8 first.
- **M2** the report matcher matches the branch's last segment again, as a tagged review fix (not an issue): the base
  glob finds no report for `chore/plan-cap-300`, so the new scope pass would skip.
  `grep -c 'last segment' piv-review-pr/SKILL.md` -> 1.
- **M3** `(blocks)` names a provider seam (an external service, or its interface under `packages/shared/src/seams/`):
  `grep -c 'provider seam' piv-plan-implementation/SKILL.md` -> 2.
- Also from #537 round 2 M2 (same text): the scope pass judges an edited task against its line as planned, and
  `piv-commit` writes that Deviations entry. `grep -c 'line as planned' piv-review-pr/SKILL.md` -> 1;
  `grep -c 'quoting the line as planned' piv-commit/SKILL.md` -> 1.

## Not fixed
Round 2's L1 to L11 and round 1's open Lows, reported per the owner's brief. L1 (no reader for "as planned") is closed
in passing by the #537 M2 fix above.
