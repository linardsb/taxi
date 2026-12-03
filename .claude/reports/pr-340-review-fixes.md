# PR #340 review fixes, round 1

**Review**: `.claude/code-reviews/pr-340-review.md` (round 1, head `b649e3a`)   **Branch**: `feature/sms-verdict-137`   **Date**: 2026-12-02

PR state at start: OPEN (`gh pr view 340`). Worktree clean, no MERGE/REBASE/CHERRY_PICK head.

## Triage

| Finding | Call | Why |
|---|---|---|
| M1 tiebreak sentence narrower than the Verdict | fix now | prose in this PR's diff |
| M2 row 17 treats vendor silence as a statement | fix now | prose in this PR's diff, copied into plan Q1 and the PR body |
| L1 fourth-round figure lacks the worst case | fix now | one clause |
| L2 #324 described in the present tense | fix now | one clause |
| L3 row 11 asks for data the pasted rows lack | fix now (doc, not code) | the array is already printed in the provider log line, so the scorecard only needs to say where to copy it from |
| L4 report names the old branch | fix now | one line |
| Older than this PR: `~` comment at `sms-bakeoff.ts:624-626`, `segmentsFor` duplicating `smsSegments()`, scorecard step 3 single-handset probe | dropped | not in this PR's diff and not counted by the review; no open epic ticket touches `sms-bakeoff.ts` beyond #137 itself. The next review of a PR touching that file will re-find them |

## Fixed

Every fix is to prose or a code comment. No behaviour changed, so no regression test can fail on the unfixed tree; the check for each is the grep in § Copies, run on the fixed tree.

- **M1** `docs/research/sms-bakeoff-scorecard.md:54-56`: now "BudgetSMS can win only if BulkGate does not qualify under the Verdict (rows 1–8, row 16 aside), at these rates", the review's wording. Copy in plan line 236 changed to match.
- **M2** `docs/research/sms-bakeoff-scorecard.md:38-45`: one-way is stated for Twilio only; BulkGate and BudgetSMS "document no reply path", and the #272 conclusion is now conditional ("**If** neither of them accepts replies to `SaktaCab`…"). The reply-to-`SaktaCab` question is added beside the system-number question for BulkGate support. Plan copies changed: lines 50-56, 221-223, 328-329, Q1 (line ~422, now "Resolved: no, on one condition", a yes from BulkGate reopens it), line 446. PR body line 13 changed (see § PR body).
- **L1** `services/api/scripts/sms-bakeoff.ts:83-90`: adds "€2.00 worst case (LMT at MNC 10, EUR/USD 1.0)" with its arithmetic. `derived`, assuming every LMT segment bills at MNC 10 and EUR/USD 1.0: a round after the first is 12 segments per provider, 4 of them to LMT (OTP 1 + LV 1 + LV 2-seg 2). BulkGate 12 × 0.0311 = 0.3732; BudgetSMS 4 × 0.077 + 8 × 0.045 = 0.668; Twilio 12 × 0.0801 = 0.9612; total 2.0024 → €2.00 (`python3` re-run 2026-12-02 printed `2.0023999999999997`). Copies in the report's D6 (line 48) and plan line 456 changed to match.
- **L2** `services/api/scripts/sms-bakeoff.ts:168-169`: "#324's planned pay-link SMS will carry one; this probe is its shape, not a size estimate for it". Plan line 183 changed to "will carry". The review's side claim that real Checkout URLs exceed 63 characters was not verified and is not repeated.
- **L3** `docs/research/sms-bakeoff-scorecard.md:65-67`: says the pasted rows carry only the count, an array with no `_N`-suffixed id is counted as `1`, and to copy the array from the `partId` field of the `auth.sms.bulkgate_sent` log line. Checked against source: event name and field at `bulkgate-sms.provider.ts:108,115`; fallback `return suffixed.length || 1` at `:138`; the script tees the log line rather than swallowing it (`sms-bakeoff.ts` `captureProviderLogs`, "this tees, it does not swallow"). Plan C2 (line 267) now names the same source.
- **L4** `.claude/reports/sms-provider-verdict-137-report.md:3`: branch is `feature/sms-verdict-137`, renamed from `docs/sms-verdict-137`. Plan line 165 gains the same note.

## Copies: greps run on the fixed tree, 2026-12-02

Files: the scorecard, `sms-bakeoff.ts`, the plan, the implementation report.

| Retired claim | `grep -nE` pattern | Hits after the fix |
|---|---|---|
| M1 "fails rows 1–7" | `fails rows 1` | none |
| M2 one-way on all vendors | `one-way on all three\|one-way on every\|one-way everywhere` | none |
| M2 unconditional #272 outcome | `in any outcome\|in any case` | none |
| M2 Q1 rationale | `structural, not a vendor gap` | none |
| L1 range without worst case | `€1.87` | 3, each followed by "€2.00 worst case": report:48, script:83, plan:456 |
| L2 present tense | `pay-link SMS carries` | none |
| L4 old branch | `docs/sms-verdict-137` | 2, each naming the rename: report:3, plan:165 |
| L3 raw array source | ``part_id` array`` | scorecard:65 (fixed), script:174 (probe purpose, unaffected), plan:267 (fixed) |

PR body: `whatever the verdict` on line 13 was the only M2 hit; the body has no copy of M1, L1, L2 or L4's subjects (`grep -n` for `fails rows`, `1.87`, `#324 … carries`, `docs/sms` on the fetched body: only line 120's "#324 (pay-link SMS, the reason for the long probe link)", which is accurate).

## PR body

- Line 13 rewritten to the conditional form.
- The `git diff --stat` line re-run after the fix commit and replaced.
- Validation block updated to this round's gate run.

## Validation

`observed` 2026-12-02 in the worktree on Node v20.20.2, after all edits: `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`, exit 0, `Tasks: 23 successful, 23 total`, `Cached: 0 cached, 23 total`, 1m0.419s. Tests: api 1029, driver 364, rider 231, dispatch 367, shared 336, db 48 passed, unchanged from round 1, as expected for a comment-and-prose diff.

## Needs a human

- **M2 follow-through:** the two BulkGate support questions (LV system number inbound; replies to an alphanumeric sender) are not yet sent. A "yes" on the second reopens plan Q1.

## Deferred

None.
