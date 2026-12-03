# #317 cash removal, card-only: cold-review fixes

Branch `feature/cash-removal-card-only-317`, base HEAD `888845f`. No PR exists yet. Findings come from
`cash-removal-card-only-317-report.md`, "Issues encountered", and keep their codes.

Roles: the main session made the doc and comment edits (M1, L1–L5, L7). A separate test agent wrote M2 and did
not edit shipped source. The main session ran `prettier --write` on that agent's test file after the gate's lint
failed on formatting. That change is whitespace only.

## Fixed

| Code | File(s) | What changed | Evidence |
|---|---|---|---|
| M1 | `docs/runbooks/hetzner-deploy.md` §5.1 "Migration 0019" step 3; header comment of `db/migrations/0019_minor_robin_chapel.sql` | The "dispatch console" instruction is gone: §9 says the console is not deployed. Step 3 is now a by-hand owner step with its own LIVE CHANGE block. Step a: sign in by OTP (`POST /auth/otp/request`, then `/auth/otp/verify`) as a phone that already holds a `dispatcher` or `admin` row, and stop if there is none. Step b: `POST /rides/:rideId/cancel` with `reasonCode: dispatcher_other` and neutral text. Rollback: none, because a cancel cannot be undone and restoring the backup is not an undo. The step says which rides can be cancelled and which should be left for the driver to finish. Only comment lines changed in the migration; its SQL statements are byte-identical. | Sources read: `ride-lifecycle.controller.ts:90-91` (`@Roles('rider','driver','dispatcher','admin')`, the same on `main`), `ride-lifecycle.policy.ts:88-100` (a dispatcher or admin cancel needs a reason code from the dispatcher set, otherwise 422), `ride-state-machine.ts` `ALLOWED_TRANSITIONS`: all 8 guarded statuses have a `cancelled_by_dispatcher` edge, `in_progress` included (`:166`), `otpRequestSchema` (the stored role wins for an existing user), and `SIGNUP_ROLES = ['rider','driver']`. |
| M2 | `db/tests/schema-constraints.test.ts` | (a) Asserts that `statements[0]` starts with `ALTER TABLE` and `statements[1]` with `DO $$`, after leading comment lines are stripped. (b) One replay per `RIDE_STATUSES` value. Both lists come from `RIDE_STATUSES` and `CANCELLED_STATUSES`: 8 in-flight statuses must raise `cash_rides_in_flight: <id>`, and 6 must pass, with a length assertion of 8 and 6. Each replay runs in a rolled-back transaction. | Observed, test agent: `COMPOSE_PROJECT_NAME=taxi pnpm --filter @taxi/db test` gave `Tests  70 passed (70)` (the file went from 9 to 31 tests). Probe: dropping `'queued'` from an in-memory copy of the guard gave `Tests  1 failed \| 69 passed (70)`, and the failing test was the `queued` case. I checked `RIDE_STATUSES`/`CANCELLED_STATUSES` derivation and the `startsWith` assertions at test lines 359–387. |
| L1 | `apps/driver/CLAUDE.md:34` | "commission owed between settlements nets against earnings" | Edit applied. |
| L2 | `payments/{index.ts,card-payments-disabled.provider.ts,payments.module.ts}`, `common/config/env.schema.ts`, `services/api/CLAUDE.md:27`, `docs/runbooks/hetzner-deploy.md` §8 smoke line and the §9 "No ride can settle" row | Each now says first that settlement stops at 409 `payment_instrument_missing` before the provider while no rider is enrolled (#17). The provider refusal, a 502, applies only once a card is enrolled. The §8 line ("answers 502") now agrees with the §9 row. | `settlement.service.ts` `chargeIfNeeded`: the enrolment check, which throws `ConflictException('payment_instrument_missing')`, runs before `this.payments.charge`. |
| L3 | `services/api/src/features/ledger/settlement-entries.ts` | The refusal is now attributed to `SettlementService.settlementMethodOf`. "case in this switch" became "a branch in `collectionPair`, which today handles card only". | `settlement.service.ts:251-255`. |
| L4 | `apps/rider/.../booking-draft.ts:112`, `preference-switch.tsx:23-25` | "see rule 3" became "rule 2". The preference switch no longer cites payment; it cites rule 1 (a new key only for a corridor change). | The docblock has two rules (`booking-draft.ts:51-64`). `withFreshAttempt` is called only from the pickup and dropoff cases (`:73,81,84`). |
| L5 | `db/src/schema/rides.ts` | The CHECK comment now says 0019 adds the CHECK first, then the guard refuses to commit, which rolls the CHECK back with it. The `payment_provider_ref` doc now says the column is also NULL for cash rides settled before #317. | Matches the migration order, which M2 (a) now pins. |
| L7 | `apps/driver/.../active-ride-screen.tsx:50-52` | The pill is described as a constant card label from `paymentMethodLabel`. | `active-ride-screen.tsx:159`: `paymentMethodLabel(t)` takes no method. |

Follow-up to M1, after the advisor's final check (runbook only):
- The sign-in step now warns before the curl that an unknown phone creates a `rider` row on the box, which is a live write.
- The owner reads `user.role` from the verify answer (`authSessionSchema.user`) and stops unless it is `dispatcher` or `admin`.
- The curl calls use `--fail-with-body` instead of `-f`, so a 409 or 422 shows its code.
- New step c: repeat step 3 if the redeploy names new ride ids, because the previous API still takes cash bookings.
- The LIVE CHANGE fence is indented so it stays inside list item 3.

The gate below ran on the commit before this follow-up. Code is identical between the two; only Markdown changed, and the gate does not check Markdown.

## Deferred (logged here only, as directed)

- **L6:** a driver who is already past the debt limit because of pre-#317 cash stays blocked.
- **L8:** no test pins the quote's `paymentMethod: 'card'`.
- **L9:** `rides.integration.spec` says "no ride is created" without asserting it, and no ledger test pins `card_settlement`.

None was added to an epic ticket. The owner asked for report-only logging.

## Needs a manual look

- **M1 precondition:** step 3 works only if the owner's phone already holds a `dispatcher` or `admin` user row on
  the box. The runbook does not say how such a row is created in production, and I did not check whether one exists. If none exists, step 3 tells the owner to stop.
- **Zero-fare edge (from the advisor, not verified):** `chargeIfNeeded` returns `null` for `totalCents === 0` before the
  enrolment check. "No ride can settle" holds only while `minimumFareCents` (`nonNegativeCentsSchema`, so 0 is allowed) is positive in the live tariff.

## AC grep (observed, after the edits)

```
grep -rlE '\bcash\b' packages/shared/src services/api/src apps/*/src apps/dispatch/app db/src | grep -vE '\.(spec|test)\.tsx?$'
packages/shared/src/enums.ts
db/src/schema/rides.ts
```

That is 2 files, as required. The tool also printed a warning that `apps/dispatch/app` does not exist.

## Sweep for retired claims (`grep -rn <pattern> docs services apps db/src db/migrations <plan> <report>`)

| Pattern | Remaining hits | Disposition |
|---|---|---|
| `reaches this provider and it` | `card-payments-disabled.provider.ts:14` (now conditional: "Once a card is enrolled…"); plan `:308`; report `:73` | The plan and report record the original wording and the finding. Left as history. |
| `is a 502` | `docs/epics/sakta-cab.architecture.md:125` | This describes the provider's own answer, which is still true. Not in L2's file list, so not touched. |
| `in the console` / `dispatch console` | plan `:141`, `:233`; runbook `:387` (the new "is not deployed" sentence); research docs (unrelated) | Plan left as history. |
| `refused at the route`, `case in this switch` | report `:74` only | — |
| `cash-ride commission` | `docs/skeleton-proposal.md:35`, `docs/epics/sakta-cab.architecture.md:152` | Historical decision records, not #317 surfaces. Not touched. |
| `rule 3` | plan `:350` (the renumber instruction) | — |
| `first refuses` | plan `:211`; report `:76` | Plan left as history. |

## Gate (observed)

`REDIS_TEST_URL=redis://localhost:6379 COMPOSE_PROJECT_NAME=taxi pnpm turbo run typecheck lint test build --force --concurrency=4`,
run on 2026-12-02 after all edits. It exited 0.

- The first run failed `@taxi/db#lint` with 2 prettier errors in the M2 test file. I fixed them with `prettier --write` and re-ran.
- Second run: ` Tasks:    23 successful, 23 total`

| Package | Result |
|---|---|
| `@taxi/shared` | `Tests  340 passed (340)` |
| `@taxi/db` | `Tests  70 passed (70)` |
| `@taxi/rider` | `Tests:       230 passed, 230 total` |
| `@taxi/dispatch` | `Tests  369 passed (369)` |
| `@taxi/driver` | `Tests:       364 passed, 364 total` |
| `@taxi/api` | `Tests:       1027 passed, 1027 total` |
