import { sql } from 'drizzle-orm';
import { bigint, jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import { drivers } from './drivers';
import { vehicles } from './vehicles';

/**
 * The kept history of every correction (#319, K1 "corrections are appends").
 * Written ONLY by triggers (migrations 0021 and 0023), so no code path can
 * skip it. For carriers and vehicles they copy the whole previous row
 * (`to_jsonb(OLD)`) on every UPDATE that changes it, so a column added later
 * is in the history by default; drivers differ, see `driverLicenceVersions`.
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

/**
 * As `carrierVersions`, for a driver's licence data and carrier link (#319).
 * `previous` holds five columns only: `carrier_id`, `taxi_register_number`,
 * `person_code_encrypted` (still ciphertext), `licence_verified_by` and
 * `licence_document_ref`. The rest of the `drivers` row changes on every
 * shift and holds a push token and a balance, which must not enter a table
 * nobody can clean. A change from all five empty writes no row: there is no
 * previous value.
 */
export const driverLicenceVersions = pgTable('driver_licence_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().unique(),
  driverId: uuid('driver_id')
    .notNull()
    .references(() => drivers.userId),
  previous: jsonb('previous').notNull(),
  replacedAt: timestamp('replaced_at', { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
});
