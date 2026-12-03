# PR #341 review round 1: fixes

Review: https://github.com/linardsb/taxi/pull/341#issuecomment-7347103141 (head `4193a94`).
Triage (owner, 2026-12-02): fix everything, M1 and L1–L6, on this PR. Nothing deferred.

## Fixed

| Code | Fix | Proof |
|---|---|---|
| M1 | `services/api/scripts/mint-tracked-ride.ts:616` books with `paymentMethod: 'card'`. | Probe below. |
| L1 | Debt-limit docblocks now say the limit only applies to debt carried from pre-#317 rides and that on card-only a balance only rises (#325): `schemas/platform-config.ts`, `schemas/driver.ts`, `db/src/schema/drivers.ts`, `dispatch/strategies/candidate-filter.ts`, `db/src/seed/riga.ts`, plus two copies the review did not name: `services/api/src/features/dispatch/index.ts:56-58` ("blocking at the first cent") and `apps/driver/CLAUDE.md:34` ("negative blocks new rides"). Shipped source says "pre-#317 rides", not "cash rides", so the AC grep stays at 2 files. | Sweep below; AC grep below. |
| L2 | `hetzner-deploy.md` §5.1, 0019 sequence: new step 0, ship the rider build first or accept 400s from old builds. | `git show 0a7e41f:packages/shared/src/enums.ts` → `BOOKABLE_PAYMENT_METHODS = ['cash', 'card']` (`observed`); `git show 0a7e41f:apps/rider/src/features/booking/booking-draft.ts` line 44 → `paymentMethod: 'cash'` (`observed`); `use-book-ride.ts:69` sends `'card'` (`observed`). |
| L3 | Unsettled-money query gains `AND payment_method = 'card'` in `settlement-recovery.md` §1 and `features/payments/index.ts:65-69`. `= 'card'` rather than `<> 'cash'` because the settle allowlist is `'card'` only (`settlement.service.ts` `settlementMethodOf`) and `PAYMENT_METHOD_TYPES` also holds `balance`. §3's "Every ride is card since #317" → "Every ride booked since #317 is card". | Sweep below. |
| L4 | `hetzner-deploy.md` §9 row: "card rides settle once #321 lands; pre-#317 cash rides stay `completed` (settle refuses them with 409 `payment_method_unsupported`)". | Sweep below. |
| L5 | No code fix exists before #324. `hetzner-deploy.md` §9 gains a row: the phone form promises an SMS pay link nothing sends; do not deploy the console before #324. | Sweep below. |
| L6 | `schemas/ride.ts:411-413`: "it had a named cross-surface consumer when written (#17's rider app). No client sends it since #317; kept for the status-based lock." | Sweep below. |

The plan carries a dated amendment section at its end recording the changed wording (A3/B3/C4/E1).

## M1 probe

The scripts folder is outside the api typecheck (`services/api/tsconfig.json` excludes `scripts`), so a `satisfies` guard
would not run in the gate. The probe reads the `paymentMethod` literal out of the script file and parses the script's
exact body (its `CENTRE_PICKUP`, `DESTINATION`) with `rideRequestBodySchema`, the schema `POST /rides` uses (`ride.ts:130-132`).

- Before the fix, 2026-12-02: `script sends 'cash' -> success=false [["paymentMethod","invalid_enum_value"]]`
- After the fix, 2026-12-02: `script sends 'card' -> success=true`

Reduced claim: the script was not run end to end against a live API, and the probe is not a committed test.

Review's grep, after the fix: `grep -rn "'cash'" services/api/scripts apps/*/scripts db/scripts` → no hits (`db/scripts` does not exist).

## Process note: plan E2 fixture grep, run against the fixed tree

`grep -rnE "paymentMethod: 'cash'|payment_method.*'cash'" apps services packages db --include='*.ts' --include='*.tsx' | grep -v node_modules`
→ 10 hits, all deliberate failure or legacy inputs in test files:
`booking-draft.test.ts:121`, `booking-form.test.tsx:244`, `rides.integration.spec.ts:328`,
`ride-lifecycle.integration.spec.ts:556`, `bookings.integration.spec.ts:295`, `schemas-ride-request.test.ts:101,155`,
`schemas-customer.test.ts:49`, `schema-constraints.test.ts:259,316`. No shipped or script hit.

AC grep: `grep -rlE '\bcash\b' packages/shared/src services/api/src apps/*/src db/src | grep -vE '\.(spec|test)\.tsx?$' | sort`
→ `db/src/schema/rides.ts`, `packages/shared/src/enums.ts` (2 files, `observed`). The first edit wrote "pre-#317 cash rides" into 7 source files and this grep caught it; the wording was changed to "pre-#317 rides".

## Retired-claim sweep

Each phrase grepped over `packages services db apps docs`, the plan, the #317 reports and the PR body (fetched with
`gh pr view 341 --json body`), after the fixes:

| Phrase | Remaining hits | Status |
|---|---|---|
| `between settlements` | `services/api/CLAUDE.md:13` (already says a balance only rises on card-only), plan `:191,192,254,309` (A3/B3/C4 source text), plan amendment, `cash-removal-card-only-317-fixes.md:16` (history) | plan lines are the historical plan, corrected by the amendment |
| `first cent` | plan `:192`, plan amendment | as above |
| `may owe` | `platform-config.ts:24` (defines the field: "how much commission a driver may owe"), plan `:256`, amendment | definition kept |
| `settle once #321` | `hetzner-deploy.md:1089` (now scoped to card rides), plan `:411,521` | fixed |
| `only thing that ever sends` | none | fixed |
| `Every ride is card` | `apps/driver/src/features/active-ride/receipt.tsx:18` (an active ride is post-#317: 0019 blocks deploy with cash in flight), plan `:364` | true where it stands |
| `status = 'completed' ORDER BY` | none | fixed |
| `pays by SMS link` | `en.ts:175` (the string itself), `hetzner-deploy.md:1090` (the new L5 row), plan, report, PR body `:10` | describes the shipped line, not a promise |

PR body: its commit count ("There are 6", re-observed by the review) went stale with the fixes commit.
`git log --oneline 0a7e41f..HEAD | wc -l` → 8 after this report's own commit (`observed`); the body now says 8 and adds a
line that the gate was re-run on the fixes with identical counts. No other body figure depends on the commit list.

Plan E1 docs grep, against the fixed tree:
`grep -rnE '\bcash\b' services/api/CLAUDE.md apps/rider/CLAUDE.md .claude/references/dispatch-strategies.md docs/runbooks/ | grep -v '#317'`
→ one hit, `hetzner-deploy.md:377` (0019's own description, pre-existing). The first draft of L2's step 0 put `cash` on
two lines without "#317"; it was rewrapped so each carries it.

## Deviation from piv-commit

`piv-commit` step 1 soft-resets a `wip:` HEAD. `4193a94` (`wip: … review fixes`) was kept: it was already pushed as the
PR head, and folding it into the fixes commit would need a force-push.

## Validation

`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4`,
Node 20.20.2, worktree `taxi-cash-removal-317`, 2026-12-02 ~13:50Z: exit 0, `Tasks: 23 successful, 23 total`,
`Cached: 0 cached, 23 total` (`observed`). Shared 340, db 70, api 1027 (96 suites), rider 230, driver 364, dispatch 369:
identical to the PR body, as expected since no test was added. The `apps/driver/CLAUDE.md` edit came after this run and touches no code.

## Manual look

None needed.
