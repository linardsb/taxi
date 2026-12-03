# PR #341 review, round 2: card-only payments, remove cash on every surface (#317)

**Head** `80db765` · **Base** `main` @ `0a7e41f6d33853010f6f1d45137377e38ed72a7c` · reviewed 2026-12-02

**Recommendation: approve.** Every round-1 finding (M1, L1–L6) is closed. This round found three Lows, all in comment or runbook wording. None is a code defect, and none blocks the merge.

Critical 0 · High 0 · Medium 0 · Low 3.

## Scope

This round covers the fix delta `4193a94..80db765`: `4f722c9` (M1, L1–L6) and `80db765` (runbook rewrap, plan amendment, fixes report). That is 14 files, and one of them is code (`services/api/scripts/mint-tracked-ride.ts:616`). The rest of the PR was reviewed in round 1 at `4193a94` and has not changed since.

- **Guarantees pass:** skipped. After `git fetch`, the live tip `origin/main` is `0a7e41f`, the same base round 1 recorded, so the base has not moved (`observed`).
- **Fix-mechanism pass:** round 1 raised no Critical or High, so the procedure does not require it. I ran it on M1 anyway.
  - `mint-tracked-ride.ts` now books with `'card'`. Card enrolment is enforced only at settle (`settlement.service.ts:272`, which raises `payment_instrument_missing`). The script calls `POST /rides`, then offer accept/decline, then cancel, and it never settles. So the fix cannot hit the enrolment 409.
  - `.claude/reports/pr-341-review-fixes.md` has a proof entry for each finding and the closing grep outputs, so no closed finding is re-opened.

## Issues

### Low

**L1** The new `= 'card'` filter makes two existing sentences false.
- `services/api/src/features/payments/index.ts:73-76` still says that both `payment_method_unsupported` and `payment_instrument_missing` log a warn line "so the query above surfaces the stuck ride". `settlement.service.ts:326-327` (the `logRefused` docblock) says the same. With `AND payment_method = 'card'`, the query never shows a `payment_method_unsupported` ride, because only card passes `settlementMethodOf`.
- `docs/runbooks/settlement-recovery.md:35`: the "nothing at all" row ends its cash sentence with "→ § 3". The new §3 opening (`:39-40`) says those same rows are left out of the §1 query on purpose.
- Fix:
  - In both docblocks, limit "surfaces the stuck ride" to `payment_instrument_missing`, and say that `payment_method_unsupported` rows are pre-#317 records the query leaves out.
  - In the runbook row, route the cash case to "stop".
- Adjacent, and older than this PR: the same row files both refusals under "nothing at all", but since #70 both log a warn-level `payment.settlement.refused` (`settlement.service.ts:338-339`). Fix it while you are in the row, or leave it.

**L2** `docs/runbooks/hetzner-deploy.md:381`, step 0: "Ship the rider build first, or accept 400s from old builds."
- The step's facts hold:
  - At `0a7e41f`, `booking-draft.ts:44` defaults to `cash`.
  - At `0a7e41f`, `BOOKABLE_PAYMENT_METHODS` is `['cash', 'card']`.
  - The new build sends `card`.
- The "or" is the problem. It presents the two as alternatives, but shipping the rider build first does not prevent the 400s. Any device still on a pre-#317 build gets a 400 on booking once this API is live, in either order. `apps/rider/src` has no forced-update gate (no `minVersion` or `forceUpdate`).
- Fix: "Ship the rider build first, so the new build works against both APIs. Any device still on a pre-#317 build gets a 400 on booking once this deploy lands."

**L3** `packages/shared/src/schemas/ride.ts:412-413`: "No client sends it since #317" implies that some client sent the payment-method PATCH before #317. None did. At `0a7e41f`, `git grep -nE "payment-method|ridePaymentMethodUpdateSchema" -- apps` returns only a form field `name` and three driver-app comments (`observed`), and plan D7 also records no caller.
- Fix: "No client has ever sent it; kept for the status-based lock."
- The wrong premise was mine: it came from round 1's L6 ("No client sends it after this PR … the chips are gone"), and the fix pass copied it.

Constraint pass: the plan has no frozen-file markers (round 1's grep), and its round-1 amendment does not touch these lines. No fix above conflicts with an AC.

## Validation

`COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:6379 pnpm turbo run typecheck lint test build --force --concurrency=4` at `80db765`, Node 20.20.2, in a separate worktree: exit 0, `Tasks: 23 successful, 23 total`, `Cached: 0 cached, 23 total` (`observed`).

| Package | Result (`observed`, this run) |
|---|---|
| `@taxi/shared` | 32 files, 340 passed |
| `@taxi/db` | 4 files, 70 passed |
| `@taxi/api` | 96 suites, 1027 passed (Redis set) |
| `@taxi/rider` | 37 suites, 230 passed |
| `@taxi/driver` | 46 suites, 364 passed |
| `@taxi/dispatch` | 38 files, 369 passed |

CI at `80db765`: `check`, `audit-diff`, `codeql`, `CodeQL` and `ready` all pass.

## Numbers pass

- **Commit count.** The body says "There are 8": the plan, 5 `wip:`, and 2 fix commits. `git log origin/main..80db765` lists `a737271`, then `282ed4b`, `eb5dbef`, `72ca9ea`, `888845f` and `4193a94` (5 `wip:`), then `4f722c9` and `80db765`. That is 8 (`observed`).
- **Gate re-run.** The body says the re-run on the fix tree gave identical counts. This run, at the PR head, matches every package figure above (`observed`). The fixes report says its own run came before the `apps/driver/CLAUDE.md` edit. This run covers that edit, and the edit touches no code.
- **"A balance only rises".** This is the new absolute claim in seven docblocks. It is `derived` and holds today.
  - The only writer of `drivers.balance_cents` is `ledger.repository.ts:110` (`balance_cents + delta`).
  - The delta is `+totalCents − commissionCents`, which is ≥ 0 on the card entry set (`settlement-entries.ts:82-117`).
  - No admin, seed or script path writes the balance.
  - It stays true only while no payout or adjustment writer exists. Whoever adds one must reword these seven docblocks.

### Claim-check comparison

Confirmed 0 · rejected 0 · missed 0 figure findings. The block is the round-1 snapshot (head `4193a94`, no key, flagged 0). L1–L3 are wording findings in code comments and runbooks, outside the PR body it scans.

## What is done well

- The fix pass swept the retired subject, not only the lines named. It found two debt-wording copies the review missed (`dispatch/index.ts:56-58`, `apps/driver/CLAUDE.md:34`), and it reported every phrase grepped and what remained.
- Shipped source says "pre-#317 rides", not "cash rides", so the AC grep stays at exactly 2 files. The fixes report records that the first draft broke this and was corrected.
- L3's query uses `= 'card'` rather than `<> 'cash'`, and the report gives the reason: `PAYMENT_METHOD_TYPES` also holds `balance`.
- M1's probe parses the script's exact body with the route's schema, before and after the fix. The report says plainly that this is not an end-to-end run.
