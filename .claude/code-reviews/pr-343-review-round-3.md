# PR #343 review, round 3: chore(skills): cap plans at 300 lines with a shorter template

**PR** https://github.com/linardsb/taxi/pull/343 · **Head** 7b2386bbc7da9a3d1fcc3e7d66fb6746da6753f9 · **Base** main @
`3bb543186fa0ffdd1276584b4786dfc71c51f6c1` · round 3 (last round) · 2026-12-18

**Recommendation: approve once M1 and M2 are fixed.** There are no Critical or High findings, and Phase 5 blocks
only on those. Counts: 0 Critical, 0 High, 2 Medium, 8 Low. Round 2's eleven Lows and round 1's ten are still open
as reported, except round 2's L1, which is now closed. The gate is green at the head, CI is green, and every closing
grep in the round-2 fix report re-runs to the value it states. There are two Mediums:
- The report matcher restored for round 2's M2 uses `${BRANCH}`, which nothing sets. Run as written, it lists every
  report (M1).
- Round 2's M1 is not closed. The new wording about the Expected size history contradicts git (M2).

## Summary

Markdown only: 17 files, 1524 insertions and 580 deletions (`git diff --shortstat origin/main...HEAD`, re-run).
The primary scope is the fourth commit, `7b2386b`, which no earlier round read. It applies round 2's H1, H2 and M1 to
M3 and #537 round 2's M2. Each skill change is tagged in `.claude/plans/plan-cap-300-finish.md` under tasks 7, 11,
15, 17 and 19, with the email-hub twins 8, 12, 16, 18 and 20.

Plans reviewed against:
- `.claude/plans/plan-cap-300-lines.md` with `.claude/reports/plan-cap-300-lines-report.md`.
- `.claude/plans/plan-cap-300-finish.md` with `.claude/reports/plan-cap-300-finish-report.md`.

Both are new-format plans with an Expected size. Phase 2's new matcher finds both reports for this branch, with the
branch set by hand (`BRANCH=chore/plan-cap-300; ls .claude/reports/*"${BRANCH##*/}"*` lists those two files). The
next point is M1.

The deep pass went to the `code-reviewer` agent. It was dispatched before anything of this report existed on disk.
Its brief held the file list, the commit range, the plans and four questions, and none of my conclusions. It returned
3 Medium and 6 Low. I re-checked each against the worktree:
- I kept two of its Mediums (M1, M2). I had found both myself before it returned.
- I regraded its third Medium, the Coverage pin, to Low (L1). The reason is given there.
- I dropped its L3. It said the PR-body fallback at `piv-review-pr:41-42` was not covered by task 15's tag. The tag
  says "as email-hub's skill does", and email-hub's base text has the same fallback:
  `git show d9e83d7c:.claude/skills/piv-review-pr/SKILL.md`, lines 54-55, "fall back to a report or plan path named in
  the PR body".

## Issues

### Critical
None.

### High
None.

### Medium

**M1. The restored report matcher uses a variable that nothing sets, so as written it matches every report.**
- **Where:** `.claude/skills/piv-review-pr/SKILL.md:40-42`: "match on the branch's last segment —
  `ls .claude/reports/*"${BRANCH##*/}"*` — and fall back to a report or plan path named in the PR body".
- **Why:**
  - No line of the skill sets `BRANCH`. `grep -n "BRANCH\|headRefName"` hits only `:22`, where `headRefName` is a
    field in the `gh pr view --json` list, and `:41`.
  - Agent shells do not keep variables between calls.
  - `observed`, this review: `env -u BRANCH zsh -c 'ls .claude/reports/*"${BRANCH##*/}"* | wc -l'` gives 132. The
    same command under bash also gives 132. `ls .claude/reports | wc -l` is 132.
  - So round 2's M2 fix turns "matches nothing" into "matches everything". The scope pass reads "the plan Phase 2
    loaded" (`:73`), and it then has no rule for choosing among 132 files.
  - The closing grep `grep -c 'last segment'` → 1 shows that the text is there. It does not show that the glob works.
