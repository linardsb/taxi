import { pgEnum } from 'drizzle-orm/pg-core';
import {
  APPROVAL_DECISIONS,
  APPROVAL_REASON_CODES,
  ASSIGNMENT_SOURCES,
  BOOKING_CHANNELS,
  CARRIER_STATUSES,
  COMMISSION_SOURCES,
  DISPATCH_MODES,
  DRIVER_APPROVAL_STATUSES,
  DRIVER_STATUSES,
  LICENCE_VERIFICATIONS,
  OFFER_STATUSES,
  PAYMENT_METHOD_TYPES,
  PRICING_MODELS,
  RIDE_CATEGORIES,
  RIDE_EVENT_ACTORS,
  RIDE_EVENT_KINDS,
  RIDE_REASON_CODES,
  RIDE_STATUSES,
  SAVED_PLACE_KINDS,
  USER_ROLES,
  VAT_STATUSES,
} from '@taxi/shared';

// Every value list below comes FROM @taxi/shared — never retyped here (AC:
// "all enums derive from shared const arrays"). The db-local enums at the
// bottom have no shared counterpart by design.

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const driverStatusEnum = pgEnum('driver_status', DRIVER_STATUSES);
export const driverApprovalStatusEnum = pgEnum(
  'driver_approval_status',
  DRIVER_APPROVAL_STATUSES,
);
export const rideStatusEnum = pgEnum('ride_status', RIDE_STATUSES);
export const rideCategoryEnum = pgEnum('ride_category', RIDE_CATEGORIES);
export const paymentMethodTypeEnum = pgEnum(
  'payment_method_type',
  PAYMENT_METHOD_TYPES,
);
export const dispatchModeEnum = pgEnum('dispatch_mode', DISPATCH_MODES);
export const pricingModelEnum = pgEnum('pricing_model', PRICING_MODELS);
export const offerStatusEnum = pgEnum('offer_status', OFFER_STATUSES);
export const assignmentSourceEnum = pgEnum(
  'assignment_source',
  ASSIGNMENT_SOURCES,
);
export const commissionSourceEnum = pgEnum(
  'commission_source',
  COMMISSION_SOURCES,
);
export const bookingChannelEnum = pgEnum('booking_channel', BOOKING_CHANNELS);
export const savedPlaceKindEnum = pgEnum('saved_place_kind', SAVED_PLACE_KINDS);
/** #316 compliance record layer — see `ride-events.ts`. */
export const rideEventKindEnum = pgEnum('ride_event_kind', RIDE_EVENT_KINDS);
export const rideEventActorEnum = pgEnum('ride_event_actor', RIDE_EVENT_ACTORS);
/** Cancel and decline codes share one enum; stored codes can never be removed (protected rows). */
export const rideReasonCodeEnum = pgEnum('ride_reason_code', RIDE_REASON_CODES);
/** #319 carrier and licence records — see `carriers.ts`. */
export const carrierStatusEnum = pgEnum('carrier_status', CARRIER_STATUSES);
export const vatStatusEnum = pgEnum('vat_status', VAT_STATUSES);
export const licenceVerificationEnum = pgEnum(
  'licence_verification',
  LICENCE_VERIFICATIONS,
);
/**
 * #319 approval decisions — see `approval-decisions.ts`. Stored values are
 * never renamed or removed (protected rows), only added to.
 */
export const approvalDecisionEnum = pgEnum(
  'approval_decision',
  APPROVAL_DECISIONS,
);
export const approvalReasonCodeEnum = pgEnum(
  'approval_reason_code',
  APPROVAL_REASON_CODES,
);

/** Mirrors `fareQuoteSchema.breakdown` keys — the normalized fare-lines table (#11/#12 consume). */
export const fareLineTypeEnum = pgEnum('fare_line_type', [
  'base',
  'distance',
  'time',
  'discount',
]);

/** #6 shipped the shape; #12 gave it semantics (`features/ledger/`). */
export const ledgerOwnerTypeEnum = pgEnum('ledger_owner_type', [
  'platform',
  'driver',
  'rider',
]);
/**
 * `card_settlement` is `cash_settlement`'s SIBLING: both record who physically
 * collected the passenger's money — the driver at the kerb, or the platform
 * through Stripe. Without it a card ride leaves the rider's account permanently
 * negative and the rider account stops being a balance, which is what prepaid
 * balance and corporate invoicing both need it to be (#12).
 */
export const ledgerEntryTypeEnum = pgEnum('ledger_entry_type', [
  'ride_fare',
  'commission',
  'cash_settlement',
  'card_settlement',
  'payout',
  'adjustment',
]);

/** #327, K9: a VID delivery's outbox state, all five from the start. */
export const vidDeliveryStatusEnum = pgEnum('vid_delivery_status', [
  'pending',
  'delivered',
  'duplicate',
  'rejected',
  'blocked',
]);
/** #327, K9: where a snapshot's distance came from (`driven` waits on C9). */
export const vidDistanceSourceEnum = pgEnum('vid_distance_source', ['routed']);
