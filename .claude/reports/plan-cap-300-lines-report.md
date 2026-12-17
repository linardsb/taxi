# Implementation Report — 300-line plan cap in taxi and email-hub

**Plan**: `.claude/plans/plan-cap-300-lines.md`   **Branch**: `chore/plan-cap-300` in each repo   **Status**: COMPLETE

## Summary
Both repos' planning skills now use gilchrist's short structure with a hard cap of 300 lines: over it, the planner
writes no plan and proposes a ticket split. Each repo's own lessons stay in the skill, outside the plan template. Every
skill, command and rule that read the old headings reads the new ones, and old plans still work. No product code
changed.

## Tasks completed
- Tasks 1 to 9, taxi → seven `piv-*` skills, `.claude/system-reviews/REMEDY-LEDGER.md`, `docs/build-playbook.md`
- Tasks 10 to 25, email-hub → seven `piv-*` skills, six planning and preflight commands,
  `.claude/rules/deferred-items.md`, `.claude/system-reviews/REMEDY-LEDGER.md`, `CLAUDE.md`

## Tests added
No test files: the change is Markdown. T1 and T2 were run by agents that did not write the change. The planners saw
only the ticket and an export of the code at the base; their recorded tool calls show no read of an old plan
(`observed`).

| Round | taxi #317 | email-hub CE-5 (#423) |
|---|---|---|
| 1 | split into 3, 110 lines; not counted, see Issues | plan, 298 lines; none missing, but one entry check dropped a design the ticket wants |
| 2 | split into 3, 205 lines; not counted, see Issues | split into 2, 125 lines; three ticket points missed |
| 3 | split into 4, 255 lines; no acceptance criterion lost, split judged sensible | plan, 288 lines; no ticket requirement lost |

Two independent reviews of the skill text followed (14 and 9 findings). The second came after round 3, so the fixes for
it were not tried on a ticket: in the planning skills they are four small wording changes (an AC may point to a task's
Check, which checks apply to a split proposal, the `(blocks)` mark, email-hub's database test command).

What the final comparisons still criticise (no re-test left, so nothing was changed for these):
- **taxi**: the default for cash rides already stored rewrites them to `card`, against the rule that trip records are
  not corrected (`docs/epics/sakta-cab-compliance.prd.md:34`). It is put to the owner as a blocking question, without
  naming that rule. The proof that four tickets is the minimum is wrong: three would fit, close to the cap. One context
  pointer (`docs/research/card-only-payments.md`) is missing.
- **email-hub**: not buildable as written by one line (`export-case-assets.py` lacks its import path), and cropping the
  reference image to today's first section can give false drops later. The ticket's P5 question is narrowed.

## Validation results
All `observed`, 2026-12-17, on the uncommitted trees.
- **taxi**: `pnpm turbo run typecheck lint test build --force --concurrency=4` with `REDIS_TEST_URL` set, at `3bb5431`:
  exit 0, 23 of 23 tasks, 0 cached; api 1027 tests, driver 364, rider 230
- **email-hub**: `record-gate.sh` (`make check-full`) on Node 22, at `d9e83d7c`: exit 0; pytest 9380 passed, 0 failed,
  130 skipped; vitest 780 passed

## Old headings and the 700 cap: hits that stay
**taxi**: no 700-line cap.
- `piv-implement:43,68`, `piv-review-pr:83,91`: say how to read an old-format plan
- `piv-implement-issue:104-114`, `piv-investigate-issue:62`: the root-cause document, not a plan
- `piv-create-pr/scripts/claim-check-labelled.jsonl:48`, `claim-check.test.mjs`: test fixtures
- `.claude/system-reviews/`: history; the ledger has a dated note with the new locators
- `docs/runbooks/driver-device-day.md`, `docs/spikes/04-gps-field-test.md:63`: "Level 4" pointers into old plans

**email-hub**: the only 700-line cap left is `PORTED-FROM-TAXI.md:22`, a record of the import.
- `be-planning:47`, `fe-planning:43`, `parallel-plan:90`, `fe-parallel-plan:91`: these commands keep their own format
- `preflight-check:9`, `fe-preflight-check:9`, `rules/deferred-items.md:9,57`, `piv-commit:25-26`: read both formats
- `piv-implement:46,71`, `piv-review-pr:103,111`: say how to read an old-format plan
- `piv-investigate-issue:61`, `be-validate` and `fe-validate` "Level N": unrelated uses
- `.claude/system-reviews/`: history and renamed locators

## Deviations from the plan
- `docs/build-playbook.md` was not in the first plan: the heading search found it. Now task 9.
- The plan's "21 files" counted tasks, not files. Corrected to 25.
- Size: 1,751 changed lines against about 1,700 expected (`observed`, `git diff --numstat`). The two planning skills
  took 1,508 and the other 23 files 243, where the plan expected about 90.
- Tasks that held two files were split into one block per file, as the new structure asks.
- The slicing guide was first set at about 25 files; the test drafts showed that was too high. Now about 20 files with
  real edits, or about 30 when most are test files or one-line edits.
- Added to both planning skills after the test rounds: a length estimate, what a split proposal holds, and checks that
  no filter drops a case the ticket asks for, every input has a source, and every Check can pass.
- One of taxi's old lessons was wrong and is corrected: `updated_at` is kept by a trigger, not Drizzle's `$onUpdate`
  (`db/src/schema/rides.ts:126-129`).

## Issues encountered
- taxi rounds 1 and 2 are not counted: the template's example row showed `POST /rides` with `cash` → 400, which is one
  of #317's own requirements. The example is now neutral, and round 3 ran on that text.
- email-hub's first gate run failed because the shell's Node 20 lacks `Iterator`. CI uses Node 22, and so did the
  rerun.
- Colima (Docker) and the containers `taxi-db-1` and `taxi-redis-1` were stopped, and were started for taxi's gate.
- One task block per file makes wide mechanical tickets split early: about 50 test files in #317 need only a swapped
  word.
