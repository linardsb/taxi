import { boolean, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';

/**
 * Riders whose personal data was erased (#320, GDPR art. 17). Written only by
 * the api's `eraseRider`, one row per rider. NOT a protected record.
 *
 * Read by the re-apply runner, which erases every listed rider again after a
 * restore from backup, and by `AuthRepository.isErased`, which refuses the
 * rider's tokens from then on.
 */
export const erasureRequests = pgTable('erasure_requests', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  erasedAt: timestamp('erased_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** Whether the rider's past ride addresses were erased (`ERASE_ADDRESSES`, lawyer question E1). */
  addressesErased: boolean('addresses_erased').notNull(),
});
