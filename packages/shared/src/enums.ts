export const USER_ROLES = [
  'rider',
  'driver',
  'dispatcher',
  'admin',
  'carrier',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const LANGUAGES = ['lv', 'ru', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

export const RIDE_CATEGORIES = ['standard', 'fastest', 'limo', 'vip'] as const;
export type RideCategory = (typeof RIDE_CATEGORIES)[number];

export const PAYMENT_METHOD_TYPES = [
  'cash',
  'card',
  'balance',
  'corporate',
] as const;
export type PaymentMethodType = (typeof PAYMENT_METHOD_TYPES)[number];

/**
 * What a rider may BOOK — and switch to, until the lock (#70).
 *
 * Card is the only bookable method since #317 (architecture K5). `cash`
 * stays in `PAYMENT_METHOD_TYPES` only as a dead pgEnum value (dropping an
 * enum value means rebuilding the type); the database refuses it on every
 * new write through `rides_payment_method_not_cash_ck`.
 *
 * `balance` and `corporate` are deliberately absent: both are
 * `PAYMENT_METHOD_TYPES` values with no settlement flow, so a booked
 * `balance` ride would complete and then answer 409
 * `payment_method_unsupported` on every settle attempt, forever. Refusing
 * the booking makes that state unrepresentable; the settlement guard
 * (`settlementMethodOf`) stays as defence in depth. Written out rather than
 * filtered from `PAYMENT_METHOD_TYPES`, because a filter loses the literal
 * tuple `z.enum()` needs — the `DRIVER_PRESENCE_STATUSES` precedent.
 * Widen this list when a method's settlement flow actually lands.
 */
export const BOOKABLE_PAYMENT_METHODS = ['card'] as const;
export type BookablePaymentMethod = (typeof BOOKABLE_PAYMENT_METHODS)[number];

export const DISPATCH_MODES = ['auto_match', 'geozone_queue'] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];

export const PRICING_MODELS = [
  'upfront_fixed',
  'taximeter',
  'rider_bid',
] as const;
export type PricingModel = (typeof PRICING_MODELS)[number];

export const DRIVER_STATUSES = ['offline', 'online', 'on_ride'] as const;
export type DriverStatus = (typeof DRIVER_STATUSES)[number];

/**
 * Vetting state of a driver (#20), orthogonal to presence (`DRIVER_STATUSES`).
 * A self-registered driver starts `pending`. `approved` is one condition for
 * working; the api's `driver-eligibility.ts` holds the whole rule (#319).
 * `suspended` (#319) and `rejected` keep the row (rides hold FKs to it). Only
 * `PUT /admin/drivers/:id/approval` moves it, writing the status and its
 * `approval_decisions` row in one transaction; the allowed moves are
 * `driverDecisionsFrom` (`approval.ts`).
 */
export const DRIVER_APPROVAL_STATUSES = [
  'pending',
  'approved',
  'suspended',
  'rejected',
] as const;
export type DriverApprovalStatus = (typeof DRIVER_APPROVAL_STATUSES)[number];

/**
 * A licensed carrier's standing (#319, architecture K3). A new carrier is
 * `pending`. Only `PUT /admin/carriers/:id/approval` moves it, writing the
 * status and its `approval_decisions` row in one transaction; the allowed
 * moves are `ALLOWED_DECISIONS` (`approval.ts`).
 */
export const CARRIER_STATUSES = [
  'pending',
  'active',
  'suspended',
  'rejected',
] as const;
export type CarrierStatus = (typeof CARRIER_STATUSES)[number];

/** Whether a carrier is registered for VAT (#319). */
export const VAT_STATUSES = ['registered', 'not_registered'] as const;
export type VatStatus = (typeof VAT_STATUSES)[number];

/**
 * How a licence record was verified (#319, K3). Until the lawyer answers B1,
 * an admin's entry is `admin_document_check`; an ATD lookup arrives as a new
 * writer of the same field.
 */
export const LICENCE_VERIFICATIONS = [
  'carrier_attestation',
  'admin_document_check',
  'atd_lookup',
] as const;
export type LicenceVerification = (typeof LICENCE_VERIFICATIONS)[number];

/**
 * What a carrier is told of one licence today (#323): in force, expired,
 * `none`, no licence card stored, or `unapproved`, a card in date on a car
 * that is waiting or rejected. Computed by the api with the same day rule
 * dispatch uses, never by the client.
 */
export const LICENCE_STATES = [
  'valid',
  'expired',
  'none',
  'unapproved',
] as const;
export type LicenceState = (typeof LICENCE_STATES)[number];

/**
 * Where a car stands, as its carrier is told (#323). The first that holds:
 * `rejected`, the latest decision is a reject; `no_card`, no licence card is
 * stored; `approved`, the latest decision is an approve; `pending`, the
 * carrier entered the card, so it waits for an approval; `checked`, an admin
 * entered it, which needs none. Only `approved` and `checked` count for rides.
 * Computed by the api's `vehicleStanding`, never by the client.
 */
export const CARRIER_VEHICLE_STATUSES = [
  'pending',
  'approved',
  'checked',
  'rejected',
  'no_card',
] as const;
export type CarrierVehicleStatus = (typeof CARRIER_VEHICLE_STATUSES)[number];

/**
 * What a driver may set for THEMSELVES. `on_ride` is deliberately absent: it is
 * written only by the ride lifecycle (#11) when a ride is accepted, and a driver
 * who could set it by hand could hide from dispatch while idle — or clear it
 * mid-ride and take a second offer. Written out rather than filtered from
 * `DRIVER_STATUSES`, because a filter loses the literal tuple `z.enum()` needs.
 */
export const DRIVER_PRESENCE_STATUSES = ['offline', 'online'] as const;
export type DriverPresenceStatus = (typeof DRIVER_PRESENCE_STATUSES)[number];

/**
 * The four evidenced pilot hotspots (S5-2, S7-2). Geozones themselves are data
 * (#6 seeds them) — this is the stable slug set for the pilot, not a closed
 * universe of zones; `geozone.slug` stays a free-form string.
 */
export const RIGA_PILOT_DISTRICTS = [
  'centre',
  'rix',
  'autoosta',
  'old_town',
] as const;
export type RigaPilotDistrict = (typeof RIGA_PILOT_DISTRICTS)[number];

/** Outcome of one offer to one driver. Flat by design — see `rideOfferSchema.status`. */
export const OFFER_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'expired',
  'revoked',
] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/**
 * How a ride got its driver: either a dispatch mode, or Dina's manual override.
 * `dispatcher` is a source and not a `DispatchMode` because "dispatcher override
 * is NOT a strategy" (.claude/references/dispatch-strategies.md).
 */
