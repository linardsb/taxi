import { sql } from 'drizzle-orm';
import { bigint, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import { vehicles } from './vehicles';

/**
 * The kept history of every correction (#319, K1 "corrections are appends").
 * Written ONLY by the triggers of migration 0021, which copy the whole
 * previous row (`to_jsonb(OLD)`) on every UPDATE that changes it, so no code
 * path can skip it and a column added later is in the history by default.
 * UPDATE, DELETE and TRUNCATE raise: a protected record under 35.² (5).
 *
 * Order by `seq`, never by `replaced_at`. No index on the record id yet: no
 * code reads them, and the carrier portal (#323) adds the one its query needs.
 */
export const carrierVersions = pgTable('carrier_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().unique(),
  carrierId: uuid('carrier_id')
    .notNull()
    .references(() => carriers.id),
  /** The `carriers` row as it was before the change, keyed by column name. */
  previous: jsonb('previous').notNull(),
  replacedAt: timestamp('replaced_at', { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
});

/** As `carrierVersions`, for `vehicles`. */
export const vehicleVersions = pgTable('vehicle_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().unique(),
  vehicleId: uuid('vehicle_id')
    .notNull()
    .references(() => vehicles.id),
  /** The `vehicles` row as it was before the change, keyed by column name. */
  previous: jsonb('previous').notNull(),
  replacedAt: timestamp('replaced_at', { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
});
