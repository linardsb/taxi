# PR #343 review, round 2: chore(skills): cap plans at 300 lines with a shorter template

**PR** https://github.com/linardsb/taxi/pull/343 · **Head** cf292a4788429b58412534b19ba295069ea6fcf0 · **Base** main @
`3bb543186fa0ffdd1276584b4786dfc71c51f6c1` · round 2 · 2026-12-18

**Recommendation: request changes** (Phase 5, "high issues" and the scope flag). Counts: 0 Critical, 2 High, 3
Medium, 11 Low, plus round 1's ten Lows still open as reported. The gate is green, CI is green, and every closing grep
in the fixes report re-runs to the value it states. Round 1's M3 and M4 are closed; its M6 is closed with a cost. Two
things block:
- One round-1 fix changes what the full loop builds. With `(blocks)` narrowed to missing seams, `piv-run-full-loop`
  now builds a plan's departures from its ticket with no owner answer. Section 1's new rule exists to prevent exactly
  that (H1).
- One sentence in `piv-implement` was asked for by no task. It is the same kind as the two the fix pass removed under
  #537 H2 (H2).

## Summary

Markdown only: 15 files, 1119 insertions and 565 deletions (`git diff --shortstat origin/main...HEAD`, re-run). Since
round 1 (`c71ca92`), one commit, `cf292a4`, applies round 1's M1 to M6 to six skills, tags each fix in
`.claude/plans/plan-cap-300-finish.md` (tasks 7 and 11 to 20), and adds the round-1 review and the fixes report.

Plans reviewed against: `.claude/plans/plan-cap-300-lines.md` with `.claude/reports/plan-cap-300-lines-report.md`,
and `.claude/plans/plan-cap-300-finish.md` with `.claude/reports/plan-cap-300-finish-report.md`. Both are
new-format plans with an Expected size. Documented deviations were not flagged. Phase 2's report glob does not find
either report for this branch (M2), so they were loaded from the paths the brief and the PR body give.

The deep pass went to the `code-reviewer` agent. Its brief held the files, the pre-PR text exported from `3bb5431`, and
none of my conclusions. My draft of this report was already on disk while it worked, and it read that draft. Its
re-checks of H1, M1 and M2 are therefore not independent, and I give them no weight. Its own new findings are H2, M3
and L4 to L11. Each was re-checked against this worktree before inclusion, and one was regraded (H2 is its N3, which
it put at Medium).

## Issues

### Critical
None.

### High

**H1. The full loop now builds a plan's departures from the ticket without an owner answer.**
- **Where:** `.claude/skills/piv-plan-implementation/SKILL.md:21-24` (section 1),
  `.claude/skills/piv-plan-implementation/SKILL.md:123-125` (template Q1/Q2), and
  `.claude/skills/piv-run-full-loop/SKILL.md:31-33`.
- **How the pieces combine:**
  - Section 1, added by `c71ca92`: a departure from the ticket is "an Open question with the ticket's reading as an
    option, never a Decision". The ticket's reading only has to be an option. Nothing makes it the Default.
  - Round 1's M1 fix: `(blocks)` now means "only a seam that neither the ticket names nor the code has". A departure
    is not a missing seam, so it is a plain question.
  - `piv-run-full-loop:32-33`: "Other questions carry a Default the build follows." The Final Summary (`:55-80`)
    lists no Open questions.
  - Result: in the hands-off loop, a departure whose Default is the plan's narrower reading gets built and committed
    before anyone chooses it. That is a Decision in effect.
- **Evidence from the trial:** round 2's #320 output (`plan-cap-finish/taxi-320-plan.md:235-252` in the scratch
  folder). Q3 and Q4 are departures with "(a) the ticket's reading" as an option and "Default: (b)", the plan's
  narrower reading. Under the wording at `c71ca92` both were marked `(blocks)` and the loop stopped. Under `cf292a4`
  neither is a missing seam, so the loop builds (b). The round-2 comparer (`taxi-320-compare.md:76`) names these as
  material: "C1 to C3 are material, and all three appear in the output as blocking open questions whose defaults
  depart from the issue's reading". Under the new definition, only C3 (Q12, "a new seam") stays blocking.
- **Why it is not documented:** lines-plan D4 (`plan-cap-300-lines.md:30-31`) chose "only a seam that does not exist
  yet" before the section-1 rule existed. The fixes report and the PR body say only that the change alters "what a
  planner marks". Finish-plan Coverage (`plan-cap-300-finish.md:190`) still claims "a departure from the ticket is a
  question, not a Decision".
