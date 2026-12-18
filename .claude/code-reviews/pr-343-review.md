# PR #343 review: chore(skills): cap plans at 300 lines with a shorter template

**PR** https://github.com/linardsb/taxi/pull/343 · **Head** c71ca926819afed3b62832da933263b0935d1c89 · **Base** main @
`3bb543186fa0ffdd1276584b4786dfc71c51f6c1` · round 1 · 2026-12-18

**Recommendation: request changes**, under two Phase 5 clauses: "fixable validation failures" (M3, a plan Acceptance
Check that returns 0) and "undocumented pattern violations" (M6). The counts are 0 Critical, 0 High, 6 Medium, 10 Low. The rewrite
does what both plans ask. Every changed file maps to a plan task, the gate is green, and every PR-body figure I could
check holds. Three problems are worth fixing before merge:
- The `(blocks)` mark that stops `piv-run-full-loop` has three readings.
- The two new scope flags can be defeated by the in-place plan edits the same PR introduces.
- One of the plan's own acceptance Checks fails while its report says COMPLETE.

## Summary

The PR changes Markdown only: 13 files, 783 insertions and 567 deletions (`git diff --shortstat origin/main..HEAD`,
re-run). `piv-plan-implementation` is rewritten from 571 lines to 215. It now has a hard 300-line cap, an 11-section
template and a "Repo lessons" section. The six skills that read a plan move to the new headings, and old-format plans
still work. `piv-review-pr` gains a scope pass. The second commit adds one rule to section 1: a departure from the
ticket becomes an Open question, never a Decision.

Plans reviewed against: `.claude/plans/plan-cap-300-lines.md` with its report
`.claude/reports/plan-cap-300-lines-report.md`, and `.claude/plans/plan-cap-300-finish.md` with its report
`.claude/reports/plan-cap-300-finish-report.md`. Both are new-format plans with an Expected size. Documented deviations
were not flagged.

The deep pass was delegated to the `code-reviewer` agent, with no conclusions given to it. It had no git, so it read
the pre-PR text from the main checkout. Its findings below were re-checked against this worktree and `git show 3bb5431:`
before inclusion.

## Issues

### Critical
None.

### High
None. The scope pass found no change outside a plan task (see Scope pass).

### Medium

**M1. `(blocks)`, the mark that stops the full loop, has three readings.**
- **Where:** `.claude/skills/piv-plan-implementation/SKILL.md:123` vs `:214-215` vs `:21-24`, and
  `.claude/skills/piv-run-full-loop/SKILL.md:31-32`.
- **The three readings:**
  - Template, `:123`: any question "whose answer would change the tasks".
  - Report section, `:214-215`: only a seam that neither the ticket nor the code has. This is lines-plan D4's narrow
    meaning.
  - Section 1, `:21-24`: every departure from the ticket becomes an Open question with the ticket's reading as an
    option. Such a question changes the tasks by construction, so the template's test marks it `(blocks)`.
- **Evidence:** round 2's #320 output marks five questions `(blocks)`, including the departures Q3, Q4 and Q12
  (`plan-cap-finish/taxi-320-plan.md:227-288` in the scratch folder).
- **Effect on the loop:** `piv-run-full-loop:31` stops on an "unanswered" `(blocks)` question, yet every template
  question carries a `Default:`. Read literally, the loop either never stops (the default answers the question) or stops
  on every plan that departs from its ticket.
- **Fix:** define `(blocks)` once, in the template line. Have the Report section and `piv-run-full-loop:31` point to it,
  and say whether a Default counts as an answer. This is compatible with finish-plan task 7's Watch, which only forbids
  writing `(blocks)` into the section-1 rule.

**M2. Expected size can be rewritten after the fact, and the finish plan did it.**
- **Where:** `.claude/skills/piv-plan-implementation/SKILL.md:162-163` vs `.claude/skills/piv-commit/SKILL.md:24-25`,
  plus `.claude/plans/plan-cap-300-finish.md:19` and `.claude/reports/plan-cap-300-finish-report.md:69-70`.
- **The conflict:** the planning skill allows any edit in place "after approval". `piv-commit` forbids changing
  Acceptance or Expected size.
- **The finish plan:** its Expected size is "About 8 lines … (`observed`, `git diff --stat`)". A figure observed from
  the diff of the change it sizes makes the >2× flag compare the change with itself.
