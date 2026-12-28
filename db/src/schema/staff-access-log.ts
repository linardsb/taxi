import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Which staff member read whose personal data, and through which route (#320,
 * K11). Written only by the api's `StaffAccessInterceptor`, on routes marked
 * `@StaffAccess`. NOT a protected record: the api's sweeper deletes a row once
 * it is older than 365 days (FPDAL 37, "at most 1 year").
 *
 * No foreign keys: a subject can be a user, a driver or a ride, and a read must
 * never fail over an id the token or the URL names. No `updated_at`: rows are
 * never updated.
 */
export const staffAccessLog = pgTable(
  'staff_access_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').notNull(),
    /** Null on list reads (board, roster, venues, driver list, waiting cars) and on a lookup that found nobody. */
    subjectId: uuid('subject_id'),
    /** `<METHOD> <route template>`, never the URL: a lookup's URL carries a phone. */
    route: text('route').notNull(),
    accessedAt: timestamp('accessed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The purge's only read.
  (t) => [index('staff_access_log_accessed_at_idx').on(t.accessedAt)],
);