export const ASSIGNMENT_SOURCES = [...DISPATCH_MODES, 'dispatcher'] as const;
export type AssignmentSource = (typeof ASSIGNMENT_SOURCES)[number];

/** Which rule produced a commission percentage. A const array so #27 adds "loyalty_tier" in one place. */
export const COMMISSION_SOURCES = ['platform_base', 'driver_override'] as const;
export type CommissionSource = (typeof COMMISSION_SOURCES)[number];

/**
 * How the ride was BOOKED — not to be confused with `ASSIGNMENT_SOURCES`,
 * which records how a ride got its driver. Drives the SMS policy (#63):
 * phone bookings get the tracking link because the rider has no app to watch.
 * The rider app always writes `app`; #19's dispatcher phone-order controller
 * writes `phone`.
 */
export const BOOKING_CHANNELS = ['app', 'phone'] as const;
export type BookingChannel = (typeof BOOKING_CHANNELS)[number];

/**
 * What a saved address is FOR (#19). A venue's fixed address is a `pickup`; a
 * regular's "home" can be either, so the kind is per SAVED PLACE and not per
 * customer. Two values only — a third ("stop") waits for multi-stop bookings.
 */
export const SAVED_PLACE_KINDS = ['pickup', 'dropoff'] as const;
export type SavedPlaceKind = (typeof SAVED_PLACE_KINDS)[number];

/**
 * The rider SMS messages the platform owes on a ride (#63). Lives here rather
 * than in the api because `dispatch:sms_failed` puts the kind on the wire and
 * the console renders a label per kind — three surfaces, one tuple.
 */
export const SMS_KINDS = [
  'booking_confirmed',
  'driver_assigned',
  'driver_arrived',
  /** A phone order's car ended with no driver (#22). */
  'car_missing',
  /** A driver cancelled a phone ride or one car of a phone order (#326). */
  'driver_cancelled',
] as const;
export type SmsKind = (typeof SMS_KINDS)[number];