- **Fix:** in `piv-run-full-loop:31-33`, also STOP when an Open question's Default departs from the ticket's reading.
  If D4's "do not stop on every ticket" must hold, list each such question and the Default built in the Final Summary
  instead; the owner picks. Tag it under finish-plan task 11.
- **Constraint pass:** finish-plan task 7's Watch (`:90-91`) forbids writing `(blocks)` into the section-1 rule. This
  fix does not, because it changes `piv-run-full-loop` only. AC7 ("the full loop stops on a split or a plan-changing
  question") gains a case and loses none.
- **Why High and not Medium:** this is a logic error in a loop-stop condition. It reverses the second commit's purpose
  on the one path where no human reads the plan before the build. Round 1's M1 called it an ambiguity (Medium). The
  fix settled the ambiguity on the reading that ships departures.

**H2. `piv-implement:54-55` adds a rule no plan task asked for.**
- **The text:** "where a task's Watch line forbids the shape its Change line sketches, Watch wins and you say so under
  Deviations". It was added in `5cffc30`. The base line was only "- Follow the detailed specifications exactly", at
  `3bb5431` line 53.
- **What task 2 asked for:** lines-plan task 2 (`plan-cap-300-lines.md:67-71`) lists what changes in `piv-implement`:
  "lines 41-46, 56, 63-70, 74 and 101-102", the old-format line, the logging line, and the deviation note at 98-99.
  Base line 53 is not on that list, and no other task names this rule. Task 1's "Watch is binding" lesson is for the
  planner, in the planning skill.
- **Not documented:** `plan-cap-300-lines-report.md` Deviations does not list it.
- **Why High:** the scope pass this PR adds (`piv-review-pr:75`) makes unrequested text High and blocking. The fix
  pass already applied that rule to this file. Finish task 19 removed "add no test the table does not list" and "Take
  expected values from the table" from the same section as #537 H2 (High in email-hub). This clause is the same kind of
  sentence and was missed. It is not round 1's M6 case either: M6's additions sat inside passages that their task
  named, and this one does not.
- **Fix:** restore "- Follow the detailed specifications exactly", tagged under finish-plan task 19. Removal is what
  `piv-fix-review-findings` step 2 prescribes. If the owner wants the rule, it needs its own ticket.

### Medium

**M1. The finish plan's Expected size disagrees with its own tasks, and its timing claim has no record.**
- **Where:** `.claude/plans/plan-cap-300-finish.md:19-20`, against `:85` and `:98`;
  `.claude/reports/plan-cap-300-finish-report.md:71-73` and `:84-85`; `.claude/reports/pr-343-review-fixes.md` (M2).
- **The disagreement:** `:19-20` says "About 6 lines … 3 lines in each planning skill (tasks 7 and 8)". Tasks 7 and 8
  say "(change, 4 lines)". The report says "4 per skill" (`:73`). The planning skill's own handover rule
  (`piv-plan-implementation:160`) says the size equals the sum of the tasks, which is 4 + 4 = 8.
- **The timing claim:** "`expected`, set after round 1, before the fix was written", and "back to its value before the
  fix". No commit holds a 6. The plan's first commit, `c71ca92:.claude/plans/plan-cap-300-finish.md:19`, reads
  "About 8 lines of skill change (`observed`, `git diff --stat`)". That commit's report reads "Expected size set to 8
  (`observed`, `git diff --stat`)". The two accounts of the same past event contradict each other, and only the 8 has
  a record behind it.
- **The rule this edit meets:** the same commit adds "Once implementation starts, Acceptance and Expected size stay as
  approved" (`piv-plan-implementation:164-165`) and then edits this plan's Expected size after its implementation.
- **No size flag either way:** 8 against 6 is 1.33×, under 2×. The finding is the provenance, not the flag.
- **Fix:** write the figure the record supports, "About 8 lines (set from `git diff --stat` after the fix; no pre-fix
  figure was committed)". Remove "back to its value before the fix" from the finish report (`:84-85`) and the fixes
  report.