- **The report:** it says the plan was edited "before the fix". A `git diff --stat` of the fix cannot exist before the
  fix, so either the provenance or the timing is wrong.
- **Fix:** at `:162`, say Acceptance and Expected size are not edited once implementation starts, and a change to either
  goes under Deviations (as `piv-commit:24-25` says). Label the finish plan's 8 as set after round 1, with its timing.

**M3. Lines-plan task 5's Check fails, and the report says COMPLETE.**
- **Where:** `.claude/plans/plan-cap-300-lines.md:92`, `.claude/skills/piv-fix-review-findings/SKILL.md:95-96` and
  `.claude/reports/plan-cap-300-lines-report.md:3`.
- **The Check:** `grep -c "no task asked for" skills/piv-fix-review-findings/SKILL.md` -> 1. It returns **0**
  (`observed`, this review, at `c71ca92`). The phrase wraps across `:95-96` ("code no task asked\n for"), and `:96`
  reads "no *plan* task asked for".
- **Impact:** AC6 cites this Check. The report records neither the failure nor a deviation. The behaviour itself is
  present.
- **Fix:** keep "no task asked for" on one line at `:95`, or change the Check to `grep -c "no plan task asked for"`
  (-> 1) and note it under Deviations.

**M4. The constraint-pass grep misses the new template's constraint wording, and now reads as old-format only.**
- **Where:** `.claude/skills/piv-review-pr/SKILL.md:89-91`.
- **Missed wording:** the pattern `do not modify|do not edit|read-only|no changes to|frozen` matches none of the
  template's own phrases: "a file that must not change" (`piv-plan-implementation:102`), "existing behaviour to leave
  alone" (`:75`), "must not change" lines (`:47`).
- **Scope:** the colon now attaches the grep to the old-format sentence. Before this PR it applied to every plan.
- **Fix:** add `\|must not\|leave alone` to the pattern, and move the grep into its own sentence that applies to both
  formats.

**M5. `piv-commit`'s in-place plan edits run before review, so they can hide code no task asked for.**
- **Where:** `.claude/skills/piv-commit/SKILL.md:19-25` with `.claude/skills/piv-review-pr/SKILL.md:76-78`.
- **The order:** `piv-commit` edits "a task whose shipped files or queries differ from the task's Change line" into
  the plan's Tasks. The scope pass then reads the edited plan at head, and no step reads its history.
- **The gap:** the only guard is the prose "do not add a task for code the plan never asked for". A file added to an
  existing Change line passes it.
- **Why diffing the plan's history does not help:** the plan is committed with the code, after `piv-commit`'s edits.
  `git log --diff-filter=A -- .claude/plans/plan-cap-300-lines.md` returns `5cffc30`, the same commit as the skill
  rewrite.
- **Fix:** have `piv-commit:23` also list every edit to Tasks under the report's Deviations, with the line as planned,
  so the scope pass sees what changed.

**M6. Undocumented additions to `piv-review-pr` beyond lines-plan task 3.**
- **Where:**
  - `.claude/skills/piv-review-pr/SKILL.md:40-42`: match the report on the head branch's last segment, falling back
    to a path in the PR body.
  - `:77-78`: a log line `logging-standard.md` requires counts as asked for.
  - `:83-85`: where a task points at another file, read it, and if it is gone report that instead of a High.
- **What the plan asked:** task 3 names "Phase 2 deviations" and the two flags. None of the three above appears in task
  3, in lines-report Deviations, or in its list of post-review fixes, which covers the planning skills only.
- **Why Medium, not the scope High:** each addition sits inside a passage task 3 names, and the first fixes a real
  fault. The old glob `.claude/reports/*{branch}*` never matched a prefixed branch such as `chore/plan-cap-300`.
- **Fix:** list the three under Deviations in `.claude/reports/plan-cap-300-lines-report.md:61`, with the reason for
  each.

### Low

- **L1** `.claude/plans/plan-cap-300-finish.md:19-20`: "Round 1 found the fault that SHARED BLOCKS "no" requires
  before any skill change". "SHARED BLOCKS" is defined nowhere in the repo (`grep -rn` finds only this line). Fix:
  "Round 1 found a fault in the skill, which the brief requires before any skill change."
