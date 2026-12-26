import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  assignmentSourceEnum,
  bookingChannelEnum,
  commissionSourceEnum,
  fareLineTypeEnum,
  offerStatusEnum,
  paymentMethodTypeEnum,
  pricingModelEnum,
  rideCategoryEnum,
  rideReasonCodeEnum,
  rideStatusEnum,
} from './enums';
import { carriers } from './carriers';
import { drivers } from './drivers';
import { geozones } from './geo';
import { users } from './users';
import { vehicles } from './vehicles';

/**
 * Mirrors `rideSchema` (@taxi/shared). Rule of thumb: snapshot-of-a-contract →
 * jsonb (zod-validated at the boundary); anything queried/aggregated → typed
 * columns. `request` is the wire snapshot; status/driver/money are columns.
 */
export const rides = pgTable(
  'rides',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Groups the N rides of a multi-taxi order. */
    orderId: uuid('order_id').notNull(),
    status: rideStatusEnum('status').notNull(),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => users.id),
    /** The denormalized field #6 indexes; `dispatch_audit_log` is the audit record. */
    driverId: uuid('driver_id').references(() => drivers.userId),
    /**
     * The car serving this ride (#86), stamped by `assignDriver` in the same
     * UPDATE as `driver_id` — a licensed car (#319) in the ride's category,
     * else the first licensed one by plate. Null = an unassigned ride, or a
     * row from before #86 or #319. NO ACTION on delete: vehicles are
     * retired, never deleted (#316, 35.² (5)), so a past ride keeps its car.
     */
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    /** Pickup zone — drives queue mode and Dina's district stats (S7-2). */
    geozoneId: uuid('geozone_id').references(() => geozones.id),
    /**
     * Full `RideRequest` snapshot — audit "what was asked". Changed only by a
     * rider's erasure (#320), which nulls the addresses; trigger
     * `rides_request_guard` (migration 0034) refuses every other change.
     */
    request: jsonb('request').notNull(),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    paymentMethod: paymentMethodTypeEnum('payment_method').notNull(),
    category: rideCategoryEnum('category').notNull(),
    /** null until quoted. */
    pricingModel: pricingModelEnum('pricing_model'),
    totalCents: integer('total_cents'),
    /** The settled split (`fareSplitSchema`) — all four written at completion (#11), null until then. */
    commissionPct: doublePrecision('commission_pct'),
    commissionSource: commissionSourceEnum('commission_source'),
    commissionCents: integer('commission_cents'),
    driverNetCents: integer('driver_net_cents'),
    /**
     * The charge that settled this ride (Stripe PaymentIntent id in test mode)
     * — NULL for anything unsettled, for a zero-amount ride, and for a cash
     * ride settled before #317 (no charge was made). The reconciliation handle:
     * spike #5 requires every money movement to carry a platform-visible
     * provider reference. One column, not a `ride_payments` table: a ride has
     * at most one charge here (no refunds, no partial captures, and the derived
     * idempotency key rules out a second intent on retry).
     */
    paymentProviderRef: text('payment_provider_ref'),
    /**
     * How the ride was booked (#63). The column default is legitimate here —
     * it is a FACT about legacy rows (they all came from the app), not a
     * config knob.
     */
    bookingChannel: bookingChannelEnum('booking_channel')
      .notNull()
      .default('app'),
    /**
     * Unguessable handle for the no-login tracking page (#63), minted at
     * creation. Nullable: legacy rows never got one — untrackable by design.
     */
    trackingToken: text('tracking_token'),
    /**
     * The rider's 4-digit pickup PIN (#258), minted once at creation when the
     * booking opted in. NULL = no PIN (not opted in, or a legacy row). A
     * secret: never logged, and never projected onto `Ride`.
     */
    pickupPin: text('pickup_pin'),
    /**
     * Wrong PIN entries so far, capped by `PICKUP_PIN_MAX_ATTEMPTS` in the api.
     * Never reset: `arrived` has no dispatcher release, so no second driver
     * ever inherits a half-spent counter. The default states a fact about a
     * new row, as `booking_channel`'s does.
     */
    pickupPinFailures: integer('pickup_pin_failures').notNull().default(0),
    /**
     * The routed trip the ride was priced off (#260), whole metres and seconds
     * from the maps seam. NULL on rows priced before this column — read back as
     * "no trip" (`findWithQuote` projects it only when BOTH are set). Written
     * once at creation, never updated.
     */
    tripDistanceMeters: integer('trip_distance_meters'),
    tripDurationSeconds: integer('trip_duration_seconds'),
    /**
     * Dina's free-text note for the driver on a phone booking (#303), written
     * in the ride's own insert. NULL = no note, an app booking, or a legacy
     * row. Can hold health data: never logged, never projected onto `Ride`;
     * only the driver read carries it.
     */
    dispatcherNote: text('dispatcher_note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Maintained entirely by the database: DEFAULT now() on insert, the
    // `rides_set_updated_at` trigger on update (migration 0003). Do NOT add
    // `.$onUpdate(() => new Date())` back — that stamps the APP's clock onto a
    // column whose insert value comes from Postgres, and any skew between the
    // two makes updated_at land before created_at.
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('rides_rider_idx').on(t.riderId),
    index('rides_driver_idx').on(t.driverId),
    index('rides_status_idx').on(t.status),
    index('rides_order_idx').on(t.orderId),
    // The tracking page's only lookup path — unique because a token that
    // resolved to two rides would show a stranger's trip.
    uniqueIndex('rides_tracking_token_idx').on(t.trackingToken),
    // #317 (architecture K5): card only. NOT VALID in migration 0019, so rows
    // written before it are neither scanned nor rewritten (35.² (5)); enforced on
    // every INSERT and UPDATE from then on. 0019 adds this CHECK first, then its
    // guard refuses to commit while a cash ride is still in flight, which rolls
    // the CHECK back with it — see its header.
    check(
      'rides_payment_method_not_cash_ck',
      sql`${t.paymentMethod} <> 'cash'`,
    ),
  ],
);

