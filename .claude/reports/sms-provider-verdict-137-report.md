# Implementation Report — SMS provider verdict loop, Phase A (#137)

**Plan**: `.claude/plans/sms-provider-verdict-137.md`   **Branch**: `feature/sms-verdict-137`, renamed from `docs/sms-verdict-137` (worktree `../taxi-sms-verdict-137`)   **Status**: PARTIAL

## Summary
This session completed Phase A's agent tasks A1, A1b, A2 and A3. The bake-off instrument was re-proven on `389f186`. It now has a forced 2-segment probe, `driver_assigned_lv_2seg`, so scorecard rows 7, 10 and 11 each have a probe to measure. The scorecard gains row 17, which records whether a rider can reply. It also gains the pre-run rates with their sources, row 15, and re-derived credit floors. A4 (the PR) and Phases B–D remain. Phase B needs Linards' three SIMs and funded accounts.

## Tasks completed
- A1 verify the instrument → no file change. `observed` 2026-12-02 on Node v20.20.2:
  - the specs ran `Test Suites: 4 passed, 4 total` / `Tests: 37 passed, 37 total`;
  - the empty dry run printed `providers: none`, 3 `skipped:` lines and `0 segments total`, then exited `exit=0`;
  - the populated dry run, before the change, printed 9 rows, every one `segments 1`, and `27 segments total`, then exited `exit=0`.
- A1b 2-segment probe → `services/api/scripts/sms-bakeoff.ts` (UPDATE): adds `PROBE_PARAMS_2SEG` and the `driver_assigned_lv_2seg` probe in every round, with OTP still first. Rewrites the DERIVED SPEND and RUN CEILING header paragraphs, the rate constants and the printed provenance line.
- A1b scorecard follow-through → `docs/research/sms-bakeoff-scorecard.md` (UPDATE):
  - rows 5, 6, 7, 10 and 11 now name probes by label;
  - the credit prerequisite changes;
  - the probe-order paragraph no longer calls the 2-segment probes "the encoding test".
- A2 row 17 and the #272 paragraph → the scorecard (UPDATE). § Verdict is untouched.
- A3 pre-run rates, row 15, and Twilio's paid-account sender note → the scorecard (UPDATE). Row 12 is left blank.

## Tests added
None. The script has no spec by design (its header says "NOT A TEST"). Its proof is the populated dry run, below.

## Validation results
Run by an independent verifier agent, not the builder; `observed` 2026-12-02 on Node v20.20.2.
- **Populated dry run, round 1**: 12 matrix rows. `driver_assigned_lv_2seg` shows `UCS-2 | 2`, and the other three probes show 1 segment each. The run printed `45 segments total` and `exit=0`, with `otp_code` first for every provider.
- **Populated dry run, `--round 2`**: 9 rows, `36 segments total`, `exit=0`.
- **Arithmetic**: the verifier recomputed every euro and dollar figure in the diff from the rates it cites. All of them match.
- **`pnpm --filter @taxi/api typecheck`**: exit 0.
- **`pnpm --filter @taxi/api lint`**: `0 errors, 18 warnings`, exit 0. All 18 warnings are in untouched spec files. `npx eslint scripts/sms-bakeoff.ts` gives exit 0 with no output.
- **Gate**: `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4` exited 0.
  - `Tasks: 23 successful, 23 total`, `Cached: 0 cached`.
  - `@taxi/api` printed `Tests: 1029 passed, 1029 total` and `Test Suites: 96 passed, 96 total`.
  - `REDIS_TEST_URL` was set, so the Redis-gated suites ran.

## Deviations from the plan
- **D1 Rate constants and printed provenance updated, not only the header.** `RATE_USD_PER_SEGMENT_TWILIO` goes from 0.0715 to 0.0801. `RATES_OBSERVED_ON = '2026-08-14'` becomes `RATES_READ_ON = '2026-12-02'`. The dry-run line changes from "§4.1's, `observed`" to "vendor docs". Why: the plan names only the header. Updating the header alone would leave the script printing a spend that contradicts its own header. The constants now match the header, and BudgetSMS's MNC 10 rate is still not modelled, as the constant's comment says. Line 8's historical "$0.0715, observed 2026-08-14" citation is kept, because it describes the original price gap.
- **D2 Credit floor raised above the plan's "≥ €3 / ≥ $4".** It is now ≥ €3 BulkGate, ≥ €4 BudgetSMS and ≥ $5 Twilio. Why: the prerequisite's stated purpose is that a retried round does not strand the run. Under the plan's floors it does. `derived`, at the 2026-12-02 rates, for the 39-segment run plus one failure probe plus a retried round 1 (15 segments):
  - Twilio: 55 × $0.0801 = $4.41, which is more than $4.
  - BudgetSMS, with every LMT send billed at MNC 10: 19 × €0.077 + 36 × €0.045 = €3.08, which is more than €3.
  - BulkGate: 55 × €0.0311 = €1.71, so €3 holds.
- **D3 Rows 5 and 6 renamed from "probe 2" / "probe 3" to probe labels.** Why: inserting the new probe after `driver_assigned_lv` made "probe 3" point at the wrong message. The plan did not list these rows.
- **D4 Twilio's "pre-registration Not Required / dynamic sender Yes" note sits in its own paragraph under § Result, not in row 13.** Why: row 13 is "Delivery receipts available". The sender fact belongs with row 4 and the Verdict's second trial form, which is what it supports.
- **D5 Row 15 content was fetched for this session; the plan gave none.** `vendor docs`, read 2026-12-02:
  - Twilio support-plans page: 24/7 only on paid plans; the free Developer plan is "Estimated 3 business days".
  - BulkGate helpdesk: free support through a portal form, hours not stated.
  - BudgetSMS: hours not stated, and `/contact/` returned 404.
- **D6 Total spend stated as a range plus the named worst case.** The figures are €5.37–€6.09, with €6.51 only when LMT bills at MNC 10 and EUR/USD is 1.0. The failure-probe allowance is €0.19. A fourth round costs €1.65–€1.87, €2.00 worst case (LMT at MNC 10, EUR/USD 1.0). The plan gave €6.51 as "worst case" without naming the case in the header.

## Not done (owed)
- **A4**: the PR. The next commands are `piv-commit`, then `piv-create-pr` with the body "Refs #137", listing Q1/Q2. After merge, run `gh issue view 137 --json state` and confirm it reads OPEN.
- **B**: the handset day (Linards).
- **C1–C5**: filling the grid, the conditional fixes and the Verdict, after B.
- **D-switch / D-hold / D-common**: after C5.
- **UX states**: none, because there is no UI surface.

## Issues encountered
- The global Node is v26.13.1. The worktree used Node v20.20.2 via `fnm` (there is no `nvm`).
- The latest migration on this branch is `db/migrations/0018_protected_records.sql`. This ticket adds no migration.
- The hand-typed 2-segment LV body measures 100 characters, inside the 71–134 range. The dry run's `segments 2` is the authoritative check.
