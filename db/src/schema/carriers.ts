import { sql } from 'drizzle-orm';
import {
  date,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  carrierStatusEnum,
  licenceVerificationEnum,
  vatStatusEnum,
} from './enums';

/**
 * The licensed carrier a trip is provided by (#319, architecture K3). Mirrors
 * `carrierSchema` (@taxi/shared). DELETE and TRUNCATE raise, and every UPDATE
 * copies the previous row into `carrier_versions` (migration 0021): a carrier
 * is corrected, never removed. No `updated_at`: the version rows are the
 * history, and a no-op save writes none.
 */
export const carriers = pgTable(
  'carriers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    legalName: text('legal_name').notNull(),
    /** VID `CarriersTaxpayerCode`, 11 characters. */
    registerNumber: text('register_number').notNull(),
    vatStatus: vatStatusEnum('vat_status').notNull(),
    /** Written only with its approval decision, in one transaction (`CarriersRepository.decide`). */
    status: carrierStatusEnum('status').notNull().default('pending'),
    /** The ATD licence. The expiry is the last valid day, Europe/Riga (`licenceExpirySchema`). */
    licenceNumber: text('licence_number').notNull(),
    licenceExpiresOn: date('licence_expires_on', { mode: 'string' }).notNull(),
    licenceVerifiedBy: licenceVerificationEnum('licence_verified_by').notNull(),
    licenceDocumentRef: text('licence_document_ref').notNull(),
    /**
     * The carrier's payout account at the payments provider, filled by the
     * Stripe Connect work (#325). Not on the wire, like
     * `users.payment_customer_ref`.
     */
    payoutAccountRef: text('payout_account_ref'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [uniqueIndex('carriers_register_number_uix').on(t.registerNumber)],
);
