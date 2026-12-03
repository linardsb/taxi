# PR #341 review, round 1: card-only payments, remove cash on every surface (#317)

**Head** `4193a94` · **Base** `main` @ `0a7e41f6d33853010f6f1d45137377e38ed72a7c` · reviewed 2026-12-02

**Recommendation: approve. Fix M1 before merge (one line); the Lows are wording and runbook edits.**

Critical 0 · High 0 · Medium 1 · Low 6.

## Summary

The PR does what it claims. No shipped path can book, switch to, settle or write a cash ride: every wire schema
uses `BOOKABLE_PAYMENT_METHODS = ['card']`, the quote fixes `'card'`, settlement refuses non-card before the
provider (and before the zero-fare short-circuit), and the NOT VALID CHECK is the backstop. Migration 0019's
in-flight list matches the state machine (14 statuses − `completed`, `settled` and 4 cancelled = 8). The NOT VALID
CHECK does not strand an old row on a later UPDATE: `grep -rnE '\.update\(\s*(rides|schema\.rides|ridesTable)\b|UPDATE\s+"?rides\b'`
over `services/api/src`, `db/src` and `db/migrations` returns 8 shipped sites (`observed`), each gated to in-flight
statuses or to the post-allowlist settle (`rides.repository.ts:340,411,457`; `ride-lifecycle.repository.ts:166,208,228`;
`ride-transition.service.ts:93`; `settlement.repository.ts:84`), so none reaches a completed, settled or cancelled cash row. The one live miss is a dev script outside `src/`, which the
AC grep does not scan.

First round: no earlier `pr-341-review*.md`, so the guarantees and fix-mechanism passes do not apply. The branch
sits on the live tip (`origin/main` = `0a7e41f` = `baseRefOid`, `observed` after `git fetch`).

## Issues

### Medium

**M1** `services/api/scripts/mint-tracked-ride.ts:616`: the `mint:ride` script still sends `paymentMethod: 'cash'`.
After this PR `POST /rides` answers 400 (`ride.ts:132`, `z.enum(BOOKABLE_PAYMENT_METHODS)`), and the script's
error at `:619-626` tells the operator a geozone is missing and to re-seed, which is the wrong fix. Typecheck
misses it because `api()` takes `body?: unknown` (`:275`). This is the #94/#108 Level 4 instrument.
Fix: `paymentMethod: 'card'`. The script does not settle, so enrolment does not matter.
`grep -rn "'cash'" services/api/scripts apps/*/scripts db/scripts` returns this line only (`observed`).

### Low