- **L2** `.claude/reports/plan-cap-300-finish-report.md:8-9`: "Round 2 … passed in both repos". `:49-51` of the same
  report says email-hub round 2 still made two departures as Decisions, which is the fault the fix targets. Finish-plan
  Coverage (`plan-cap-300-finish.md:138`) claims round 2 pins that fix. The pass holds only under the "no requirement
  lost" rule. Fix: "passed the no-requirement-lost check in both repos; the new rule held in taxi, not for two of
  email-hub's departures."
- **L3** `.claude/skills/piv-plan-implementation/SKILL.md:23`: section 1 forbids narrowing the ticket as a Decision,
  but an Out of scope line is unguarded, and section 6 (`:143`) accepts it as "a place in the plan". Fix: "never a
  Decision or an Out of scope line".
- **L4** `.claude/skills/piv-plan-implementation/SKILL.md:142`: section 3's 120/250 wrap rule has no check in
  section 6, so a plan that joins lines passes `wc -l`. Fix: add the character-count check from
  `plan-cap-300-finish.md:120`. Count characters, not bytes, per finish-report `:71-72`.
- **L5** `.claude/skills/piv-plan-implementation/SKILL.md:159`: "The plan's size equals the sum of its code and test
  tasks" can be read as `wc -l`, which the same section uses for the plan's length. Fix: "Expected size equals the sum
  of the code and test tasks' sizes."
- **L6** `.claude/skills/piv-plan-implementation/SKILL.md:78-79` and `.claude/skills/piv-review-pr/SKILL.md:79-81`:
  "docs … not counted" makes Expected size 0 for a ticket whose deliverable is Markdown. This PR's own plan counted
  its skill lines (1,700). Fix: "docs beside a code change; Markdown that is the deliverable counts."
- **L7** `.claude/skills/piv-plan-implementation/SKILL.md:92`: the Friction line drops CLAUDE.md's "prefer the flow
  option with the lowest count". Fix: append "and the flow options weighed; the one with the lowest count wins".
- **L8** `.claude/skills/piv-plan-implementation/SKILL.md:115`: the template's gate line omits
  `COMPOSE_PROJECT_NAME=taxi`, which CLAUDE.md requires in a worktree. The finish plan adds it (`:128`). Fix: write the
  line as the finish plan does.
- **L9** `.claude/system-reviews/REMEDY-LEDGER.md:12-16`: the amendment covers only the planning skill.
  - This PR moved L10's locator ("Commit before you stop", `piv-implement`) from 138 to 137.
  - It moved L9 ("The constraint pass") from 70 to 87 and L11 ("refuses BOTH verbs") from 183 to 202. The ledger
    already said 60 and 157, so those two were stale at base (`git show 3bb5431:` confirms).
  - Open row L25 (`:63`) still names the "Fact Verification block", now section 7 **Facts**.
  - Fix: one more sentence in the amendment naming those moves, and rename the block in L25.
- **L10** `.claude/skills/piv-slice-epic/SKILL.md:43-44`: "often around 500 (20–50% tests), and up to 1,500" carry no
  provenance. The `derived` note covers only the file counts. Fix: mark them `expected`, or show how they follow from
  the file counts.

## Scope pass

- **Code no plan task asked for:** none found. Each of the 13 files maps to a task:
  - lines-plan tasks 1-9 (taxi);
  - finish-plan task 7 for the second commit's 4 lines;
  - the plans and reports, which are not counted.
  - M6 covers the additions inside task 3's passages.
- **Size:** no flag.
  - Lines plan: its 1,700 spans both repos. The taxi share is `derived` from tasks 1-9 as 571 + 190 + 70 = 831. Actual
    taxi change in the first commit is 811 (`git diff --numstat 3bb5431..5cffc30`, skills + ledger + playbook,
    plan/report excluded).
  - Finish plan: 8 expected, 4 of them taxi; actual 4.
  - Both well under 2×. Skill Markdown is counted as the deliverable here (L6).
  - The email-hub half is not in this PR.

## Constraint pass

Each fix above was checked against both plans' Out of scope, Acceptance and Watch lines:
- Lines plan Out of scope excludes "old plans, reports, reviews": L9 edits the ledger, which is task 8's own file.
- Finish-plan task 7's Watch forbids writing `(blocks)` into the section-1 rule. M1's fix defines it in the template
  instead.
