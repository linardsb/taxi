import { isTerminal, RIDE_STATUSES } from '@taxi/shared';
import {
  customers,
  erasureRequests,
  rides,
  savedPlaces,
  users,
} from '@taxi/db';
import { and, eq, inArray, ne, notInArray, notLike, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { DbTx } from '../../common/db/db.module';
import { ERASED_REQUEST_FIELDS } from './erased-request';

const TERMINAL_STATUSES = RIDE_STATUSES.filter(isTerminal);

export interface EraseRiderResult {
  ridesErased: number;
  /** Pre-#317 cash rides: the `rides_payment_method_not_cash_ck` CHECK refuses any write to them. */
  cashRidesSkipped: number;
  /** Rides not yet ended. The endpoint refuses an open ride; only the re-apply runner can meet one. */
  liveRidesSkipped: number;
}

/**
 * Erases one rider's personal data (#320, GDPR art. 17), inside the caller's
 * transaction. The only writer of `rides.request` after creation: it sets
 * `taxi.erasure` for this transaction alone, which trigger
 * `rides_request_guard` (migration 0034) requires.
 *
 * Idempotent, so the re-apply runner can run it again after a restore: the
 * phone is replaced once, an erased request is skipped, and the
 * `erasure_requests` row is inserted once. Never writes `ride_events`,
 * `ride_offers` or `ride_snapshots`; `rides.rider_id` stays (decision A2).
 */
export async function eraseRider(
  tx: DbTx,
  userId: string,
  opts: { eraseAddresses: boolean },
): Promise<EraseRiderResult> {
  // `true`: the setting ends with this transaction.
  await tx.execute(sql`select set_config('taxi.erasure', 'on', true)`);

  // Unique and not null, so a token replaces the phone; never a valid phone.
  await tx
    .update(users)
    .set({ phone: `erased:${randomUUID()}` })
    .where(and(eq(users.id, userId), notLike(users.phone, 'erased:%')));
  await tx
    .update(users)
    .set({ displayName: null, email: null, pushToken: null })
    .where(eq(users.id, userId));

  const customerIds = tx
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.userId, userId));
  await tx
    .delete(savedPlaces)
    .where(inArray(savedPlaces.customerId, customerIds));
  await tx
    .update(customers)
    .set({ label: null, notes: null })
    .where(eq(customers.userId, userId));

  let ridesErased = 0;
  if (opts.eraseAddresses) {
    const erased = await tx
      .update(rides)
      .set({
        request: sql`${rides.request} || ${JSON.stringify(ERASED_REQUEST_FIELDS)}::jsonb`,
      })
      .where(
        and(
          eq(rides.riderId, userId),
          inArray(rides.status, TERMINAL_STATUSES),
          ne(rides.paymentMethod, 'cash'),
          sql`${rides.request}->'pickup' IS DISTINCT FROM 'null'::jsonb`,
        ),
      )
      .returning({ id: rides.id });
    ridesErased = erased.length;
  }

  const [skipped] = await tx
    .select({
      cash: sql<number>`count(*) filter (where ${inArray(rides.status, TERMINAL_STATUSES)} and ${rides.paymentMethod} = 'cash')::int`,
      live: sql<number>`count(*) filter (where ${notInArray(rides.status, TERMINAL_STATUSES)})::int`,
    })
    .from(rides)
    .where(eq(rides.riderId, userId));

  await tx
    .insert(erasureRequests)
    .values({ userId, addressesErased: opts.eraseAddresses })
    .onConflictDoNothing();

  return {
    ridesErased,
    cashRidesSkipped: skipped?.cash ?? 0,
    liveRidesSkipped: skipped?.live ?? 0,
  };
}