**M2. The restored `*{branch}*` glob means the new scope pass will not find its plan, and no issue tracks it.**
- **Where:** `.claude/skills/piv-review-pr/SKILL.md:40`, which feeds the scope pass at `:71-83`.
- **What happens:** the scope pass reads "the plan Phase 2 loaded". Phase 2 finds the plan only through the report,
  and finds the report only through `.claude/reports/*{branch}*`. For this PR that is
  `ls .claude/reports/*chore/plan-cap-300*`, which returns "no matches found" (`observed`, this review). Branches
  carry a prefix, and `piv-implement:94` names reports `<plan-slug>-report.md`, not by branch. Read literally, every
  prefixed-branch review ends at "No plan → skip both and say so" (`:82-83`). That disables the High-and-blocks flag
  lines-plan AC6 adds.
- **Status:** the PR body and the fixes report call this "a follow-up for a later ticket". Removing the matcher was the
  right call under `piv-fix-review-findings` step 2. But `gh issue list` finds no issue for it (searched
  "branch glob report piv-review-pr" and "in:title piv-review-pr", open, both empty).
- **Fix:** `gh issue create` for the branch-segment report matcher, and cite its number in the PR body's Notes and in
  `pr-343-review-fixes.md`.
- **Severity:** the code-reviewer argued for High, because `piv-implement:21` creates `feature/<plan-slug>`, so the
  glob misses on the default path as well. I keep Medium. The PR body names the limit, the removal follows the PR's
  own rule, and the base had the same glob. What is missing is the tracking.

**M3. "Seam" has two meanings in the planning skill, and the stop rule uses the looser one.**
- **The two meanings:**
  - The Tests block, `piv-plan-implementation:106`: "**Seams**: <each public boundary the tests call>". Section 5
    (`:130`) agrees: an endpoint, a socket event, a screen.
  - The stop rule, which uses the same word for something else: the template's Q1 line (`:123`), the Report section
    (`:216-217`, right after `:215`, which lists "the seams" in the Tests sense), and `piv-run-full-loop:31-32`. They
    call it "a seam that neither the ticket names nor the code has".
- **Why it matters:**
  - In the Tests sense, any new endpoint the ticket does not name word for word is such a seam, and the loop stops.
    That is the outcome lines-plan D4 was written to avoid.
  - The trial shows the fuzziness. Round 2's #320 output marks its Q12 trigger `(blocks)` as "a new seam: neither the
    ticket nor the code names it", but does not mark Q13, a new endpoint "No source names".
- **Fix:** in those three places, name the meaning once, for example "a provider seam (an interface under
  `packages/shared/src/seams/`, or an external service the code does not call yet)". Choose it together with H1's fix,
  because both decide when the loop stops.

### Low

- **L1** `.claude/skills/piv-commit/SKILL.md:25-26`: round 1's M5 is half closed. `piv-commit` now lists each task
  edit under Deviations "with the line as planned … where `piv-review-pr` checks them". But no step in
  `piv-review-pr` reads that line. Phase 2 (`:41`) treats a documented deviation as not an issue, and the scope pass
  (`:75`) judges against the plan at head (`grep -n "as planned" piv-review-pr/SKILL.md` → 0). Fix: at
  `piv-review-pr:75`, add "judge a task edited after planning against its line as planned in the report's Deviations".
- **L2** `.claude/skills/piv-review-pr/SKILL.md:89-90`: the grep "covers both formats" catches none of the
  constraints in this PR's own two new-format plans. On `plan-cap-300-lines.md` it hits only `:4` ("read-only
  reference"). On `plan-cap-300-finish.md` it hits only `:133,137`, which describe the grep itself. The plans' real
  constraints are worded "never add …" (`lines:84`), "Do not mention" (`lines:63`), "do not tell" (`finish:61`) and
  "do not write" (`finish:90`). The pass still reads every Watch line, so nothing is lost. The sentence is just
  untrue. Fix: "for an old-format plan, also grep: …", and keep "read each Watch line" as the new-format rule.