**L1** Debt-limit docblocks written in this PR describe a mechanism that no longer exists.
`packages/shared/src/schemas/platform-config.ts:28-31` ("A driver can owe commission between settlements … a zero
limit would block them at the first cent"), and the same claim at `schemas/driver.ts:33`, `db/src/schema/drivers.ts:33`,
`dispatch/strategies/candidate-filter.ts:46-47`, `db/src/seed/riga.ts:164`. On card-only every settlement nets the
driver up (`settlement-entries.ts:131-148`); `services/api/CLAUDE.md:13` says so ("a balance only rises"). The only
negative balances left are pre-#317 cash debt. Fix: "the limit only applies to debt carried from pre-#317 cash
rides; on card-only a balance only rises (#325 decides its future)." The wording came from plan A3/B3, so the plan
is the source, not the builder.

**L2** Deploy order for installed rider builds is not stated. Pre-#317 rider builds default to `cash`
(`booking-draft.ts:44` at `0a7e41f`, `observed`), so after the API deploys every default booking from an old
TestFlight build gets 400. A new rider build sends `card`, which the old API also accepts, so rider-first is safe.
Fix: one line in `hetzner-deploy.md` §5.1: ship the rider build first, or accept 400s from old builds.

**L3** `docs/runbooks/settlement-recovery.md:22` ("Any row older than a few minutes is stuck") and the query in
`payments/index.ts:65-66` (`WHERE status = 'completed'`) now list pre-#317 completed cash rides forever; the §3
action "re-POST settle" answers 409 `payment_method_unsupported` to each. `:38` "Every ride is card since #317" is
true only of rides booked since #317. Fix: add `AND payment_method <> 'cash'` to the query or say cash rows are
expected and skipped; reword `:38` to "every ride booked since #317".

**L4** `docs/runbooks/hetzner-deploy.md:1083`, §9 "No ride can settle" row: "they settle once #321 lands" is a
guarantee that fails for pre-#317 completed cash rides, which the allowlist refuses permanently
(`settlement.service.ts:251-255`). Fix: "card rides settle once #321 lands; pre-#317 cash rides stay `completed`."

**L5** `console.payment_card_sms` ("Card — the caller pays by SMS link", `en.ts:175`, `lv.ts:222`, `ru.ts:179`)
promises a link nothing sends until #324. Zero impact while the console is undeployed (`hetzner-deploy.md:387`), and
the plan accepts it as R2. Recorded so #324 is a precondition of deploying the console.

**L6** `packages/shared/src/schemas/ride.ts:411-412`: "#17's rider app is the only thing that ever sends it" (the
payment-method PATCH). No client sends it after this PR: the chips are gone and `use-book-ride.ts:69` hardcodes
`'card'`. Fix: "no client sends it since #317; kept for the status-based lock."

Constraint pass: `grep -in "do not modify\|do not edit\|read-only\|no changes to\|frozen"` on the plan returns no
hits, so no fix above conflicts with an AC.

## Validation

`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`
at `4193a94`, Node 20.20.2, in a separate worktree: exit 0, `Tasks: 23 successful, 23 total`, `Cached: 0 cached` (`observed`).

| Package | Result (`observed`, this run) |
|---|---|
| `@taxi/shared` | 32 files, 340 passed |
| `@taxi/db` | 4 files, 70 passed |
| `@taxi/api` | 96 suites, 1027 passed (Redis set, no skipped suites) |
| `@taxi/rider` | 37 suites, 230 passed |
| `@taxi/driver` | 46 suites, 364 passed |
| `@taxi/dispatch` | 38 files, 369 passed |

CI: `check`, `audit-diff`, `codeql`, `CodeQL`, `ready` all pass.

## Numbers pass

Every figure in the PR body was re-observed: the six package counts and `23 successful` match this run; "There
are 6" commits matches `git log 0a7e41f..HEAD` (6); the AC grep returns exactly `packages/shared/src/enums.ts` and
`db/src/schema/rides.ts`. The body correctly labels the report's db figure (54) as an earlier run at `eb5dbef` and
gives 70 as current. The guard's "8 in-flight statuses" is `derived` from `RIDE_STATUSES` and pinned by the db test
(`schema-constraints.test.ts:387-390`). No figure finding.

### Claim-check comparison

Confirmed 0 · rejected 0 · missed 0 figure findings. It flagged nothing (no key, no model call). The guarantee
findings L3 and L4 live in runbooks, outside the PR body it scans.

## What is done well

- Migration 0019 runs ALTER then guard in one transaction; the test replays the real file, pins statement order,
  `convalidated = false`, and both sides of the status split from sets derived from the state machine.
- The settlement allowlist sits above the charge and above the zero-fare short-circuit, so no legacy method moves
  money or settles at €0.
- Pre-#317 dispatch drafts load without loss (non-strict schema drops the key; submit hardcodes `card`), with a test.
- `cash_settlement` and the full `PAYMENT_METHOD_TYPES` stay on the read shapes, so historical rows still parse.
- The live-cancel runbook step needs no SQL on the box and matches the state machine and controller roles.

## Process note

One undocumented divergence: plan E2's fixture check (`grep -rnE "paymentMethod: 'cash'|…" apps services packages db --include='*.ts' …`,
plan `:429`) covers `services/api/scripts/` and would have printed M1's line. Neither the implementation report nor
the fixes report records that check's output, only the AC grep's. Either it was not run or its extra hit was not
reported. E3 (comments on #321/#324) is open by design and awaits the owner.
