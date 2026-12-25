import { pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import { users } from './users';

/**
 * A carrier's login (#323, architecture K4): the `carrier` user a phone signs
 * in as, and the one carrier it acts for. PK = user_id, so one phone is one
 * carrier; a carrier may have many logins. Written only by the api's
 * `provisionCarrierLogin`, insert-only (no relink), so no `updated_at`. The
 * api's carrier scope guard reads it on every carrier route.
 */
export const carrierUsers = pgTable('carrier_users', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  carrierId: uuid('carrier_id')
    .notNull()
    .references(() => carriers.id),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