/**
 * Normalized fare-breakdown lines (`fareQuoteSchema.breakdown`). Lines, not a
 * fixed 4-key jsonb, so #11/#12 can reference per-line and #23 adds surcharges
 * without a migration of shape.
 */
export const rideFareLines = pgTable(
  'ride_fare_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rideId: uuid('ride_id')
      .notNull()
      // NO ACTION (#316, G9): rides are never deleted; a cascade would only ever
      // take the fare along with a ride someone deleted around the trigger.
      .references(() => rides.id),
    lineType: fareLineTypeEnum('line_type').notNull(),
    /** Signed — discount lines are negative. */
    amountCents: integer('amount_cents').notNull(),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [index('ride_fare_lines_ride_idx').on(t.rideId)],
);

/** Insert shape derived from `rideOfferSchema`, as its docblock anticipates. */
export const rideOffers = pgTable(
  'ride_offers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => drivers.userId),
    status: offerStatusEnum('status').notNull(),
    source: assignmentSourceEnum('source').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    /** Cascade deadline; on expiry the ride goes `offered → requested` and re-offers. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    etaSeconds: integer('eta_seconds').notNull(),
    /** Wire-shape snapshots — audit "what was shown" (the S2-5 transparency card). */
    pickup: jsonb('pickup').notNull(),
    destination: jsonb('destination').notNull(),
    quote: jsonb('quote').notNull(),
    split: jsonb('split').notNull(),
    /** 1-based position when the offer came from a geozone queue (S7-2). */
    queuePosition: integer('queue_position'),
    /** When the DRIVER answered (accept/decline) — never set on expiry or revoke. Written once (#316 trigger). */
    respondedAt: timestamp('responded_at', { withTimezone: true }),
    /** Only on a declined offer; written once (#316 trigger). */
    declineReason: rideReasonCodeEnum('decline_reason'),
    /**
     * The driver's carrier when the offer was made (#323, K4). Written only by
     * `DispatchRepository.insertOffer`; frozen by `ride_offers_guard` (0018).
     * NULL on rows from before #323 (no backfill) and for a driver with no carrier.
     */
    carrierId: uuid('carrier_id').references(() => carriers.id),
  },
  (t) => [
    check(
      'ride_offers_decline_reason_ck',
      sql`${t.declineReason} IS NULL OR ${t.declineReason}::text LIKE 'decline\\_%'`,
    ),
    index('ride_offers_ride_idx').on(t.rideId),
    // Dispatch's driver-side hot read is always status-filtered ("pending offer for driver X?").
    index('ride_offers_driver_idx').on(t.driverId, t.status),
    // The driver's trip history (#322): its 92-day window and its order.
    index('ride_offers_driver_sent_idx').on(t.driverId, t.sentAt),
    // The carrier's trip history (#323 piece 4): its order, no time floor.
    index('ride_offers_carrier_sent_idx').on(t.carrierId, t.sentAt),
  ],
);
