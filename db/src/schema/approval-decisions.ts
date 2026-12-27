import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import { drivers } from './drivers';
import { approvalDecisionEnum, approvalReasonCodeEnum } from './enums';
import { users } from './users';
import { vehicles } from './vehicles';

/**
 * Who decided what about a carrier, driver or vehicle, why, and when (#319,
 * architecture K3; Platform Work Directive Art. 10(5)/11). One row per
 * decision, written in the same transaction as the status it changes, by
 * `insertApprovalDecision(tx, …)` only; a driver's `review_requested` (#322)
 * and a car's decision (#323) change no stored status. UPDATE, DELETE and TRUNCATE raise (migration 0025): a protected
 * record.
 *
 * Order by `seq`, never by `decided_at`. The note (`reason_text`) is never
 * logged. The two `(subject, seq)` indexes serve the api's readers,
 * `listDecisions` and `latestVehicleDecision`.
 */
export const approvalDecisions = pgTable(
  'approval_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().unique(),
    /** The subject: exactly one of these three is set. */
    carrierId: uuid('carrier_id').references(() => carriers.id),
    driverId: uuid('driver_id').references(() => drivers.userId),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    decision: approvalDecisionEnum('decision').notNull(),
    reasonCode: approvalReasonCodeEnum('reason_code').notNull(),
    /** Optional note, required for `*_other` codes by the route schema. */
    reasonText: text('reason_text'),
    /** The deciding user, or the driver on a `review_requested` row. People decide; there is no system actor. */
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    /** Wall clock per statement, so decisions in one transaction stay distinct. */
    decidedAt: timestamp('decided_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    check(
      'approval_decisions_one_subject_ck',
      sql`num_nonnulls(${t.carrierId}, ${t.driverId}, ${t.vehicleId}) = 1`,
    ),
    // A code belongs to the decision it starts with (`APPROVAL_REASONS`,
    // pinned by @taxi/shared's approval test). The writer has callers no
    // route schema stands in front of, and a stored row cannot be corrected.
    check(
      'approval_decisions_reason_matches_ck',
      sql`starts_with(${t.reasonCode}::text, ${t.decision}::text || '_')`,
    ),
    check(
      'approval_decisions_reason_text_ck',
      sql`${t.reasonText} IS NULL OR char_length(${t.reasonText}) <= 280`,
    ),
    index('approval_decisions_driver_seq_idx').on(t.driverId, t.seq),
    index('approval_decisions_vehicle_seq_idx').on(t.vehicleId, t.seq),
  ],
);
