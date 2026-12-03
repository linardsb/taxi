# Feature: Cash removal, card-only on every surface (#317)

The following plan should be complete, but validate documentation and codebase patterns and task sanity before you start implementing. Pay attention to the names of existing utils, types and models; import from the right files.

Every `file:line` below was read on `389f186` (2026-12-02). If `git log -1` differs, re-run the greps in NOTES before trusting a line number.

## Feature Description

Sakta Cab stops accepting cash. `BOOKABLE_PAYMENT_METHODS` (the methods a rider may book) narrows to `['card']`, every shipped cash branch goes (quote, settlement, ledger, rider chips, driver receipt, phone form), and a database CHECK refuses any new or updated `rides` row with `payment_method = 'cash'`. The `cash` value stays in the `payment_method_type` pgEnum as a dead value, because dropping an enum value in Postgres means rebuilding the type (architecture K5, call D4).

## User Story

As the platform operator
I want no surface to be able to create or settle a cash ride
So that every ride is paid by card through the platform, which the compliance epic (#315) requires before the hold-at-booking flow (#321) lands.

## Problem Statement

Today cash is the default on both booking surfaces (`apps/rider/src/features/booking/booking-draft.ts:44`, `apps/dispatch/src/features/phone-orders/booking-draft.ts:89`), the wire accepts it (`packages/shared/src/enums.ts:31`), settlement skips the provider for it (`services/api/src/features/payments/settlement.service.ts:290`) and the ledger posts a driver-held collection pair for it (`services/api/src/features/ledger/settlement-entries.ts:134`).

## Solution Statement

1. Narrow the contract in `@taxi/shared`: `BOOKABLE_PAYMENT_METHODS = ['card']`. Every zod schema built on it (`rideRequestBodySchema`, `ridePaymentMethodUpdateSchema`, `dispatcherBookingBodySchema`) then answers 400 to `cash` with no further code.
2. Settlement becomes an allowlist: `card` settles, anything else is refused with 409 before the provider (D2). The ledger keeps only the card collection pair.
3. Migration 0019, one transaction: `rides_payment_method_not_cash_ck` as a `NOT VALID` CHECK (D1), then a guard that aborts the whole migration if any cash ride is still in flight (D6).
4. Rider app: the chip radio group becomes a static, non-interactive payment line. Phone form: the payment fieldset becomes a static "Card — the caller pays by SMS link" line, and the draft loses its `paymentMethod` field (D3).
5. Driver app: `paymentMethodLabel` always reads the card key.
6. Rewrite every shipped comment and doc that names cash as current, so the AC grep returns only the enum definition and the CHECK.

## Out of Scope / Non-Goals

- **Not removing** the `cash` pgEnum value or `PAYMENT_METHOD_TYPES`'s `'cash'` member (dead value), nor the `cash_settlement` ledger entry type (same reason; `\bcash\b` does not match it because `_` is a word character). #325 owns ledger enum cleanup.
- **Not touching** `PATCH /rides/:rideId/payment-method` (D7).
- **Not changing** `isPaymentMethodLocked()` or `rideOfferEventSchema` (stays on `PAYMENT_METHOD_TYPES`, so no driver-binary deploy-order change).
- **Not changing** the driver debt-limit mechanism (`candidate-filter.ts:51`). On card-only a driver's balance only rises, so it never trips; only its comments change. #325 decides its future.
- **Not changing** the `CardPaymentsDisabledProvider` production binding, the `charge()` seam, or adding card enrolment. All #321.
- **Not adding** the SMS pay link (#324).
- **Not rewriting** existing cash rows: 35.² (5) forbids correcting trip records, and `rides` DELETE raises since migration 0018.

## Feature Metadata

**Feature Type**: Refactor (removal) with one contract narrowing and one migration
**Estimated Complexity**: Medium (wide, shallow: 29 shipped files, 49 test files, both `observed` from the greps in NOTES)
**Primary Systems Affected**: `packages/shared`, `services/api` (payments, ledger, rides, dispatch comments), `db`, `apps/rider`, `apps/driver`, `apps/dispatch`
**Dependencies**: none new

## Related Work

**Implements**: #317 · **Epic**: #315, architecture `docs/epics/sakta-cab-compliance.architecture.md` § K5 (decided 2026-10-04)

**Back-references**:
- #70 — `BOOKABLE_PAYMENT_METHODS` and the settlement refusal (`settlementMethodOf`, `logRefused`).
- #12 — ledger six-entry set and debt limit; the cash collection pair goes, the shape stays.
- #13 — `CardPaymentsDisabledProvider`; its comments stop claiming a cash-only pilot.
- #316 / migration `0018_protected_records.sql` — why cash rows cannot be deleted or rewritten.

**Forward-references**:
- #321 inherits "completed rides answer 409 `payment_instrument_missing` until enrolment exists" (R1); task E3 posts this on the issue.
- #324 makes the phone form's new sentence true (R2); task E3 posts the string it must match.

---

## CONTEXT REFERENCES

### Relevant Codebase Files (read before implementing)

Shared contract
- `packages/shared/src/enums.ts:10-32` — `PAYMENT_METHOD_TYPES` (keep), `BOOKABLE_PAYMENT_METHODS` (narrow) and its docblock.
- `packages/shared/src/schemas/ride.ts:101,122-131,144-148,406-419` — request body narrowing, quote-body comment, PATCH body.
- `packages/shared/src/schemas/customer.ts:119-130` — `dispatcherBookingBodySchema` extends `rideRequestBodySchema`, so it narrows with it.
- `packages/shared/src/realtime-events.ts:117-137`, `schemas/driver.ts:33`, `schemas/platform-config.ts:28-31`, `seams/payments-provider.ts:7` — comments only.
- `packages/shared/src/i18n/{lv,ru,en}.ts` and `lv-rider.ts` (spread into `lv.ts:418`; RU/EN rider keys are inline in `ru.ts:360+`, `en.ts:~350+`). `packages/shared/src/i18n.ts:26` (`satisfies Record<Language, Record<MessageKey, string>>` forces key parity).
- `packages/shared/src/ride-state-machine.ts:1-16` — the 14 statuses; D6's guard lists the 8 in-flight ones.

API
- `services/api/src/features/payments/settlement.service.ts:89-99, 224-311, 149-153, 383-389`.
- `services/api/src/features/ledger/settlement-entries.ts:20-152`.
- `services/api/src/features/rides/ride-quote.service.ts:59-74`.
- `services/api/src/features/dispatch/dispatch.sweeper.ts:74-120` — `runPass` catches per pass, not per ride: one throwing ride aborts the rest of that pass (why D6 exists).
- `services/api/src/features/rides/lifecycle/ride-lifecycle.repository.ts:222-239` — the lock is a status-conditional UPDATE, independent of the value written (why D7 is safe).
- `services/api/test/harness.ts:539-562` — `RecordingPaymentsProvider` overrides `PAYMENTS_PROVIDER` in integration tests.
- `services/api/src/features/payments/payments.integration.spec.ts:162-180` — `rider(n, enrolled = true)` writes `paymentCustomerRef`/`paymentInstrumentRef` directly.

DB
- `db/src/schema/rides.ts:61,72-80,132-141` — `paymentMethod`, `paymentProviderRef` doc ("NULL for cash"), extras array (add the `check()` there; `check` is already imported at `:3`).
- `db/migrations/0017_nasty_enchantress.sql:42` — how drizzle renders a `check()`.
- `db/migrations/0018_protected_records.sql` — hand-edited migration with `$$` plpgsql and `--> statement-breakpoint` separators; the style D6's guard follows.
- `db/tests/schema-constraints.test.ts:118-145` (inserts a ride with a real rider; `:131` uses `cash`), `:198-217` (raw-SQL rejection pattern, `.cause`).

Rider app
- `apps/rider/src/features/booking/payment-chips.tsx`, `booking-draft.ts:9-50,62-72,101-102`, `booking-screen.tsx:27,225-231,269` (`sectionTitle` style), `use-book-ride.ts:69`, `index.ts:4`.

Driver app
- `apps/driver/src/features/active-ride/receipt.tsx:18-35,44-50,72`; callers `active-ride-screen.tsx:97,162`, `use-active-ride.tsx:178`, `earnings/earnings-screen.tsx:48`, `offers/offer-card-props.ts:98,118`; barrel `active-ride/index.ts:20`.

Dispatch app
- `apps/dispatch/src/features/phone-orders/booking-draft.ts:60,86-89,207-248`, `use-booking-form.ts:97,232-235,333,383`, `booking-form.tsx:135-173`; tests `booking-form.test.tsx:97,108-135,218-240`, `booking-draft.test.ts:103-116`.

Docs that become false
- `services/api/CLAUDE.md` (ledger, payments, debt and `CardPaymentsDisabledProvider` bullets), `apps/rider/CLAUDE.md:13`, `.claude/references/dispatch-strategies.md:8`, `docs/runbooks/rider-a11y-walkthrough.md:116`, `docs/runbooks/settlement-recovery.md:34-44`, `docs/runbooks/hetzner-deploy.md:993` (the "Card rides cannot settle" row) and its migrations section (`:359-360`).

### New Files to Create

- `apps/rider/src/features/booking/payment-line.tsx` and `payment-line.test.tsx` (replace `payment-chips.tsx` and its test).
- `db/migrations/0019_<drizzle-name>.sql` + `meta/0019_snapshot.json` + journal entry, generated then hand-edited.

### Relevant Documentation

- [PostgreSQL ALTER TABLE, ADD CONSTRAINT … NOT VALID](https://www.postgresql.org/docs/16/sql-altertable.html#SQL-ALTERTABLE-DESC-ADD-TABLE-CONSTRAINT): a `NOT VALID` CHECK is enforced on every later INSERT and UPDATE; existing rows are not scanned; `pg_constraint.convalidated` stays `false`.
- [PostgreSQL CHECK constraints](https://www.postgresql.org/docs/16/ddl-constraints.html#DDL-CONSTRAINTS-CHECK-CONSTRAINTS): evaluated per row at write time, before FK triggers, so a raw insert with a made-up `rider_id` fails on the CHECK first (the property `schema-constraints.test.ts:198` already relies on for the enum).
- [PL/pgSQL RAISE](https://www.postgresql.org/docs/16/plpgsql-errors-and-messages.html): `RAISE EXCEPTION` aborts the statement and its transaction.

### Patterns to Follow

**Raw-SQL rejection test** (`db/tests/schema-constraints.test.ts:198-217`):
```ts
const err: unknown = await db
  .execute(sql`INSERT INTO rides (order_id, status, rider_id, request, payment_method, category)
              VALUES (gen_random_uuid(), 'requested', gen_random_uuid(), '{}', 'cash', 'standard')`)
  .then(() => null)
  .catch((e: unknown) => e);
expect(err).toBeInstanceOf(Error);
expect(String((err as Error).cause)).toMatch(/rides_payment_method_not_cash_ck/);
```

**Refusal logging**: reuse `logRefused(ride, 'payment_method_unsupported')` (`settlement.service.ts:347-361`). No new log events in this ticket.

**Rider a11y**: theme tokens `spacing`, `fontSize`, `colors` from `@taxi/shared`; strings via `useT()`. `apps/rider/eslint.config.mjs` loads no a11y plugin (`observed`: grep for `a11y|react-native` returns nothing), so lint does not check roles; the tests below do.

**Dispatch styling**: inline `style={{}}` with `var(--…)`, strings via `formatMessage(LANG, key)`.

---

## DECISIONS (made in this plan; challenge before implementing if wrong)

- **D1: the CHECK is `NOT VALID`.** A plain `ADD CONSTRAINT … CHECK` scans existing rows and fails on any cash ride. Both booking surfaces defaulted to cash until now, so dev DBs hold cash rides, and the Hetzner box held 24 rides at its last restore check (`observed`: `docs/runbooks/hetzner-deploy.md:860`, payment methods unknown). Rows cannot be deleted (0018 trigger) and must not be rewritten (35.² (5)). `NOT VALID` refuses every new insert and every later update of any row. Drizzle's snapshot does not record validity, so the hand edit leaves `drizzle-kit generate` clean.
- **D2: settlement is an allowlist, not an exhaustive switch.** `settlementMethodOf` returns `'card'` for card and refuses everything else. A new enum value is refused, never charged. Keeping the switch would need a shipped `case 'cash':` and break the grep AC.
- **D3: the phone draft loses `paymentMethod`.** `draftSchema` is a non-strict `z.object`, which strips unknown keys (`deserializeDraft`, `booking-draft.ts:233-243`), so a draft saved before the deploy with `"paymentMethod":"cash"` still loads. Narrowing the field to `['card']` instead would fail the parse and drop a half-taken order.
- **D4: the rider draft loses `paymentMethod` and the `setPaymentMethod` action.** `use-book-ride.ts` sends `'card'`.
- **D5: the preview quote fixes `paymentMethod: 'card'`** (`ride-quote.service.ts:73`).
- **D6: migration 0019 refuses to run while a cash ride is in flight.** With D1 in place, *any* UPDATE to an old cash row fails, including a status change. An old cash ride in `requested` would make `offerNext`'s transition UPDATE throw; `DispatchSweeper.runPass` catches per pass (`dispatch.sweeper.ts:91-101`), so the rest of that pass is skipped on every tick and rides queued behind it never dispatch. That is the worst case, so migration 0019 adds the CHECK and then runs a guard that `RAISE`s `cash_rides_in_flight: <ride ids>` if any cash ride is in `scheduled, requested, offered, queued, accepted, arriving, arrived, in_progress` (order and locking: B2). A failed migration leaves the previous API running (`hetzner-deploy.md:359-360`); the operator cancels the named rides in the console (the ordinary transition path, nothing rewritten) and deploys again. `completed` is left out on purpose, and `observed` safe: every `.update(rides)` in `services/api/src` and `db/src` was read (2026-12-02). `settlement.repository.ts:84` (`writePaymentRef`) and `ride-transition.service.ts:93` (`completed → settled`, the only edge out of `completed`, `ride-state-machine.ts:167`) run only after settlement's allowlist (D2) has refused a non-card ride. The other six (`rides.repository.ts:340` assign, `:411` unassign, `:457` `setGeozone` from `dispatch.service.ts:93`, `ride-lifecycle.repository.ts:166` split at completion, `:208` PIN failure, `:228` payment method) all act on in-flight rides. Terminal rows have no writer.
- **D7: `PATCH /rides/:rideId/payment-method` stays.** No app calls it (`observed`: `grep -rn "payment-method" apps/*/src` → no caller). The lock is a status-conditional UPDATE (`ride-lifecycle.repository.ts:228-236`), so a card→card PATCH after acceptance still answers 409 `payment_method_locked`, and the existing lock test keeps its meaning. Deleting a route is scope the ticket did not ask for; #321 decides its fate.
- **D8: new catalog strings** reuse words the LV catalog already uses for these concepts: "saite" (`lv.ts:41`), "SMS" (`lv.ts:99-101`), "Zvanītāja" (the phone field label the form test reads). The owner still reads the LV/RU strings in review; that is a wording check, not an implementation unknown.

---

## IMPLEMENTATION PLAN

### Phase A: Contract (shared)
Narrow `BOOKABLE_PAYMENT_METHODS`, retire the cash catalog keys, add two keys, rewrite shared comments. Consumer typechecks then list every remaining call site.

### Phase B: Database
**Independent of:** Phases C–D at runtime (the pgEnum still holds `cash`).
Add the CHECK, generate 0019, hand-edit (guard + `NOT VALID`), extend the db tests.

### Phase C: API
**Depends on:** Phase A.

### Phase D: Apps (rider, driver, dispatch)
**Depends on:** Phase A. The three apps are independent of each other.

### Phase E: Docs, issue notes, AC grep, gate
**Depends on:** A–D.

---

## STEP-BY-STEP TASKS

### Phase A — shared

#### A1. UPDATE `packages/shared/src/enums.ts`
- **IMPLEMENT**: `export const BOOKABLE_PAYMENT_METHODS = ['card'] as const;`. Docblock: card is the only bookable method (architecture K5, #317); `cash` remains in `PAYMENT_METHOD_TYPES` only as a dead pgEnum value, refused by `rides_payment_method_not_cash_ck`; keep the `balance`/`corporate` and literal-tuple reasoning. **One of the two allowed residual grep hits.**
- **VALIDATE**: `pnpm --filter @taxi/shared typecheck`
- **SATISFIES**: Failure AC (400 from the shared zod schema).

#### A2. UPDATE catalogs `packages/shared/src/i18n/{en,ru,lv}.ts`, `lv-rider.ts`
- **REMOVE** in all three languages: `rider.book.payment_cash`, `console.payment_cash`, `console.payment_card` (its only consumer is the radio removed in D5, `observed`), `driver.offer.payment_cash`.
- **ADD** in all three languages:
  - `rider.book.payment_a11y`: EN `Payment: card` · LV `Apmaksa: ar karti` · RU `Оплата: картой`
  - `console.payment_card_sms`: EN `Card — the caller pays by SMS link` · LV `Ar karti — zvanītājs maksā ar saiti SMS ziņā` · RU `Картой — звонящий платит по ссылке в SMS`
- **KEEP**: `rider.book.payment_label`, `rider.book.payment_card`, `console.payment_method`, `driver.offer.payment_card`.
- **GOTCHA**: the `satisfies` at `i18n.ts:26` fails compile until all three match. Neither new string has a placeholder, so `tests/i18n.test.ts` placeholder parity holds.
- **VALIDATE**: `pnpm --filter @taxi/shared typecheck && pnpm --filter @taxi/shared test`
- **SATISFIES**: UX (catalog strings).

#### A3. UPDATE shared comments (exact replacements)
- `schemas/ride.ts:122-131`: "`paymentMethod` is narrowed to `BOOKABLE_PAYMENT_METHODS`: the wire refuses what settlement cannot finish (#70), and since #317 that is everything but card."
- `schemas/ride.ts:144-148`: keep the argument; last sentence becomes "`docs/research/rider-ux-evidence.md` §7: one price whatever the method, because diverging prices are what creates distrust."
- `schemas/ride.ts:413-415`: "Narrowed to `BOOKABLE_PAYMENT_METHODS` so this route can never write a method settlement cannot finish (#70). Since #317 it can only write `card`; it stays because the lock it enforces is status-based."
- `realtime-events.ts:131`: `` `.default('cash')` `` → "a `.default(...)`".
- `schemas/driver.ts:33`: "Net balance in cents; commission owed between settlements nets against earnings. Below `-driverDebtLimitCents` blocks new rides."
- `schemas/platform-config.ts:28-31`: "Load-bearing, not a nicety. A driver can owe commission between settlements (skeleton §5.3), so a zero limit would block them at the first cent. Pilot value 5000 (€50), seeded in #6's seed, edited by #20, never a literal." (The ride-count example goes: it described cash rides.)
- `seams/payments-provider.ts:7`: replace the kerb sentence with "That is why the method check lives ABOVE this seam, in settlement, which refuses anything but card before calling it."
- **VALIDATE**: `grep -rnE '\bcash\b' packages/shared/src` → only `enums.ts`.

#### A4. UPDATE shared tests
- `tests/schemas-ride-request.test.ts`: fixtures → `card`; ADD (failure) `rideRequestBodySchema` refuses `paymentMethod: 'cash'`; ADD (failure) `ridePaymentMethodUpdateSchema` refuses `cash`; ADD (expected) `expect(BOOKABLE_PAYMENT_METHODS).toEqual(['card'])`.
- `tests/schemas-customer.test.ts`: fixture → `card`; ADD (failure) `dispatcherBookingBodySchema` refuses `cash`.
- `tests/schemas-ride-record.test.ts` (6), `schemas-driver-ride.test.ts` (2), `realtime-events.test.ts` (3): fixtures → `card`. A case whose only point was a cash/card difference is deleted, not converted.
- Do **not** touch `isPaymentMethodLocked` tests (Edge AC: unchanged and green).
- **VALIDATE**: `pnpm --filter @taxi/shared test && pnpm --filter @taxi/shared build`
- **SATISFIES**: Failure AC, Edge AC.

### Phase B — database

#### B1. UPDATE `db/src/schema/rides.ts`
- **ADD** to the extras array (`:132-141`):
  ```ts
  // #317 (architecture K5): card only. NOT VALID in migration 0019, so rows
  // written before it are neither scanned nor rewritten (35.² (5)); enforced on
  // every INSERT and UPDATE from then on. 0019 first refuses to run while a
  // cash ride is still in flight — see its header.
  check('rides_payment_method_not_cash_ck', sql`${t.paymentMethod} <> 'cash'`),
  ```
  **The second allowed residual grep hit.**
- **UPDATE** `paymentProviderRef` doc (`:73`): "NULL for anything unsettled and for a zero-amount ride."
- **VALIDATE**: `pnpm --filter @taxi/db typecheck`

#### B2. GENERATE and hand-edit migration 0019
- **RUN**: `pnpm --filter @taxi/db generate` (diffs snapshots; no DB needed).
- **EXPECT**: one new SQL file with exactly one statement, `ALTER TABLE "rides" ADD CONSTRAINT "rides_payment_method_not_cash_ck" CHECK ("rides"."payment_method" <> 'cash');`. Anything more means the schema drifted: stop and investigate.
- **EDIT** the file to exactly this shape:
  ```sql
  -- #317 (architecture K5): card only. Two statements, in this order, in ONE
  -- transaction (drizzle's migrator wraps every pending migration in one).
  -- 1. NOT VALID: existing rows are protected trip records (35.² (5)); they are
  --    not scanned and not rewritten. Every new INSERT/UPDATE is checked. The
  --    ALTER's ACCESS EXCLUSIVE lock is held to commit, so no cash ride can be
  --    written between this line and the guard below by the API still running.
  -- 2. Guard: refuse to migrate while a cash ride is in flight. After the CHECK,
  --    any UPDATE of a cash row fails, so an in-flight one could never change
  --    status again and would abort every DispatchSweeper pass that reaches it.
  --    The error names the rides: finish or cancel them in the console, then
  --    deploy again. `completed` is excluded: only settlement writes a completed
  --    row, and it refuses non-card before any UPDATE.
  ALTER TABLE "rides" ADD CONSTRAINT "rides_payment_method_not_cash_ck" CHECK ("rides"."payment_method" <> 'cash') NOT VALID;
  --> statement-breakpoint
  DO $$
  DECLARE ids text;
  BEGIN
    SELECT string_agg(id::text, ', ' ORDER BY created_at) INTO ids FROM rides
     WHERE payment_method = 'cash'
       AND status IN ('scheduled','requested','offered','queued','accepted','arriving','arrived','in_progress');
    IF ids IS NOT NULL THEN
      RAISE EXCEPTION 'cash_rides_in_flight: %; finish or cancel these rides, then migrate again', ids;
    END IF;
  END $$;
  ```
- **GOTCHA (order)**: the ALTER comes first on purpose. With the guard first, its `SELECT` takes no lock, so the old API (still serving during deploy) could commit a cash booking between the guard and the ALTER; `NOT VALID` would never scan it, and the stall D6 prevents would come back. With the ALTER first, its lock makes later writers wait, and once it commits they fail the CHECK. The single transaction is `observed`: `node_modules/drizzle-orm/pg-core/dialect.cjs:62-73` runs every statement of every pending migration inside one `session.transaction`. The lock level is `expected`, from the PostgreSQL ALTER TABLE docs (ADD CONSTRAINT other than FOREIGN KEY takes ACCESS EXCLUSIVE).
- **GOTCHA**: the status list must match `RIDE_STATUSES` minus `completed`, `settled` and the four `cancelled_by_*` (`ride-state-machine.ts:1-16`): 14 − 6 = 8 (`derived`). Open PR #338 carries no migration (`observed`: `gh pr list` 2026-12-02 → only #338, a rules change), so 0019 is free; if another branch lands a migration first, rebase and regenerate (epic: "merge serially, regenerate").
- **VALIDATE**: `pnpm --filter @taxi/db generate` again → no changes; `grep -c "NOT VALID" db/migrations/0019_*.sql` → 1; `grep -c "cash_rides_in_flight" db/migrations/0019_*.sql` → 1 (the RAISE; the header does not use the token).

#### B3. UPDATE db comments
- `db/src/schema/drivers.ts:33`: "Signed: commission owed between settlements nets against earnings (skeleton §5.3)."
- `db/src/schema/ledger.ts:15`: replace "cash rides debit driver commission owed" with "commission owed is debited from the driver".
- `db/src/seed/riga.ts:164-166`: "5000 is €50 IN CENTS of commission a driver may owe before dispatch stops offering to them — comfortably more than a day, less than an unbounded credit line, and re-openable in #20 without a deploy." (drops the cash-fare arithmetic, which described cash rides).
- **VALIDATE**: `grep -rnE '\bcash\b' db/src` → only `schema/rides.ts`.

#### B4. UPDATE `db/tests/schema-constraints.test.ts` (extend; db tests run one file at a time since #337)
- `:131` fixture → `card`.
- **ADD (failure)** `rejects a new cash ride — rides_payment_method_not_cash_ck`: the raw INSERT pattern above.
- **ADD (failure)** `refuses switching an existing ride to cash`: insert a card ride the way `:118-145` does, `UPDATE rides SET payment_method = 'cash' WHERE id = …`, assert `.cause` names the constraint.
- **ADD (edge)** `the cash CHECK is NOT VALID`: `SELECT convalidated FROM pg_constraint WHERE conname = 'rides_payment_method_not_cash_ck'` → `false`. Pins D1 against a regenerated migration.
- **ADD (failure)** `0019 refuses to migrate with a cash ride in flight`: load the file through `MIGRATIONS_DIR` (`import { MIGRATIONS_DIR } from '../src/migrate'`; `readdirSync(MIGRATIONS_DIR).find((f) => f.startsWith('0019_'))`), split on `--> statement-breakpoint`, and replay **every** statement in file order, as the migrator does:
  ```ts
  const SENTINEL = new Error('rolled back on purpose');
  const err = await db.transaction(async (tx) => {
    await tx.execute(sql`ALTER TABLE rides DROP CONSTRAINT rides_payment_method_not_cash_ck`);
    const [ride] = await tx.insert(rides).values({ /* real rider as at :118, status: 'requested', paymentMethod: 'cash' */ }).returning({ id: rides.id });
    for (const stmt of statements) await tx.execute(sql.raw(stmt));
    throw SENTINEL; // never commit the dropped constraint
  }).then(() => null, (e: unknown) => e);
  expect(err).not.toBe(SENTINEL);
  expect(String((err as Error).cause)).toMatch(new RegExp(`cash_rides_in_flight: ${ride.id}`)); // capture the id outside the callback
  ```
- **ADD (edge)** same shape with `status: 'completed'`: both statements succeed, so `err` **is** `SENTINEL`. Proves `completed` is excluded and that `NOT VALID` accepts an existing cash row.
- **GOTCHA**: the transaction always rolls back (guard raise or `SENTINEL`), so the constraint is never left dropped. The inserted user is outside the transaction only if created before it; create it inside, so the rollback removes it too (users are not protected, but keep the DB clean). `drizzle 0.45` wraps driver errors in `DrizzleQueryError`; assert on `.cause` (existing pattern).
- **VALIDATE**: `COMPOSE_PROJECT_NAME=taxi pnpm --filter @taxi/db test`
- **SATISFIES**: Failure AC (raw insert raises), D1, D6.

### Phase C — API

#### C1. UPDATE `services/api/src/features/payments/settlement.service.ts`
- **REFACTOR** (D2):
  ```ts
  private settlementMethodOf(ride: SettlableRide): 'card' {
    if (ride.paymentMethod === 'card') return 'card';
    this.logRefused(ride, 'payment_method_unsupported');
    throw new ConflictException('payment_method_unsupported');
  }
  ```
  Docblock: card is the only method this flow settles (#317). An allowlist, so every other `PAYMENT_METHOD_TYPES` value (a pre-#317 row, `balance`, `corporate`, or one not yet invented) is refused before money moves. Keep "narrowed once, above the charge, never inside the transaction".
- **UPDATE** `chargeIfNeeded`: delete the `method` parameter and the early return for the other method (`:286,290`); keep the zero-amount short-circuit and the instrument check. Update the call at `:95-100`; `method` still goes to `ledger.postRideSettlement`.
- **UPDATE** comments `:149-153` ("zero-amount rides reach here with no charge behind them"), `:280-283` ("Card rides charge unless the amount is zero"), `:385-389` ("null on a zero-amount ride, which `chargeIfNeeded` short-circuits").
- **VALIDATE**: `pnpm --filter @taxi/api typecheck`
- **SATISFIES**: Expected AC (settlement takes the card path).

#### C2. UPDATE `services/api/src/features/ledger/settlement-entries.ts`
- `SettlementInput.paymentMethod: 'card'`; `collectionPair` keeps only the platform `card_settlement` collector (keep the function and the `balance`/`corporate` comment at `:103-106`).
- Docblock `:41-69`: collection = "the platform through Stripe"; delete the cash row of the table; keep "the rider nets to zero" with its prepaid/corporate argument, dropping "and a balance on cash"; "platform's money on hand" for "cash on hand".
- **VALIDATE**: `pnpm --filter @taxi/api typecheck`

#### C3. UPDATE `services/api/src/features/rides/ride-quote.service.ts:59-74`
- `paymentMethod: 'card'`. Comment: "and `paymentMethod` is FIXED at 'card', the only bookable method (#317). Fixed, not defaulted: `UpfrontFixedStrategy` does not read it, and §7 requires one price whatever the method. A future strategy that DOES read it must fail review here."
- **SATISFIES**: Expected AC (quote carries card).

#### C4. UPDATE api comments (no logic)
- `payments/index.ts:18-27`, `payments/payments.module.ts:39-40`, `payments/card-payments-disabled.provider.ts:5,11`, `common/config/env.schema.ts:269`: "Until #321 there is no card rail in production. Settlement reaches this provider and it refuses, so a completed ride stays `completed` with a `payment.settlement.*` log line, instead of pretending to charge."
- `ledger/index.ts:6,37`, `rides/index.ts:9`, `dispatch/index.ts:57-58`, `dispatch/strategies/auto-match.strategy.ts:30`, `dispatch/strategies/candidate-filter.ts:46-50`: debt is "commission owed between settlements"; no behaviour change.
- **VALIDATE**: `grep -rnE '\bcash\b' services/api/src --include='*.ts' | grep -vE '\.spec\.ts:'` → empty.

#### C5. UPDATE api specs (28 files, `observed`), by kind
1. **Fixture swap** (`'cash'` → `'card'`, assertions follow; mechanical): `rides.service.spec.ts`, `lifecycle/{arrival-announce.integration,arrival-announce.service,driver-ride,ride-pickup-pin.integration,ride-read.integration}.spec.ts`, `ride-events.integration.spec.ts`, `dispatch/{dispatch-notifier,force-assign.service,offer-builder}.spec.ts`, `dispatch/strategies/{auto-match.strategy,geozone-queue.strategy}.spec.ts`, `dispatch/bookings/bookings.service.spec.ts`, `drivers/drivers.integration.spec.ts`, `drivers/admin/admin-drivers.integration.spec.ts`, `customers/customers.integration.spec.ts`, `notifications/tracking/tracking.integration.spec.ts`, `ledger/earnings.integration.spec.ts:54` (raw ride row), `payments/payments.module.spec.ts`, `dispatch/dispatch.integration.spec.ts:231,1010-1011,1086` (the wire carries the booked method → `card`; reword the `:1010` comment).
2. **Semantic rewrites**:
   - `settlement.service.spec.ts:195-207` ("never calls the provider for a cash ride") → delete; the card-charge test at `:170` and the zero-amount test at `:239` cover both remaining branches. Extend the refusal `it.each` at `:251` from `['balance','corporate']` to `['cash','balance','corporate']`, naming `cash` "a pre-#317 row" in the test title: proves a legacy cash row is refused with 409 and the provider is not called. `:407-427` ("CASH write rolls back") → a zero-amount card ride (`settlable({ totalCents: 0, … })` as `:239` builds it), asserting `providerRef: null`, `paymentMethod: 'card'`.
   - `ledger/settlement-entries.spec.ts`: helper `input(method)` at `:21` → `input()` card-only. Delete `:62-72` (cash six entries) and `:74-98` (cash/card differ in one pair). `:116`, `:125-129`: switch the cash rows of the rounding table to card (keeps the rounding coverage). `:143-155`: keep only the card half (`driverBalanceDelta === driverNetCents`).
   - `ledger/ledger.service.spec.ts:76`: helper card-only; delete `:109-119` (cash debits commission).
   - `payments/payments.integration.spec.ts:322-385` → rename `blocks the driver past the debt limit, while force-assign still reaches them (edge, #12 AC #2)`. Delete the cash settle and netting half (`:327-349`); keep the limit half as is (it already sets `balanceCents` directly), with `book(r.auth, 'card')`. `:575-600` role test: `completedRide(r.auth, d, 'card')`; reword the comment "Cash, so … the payments fake stays out" to "The rider is enrolled, so the fake records one charge; the role path is what is under test."
   - `dispatch/strategies/candidate-filter.spec.ts:22,155-160`: fixture → card; rename the test `keeps a driver who owes commission inside the limit (expected)` and reword its comment; assertions unchanged.
   - `rides/lifecycle/ride-lifecycle.integration.spec.ts:201,546-584` (D7): book `card`; the pre-accept PATCH sends `card` (200, no-op); the post-accept PATCH sends `card` and still expects 409 `payment_method_locked`; the request-snapshot assertion at `:580` → `'card'`. ADD before acceptance: PATCH with `cash` → 400 (failure).
3. **New failure tests**:
   - `rides/rides.integration.spec.ts`: all 16 fixtures → `card`; inside `rejects multi-taxi orders, past pickups and malformed bodies (failure)` (`:287`) ADD a `paymentMethod: 'cash'` body → 400.
   - `dispatch/bookings/bookings.integration.spec.ts`: ADD dispatcher booking with `paymentMethod: 'cash'` → 400 and no `rides` row.
   - The card settle end to end already exists (`payments.integration.spec.ts`, the test ending `:300-319`: one provider call keyed `settlementIdempotencyKey(ride.id)`, six entries, balance delta). No new test needed; it is the Expected AC's settlement leg.
- **GOTCHA**: `services/api` is **jest**. Integration riders default to enrolled (`rider(n, enrolled = true)`).
- **VALIDATE**: `COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:${REDIS_PORT:-6379} pnpm --filter @taxi/api test`
- **SATISFIES**: Expected, Edge (fixtures), Failure ACs.

### Phase D — apps

#### D1. Rider: CREATE `payment-line.tsx`, DELETE `payment-chips.tsx`
- **IMPLEMENT**:
  ```tsx
  /** How the rider pays, shown before the request (MK 541 p. 7.2). Card is the
   *  only method since #317, so this is a statement, not a control: one
   *  accessible node, nothing to tap, no 44 px target or focus state to give. */
  export function PaymentLine() {
    const t = useT();
    return (
      <View accessible accessibilityRole="text" accessibilityLabel={t('rider.book.payment_a11y')} style={styles.row}>
        <Text style={styles.title}>{t('rider.book.payment_label')}</Text>
        <Text style={styles.value}>{t('rider.book.payment_card')}</Text>
      </View>
    );
  }
  ```
  Styles: `title` copies `booking-screen.tsx:269` (`fontSize.sm`, `colors.fgMuted`); `value` `fontSize.md`, `colors.fg`; `row` `gap: spacing.xs`.
- **UPDATE** `booking-screen.tsx:225-231` → `<PaymentLine />` (the section title moves inside it); import from `./payment-line`.
- **UPDATE** `index.ts:4` → `export { PaymentLine } from './payment-line';` (no other importer of `PaymentChips`, `observed`).
- **UPDATE** `booking-draft.ts`: remove `paymentMethod` (`:14,44`), the `setPaymentMethod` action (`:33`) and case (`:101-102`), rule 2 of the docblock (`:67-72`, renumber rule 3 → 2); drop the unused `BookablePaymentMethod` import.
- **UPDATE** `use-book-ride.ts:69` → `paymentMethod: 'card',`.
- **VALIDATE**: `pnpm turbo run typecheck lint --filter @taxi/rider`
- **SATISFIES**: Expected AC (rider booking carries card), UX.

#### D2. Rider tests
- CREATE `payment-line.test.tsx` (delete `payment-chips.test.tsx`): (expected) shows the card label; (edge) one node labelled `t('rider.book.payment_a11y')`; (failure-shaped) `queryByRole('radio')` and `queryByRole('radiogroup')` are null.
- `booking-draft.test.ts:110-125`: delete the `setPaymentMethod` case.
- `accessibility.test.tsx:22`: render `<PaymentLine />` and assert its label instead of the chips.
- `use-book-ride.test.tsx:93`: expected body `paymentMethod: 'card'`.
- `ride-status/use-ride-status.test.tsx:63`: fixture → `card`.
- **VALIDATE**: `pnpm turbo run test --filter @taxi/rider`

#### D3. Driver: UPDATE `receipt.tsx` and callers
- `paymentMethodLabel(t)` → `return t('driver.offer.payment_card');`. Docblock: "Every ride is card since #317. Both surfaces read this one function, so a method that ever needs its own label changes here."
- Remove the `method` argument at `active-ride-screen.tsx:162`, `use-active-ride.tsx:178`, `offer-card-props.ts:98`.
- `Receipt`: remove the `paymentMethod` prop and its type; update `active-ride-screen.tsx:97` and `earnings-screen.tsx:48`; drop `PaymentMethodType` imports that become unused.
- `offer-card-props.ts:118`: "before hearing how the fare is paid".
- **GOTCHA**: `use-active-ride.tsx:178` keeps its `effect.method ? …` branch: the payment-changed announcement and `active-ride-state.ts:116,279` are out of scope, only the label call changes.
- **VALIDATE**: `pnpm turbo run typecheck lint --filter @taxi/driver`

#### D4. Driver tests
- `'cash'` fixtures → `'card'` and `driver.offer.payment_cash` → `payment_card` in: `active-ride-screen`, `active-ride-state`, `arrival-announce`, `receipt`, `use-active-ride`, `offer-card-props`, `offer-state`, `use-offers`, `push-registrar`, `route-notification` tests, plus `offers/offer-card.test.tsx:25,62` (uses the removed key; typecheck finds it).
- `receipt.test.tsx:30-55` and `offer-card-props.test.ts:190-220,299`: where two cases differed only by method, keep one card case.
- **VALIDATE**: `pnpm turbo run test --filter @taxi/driver`

#### D5. Dispatch: phone form
- `booking-draft.ts`: remove `paymentMethod` from `BookingDraft` (`:60`), `emptyDraft` (`:86-89` with its comment) and `draftSchema` (`:215`) (D3); drop the unused import.
- `use-booking-form.ts`: remove `setPaymentMethod` (`:97,232-235,383`); body `paymentMethod: 'card',` (`:333`).
- `booking-form.tsx:135-173`: replace the radio `<fieldset>` with
  ```tsx
  <div>
    <div style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>
      {formatMessage(LANG, 'console.payment_method')}
    </div>
    <p style={{ margin: 0, fontSize: 'var(--font-size-sm)' }}>
      {formatMessage(LANG, 'console.payment_card_sms')}
    </p>
  </div>
  ```
  Not interactive: no tab stop added, so the keyboard-first order is unchanged.
- **GOTCHA**: `draftSchema` stays non-strict, or D3's legacy load fails.
- **VALIDATE**: `pnpm turbo run typecheck lint --filter @taxi/dispatch`

#### D6. Dispatch tests
- `booking-form.test.tsx:97`: `expect(body.paymentMethod).toBe('card')`.
- `booking-form.test.tsx:108-135` tab-order test: expected order is unchanged; update only the comment at `:124` (drop "(payment radios)").
- `booking-form.test.tsx:218-240` keeps `paymentMethod: 'cash'` in the **persisted JSON** on purpose: it is the pre-#317 draft D3 must still load. Add a comment saying so; the test's existing assertions prove the restore.
- ADD (expected) in `booking-form.test.tsx`: the form shows `formatMessage('lv','console.payment_card_sms')` and `queryAllByRole('radio')` is empty.
- ADD (edge) in `booking-draft.test.ts` after `:107-116`, same shape: `restores a draft persisted before #317, ignoring its payment method` — `{ ...bookableDraft(), paymentMethod: 'cash' }` → `deserializeDraft` returns the draft with `phone` intact and no `paymentMethod` key.
- **VALIDATE**: `pnpm turbo run test --filter @taxi/dispatch`
- **SATISFIES**: Expected AC (phone form carries card), Edge (no lost draft).

### Phase E — docs, issue notes, AC grep, gate

#### E1. UPDATE docs that become false
- `services/api/CLAUDE.md`: ledger bullet → the collection pair is the platform's (card); `cash_settlement` is a dead entry type. Payments bullet → replace "Cash never calls the provider at all…" with "Settlement refuses any non-card method above the seam (#317)". Debt bullet → the limit stays; on card-only a balance only rises until #325. `CardPaymentsDisabledProvider` exception → "production has no card rail until #321; the provider refuses at call time and settlement logs it".
- `apps/rider/CLAUDE.md:13`: "changing the payment method does neither" → "there is no payment choice since #317".
- `.claude/references/dispatch-strategies.md:8`: debt wording.
- `docs/runbooks/rider-a11y-walkthrough.md:116`: the step becomes "the payment line reads 'Payment: card' as one node".
- `docs/runbooks/settlement-recovery.md:34-44`: drop the cash column; add "a pre-#317 cash ride answers 409 `payment_method_unsupported` forever; it is a protected record and stays `completed`".
- `docs/runbooks/hetzner-deploy.md:993`: the row becomes "**No ride can settle** | Card-only since #317 and no card rail until #321: settle answers 409 `payment_instrument_missing` (no enrolled card) or the provider refuses. Rides stay `completed`, nothing is charged, and they settle once #321 lands."
- `docs/runbooks/hetzner-deploy.md` migrations section (`:359+`): add a "Migration 0019 (#317)" note that opens with the LIVE CHANGE block from `~/Developer/gilchrist/docs/connections/live-wordpress-workflow.md`, filled in:
  ```
  LIVE CHANGE
  Site / system:   Hetzner box, compose stack (api + Postgres)
  Target folder:   none — no files are written; the deploy workflow applies 0019
  Files written:   none
  Files never touched: .env, compose.prod.yml, Caddyfile
  Backup first:    BACKUP_RCLONE_REMOTE=r2crypt: scripts/backup-db.sh (note the time)
  Rollback:        none needed if 0019 refuses: the whole migration rolls back and the previous API keeps running (§ forward-only migrations)
  Check after:     api /health green; the deploy log has no `cash_rides_in_flight` line
  ```
  Then the steps, with no SQL run on the box: (1) back up, (2) deploy. (3) If the deploy refuses with `cash_rides_in_flight: <ids>`, open each named ride in the dispatch console and cancel it (or wait for it to finish), then deploy again. The guard is the check; nobody queries the live database.
- **VALIDATE**: `grep -rnE '\bcash\b' services/api/CLAUDE.md apps/rider/CLAUDE.md .claude/references/dispatch-strategies.md docs/runbooks/` — every hit says "pre-#317", "#317" or names the dead enum value.

#### E2. Run the AC grep
- `grep -rlE '\bcash\b' packages/shared/src services/api/src apps/*/src apps/dispatch/app db/src | grep -vE '\.(spec|test)\.tsx?$' | sort`
- **EXPECT** (`expected`): `db/src/schema/rides.ts` and `packages/shared/src/enums.ts`, **2 files**. Run once more without `-l` and confirm each hit is the enum member, the CHECK or the CHECK's comment. Record the observed count in the PR body.
- Fixture check: `grep -rnE "paymentMethod: 'cash'|payment_method.*'cash'" apps services packages db --include='*.ts' --include='*.tsx' | grep -v node_modules` → only the deliberate failure inputs (A4, B4, C5.2's `it.each` and lock PATCH, C5.3, D6's persisted legacy draft).

#### E3. Post the hand-offs (at PR time, after the PR exists)
- `gh issue comment 321 --body '…'`: "#317 (PR #N) leaves every completed ride answering 409 `payment_instrument_missing` until enrolment lands here; production also binds `CardPaymentsDisabledProvider`. Completed rides keep the ride-derived key `settle:<rideId>`, so they are settleable once this ships; decide here whether pre-hold completed rides settle through `charge()` or another path."
- `gh issue comment 324 --body '…'`: "#317 ships the console line `console.payment_card_sms` ('Card — the caller pays by SMS link', LV/RU/EN). The pay-link SMS this ticket sends must match it."

#### E4. Gate
- `REDIS_TEST_URL=redis://localhost:${REDIS_PORT:-6379} COMPOSE_PROJECT_NAME=taxi pnpm turbo run typecheck lint test build --force --concurrency=4`. One gate at a time (shared test DB).
- **SATISFIES**: Done AC.

---

## TESTING STRATEGY

### Unit Tests
- shared (vitest): `cash` refused on all three bookable schemas; `BOOKABLE_PAYMENT_METHODS` equals `['card']`.
- api (jest): settlement refuses `cash`/`balance`/`corporate` before the provider; zero-amount card ride skips the provider; ledger card set sums to zero, driver `+driverNetCents`.
- apps (vitest + RTL): static line, single accessible node, no radios; driver label always card; phone body card; legacy phone draft loads.

### Integration Tests
- api: `POST /rides` cash → 400; dispatcher booking cash → 400; PATCH cash → 400; lock still 409 after accept; card settle end to end with `RecordingPaymentsProvider`; debt-limit block via direct balance write.
- db: CHECK refuses INSERT and UPDATE; `convalidated = false`; 0019 guard raises on an in-flight cash ride and passes on a completed one.
- No socket or room-join change. `rideOfferEventSchema` keeps `PAYMENT_METHOD_TYPES`; `dispatch.integration.spec.ts:1010` already asserts the method arrives on `ride:offer` (now `card`) in the app's real order (book, then the sweeper offers to a connected driver).

### Edge Cases
| Edge case | Verified in |
|---|---|
| Seed contains no cash rides | Seed inserts no rides (`observed`: `grep -n "insert(rides" db/src/seed/*.ts` → nothing); db seed tests green after 0019 |
| Every fixture is card | E2 fixture grep |
| `isPaymentMethodLocked()` unchanged | shared lock tests untouched; C5.2 lifecycle lock test (card→card after accept → 409) |
| Old cash rows do not block the migration | B4 `convalidated = false`; Level 4 step 1 |
| In-flight cash ride at deploy | B4 guard test (raises); E1 runbook steps |
| Completed cash ride at deploy | B4 guard test (passes); C5.2 `it.each` (settle → 409, no charge) |
| Saved phone draft from before deploy | D6 edge test + `booking-form.test.tsx:218` |
| Switching a ride to cash | B4 UPDATE test (DB); C5.2 PATCH → 400 (API) |
| Static payment line: loading / empty / error / offline | **N/A**: a constant from the catalog, no fetched data, no interaction, so none of these states exist. Booking-screen states are unchanged. |

---

## VALIDATION COMMANDS

### Level 1: Syntax & Style
```bash
pnpm turbo run typecheck lint --concurrency=4
```

### Level 2: Unit Tests
```bash
pnpm --filter @taxi/shared test
pnpm turbo run test --filter @taxi/rider --filter @taxi/driver --filter @taxi/dispatch
```

### Level 3: Integration Tests
```bash
COMPOSE_PROJECT_NAME=taxi pnpm --filter @taxi/db test
COMPOSE_PROJECT_NAME=taxi REDIS_TEST_URL=redis://localhost:${REDIS_PORT:-6379} pnpm --filter @taxi/api test
REDIS_TEST_URL=redis://localhost:${REDIS_PORT:-6379} COMPOSE_PROJECT_NAME=taxi pnpm turbo run typecheck lint test build --force --concurrency=4
```

### Level 4: Manual Validation (dev compose only; nothing here touches the Hetzner box)
1. **Guard and migration over existing rows.** On `main`, before switching branches: `docker compose exec -T db psql -U taxi -d taxi -c "select status, count(*) from rides where payment_method='cash' group by status"`. Switch to the branch, `pnpm --filter @taxi/db migrate:run`. If any count was in an in-flight status, the run fails with `cash_rides_in_flight: N`; cancel those rides from the dispatch console and rerun. It then exits 0 and the counts are unchanged.
2. **Raw insert refused.** `docker compose exec -T db psql -U taxi -d taxi -c "insert into rides (order_id,status,rider_id,request,payment_method,category) values (gen_random_uuid(),'requested',gen_random_uuid(),'{}','cash','standard')"` → error naming `rides_payment_method_not_cash_ck`.
3. **API refusal.** `pnpm --filter @taxi/api dev`, rider token from the dev OTP flow: POST `/rides` with `"paymentMethod":"cash"` and a fresh `Idempotency-Key` → `400`.
4. **Rider app.** Booking screen shows "Payment / Card", no chips; the iOS Accessibility Inspector reads one node "Payment: card".
5. **Phone form.** `/dispatch` → new phone order: no payment radios, the LV line shows; book; `select payment_method from rides order by created_at desc limit 1` → `card`.
6. **Card settlement.** Enrol the step-3 rider: `docker compose exec -T db psql -U taxi -d taxi -c "update users set payment_customer_ref='cus_dev', payment_instrument_ref='pm_dev' where phone='+371…'"`; book, accept and complete in dev; `POST /rides/:id/settle` as the driver → 201, `payment.stub.charge_succeeded` in the api log, status `settled`, `payment_provider_ref = 'stub_pi_settle:<rideId>'`. Without the update the same call answers 409 `payment_instrument_missing` (R1).

---

## ACCEPTANCE CRITERIA

- [ ] **Expected**: a quote and a booking from the rider app and the phone form carry `card` (C3, D2, D6; Level 4 steps 4–5); settlement takes the card path (C5 existing end-to-end test; Level 4 step 6).
- [ ] **Edge**: the seed and every fixture contain no cash rides (E2 fixture grep, edge table); `isPaymentMethodLocked()` unchanged for card (shared tests untouched; lifecycle lock test).
- [ ] **Failure**: `POST /rides` with `paymentMethod: 'cash'` → 400 from the shared zod schema (C5.3, A4); a raw SQL insert of a cash ride raises on the CHECK (B4).
- [ ] AC grep returns `packages/shared/src/enums.ts` and `db/src/schema/rides.ts` (2 files, `expected`); observed count in the PR body.
- [ ] Gate green with `REDIS_TEST_URL` set.
- [ ] Docs in E1 updated; E3 comments posted.

---

## COMPLETION CHECKLIST

- [ ] Tasks done in order, each VALIDATE run
- [ ] `drizzle-kit generate` reports no drift after B2
- [ ] Gate green (observed, command named in the report)
- [ ] Level 4 steps 1–6 run, or each skipped one named with its reason
- [ ] PR body carries the grep count (`observed`), R1 and D6's deploy note

---

## RISKS (each with what closes it)

- **R1: no ride can settle between this deploy and #321.** Nothing writes `users.payment_customer_ref` (`observed`: only writer is `payments.integration.spec.ts:170-178`), and production binds `CardPaymentsDisabledProvider`. **Closed by:** no app calls settle (`observed`: no `settle` call in `apps/driver/src` or `apps/dispatch/src`), so no rider or driver sees an error; completed rides keep the ride-derived key and settle once #321 lands; the operator runbook row says so (E1); #321 receives the hand-off (E3); dev can settle via Level 4 step 6. Architecture K5: "not gated on live card while nothing is in production".
- **R2: the phone form names an SMS link that #324 sends.** The issue's UX section prescribes the wording and says the link lands in the phone-payments ticket. **Closed by:** the string is console-only (dispatcher-facing); #324 receives the exact string to match (E3).
- **R3: an in-flight cash ride at deploy would stall dispatch.** **Closed by:** D6 guard, B4 tests, E1 runbook steps.
- **R4: unknown cash rows on the Hetzner DB.** **Closed by:** D1 (`NOT VALID`) and D6 make both "there are some" and "there are none" safe; if any are in flight, the refused deploy names them, so nobody needs to query the live database.
- **R6: a future writer of old rows.** Any later code that UPDATEs a pre-#317 cash row (e.g. #320's rider erasure, if it touches `rides`) fails on the CHECK. **Closed by:** the CHECK's comment in `rides.ts` (B1) and the `services/api/CLAUDE.md` note (E1) say so; add to E1's ledger/payments edit: "a pre-#317 cash row cannot be updated; a new writer of old rows must skip or handle `payment_method = 'cash'`".
- **R5: 49 test files to edit.** **Closed by:** C5/D2/D4/D6 name every file, line and the action per file; typecheck flags every removed key and field.

## OPEN QUESTIONS / ASSUMPTIONS

- None blocking. LV/RU strings (D8) get the owner's read in review, as every catalog change does.

## NOTES

- Figures, with provenance:
  - 29 shipped files: `observed` 2026-12-02 on `389f186`, `grep -rlE '\bcash\b' packages/shared/src services/api/src apps/*/src apps/dispatch/app db/src | grep -vE '\.(spec|test)\.tsx?$' | wc -l` → 29, matching the issue's figure on `658d052`.
  - 49 test files: `observed` same commit, `grep -rlE '\bcash\b' packages services apps db --include='*.ts' --include='*.tsx' | grep -v node_modules | grep -vE '/(dist|\.next)/' | grep -E '\.(spec|test)\.|/tests?/' | wc -l` → 49 (28 in `services/api`, 20 in apps and shared, 1 in db).
  - 8 in-flight statuses: `derived`, 14 in `RIDE_STATUSES` − `completed`, `settled`, 4 `cancelled_by_*`.
  - Residual 2 files: `expected` (E2 observes it).
- **Why `NOT VALID` plus a guard, not a data fix:** (a) a plain CHECK fails on any cash row; (b) `UPDATE … SET payment_method='card'` rewrites protected trip records and states a payment that never happened; (c) a `created_at < …` carve-out writes a deploy date into the schema; (d) cancelling in-flight rides inside the migration writes `rides.status` outside `RideTransitionService` and skips the `ride_events` row. `NOT VALID` touches no history; the guard hands in-flight rides back to the normal transition path.
- **Why an allowlist over the switch:** the switch's value was "adding a method stops compiling". The allowlist keeps the safe half (a new method is refused, never charged) without a shipped `case 'cash'`.
- Friction audit: rider intent → request was pickup, destination, optional method chip, Request; now pickup, destination, Request: one fewer decision for a rider who used to switch method. Phone form loses one field and its two radio stops.
- Breadboard: booking → [payment line: "Card", read as "Payment: card"] → [Request]. Phone form → [payment line: "Card — the caller pays by SMS link"] → [Book].

## Confidence

**9/10** for one-pass success (`expected`). Every file, line and test change is named from the source; every risk has a closing task; the migrator's single transaction is read from source. Not 10, because two things only an implementation run can show: drizzle-kit's exact generated output (B2), and the B4 replay test that drops and restores a constraint inside a rolled-back transaction. Each has a VALIDATE step that fails loudly if wrong. A 10 here would be a figure with no run behind it.

## AMENDMENTS

- 2026-12-02 — Raised from 7/10: verified each test rewrite against its file (C5, D2, D4, D6 now name lines and actions); found and closed R3 (in-flight cash rides would stall the dispatch sweeper under `NOT VALID`) with the 0019 guard (D6) and its tests; resolved Q1 as D7 (lock is status-based, `observed`); added runbook and issue hand-offs for R1/R2 (E1, E3); removed `console.payment_card` (only consumer is the deleted radio).
- 2026-12-02 — Review pass: 0019 reordered to ALTER-then-guard so the old API cannot commit a cash ride between the two (single transaction `observed` in drizzle's `dialect.cjs:62-73`); guard names the ride ids; B4 replays all of 0019 via `MIGRATIONS_DIR`; D6's `completed` exclusion backed by a read of all 8 `rides` writers; runbook no longer queries the live DB (global live-systems rule); R6 added.

## Amendment: PR #341 review round 1 (2026-12-02)

A3/B3/C4's debt wording ("commission owed between settlements", "a zero limit would block them at the first cent", "a driver may owe") described a mechanism card-only removed. The shipped docblocks now say the limit only applies to debt carried from pre-#317 cash rides and that on card-only a balance only rises (#325). E1's `settlement-recovery.md` query gains `AND payment_method = 'card'`; the `hetzner-deploy.md` §9 row says card rides settle once #321 lands and pre-#317 cash rides stay `completed`; §5.1 gains a rider-first step and §9 a row making #324 a precondition of deploying the console. Details: `.claude/reports/pr-341-review-fixes.md`.