- **What works once the variable is set:** with `BRANCH` set by hand, the glob finds the report on piv-implement's
  default path:
  - `feature/cash-removal-card-only-317` matches `cash-removal-card-only-317-report.md`.
  - `feature/protected-record-layer-316` matches `protected-record-layer-316-report.md`.
  - The glob misses on `feature/sms-verdict-137`, `fix/driver-live-regions-279` and `docs/pr-341-round-2-lows`.
  - So the PR-body fallback carries real weight. `piv-create-pr`'s body template (`piv-create-pr/SKILL.md:115-131`)
    has no line for the plan or report path, so that fallback relies on habit. This PR's body does name both plans.
- **Fix:** compute the segment inside the same command, because a `BRANCH=` set in Phase 1's block would be gone by
  the time `:41` runs. Tag it under finish-plan task 15:
  `ls .claude/reports/*"$(gh pr view {N} --json headRefName --jq '.headRefName | split("/") | last')"*`.
  - `observed`, this review: in a fresh shell with `BRANCH` unset (`env -u BRANCH zsh -c '…'`, `{N}` = 343), this lists
    exactly `plan-cap-300-finish-report.md` and `plan-cap-300-lines-report.md`.
  - Email-hub's copy has the same unset variable (`email-hub-plan-cap-300/.../piv-review-pr/SKILL.md:54`, already at
    `d9e83d7c`). There it is inherited and outside this PR, but the same change fixes it under task 16.
- **Why Medium:** this is a missing case in the fix's own mechanism, and the literal run is wrong. It is not High: an
  agent that lists 132 files will see that the step failed, and the PR-body fallback is there.

**M2. Round 2's M1 is not closed: the new Expected-size history contradicts git.**
- **Where:**
  - `.claude/plans/plan-cap-300-finish.md:19-20`: "About 8 lines of skill change: 4 in each planning skill (tasks 7
    and 8), set from `git diff --stat` after the fix; no earlier figure was committed".
  - `.claude/reports/plan-cap-300-finish-report.md:72-73`: "An uncommitted draft set Expected size to about 6
    (`expected`); the plan as committed says 8".
  - `.claude/reports/pr-343-review-fixes.md:15-16`: "Correction, round 2 M1: no committed plan held "about 6"".
- **The record** (`git show <sha>:.claude/plans/plan-cap-300-finish.md`, lines 18-22, run in this review):
  - `c71ca92`: "About 8 lines of skill change (`observed`, `git diff --stat`)".
  - `cf292a4`: "About 6 lines of skill change (`expected`, set after round 1, before the fix was written): 3 lines in
    each planning skill".
  - `7b2386b`: the text quoted above.
  - So a committed plan did hold "about 6". It was the head round 2 reviewed.
- **What went wrong:** round 2 wrote "No commit holds a 6" in the sense of "no commit before the fix", and proposed
  "no pre-fix figure was committed", which is narrower and true. The fix widened that into "no earlier figure was
  committed", "uncommitted draft" and "no committed plan held". The record contradicts all three. A figure was also
  set, though not committed, before the fix. The finish report's own Deviations (`:71`) say so: "The plan first said 0
  skill lines … edited in place before the fix".
- **Provenance:** the 8 at plan `:19` now has no `observed`/`derived`/`expected` tag. The report tags the same figure
  `observed` (`:73`) and names no run.
- **No size flag either way:** 8 against 6 is 1.33×, under 2×.
- **The fix report:** it gives M1 no closing command (`pr-343-review-fixes-round-2.md:13-14`), unlike H1, H2, M2 and
  M3.
- **Fix:**
  - Plan `:19-20`: "About 8 lines (`observed`: `git diff --stat` of the task 7 and 8 commits, after the fix; no figure
    was committed before the fix)".
  - Report `:72-73` and fixes report `:15-16`: "c71ca92 committed 8 (`git diff --stat`, after the fix); cf292a4 changed
    it to 6; 7b2386b restored 8. No figure was committed before the fix."
  - The PR body (`:91`) says "H1, H2 and M1 to M3 fixed". Change that once M2 is fixed.
