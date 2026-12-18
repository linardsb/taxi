# Finish the 300-line plan cap: re-test the final wording on two real tickets

**Epic**: none (owner brief, 2026-12-18) · **Base**: `chore/plan-cap-300` in each worktree: taxi `5cffc30` on
`3bb5431`, email-hub `2e0e7004` on `d9e83d7c` · **Builds on**: `.claude/plans/plan-cap-300-lines.md`

## Goal
Four small wording fixes went into both planning skills after the last re-test (report `plan-cap-300-lines-report.md`,
Tests added) and were never tried on a ticket. Plan one fresh, real ticket per repo with each worktree's
`piv-plan-implementation` skill, have a different agent check the result against the ticket, and change a skill only
if that check finds a fault in the skill. Then run each changed repo's gate.

## Out of scope
- pushing, the PR, its review and merging (the brief's PR step, after the loop)
- #317's 4-ticket split and the CE-5 plan's two gaps: earlier test outputs, recorded as known limits in the PR body
- the trial plans themselves: they are test outputs in the scratchpad, not committed, not built
- the existing checkouts `cloned_repos/taxi` and `cloned_repos/email-hub`; gilchrist

## Expected size
About 8 lines of skill change: 4 in each planning skill (tasks 7 and 8; `observed`, `git show --numstat` on taxi
`c71ca92` and email-hub `98bec5ba`, 4 added each). `c71ca92` committed 8, set after the fix; `cf292a4` changed it to
6; `7b2386b` restored 8 (review #343 round 2 M1, round 3 M2). Round 1 found the fault that SHARED BLOCKS "no" requires
before any skill change. This plan and
its report are not counted. The review fixes (tasks 11 to 20) are tagged review fixes and not counted either.

## Decisions
- D1: taxi trial is **#320** (staff access log, rider erasure, retention runbook). It is open, its one dependency #316
  is closed, PR #312 merged, and no plan, branch or PR names it (`observed` 2026-12-18: `gh issue view 316` CLOSED;
  `git grep '#320' 3bb5431 -- .claude/plans` hits only #316's and #317's plans, as a later ticket).
- D2: email-hub trial is **#434** (CE-16, FIXED/FILL column widths and gutters). Open, its one dependency #424 is
  closed, no remote branch, and no plan in `.agents/plans/` at `d9e83d7c` covers it (`observed`: `CE-16` hits only
  other tickets' plans; `33.5-multi-column-widths.md` and `53-f9-column-width-budget.md` are older, different scope).
- D3: a split proposal or a `(blocks)` question in a **trial** plan is a test result. The loop's stop rule applies to
  this plan only.
- D4: each planner reads code from an export of its base commit (`git archive`), not `origin/main`, which has moved.
  The skill it follows is the worktree's copy by absolute path, because the export holds the old skill.
- D5: no agent grades its own work: the planner (T1, T3) and the comparer (T2, T4) are different fresh agents; the
  comparer gets only the repo, the ticket number and the output path, never the expected outcome.
- D6: round 1 found one fault in both skills: where a plan does less than, or other than, a line of the ticket, the
  skill gives it no place but a Decision, and the Open-question line has no slot for the ticket's other answer (taxi
  lost #320's "if E1 = protected" branch; email-hub narrowed four lines of #434 as D3, D5, D6). The fix is the same
  wording in section 1 of both skills. Email-hub's lost "R7" was a research miss (the codes are in
  `.agents/plans/converter-epic-slices.md:350-352`), already covered by section 1, so no skill text for it.

## Tasks

Scratch root `S` = `/private/tmp/claude-501/s/580340241476/scratchpad/plan-cap-finish`.

### 1. `S/taxi-base/` (create, generated)
- **Change**: `git archive 3bb5431 | tar -x -C S/taxi-base` from the taxi worktree.
- **Check**: `ls S/taxi-base/services/api` -> present (AC1)

### 1b. `S/email-hub-base/` (create, generated)
- **Change**: `git archive d9e83d7c | tar -x -C S/email-hub-base` from the email-hub worktree.
- **Watch**: `.agents/deferred-items.json` is tracked in email-hub, so the export holds it; check it is there.
- **Check**: `ls S/email-hub-base/.agents/deferred-items.json` -> present (AC1)

### 2. `S/taxi-320-plan.md` (create, by a planner agent)
- **Change**: a `general-purpose` agent follows
  `/Users/linardsberzins/Desktop/cloned_repos/taxi-plan-cap-300/.claude/skills/piv-plan-implementation/SKILL.md` with
  input `#320`. It is told: the base is `S/taxi-base`, read code there, not `origin/main`; use
  `gh ... -R linardsb/taxi` (email-hub: `linardsb/email-hub`), because the export is not a git repo; write the plan or
  split proposal to `S/taxi-320-plan.md` and change nothing else; report as the skill's Report section asks.
- **Watch**: do not tell it the expected outcome or mention #317 or the earlier rounds.
- **Check**: T1 (AC2)

### 3. `S/email-hub-434-plan.md` (create, by a planner agent)
- **Change**: as task 2, with the email-hub worktree's skill, input `#434`, base `S/email-hub-base`, output
  `S/email-hub-434-plan.md`.
- **Check**: T3 (AC2)

### 4. `S/taxi-320-compare.md` (create, by a comparer agent)
- **Change**: a fresh `general-purpose` agent reads the ticket (body, comments, linked docs at the base) and the output,
  and writes every requirement the output lost, quoted from the ticket, and for a split proposal whether each
  requirement has exactly one ticket and the split is sensible.
- **Watch**: give it no section names to look at and no verdict.
- **Check**: T2 (AC3)

### 5. `S/email-hub-434-compare.md` (create, by a comparer agent)
- **Change**: as task 4, for #434, with a spot-check of cited `file:line` against the export.
- **Check**: T4 (AC3)

### 6. Skill fault decision
- **Change**: a skill changes only if T2 or T4 traces a lost requirement or an over-cap plan to the skill's text; a
  fault in the planner's work is reported, not fixed. Round 1 found one (D6): tasks 7 and 8.
- **Check**: D6 names the skill text behind each loss it fixes (AC3)

### 7. taxi `.claude/skills/piv-plan-implementation/SKILL.md` (change, 4 lines)
- **Change**: section 1, after "Inherit, don't re-decide": "The ticket's words bind the same way: where the plan does
  less than, or other than, a line of the ticket (a narrower rule, a filter, another file or layer), that is an Open
  question with the ticket's reading as an option, never a Decision. A question the ticket already asks is carried
  with its default and with what the ticket says happens otherwise."
- **Watch**: do not write `(blocks)` into the rule; the template's own definition decides that (`plan-cap-300-lines.md`
  D4: otherwise `piv-run-full-loop` stops on every ticket).
- **Check**: `grep -c "The ticket's words bind" .claude/skills/piv-plan-implementation/SKILL.md` -> 1 (AC3)
- **Review fixes** (review #343 M1, M2): the template's `Q1 (blocks)` line is defined as only a seam that neither the
  ticket names nor the code has, as `plan-cap-300-lines.md` D4 decided, and a Default does not answer it; the Report
  section points at that line. After handover, Acceptance and Expected size are not edited; a change to them goes under
  the report's Deviations, as `piv-commit` already says.
- **Review fixes** (review #343 round 2 M3): the Q1 line says which seam: a provider seam (an external service, or
  its interface under `packages/shared/src/seams/`, that the code does not have yet), not a test seam.
- **Review fixes** (review #537 round 3 M2): an edit to a task's text after implementation starts also goes under the
  report's Deviations, quoting the line as planned, as `piv-commit` and `piv-review-pr` already assume.

### 8. email-hub `.claude/skills/piv-plan-implementation/SKILL.md` (change, 4 lines)
- **Change**: the same text as task 7, at the same place.
- **Watch**: as task 7.
- **Check**: as task 7, from the email-hub worktree (AC3)
- **Review fixes** (review #343 M1, M2): as task 7.
- **Review fixes** (review #343 round 2 M3): as task 7, with email-hub's own wording for a provider seam.
- **Review fixes** (review #537 round 3 M2): as task 7.

### 9. Round 2 (re-test, once)
- **Change**: copy round 1's four outputs to `-r1` names, then re-run tasks 2 to 5 with fresh agents and the round-1
  prompts word for word. Neither planner nor comparer is told of round 1 or the fix. What still fails is reported;
  no second fix.
- **Check**: T1 to T4 on round 2 (AC2, AC3)

### 10. `.claude/reports/plan-cap-300-finish-report.md` (create, about 80 lines)
- **Change**: `piv-implement`'s report: per repo and round the ticket, the output path, its line count and wrap check,
  the comparer's lost requirements quoted, pass or fail, the skill change, the gate results.
- **Check**: AC4

### 11. taxi `.claude/skills/piv-run-full-loop/SKILL.md` (review #343 M1)
- **Change**: the STOP line stops on a question marked `(blocks)` as the template defines it; a Default does not
  answer it, and other questions carry a Default the build follows.
- **Check**: `grep -c "a Default does not answer it" .claude/skills/piv-run-full-loop/SKILL.md` -> 1

- **Review fixes** (review #343 round 2 H1, #537 round 2 M1): the Final Summary lists every Open question with the
  Default the build followed, and marks each Default that does less than, or other than, the ticket. The loop does not
  stop on them (`plan-cap-300-lines.md` D4). The STOP line says "provider seam" (round 2 M3).
- **Check**: `grep -c 'Default the build followed' .claude/skills/piv-run-full-loop/SKILL.md` -> 1

### 12. email-hub `.claude/skills/piv-run-full-loop/SKILL.md` (review #343 M1)
- **Change**: as task 11.
- **Check**: as task 11, from the email-hub worktree
- **Review fixes** (review #343 round 2 H1, #537 round 2 M1, M3 wording): as task 11.

### 13. taxi `.claude/skills/piv-fix-review-findings/SKILL.md` (review #343 M3)
- **Change**: rewrap step 2 so "no task asked for" sits on one line and `plan-cap-300-lines.md` task 5's check passes.
- **Check**: `grep -c "no task asked for" .claude/skills/piv-fix-review-findings/SKILL.md` -> 1

### 14. email-hub `.claude/skills/piv-fix-review-findings/SKILL.md` (review #343 M3)
- **Change**: as task 13.
- **Check**: as task 13, from the email-hub worktree

### 15. taxi `.claude/skills/piv-review-pr/SKILL.md` (review #343 M4, M6; review #537 H2)
- **Change**: the constraint grep also matches `must not` and `leave alone` and applies to both plan formats. Remove
  the two additions no task asked for: the branch-segment report matcher (restore the base text) and the rule for a
  task that points at another file. The log-line exemption stays: task 2 of `plan-cap-300-lines.md` asks for logging
  where `logging-standard.md` requires it.
- **Check**: `grep -c 'leave alone' .claude/skills/piv-review-pr/SKILL.md` -> 1;
  `grep -c 'points at another file' .claude/skills/piv-review-pr/SKILL.md` -> 0 (the last-segment matcher is back,
  below)

- **Review fixes** (review #343 round 2 M2; #537 round 2 M2): match the report on the head branch's last segment
  again, as email-hub's skill does, because the base glob finds no report for a prefixed branch and the scope pass
  then skips. In the scope pass, a task edited after planning is judged against its line as planned, quoted in the
  report's Deviations.
- **Check**: `grep -c 'last segment' .claude/skills/piv-review-pr/SKILL.md` -> 1;
  `grep -c 'line as planned' .claude/skills/piv-review-pr/SKILL.md` -> 1
- **Review fixes** (review #343 round 3 M1; #537 round 3 M1): the matcher takes the branch from `gh pr view`
  in the same command, since nothing sets `BRANCH` and an unset one lists every report. A task edit with no
  Deviations quote is judged against the plan as first committed on the branch.

### 16. email-hub `.claude/skills/piv-review-pr/SKILL.md` (review #343 M4; review #537 H2)
- **Change**: as task 15, except the report matcher, which was already there at `d9e83d7c` and stays.
- **Check**: the first grep of task 15 -> 1; `grep -c 'points at another file'` -> 0

- **Review fixes** (review #537 round 2 M2): as task 15's second half.
- **Check**: `grep -c 'line as planned' .claude/skills/piv-review-pr/SKILL.md` -> 1
- **Review fixes** (review #343 round 3 M1; #537 round 3 M1): as task 15's round-3 line; this replaces the matcher
  that was already there at `d9e83d7c`.

### 17. taxi `.claude/skills/piv-commit/SKILL.md` (review #343 M5)
- **Change**: each edit to a task's text is also listed under the report's Deviations with the line as planned.
- **Check**: `grep -c "quoting the line as planned" .claude/skills/piv-commit/SKILL.md` -> 1

- **Review fixes** (review #537 round 2 M2): says `piv-commit` writes that Deviations entry itself.

### 18. email-hub `.claude/skills/piv-commit/SKILL.md` (review #343 M5)
- **Change**: as task 17.
- **Check**: as task 17, from the email-hub worktree
- **Review fixes** (review #537 round 2 M2): as task 17.

### 19. taxi `.claude/skills/piv-implement/SKILL.md` (review #537 H2)
- **Change**: remove "add no test the table does not list" and "Take expected values from the table, never from what
  the code returns"; no task of `plan-cap-300-lines.md` asks for them.
- **Check**: `grep -c "add no test\|Take expected values" .claude/skills/piv-implement/SKILL.md` -> 0

- **Review fixes** (review #343 round 2 H2): also remove "where a task's Watch line forbids the shape its Change line
  sketches, Watch wins and you say so under Deviations"; no task asks for it.
- **Check**: `grep -c 'Watch line forbids' .claude/skills/piv-implement/SKILL.md` -> 0

### 20. email-hub `.claude/skills/piv-implement/SKILL.md` (review #537 H2)
- **Change**: as task 19.
- **Check**: as task 19, from the email-hub worktree
- **Review fixes** (review #343 round 2 H2): as task 19.

## Tests
**Seams**: the planning skill as an agent reads it; the comparer's reading of the ticket.
**Set-up**: task 1's exports; outputs only under `S`.

| # | Seam | Behaviour | Expected value | Source of the value |
|---|---|---|---|---|
| T1 | taxi planning skill on #320 | plan or split proposal | `wc -l` 300 or fewer; non-table lines 120 chars or fewer, table rows 250 or fewer | brief, TEST; skill section 3 |
| T2 | comparer on T1 | requirements of #320 lost | none, or in a split every requirement in exactly one ticket and the split sensible | brief, TEST |
| T3 | email-hub planning skill on #434 | as T1 | as T1 | brief, TEST; skill section 3 |
| T4 | comparer on T3 | requirements of #434 lost, including its conventions table | as T2 | brief, TEST |

The length checks are `wc -l <file>` and `awk '!/^\|/ && length>120 || /^\|/ && length>250' <file> | wc -l` -> 0.

## Acceptance
- [ ] AC1: both exports exist at the named bases (task 1 check)
- [ ] AC2: each trial output is within the cap (T1, T3)
- [ ] AC3: no requirement lost, or a sensible split; after at most one fix and re-test, what still fails is reported
  (T2, T4)
- [ ] AC4: the report holds each repo's result and both output paths (task 10)
- [ ] taxi: `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build
  --force --concurrency=4` is green
- [ ] email-hub (a file there changes, task 8): `.claude/skills/piv-create-pr/scripts/record-gate.sh` with
  `/opt/homebrew/opt/node@22/bin` first on `PATH` exits 0

## Coverage
| Task | Guard or behaviour, a few words | Needed by AC | Pinned by test or command |
|---|---|---|---|
| 2, 3 | planner reads the base, not origin/main | AC2 | task 1 and 1b checks, T1, T3 |
| 4, 5 | comparer not told the verdict | AC3 | T2, T4 |
| 7, 8, 11, 12 | a departure from the ticket is a question, listed in the loop's Final Summary | AC3 | T2, T4 on round 2 |
| 9 | one re-test at most | AC3 | T2, T4 |
