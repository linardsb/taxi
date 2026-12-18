# Implementation Report — finish the 300-line plan cap

**Plan**: `.claude/plans/plan-cap-300-finish.md`   **Branch**: `chore/plan-cap-300` in each repo   **Status**: COMPLETE

## Summary
The final wording of both planning skills was tried on one fresh, real ticket per repo: taxi #320 and email-hub #434
(CE-16). Round 1 found one fault in both skills: a plan could narrow or change a line of the ticket as a Decision, and
a question the ticket asks lost its non-default branch. Both skills got the same 4-line rule in section 1. Round 2,
with fresh agents and the same prompts, passed in both repos. No product code changed.

## Tasks completed
- Tasks 1, 1b → base exports at `S/taxi-base` (`3bb5431`) and `S/email-hub-base` (`d9e83d7c`), both checks pass
- Tasks 2 to 5 → round 1 planner and comparer outputs (paths below)
- Task 6 → one skill fault, D6
- Task 7 → taxi `.claude/skills/piv-plan-implementation/SKILL.md` (UPDATE, 4 lines)
- Task 8 → email-hub `.claude/skills/piv-plan-implementation/SKILL.md` (UPDATE, 4 lines)
- Task 9 → round 2 outputs; no second fix
- Task 10 → this report

`S` = `/private/tmp/claude-501/s/580340241476/scratchpad/plan-cap-finish`. Round 1 files were moved to
`/private/tmp/claude-501/s/580340241476/scratchpad/plan-cap-round1` (suffix `-r1`) before round 2, so round 2's agents
could not see them.

## Tests added
No test files: the change is Markdown. Every planner and comparer was a separate fresh agent; the comparers got only
the repo, the ticket number and the output path. Line counts are `wc -l`; the wrap check counts characters (`observed`).

| Round | Repo, ticket | Output | Lines | Comparer: lost / weakened / changed | Result |
|---|---|---|---|---|---|
| 1 | taxi #320 | split into 3 | 295 | 1 / 1 / 4; split "sensible and needed" | pass by the brief's rule; one loss traced to the skill |
| 1 | email-hub #434 | plan | 296 | 1 / 6 / 4; 1 buildability fault | **fail**: a requirement lost |
| 2 | taxi #320 | split into 3 (320a, 320b, 320c) | 300 | 2 / 2 / 5; split "sound", every requirement placed | **pass** |
| 2 | email-hub #434 | plan | 263 | 0 / 8 / 2; 4 buildability faults | **pass** |

Round 1 losses, quoted from the comparers:
- taxi: "If E1 = protected: skip the address null and add tables to the trigger set (the per-ride identity record lands
  in the rehearsal ticket, before the first real ride)" -> absent. The template's Open-question line has a `Default:`
  slot only.
- email-hub: "Closes: R6, and the column-width part of R7" -> absent; the plan's Q4 said the R codes are not in the
  repo, but `.agents/plans/converter-epic-slices.md:350-352` maps them (`observed` in the export). A research miss,
  already covered by section 1, so no skill text for it. The plan also narrowed four ticket lines as Decisions
  (D2, D3, D5, D6 there), with no question.

Round 2 losses: taxi's two are information only ("pilot volume: requests arrive by email or phone", "Metabase").
taxi now carries the E1 branch, but not which ticket owns it ("lands before the first real ride (K10)"). Its changes
are owner questions with the ticket's reading as an option (Q3, Q4, Q12), as the new rule asks.

What still fails after the one re-test (reported, not fixed):
- email-hub: two departures from the ticket are still made as Decisions, not questions: edge spacers stay dropped
  (D1) and `compute_column_width_fractions` is left unchanged for a new `resolve_column_widths` (D2). The new rule was
  followed for Q1 to Q5, not for these two.
- email-hub buildability: B1, a new required `groups` parameter breaks five existing calls in
  `test_column_width_budget.py:198-209`; B2, Q1 is marked `(blocks)` but its default is built; B3, D1 and task 1 give
  different gutter rules; B4, T4 and T5 can fail only on an import error at the base.
- taxi: the comparer asks that 320b's acceptance carry the re-apply contract (idempotent on `users.id`), that 320a and
  320c each get an edge and a failure test, and that the E1 line agree with Q4. Q4's placeholder address would be a
  hard-coded user-facing string.

## Validation results
All `observed`, 2026-12-18.
- **taxi**, before the skill change, on `5cffc30` plus the plan: `COMPOSE_PROJECT_NAME=taxi
  REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`: exit 0, 23
  of 23 tasks, 0 cached; api 1027, dispatch 369, driver 364, shared 340, rider 230, db 70 tests passed. Re-run on the
  final tree and on the committed head before the PR.
- **email-hub**, on `2e0e7004` plus the skill change: `record-gate.sh` (`make check-full`) on Node 22: exit 0,
  `short_gate` false; pytest 9380 passed, 0 failed, 130 skipped; vitest 780 passed.

## Deviations from the plan
- The plan first said 0 skill lines; round 1 found the fault, and the plan was edited in place before the fix: tasks 6
  to 9 and D6 added, tasks 1 and 4 split to one block per file, Expected size set to 8 (`observed`, `git diff --stat`).
- The plan's awk wrap check counts bytes, so a line with `→` can read 122 when it is 120 characters. The counts above
  are characters.
- Both email-hub planners and the round-1 email-hub comparer wrote small read-only corpus scripts under `S`
  (`tools/`, `scripts/`, `tools434/`), outside the one file they were told to write. Nothing in either repo changed.

## Issues encountered
- One planner run took about 21 minutes (email-hub, both rounds).
- Known limits from the earlier rounds, unchanged here: #317's 4-ticket split would by default rewrite stored cash
  rides, against the PRD, and asks the owner first; the CE-5 plan missed one import path, and its cropped reference
  image could report false drops.
