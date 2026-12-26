import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { vidDeliveryStatusEnum } from './enums';
import { rideSnapshots } from './ride-snapshots';

/**
 * The VID outbox (#327, K9): one row per snapshot revision, created `pending`
 * with it. Mutable delivery state, not a protected record. `updated_at` is
 * kept by the `vid_deliveries_set_updated_at` trigger (migration 0030), never
 * by `$onUpdate` (see `rides.updatedAt`).
 *
 * `vid_deliveries_undelivered_ix` serves the sweeper's batch, its probe and the
 * stall alert, which all read the oldest `pending`/`blocked` rows.
 */
export const vidDeliveries = pgTable(
  'vid_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    snapshotId: uuid('snapshot_id')
      .notNull()
      .unique()
      .references(() => rideSnapshots.id),
    status: vidDeliveryStatusEnum('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    lastResponse: text('last_response'),
    receipt: text('receipt'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('vid_deliveries_undelivered_ix')
      .on(t.createdAt)
      .where(sql`${t.status} IN ('pending', 'blocked')`),
  ],
);