- **Why Medium and not Low:** round 2 rated this subject Medium when the claim only lacked a record. Now the record
  contradicts it. CLAUDE.md treats a figure's provenance as a claim that only the reviewer checks.

### Low

- **L1 (code-reviewer's M3, regraded) `.claude/plans/plan-cap-300-finish.md:219`.** The row reads:
  `| 7, 8, 11, 12 | a departure from the ticket is a question, listed in the loop's Final Summary | AC3 | T2, T4 on
  round 2 |`.
  - The Final Summary listing (`piv-run-full-loop/SKILL.md:77-78`) was written after round 2 ran.
  - T2 and T4 test the planning skill through a comparer and never run the loop (`:196-199`).
  - So for tasks 11 and 12 the cell names a pin that predates the behaviour. The only real pin is task 11's grep
    (`:127`).
  - Why Low: the plan's own Check, the finish report (`:95-96`, "no review has read these fixes") and the PR body
    (`:45-49`, "untried on a ticket") all say so, and no later decision rests on this cell.
  - Fix: split the row. 7 and 8 keep "T2, T4 on round 2"; 11 and 12 get "task 11 check; not tried on a ticket".
- **L2 Stale follow-up text in files the fourth commit edited.**
  - `.claude/reports/plan-cap-300-finish-report.md:89-90`: "Follow-up: taxi's report matcher is back to `*{branch}*`,
    which never matches a prefixed branch; a ticket can bring back the last-segment match". That contradicts `:102-103`
    of the same report.
  - `.claude/reports/pr-343-review-fixes.md:29`: "Follow-up for a later ticket: the restored `*{branch}*` glob never
    matches a prefixed branch".
  - The same file's dated closing grep at `:26`, `grep -c 'points at another file\|last segment'` → 0, now returns 1.
    It was true at 09:59:46Z, and the file does not mark it as superseded.
  - Fix: one line each, "superseded by round 2 M2".
- **L3 Task 15 contradicts itself, and its Check was edited in place.**
  - `.claude/plans/plan-cap-300-finish.md:143-145` still says "Remove … the branch-segment report matcher (restore the
    base text)". Its review-fix block at `:151-154` puts the matcher back.
  - Its first Check was rewritten in place. It now reads "(the last-segment matcher is back, below)" (`:148-149`), where
    it used to read `grep -c 'points at another file\|last segment' … -> 0`.
  - This commit's own rule (`piv-review-pr:77-78`) is to judge an edited task against its line as planned, quoted in
    the report's Deviations. No Deviations entry quotes the old Check.
  - Fix: add "(reversed by the round-2 M2 fix below)" to `:144`, and add a Deviations line quoting the old Check.
- **L4 "Edited after planning" uses another cut point from the planning skill's.**
  - `piv-review-pr:77-78` reads: "A task edited after planning is judged against its line as planned, quoted in the
    report's Deviations".
  - `piv-plan-implementation:164-166` allows edits in place after approval, with "git holds the history" and no
    Deviations entry. It freezes only Acceptance and Expected size, "Once implementation starts".
  - Only `piv-commit:24-26` writes the line-as-planned entry. An owner's edit after approval (for example, answering a
    Q2) therefore has no quote to judge against.
  - Fix: "a task edited after implementation starts" in `piv-review-pr:77`.
- **L5 Lines-plan D4 was not updated for the "provider seam" narrowing.** `plan-cap-300-lines.md:30-31` reads: "only a
  seam that does not exist yet is a plan-changing question". Finish task 7 still cites the Q1 definition "as
  `plan-cap-300-lines.md` D4 decided" (`:94-95`). The round-2 M3 block at `:98-99` narrows it to a provider seam, and
  the loop cites D4 (`:126`). Fix: "narrows D4 to a provider seam" at `:98`.
