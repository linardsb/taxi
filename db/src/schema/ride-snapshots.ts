import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { vidDistanceSourceEnum } from './enums';
import { rides } from './rides';

/**
 * A completed ride's frozen VID record (#327, architecture K9; MK 541 p. 11):
 * the p. 11 facts plus the exact body sent to VID, written in `complete()`'s
 * transaction by `features/vid` only. UPDATE, DELETE and TRUNCATE raise
 * (migration 0030): a protected record.
 *
 * Revision 1 at completion; a later revision only once the latest is
 * `rejected` (a VID 400, or a body that could not be decrypted), and
 * it names the row it `supersedes`. A resend repeats the same revision's body
 * byte for byte. No rider identity and no addresses. `body_encrypted` holds
 * the driver's person code, so it is encrypted with `PersonalDataCipher` (the
 * person-code key) and never logged.
 */
export const rideSnapshots = pgTable(
  'ride_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    revision: integer('revision').notNull(),
    supersedes: uuid('supersedes').references(
      (): AnyPgColumn => rideSnapshots.id,
    ),
    carrierRegisterNumber: text('carrier_register_number').notNull(),
    plate: text('plate').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    distanceMeters: integer('distance_meters').notNull(),
    distanceSource: vidDistanceSourceEnum('distance_source').notNull(),
    fareCents: integer('fare_cents').notNull(),
    commissionCents: integer('commission_cents').notNull(),
    /** VID's `PaymentType` value, as it is in the body. */
    paymentType: text('payment_type').notNull(),
    bodyEncrypted: text('body_encrypted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    uniqueIndex('ride_snapshots_ride_revision_uix').on(t.rideId, t.revision),
    check('ride_snapshots_revision_ck', sql`${t.revision} >= 1`),
    check(
      'ride_snapshots_supersedes_ck',
      sql`(${t.revision} = 1) = (${t.supersedes} IS NULL)`,
    ),
  ],
);
