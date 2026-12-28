import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { carriers } from './carriers';
import {
  driverApprovalStatusEnum,
  driverStatusEnum,
  licenceVerificationEnum,
} from './enums';
import { users } from './users';

/** Mirrors `driverProfileSchema` (@taxi/shared). PK = user_id: a driver IS a user. */
export const drivers = pgTable(
  'drivers',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id),
    status: driverStatusEnum('status').notNull().default('offline'),
    /**
     * Admin vetting (#20). Approval is one condition of the api's
     * `driver-eligibility.ts`, which decides who may go online, be offered or
     * be assigned; `suspended` added by #319. New rows start `pending`;
     * migration 0016 backfilled every pre-#20 driver to `approved`, with no
     * decision. In the app only `AdminDriversRepository.setApproval` writes it,
     * with its `approval_decisions` row. The test harness and the mint script
     * write `approved` only on a still-pending driver, with no decision: the
     * shape migration 0016 left.
     */
    approvalStatus: driverApprovalStatusEnum('approval_status')
      .notNull()
      .default('pending'),
    spokenLanguages: text('spoken_languages').array().notNull().default(['lv']),
    /** Used only for the rider's female-driver preference filter. */
    isFemale: boolean('is_female'),
    /**
     * The licensed carrier the driver works for (#319, K3; was the unused
     * `fleet_id`). Updated only by the admin (`PATCH /admin/drivers/:id`);
     * also set on INSERT by the carrier portal's `addDriver` to the adding
     * carrier (#323). Null until one is linked.
     */
    carrierId: uuid('carrier_id').references(() => carriers.id),
    /**
     * The driver's licence data (#319, K3), written like `carrierId`: updated
     * by the admin, set on INSERT by the carrier portal (`carrier_attestation`,
     * #323). An UPDATE that changes one of these four or `carrierId` copies the
     * previous five into `driver_licence_versions` (migration 0023); a new
     * licence column must be added to that trigger by name.
     */
    taxiRegisterNumber: text('taxi_register_number'),
    /**
     * CIPHERTEXT ONLY: the person code or VID taxpayer code, encrypted by the
     * api under `PERSONAL_DATA_KEY`. Written and decrypted only by the api's
     * `DriverLicenceRepository`. A whole-row read carries it, so never return
     * a raw `drivers` row.
     */
    personCodeEncrypted: text('person_code_encrypted'),
    licenceVerifiedBy: licenceVerificationEnum('licence_verified_by'),
    licenceDocumentRef: text('licence_document_ref'),
    rating: doublePrecision('rating'),
    /** Signed: negative only for debt carried from pre-#317 rides; on card-only a balance only rises (#325). */
    balanceCents: integer('balance_cents').notNull().default(0),
    /** Per-driver override, e.g. the S6-7 0%-pilot; null = platform base (`resolveCommissionPct`). */
    commissionPctOverride: doublePrecision('commission_pct_override'),
    /** Shown on the tracking page (#63); upload pipeline deferred (#64) — null renders a placeholder. */
    photoUrl: text('photo_url'),
    /**
     * Expo push token of the driver's current phone (#14). Null = no push; a
     * `DeviceNotRegistered` ticket nulls it. Provider-opaque; never on the wire
     * profile (`toProfile` is an explicit column list).
     */
    pushToken: text('push_token'),
    /**
     * When to send the "you've gone offline" nudge. Stamped ONLY by two of the
     * three server-initiated offline paths (disconnect cleanup, dark sweep; not
     * the ineligible sweep, #364), cleared by going online and by the send
     * itself. A row, not a timer: restart-safe, and a phone that reconnects
     * inside the delay is never nudged (#14).
     */
    offlineNudgeDueAt: timestamp('offline_nudge_due_at', {
      withTimezone: true,
    }),
  },
  (t) => [
    /** The register number, its provenance and document come together; a person code never stands without them. */
    check(
      'drivers_licence_ck',
      sql`num_nulls(${t.taxiRegisterNumber}, ${t.licenceVerifiedBy}, ${t.licenceDocumentRef}) IN (0, 3) AND (${t.personCodeEncrypted} IS NULL OR ${t.taxiRegisterNumber} IS NOT NULL)`,
    ),
  ],
);