- No fix touches product code or the 500-line source rule.
- No fix breaks an AC, so no issue was opened.

## Numbers pass

| Figure | Where | Provenance | Result |
|---|---|---|---|
| 13 files, 783 / 567 | PR body | observed | re-run: matches |
| seven `piv-*` skills, two plans, two reports | PR body | observed | matches |
| gate: 23/23 tasks, 0 cached; api 1027, dispatch 369, driver 364, shared 340, rider 230, db 70 | PR body | observed at c71ca92 | re-run: identical counts, exit 0 |
| "about 20 sections" in the old template | PR body, commit | derived | 17 `##` template sections at `3bb5431`, many `###`: holds as "about" |
| old skill 571 lines; 571 + 635 = 1,206 | lines plan :21,48 | observed / derived | 571 confirmed; email-hub 635 not checkable here |
| 1,751 / 1,508 / 243 changed lines | lines report :64-65 | observed | taxi part 811 / 704 / 107 confirmed; email-hub part not checkable here |
| `updated_at` kept by trigger | lines report :71-72 | observed | `db/src/schema/rides.ts:125-129`, migration 0003: holds |
| ledger rows still verify (L1, L4, L5, L7, L13, L14, L22, L26, L8) | ledger :13-15 | observed | all 9 greps re-run: 1 hit each |
| task 5 Check -> 1 | lines plan :92 | expected | **0**: M3 |
| finish Expected size 8, `observed` | finish plan :19 | observed | provenance/timing conflict: M2 |
| #320 open, #316 closed, `#320` only in #316/#317 plans | finish plan D1 | observed | re-run: holds |
| round outputs 295 / 296 / 300 / 263 lines, wrap 0 | finish report :30-33 | observed | `wc -l` + character check on the scratch files: holds |
| comparer tallies 1/1/4, 1/6/4, 2/2/5, 0/8/2, B1-B4 | finish report :30-33 | observed | read in the four compare files: holds |
| "passed in both repos" | finish report :8-9 | claim | L2 |
| slicing guide 20 / 30 files (120 + 8n + 4m) | `piv-slice-epic:41-43` | derived | 120 + 160 = 280; 120 + 80 + 80 = 280: holds |
| "often around 500 … up to 1,500" | `piv-slice-epic:43-44` | none | L10 |

### Claim-check comparison
The PR-body block flagged 0, with Jev not called: 0 flags confirmed, 0 flags rejected, 0 of my figure findings missed
in the PR body. My four figure findings (M2, M3, L2, L10) are in plans, reports and skills, which the check does not
read.

## Guarantees and fix-mechanism passes
First round: no earlier `pr-343-review*.md`. The live base tip `origin/main` is `3bb5431`, equal to `baseRefOid`.
Both passes skipped.

## Validation

| Check | Result |
|---|---|
| `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4` at c71ca92 | exit 0 · 23 successful, 23 total · 0 cached · 56.65 s |
| tests | api 1027 (96 suites), dispatch 369, driver 364, shared 340, rider 230, db 70: all passed |
| CI (`gh pr checks 343`) | check, codeql, CodeQL, audit-diff, ready: all pass. The PR has left draft. |
| Lines-plan task Checks | t5 **0** (expected 1, M3) · t6 1 · t7 2 · finish t7 1 |
| Old-heading grep over live skills, agents, references, hooks, `.github`, docs, CLAUDE.md files | only the deliberate old-format lines `piv-implement:43,68` and `piv-review-pr:83,91` |

## What's good
- The template states each fact once, and the lessons sit outside it in section 7. Every lesson task 1 lists is
  present, and every ledger grep still lands.
- The wrong `updated_at` lesson (`$onUpdate`) was caught and corrected against the schema's own comment.
- The trial design is sound. Separate fresh planners and comparers were not told the expected outcome. One fix, one
  re-test, and the residue is reported rather than polished away. The scratch outputs match the reported line counts
  and tallies exactly.
- The PR body's figures all re-derive, and it reports its known limits plainly.
- The Phase 2 branch-slug fix (M6) repairs a glob that could never match a prefixed branch.

## Next step
`piv-fix-review-findings` on this report, then re-run the gate. A human reviews and merges.