- **L6 The PR body's Validation block is not verbatim.**
  - `record-gate.sh` prints one Test Files/Test Suites line per package and a "Not in the graph" list.
  - The body (`:31-36`) keeps only the Tests lines.
  - The counts match this review's run.
  - Fix: paste the block whole on the next body update.
- **L7 Two figures without provenance in the finish report.** Both predate the fourth commit and no round flagged them.
  - `:111` "One planner run took about 21 minutes (email-hub, both rounds)" names no run. "One run … both rounds" also
    reads as a contradiction.
  - `:91` "5 HIGH CVEs" names no scan.
- **L8 The tie-break between Watch and Change no longer reaches the builder.** The H2 fix rightly restored the base
  text at `piv-implement:54` ("Follow the detailed specifications exactly"). The only rule left is planner-facing,
  `piv-plan-implementation:212`: "where a Watch line forbids the shape the Change line sketches, the Watch line wins".
  `piv-review-pr:91` calls Watch "binding". The builder is never told which line wins, which is the base behaviour.
  `REMEDY-LEDGER.md:15` still greps "Watch is binding", so that line must stay. If the owner wants the rule in
  `piv-implement`, it needs its own ticket. Reported, not a fix for this PR.

### Earlier Lows, still open

| Round 2 | Status at `7b2386b` |
|---|---|
| L1 nothing reads "as planned" | **closed** by the #537 round 2 M2 fix: `grep -c 'line as planned' piv-review-pr/SKILL.md` → 1 (`:78`) |
| L2 "covers both formats" | open, `piv-review-pr:92-93` |
| L3 "The final wording was tried" | partly addressed. The finish report `:6` now says "before the review fixes". The PR body `:4-5` still says "The final wording was tried … before the review fixes", which contradicts itself |
| L4 `piv-implement` ignores `(blocks)` | open (`grep -c "blocks\|Open question" piv-implement/SKILL.md` → 0) |
| L5 qualified `(blocks …)` marks | open |
| L6 "old format has no Expected size" | open, `piv-review-pr:85` |
| L7 scope High deferrable | open, `piv-fix-review-findings:53` |
| L8 "other 23 files about 90" | open, `plan-cap-300-lines.md:22` |
| L9 "a research miss" | open, finish plan `:40`, report `:42` |
| L10 lines report unsourced claims | open, `plan-cap-300-lines-report.md:18,27` |
| L11 gate "Re-run … before the PR" with no result | open, finish report `:65-66` |
| Round 1 L1 to L10 | open as round 2 tabled them. L1 "SHARED BLOCKS" is still at finish plan `:20` |

## Round 2 findings: status

| Finding | Status | Evidence (re-run at `7b2386b`) |
|---|---|---|
| H1 the loop builds departures | closed by round 2's own D4-compatible option: the loop lists the Defaults, and does not stop | `grep -c 'Default the build followed' piv-run-full-loop/SKILL.md` → 1 (`:77-78`) |
| H2 "Watch wins" unrequested | closed: base text restored | `grep -c 'Watch line forbids' piv-implement/SKILL.md` → 0; `:54` reads "Follow the detailed specifications exactly" |
| M1 Expected-size provenance | **re-opened as M2**. The fix report has no closing command | `git show cf292a4:…` line 19 reads "About 6 lines" |
| M2 glob finds no report | text restored; **the mechanism fails as written (M1)** | `grep -c 'last segment'` → 1; unset `BRANCH` matches 132 of 132 |
| M3 two meanings of "seam" | closed | `grep -c 'provider seam' piv-plan-implementation/SKILL.md` → 2 (`:123`, `:217`); loop `:31-32` matches |
| #537 r2 M2 (same text here) | closed | `grep -c 'line as planned' piv-review-pr/SKILL.md` → 1; `grep -c 'quoting the line as planned' piv-commit/SKILL.md` → 1 |

## Fix-mechanism pass