- **L3** PR body, Summary, and `.claude/reports/plan-cap-300-finish-report.md:6`: "The final wording was tried on a
  fresh real ticket (#320)". The third commit changed the planning skill's template, Report section and handover rule
  after the trial. The PR body's own "Changed after the trial, untried on a ticket" paragraph and the report's `:80`
  say so. Fix: "the second commit's wording was tried on #320".
- **L4** `.claude/skills/piv-implement/SKILL.md:39-43`: nothing in `piv-implement` reads Open questions or `(blocks)`
  (`grep -c "blocks\|Open question" .claude/skills/piv-implement/SKILL.md` → 0, `observed`). Run by hand, it builds
  a blocking question's Default, though the template says "a Default does not answer it". In the hand-run flow the
  owner reads the plan first (`docs/build-playbook.md:55`), hence Low. Fix: in step 1, "If an Open question is
  marked `(blocks)` and unanswered, STOP and report it."
- **L5** `.claude/skills/piv-plan-implementation/SKILL.md:123`: how the mark is written is not fixed. Round 2's #320
  output writes "(blocks the split)", "(blocks 320b)" and "(blocks 320c)" (`taxi-320-plan.md:227,235,245,276,288`),
  and `piv-run-full-loop:31` matches "a question marked `(blocks)`". Fix: "write exactly `(blocks)`, with no
  qualifier".
- **L6** `.claude/skills/piv-review-pr/SKILL.md:82`: "A plan in the old format has no Expected size: skip that flag".
  Lines-plan task 3 (`:77-78`) asked for the skip "when the plan has no `## Expected size`", which also covers a
  new-format plan without one. Fix: "A plan with no `## Expected size` (every old-format plan): skip that flag and say
  so."
- **L7** `.claude/skills/piv-fix-review-findings/SKILL.md:53`: "High with no epic ticket to carry it → create a
  tracker issue". That lets the scope High be deferred, but `piv-review-pr:75` says it "blocks the merge" and step 2
  (`:96`) says the fix is to remove the code. Fix: add "except code no plan task asked for, which is removed now and
  never deferred".
- **L8** `.claude/plans/plan-cap-300-lines.md:21`: "the other 23 files about 90". The task headers sum to about 157
  (`derived`: taxi tasks 2-9 = 25 + 20 + 6 + 2 + 2 + 8 + 6 + 1 = 70; email-hub tasks 11-25 = 87). The report observed
  243. No flag changes (1,751 against 1,700). Fix: a note in the report's Deviations that the plan under-summed its own
  tasks.
- **L9** `.claude/plans/plan-cap-300-finish.md:39-40` and `.claude/reports/plan-cap-300-finish-report.md:41-43`: "a
  research miss (the codes are in `.agents/plans/converter-epic-slices.md:350-352`)". In the export, `:351` reads
  "T8 R7/R8 padding and runs | CE-13, CE-14". It maps R7 to other tickets and does not define a column-width part of
  R7. Fix: state it as a judgement ("R7 is mapped there, to CE-13/14"), not as evidence of a miss.
- **L10** `.claude/reports/plan-cap-300-lines-report.md:18-19,27,48`: two claims name no run or file. One is "their
  recorded tool calls show no read of an old plan (`observed`)". The other is "Two independent reviews … (14 and 9
  findings)". And `:48`'s `piv-implement:43,68`, `piv-review-pr:83,91` are now `:43,67` and `:82,89`. Fix: cite the
  transcripts and review files, and update or drop the line numbers.
- **L11** `.claude/reports/plan-cap-300-finish-report.md:63-66`: the taxi gate is recorded "before the skill change",
  and then "Re-run on the final tree and on the committed head before the PR" gives no result. Status is COMPLETE, and
  the review fixes came later. The PR body holds the `cf292a4` run. Fix: copy that result into the report.

### Round 1 Lows, still open (reported, not fixed, per the fixes report)

| Round 1 | Where now | Status |
|---|---|---|
| L1 "SHARED BLOCKS" undefined | `plan-cap-300-finish.md:20` | open |
| L2 "passed in both repos" | `plan-cap-300-finish-report.md:8-10` | mostly addressed: now "met the brief's pass rule … with items still weakened or changed"; the two email-hub departures made as Decisions are named only at `:50-53` |
| L3 narrowing through Out of scope | `piv-plan-implementation:22-23` | open |
| L4 no wrap check in section 6 | `piv-plan-implementation:143` | open |
| L5 "The plan's size equals" | `piv-plan-implementation:160` | open |
| L6 Markdown deliverables not counted | `piv-plan-implementation:78-79`, `piv-review-pr:79-80` | open |
| L7 Friction line | `piv-plan-implementation:92` | open |
| L8 gate line lacks `COMPOSE_PROJECT_NAME=taxi` | `piv-plan-implementation:115` | open |
| L9 ledger locators | `REMEDY-LEDGER.md:99,100,103` | open, and moved again: "The constraint pass" is now `piv-review-pr:85` (ledger 60), "refuses BOTH verbs" `:201` (ledger 157), "Commit before you stop" `piv-implement:135` (ledger 138) |
| L10 slice-epic figures untagged | `piv-slice-epic:45` | open |

## Round 1 findings: status

| Finding | Status | Evidence (re-run at `cf292a4`) |
|---|---|---|
| M1 `(blocks)` three readings | closed as text: one meaning, in three places. Its mechanism opens H1 | `grep -c 'mark no other question so'` → 1; `grep -c 'a Default does not answer it' piv-run-full-loop` → 1 |
| M2 Expected size rewritable | skill rule closed; the plan figure is still wrong (M1 above) | `grep -c 'stay as approved'` → 1 |
| M3 task 5 Check returns 0 | closed | `grep -c "no task asked for" piv-fix-review-findings/SKILL.md` → 1 |
| M4 constraint grep misses new wording | closed as asked; residue in L2 | `grep -c 'leave alone' piv-review-pr` → 1 |
| M5 `piv-commit` edits can hide scope | half closed: recorded but not read (L1) | `grep -c 'with the line as planned' piv-commit` → 1 |
| M6 undocumented `piv-review-pr` additions | closed by removal; the restored glob costs the scope pass (M2) | `grep -c 'points at another file\|last segment' piv-review-pr` → 0; `grep -c 'add no test\|Take expected values' piv-implement` → 0 |
| L1-L10 | open, as reported | table above |

## Scope pass

- **Code no plan task asked for:** one, H2 (`piv-implement:54-55`). Everything else maps to a task:
  - Every skill hunk in `cf292a4` maps to a tagged review-fix task: `piv-plan-implementation` to task 7 (review M1,
    M2), `piv-run-full-loop` to 11, `piv-fix-review-findings` to 13, `piv-review-pr` to 15, `piv-commit` to 17 and
    `piv-implement` to 19.
  - The restored Phase 2 text is the base text (`git show 3bb5431:`) plus task 3's scope-flag clause.
  - Files in the first two commits: unchanged since round 1, which mapped them by file. Round 1 did not catch H2,
    which is inside a mapped file but outside the lines its task lists.
- **Size:** no flag.
  - Lines plan: as round 1. 811 actual against a `derived` taxi share of 831.
  - Finish plan: the section-1 rule is 4 taxi lines against 3 (as the plan now says) or 4 (as its tasks say), under
    2× either way.
  - Review fixes are tagged and not counted.

## Constraint pass

- H1's fix stays out of the section-1 rule, which finish-plan task 7's Watch (`:90-91`) protects, and edits only
  `piv-run-full-loop`. No AC is narrowed.
- M1's fix edits only the plan and the reports. Lines-plan Out of scope ("old plans, reports, reviews") covers earlier
  tickets' files, not this PR's own.
- M2's fix files an issue and changes no skill. That follows `piv-fix-review-findings` step 2, which says unrequested
  text is removed, never given a task.
- H2's fix restores base text, as `piv-fix-review-findings` step 2 says, and is tagged under finish task 19. M3's fix
  edits the same three places as H1 and finish task 7, and leaves the section-1 rule alone.
- L1 to L11 touch no file a Watch or Out of scope line freezes. Grep:
  `grep -in "do not modify\|do not edit\|read-only\|no changes to\|frozen\|must not\|leave alone"` on both plans, plus
  each Watch line read in full.

## Numbers pass

| Figure | Where | Provenance | Result |
|---|---|---|---|
| 15 files, 1119 / 565 | PR body | observed | re-run: matches |
| seven `piv-*` skills, ledger, playbook, two plans, three reports, round-1 review | PR body | observed | 7 + 1 + 1 + 2 + 3 + 1 = 15: matches |
| gate 23/23, 0 cached; api 1027, dispatch 369, driver 364, shared 340, rider 230, db 70 | PR body | observed at cf292a4 | re-run: identical counts, exit 0 |
| round 1: 295 lines, 1 / 1 / 4 | PR body, finish report `:32` | observed | re-read: `wc -l taxi-320-plan-r1.md` → 295; `taxi-320-compare-r1.md:62-67` gives LOST 34; CHANGED 11, 20, 25 and "CHANGED / WEAKENED (12 + 33)"; WEAKENED 19b. That is 1 / 1 / 4 with item 3 read as changed |
| round 2: 300 lines, 2 / 2 / 5 | PR body, finish report `:34` | observed | re-read: `wc -l` → 300; `taxi-320-compare.md:76` "Total: 9 (5 changed, 2 weakened, 2 lost)" |
| "marked five questions `(blocks)`" | PR body, finish report `:83` | observed | `grep -c '(blocks' taxi-320-plan.md` → 5 (Q1, Q3, Q4, Q9, Q12) |
| "the same 4-line rule" | finish report `:8` | observed | `git diff 5cffc30 c71ca92 -- …/piv-plan-implementation/SKILL.md` → 4 added lines |
| Expected size "about 6 … 3 lines in each", "set after round 1, before the fix" | finish plan `:19-20` | expected, with a timing claim | **M1**: no record; the first commit says 8 `observed`; the tasks sum to 8 |
| "back to its value before the fix" | finish report `:84-85`, fixes report | none | **M1** |
| every closing grep in the fixes report (M1 ×2, M2, M3, M4, M5, M6 ×2) | fixes report | observed 09:59:46Z | all re-run: same values |
| finish task Checks 7, 11, 13, 15 (×2), 17, 19; lines task Checks 5, 6, 7 | plans | expected | all re-run: as stated (1, 1, 1, 1/0, 1, 0; 1, 1, 2) |
| "The final wording was tried" | PR body, finish report `:6` | claim | **L3** |
| "the other 23 files about 90" | lines plan `:21` | expected | the plan's own task headers sum to about 157: **L8** |
| "14 and 9 findings"; "recorded tool calls show no read of an old plan (`observed`)" | lines report `:27`, `:18-19` | observed, no run named | **L10** |
| "Re-run on the final tree … before the PR" | finish report `:65-66` | no result given | **L11** (the PR body holds the result) |

### Claim-check comparison
The PR-body block flagged 0 items, and Jev was not called. Flags I confirmed: 0. Flags I rejected: 0. PR-body findings
it missed: 1, L3, which is a claim rather than a figure. My figure findings, M1, L8, L10 and L11, all sit in the plans
and reports, which the check does not read.

## Guarantees pass
Skipped. The live tip `origin/main` after `git fetch origin` is `3bb5431`, the same `**Base**` sha that round 1's
report header records. The base has not moved.

## Fix-mechanism pass
The skill defines this pass for each Critical or High that the previous round raised. Round 1 raised none. The brief
asks for every finding's status, so the mechanism question ("what does the fix newly permit?") was applied to each
Medium as well:
- M1's fix permits H1.
- M5's fix records information that nothing reads (L1).
- M6's fix restores a glob that never matches, which leaves the scope pass with no plan (M2).
- M3 and M4 permit nothing new. Their re-run greps are in the status table.
- M6's companion removal in `piv-implement` (finish task 19) removed two unrequested sentences but missed a third
  in the same section (H2).

`pr-343-review-fixes.md` exists and carries a closing command and its output for each fixed finding, so none was
re-opened on that ground.

## Validation

| Check | Result |
|---|---|
| `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4` at cf292a4 | exit 0 · 23 successful, 23 total · 0 cached · 57.12 s |
| tests | api 1027 (96 suites), dispatch 369, driver 364, shared 340, rider 230, db 70: all passed |
| CI (`gh pr checks 343`) | check, codeql, CodeQL, audit-diff, ready: all pass. They were pending when this review started. |
| Plan task Checks | lines t5 1 · t6 1 · t7 2 · finish t7 1 · t11 1 · t13 1 · t15 1 and 0 · t17 1 · t19 0 |
| Old-heading grep over live skills, agents, references, hooks, `.github`, CLAUDE.md files, docs | only the deliberate old-format lines `piv-implement:43,67` and `piv-review-pr:82,89` |

## What's good
- Every round-1 Medium has a tagged plan task, a closing grep and the output the grep gives. All of them re-run to the
  stated value.
- M6 was resolved the way the PR's own rule says: by removing text, not by adding a task. The fix pass also applied
  #537's H2 to this repo's `piv-implement` without being asked.
- The PR body states plainly that the `(blocks)` change was made after the trial and is untried.
- The finish report's summary no longer overclaims round 2 (round 1's L2). It also adds that one run per round is not
  evidence for the rule.

## Next step
`piv-fix-review-findings` on this report (H1, H2, M1 to M3; Lows at the owner's choice), then re-run the gate. A human
reviews and merges.