This round asks what each round-2 fix newly permits, for both Highs and also for each Medium.
- **H1 (summary, not stop).** The loop now builds and commits a departure's Default, then lists it.
  - I applied the new Q1 wording to round 2's #320 output (`.../plan-cap-finish/taxi-320-plan.md:225-300`). Under the
    new provider-seam wording, none of its five `(blocks)` marks (Q1, Q3, Q4, Q9, Q12) would block on its own (`derived`,
    my reading of each).
  - Q1 is the split itself, which stops the loop through the split rule.
  - Q3 (`riderId` kept), Q4 (placeholder address and rounded point) and Q12 (a trigger, not a repository check) are
    departures. Their Defaults are the plan's narrower reading.
  - Q9 is a new bucket on storage the ticket names.
  - So if this ticket had fitted in one plan, three departing Defaults would be built and committed before the owner
    saw the Final Summary.
  - This is the trade-off lines-plan D4 chose and round 2 offered as its fallback. The plan (`:124-126`), the finish
    report (`:97-99`) and the PR body (`:47-48`) all record it, so it is documented, not a finding.
  - The listing lives only in the loop's final message. The departures themselves are visible in the committed plan's
    Open questions, which section 1 requires to carry the ticket's reading as an option.
- **H2 (removal).** It permits nothing new beyond the base. The residue is L8.
- **M1 (provenance).** The fix replaced a claim with no record by a claim the record contradicts (M2).
- **M2 (matcher).** It permits a match on every report (M1).
- **M3 (provider seam).** It permits building a new endpoint, table or shared contract that the ticket does not name,
  without stopping. Every such Default now reaches the Final Summary through H1's fix. D4 was not updated (L5).
- **#537 r2 M2 (line as planned).** `piv-commit` now writes the entry that `piv-review-pr` reads. The cut-point
  mismatch is L4.

`pr-343-review-fixes-round-2.md` exists and carries a closing grep with its output for H1, H2, M2, M3 and the #537 M2
fix. All of them re-run to the stated value (table above). M1 has no closing command, and it is re-opened on the
evidence, not on that ground alone.

## Scope pass

- **Code no plan task asked for:** none in the fourth commit. Each skill hunk maps to a tagged review-fix block:
  - `piv-plan-implementation:123-125,217-218` → task 7 (round 2 M3, `:98-99`)
  - `piv-run-full-loop:31-33,77-78` → task 11 (`:124-126`)
  - `piv-review-pr:40-42,77-78` → task 15 (`:151-154`; the PR-body fallback is covered by "as email-hub's skill does")
  - `piv-commit:26` → task 17 (`:169`)
  - `piv-implement:54` → task 19 (`:181-182`)
- **The matcher.** It was removed in round 1 under `piv-fix-review-findings:96` ("remove the code, never add a task for
  it") and is now back as a tagged review fix. That is within the rule. Round 2's M2 showed that the scope pass, which
  lines-plan AC6 requires, cannot find its plan without it, so AC6 asks for it. Round 2 prescribed an issue instead.
  The departure is documented in `pr-343-review-fixes-round-2.md:15-17`.
- **Size:** no flag. Review fixes are tagged and not counted. The lines plan stands as in round 2: 811 actual against a
  `derived` taxi share of 831. Finish tasks 7 and 8: 4 lines in this repo, against an Expected size of 8 across both
  repos.

## Constraint pass

`grep -in "do not modify\|do not edit\|read-only\|no changes to\|frozen\|must not\|leave alone"` was run on both plans,
and every Watch line was read in full (lines `:63,84,91,103,120,171`; finish `:53,62,74,91,103`).
- M1's fix adds one line to `piv-review-pr` Phase 1. No Watch or Out of scope line covers it.
- M2's fix and L1 to L3 edit this PR's own plan and reports. Lines-plan Out of scope ("old plans, reports, reviews")
  means earlier tickets' files.
- L4's fix leaves Acceptance and Expected size alone, which lines-plan task 4's Watch (`:84`) protects.
- None of the fixes writes `(blocks)` into the section-1 rule, which finish task 7's Watch (`:91`) forbids.

## Numbers pass

| Figure | Where | Provenance | Result |
|---|---|---|---|
| 17 files, 1524 / 580 | PR body `:13` | observed | re-run: matches |
| seven skills, ledger, playbook, two plans, four reports, two reviews | PR body `:13-15` | observed | 7 + 1 + 1 + 2 + 4 + 2 = 17: matches |
| gate at `7b2386b`: 23/23, 0 cached; api 1027, dispatch 369, driver 364, shared 340, rider 230, db 70 | PR body `:22-36` | observed | re-run: identical counts, exit 0. Time 57.007 s here against 53.717 s in the body: separate runs |
| round 1: 295 lines, 1 / 1 / 4; round 2: 300 lines, 2 / 2 / 5; five `(blocks)` | PR body `:38-49` | observed | re-checked by round 2. `grep -n '(blocks' taxi-320-plan.md` gives 5 (`:227,235,245,276,288`) |
| Expected size 8, "no earlier figure was committed", "uncommitted draft … about 6" | finish plan `:19-20`, report `:72-73`, fixes report `:15-16` | none named | **M2** |
| "4 in each planning skill" | finish plan `:19` | observed (round 2) | `piv-plan-implementation:21-24`, 4 lines |
| every closing grep, round-2 fix report | fixes report round 2 | observed 10:21:01Z | all re-run: same values |
| finish task Checks 7, 11 (×2), 13, 15 (×4), 17, 19 (×2) | plan | expected | re-run: 1; 1, 1; 1; 1, 0, 1, 1; 1; 0, 0 |
| 132 reports matched with `BRANCH` unset | this review | observed | M1 |
| "about 21 minutes", "5 HIGH CVEs" | finish report `:111`, `:91` | none named | **L7** |

### Claim-check comparison
The PR body's block flagged 0 items, and Jev was not called ("TYPESAFE_API_KEY is not set"). Flags I confirmed: 0. Flags
I rejected: 0. Findings of mine on the PR body that it missed: 2. They are round 2's L3 residue ("The final wording was
tried … before the review fixes"), a claim, and L6, the shortened Validation block. M2, L1 and L7 sit in the plans and
reports, which the check does not read.

## Guarantees pass
Skipped. After `git fetch origin`, the live tip `origin/main` is `3bb5431`. That is the `**Base**` sha in round 2's
header (`pr-343-review-round-2.md:3-4`), so the base has not moved. `mergeStateStatus` is `CLEAN`.

## Validation

| Check | Result |
|---|---|
| `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 .claude/skills/piv-create-pr/scripts/record-gate.sh --clean` at `7b2386b` | exit 0 · 23 successful, 23 total · 0 cached · 57.007 s |
| tests | api 1027 (96 suites), dispatch 369 (38 files), driver 364 (46 suites), shared 340 (32 files), rider 230 (37 suites), db 70 (4 files): all passed |
| Not in the graph (no such script) | `@taxi/config` build/lint/test/typecheck, `@taxi/pr-scripts` build/lint/typecheck, driver and rider build: as before |
| CI (`gh pr checks 343`) | check, codeql, CodeQL, audit-diff, ready: all pass |
| Plan task Checks | as in the numbers table |

## What's good
- Every skill change in the fourth commit traces to a tagged task. Four of the five round-2 findings have a closing
  grep that re-runs to its stated value.
- The H2 fix restores the exact base text instead of rewording it.
- "Provider seam" now has one meaning in the template (`:123`), the Report section (`:217`) and the loop (`:31`),
  which settles round 2's M3.
- `piv-commit` now writes the line-as-planned entry that `piv-review-pr` reads, so round 2's L1 is closed by
  mechanism, not only by text.
- The H1 fix takes the option that keeps D4 and says so in the plan, the report and the PR body.
- The PR body, the finish report and the fix report all say plainly that these fixes are unreviewed and untried.

## Next step
`piv-fix-review-findings` on M1 and M2, then the gate on the new head and a PR body update. The Lows are at the
owner's choice. This was the last review round. A human reviews and merges.
