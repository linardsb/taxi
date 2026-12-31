import { z } from 'zod';
import {
  ASSIGNMENT_SOURCES,
  BOOKABLE_PAYMENT_METHODS,
  BOOKING_CHANNELS,
  OFFER_STATUSES,
  PAYMENT_METHOD_TYPES,
  PRICING_MODELS,
  RIDE_CATEGORIES,
} from '../enums';
import { fareSplitSchema } from '../commission';
import {
  eurCurrencySchema,
  nonNegativeCentsSchema,
  nonPositiveCentsSchema,
  positiveCentsSchema,
} from '../money';
import { orderProgressSchema } from '../order-status';
import { CANCEL_REASON_CODES } from '../reasons';
import { RIDE_STATUSES } from '../ride-state-machine';
import { addressPointSchema } from './geo';
import { trackingTokenSchema } from './tracking';
import { phoneSchema } from './user';

export const rideOptionsSchema = z.object({
  childSeat: z.boolean().default(false),
  femaleDriver: z.boolean().default(false),
  /**
   * Opt-in per booking (#258): when true the api mints a 4-digit pickup PIN at
   * creation and the driver must enter it before `start`. Only the flag rides
   * on the request; the PIN itself never does (see `riderRideSchema`).
   */
  pickupPin: z.boolean().default(false),
  /**
   * A request for the arrival procedure, not a statement about the rider (D1,
   * #259): at `arrived` the driver gets out and says «Sakta, …!» aloud, and the
   * rider may ask them to call out again. Revealed to the driver only through
   * `driverRideSchema`, after accept (D2) — never on the offer.
   */
  announceArrival: z.boolean().default(false),
});
export type RideOptions = z.infer<typeof rideOptionsSchema>;

export const fareQuoteSchema = z.object({
  model: z.enum(PRICING_MODELS),
  currency: eurCurrencySchema,
  totalCents: nonNegativeCentsSchema,
  breakdown: z.object({
    baseCents: nonNegativeCentsSchema,
    distanceCents: nonNegativeCentsSchema,
    timeCents: nonNegativeCentsSchema,
    /** Shared-ride route-overlap knock-down and similar (negative amount). */
    discountCents: nonPositiveCentsSchema.default(0),
  }),
});
export type FareQuote = z.infer<typeof fareQuoteSchema>;

/**
 * Whether a quote's breakdown reconciles to its total (#29).
 *
 * NOT enforced by the schema, and the asymmetry is the decision: for
 * `upfront_fixed` the breakdown IS the total, decomposed — #11 settles and #20
 * reports off these numbers, so a quote whose parts do not sum is a bug. For
 * `rider_bid` the total is the rider's own offer and the breakdown is an
 * estimate of what the ride is worth; requiring those to agree would make an
 * honest bid unrepresentable.
 *
 * A predicate rather than a `.refine()`, for the same reason as
 * `isOfferSplitConsistent`: `fareQuoteSchema` must stay a plain `ZodObject` so
 * #6 can derive Drizzle insert shapes from it with `.omit()`/`.extend()`, which
 * a `ZodEffects` does not carry. Call it where the model says it must hold.
 */
export function isFareQuoteConsistent(quote: FareQuote): boolean {
  const b = quote.breakdown;
  return (
    b.baseCents + b.distanceCents + b.timeCents + b.discountCents ===
    quote.totalCents
  );
}

export function assertFareQuoteConsistent(quote: FareQuote): void {
  if (!isFareQuoteConsistent(quote)) {
    const b = quote.breakdown;
    throw new Error(
      `Quote breakdown ${b.baseCents}+${b.distanceCents}+${b.timeCents}+${b.discountCents} does not sum to totalCents ${quote.totalCents}`,
    );
  }
}

export const rideRequestSchema = z.object({
  riderId: z.string().uuid(),
  pickup: addressPointSchema,
  /** Intermediate stops (outline §8: "gala adrese vai starp adrese"). */
  stops: z.array(addressPointSchema).max(5).default([]),
  destination: addressPointSchema,
  category: z.enum(RIDE_CATEGORIES).default('standard'),
  options: rideOptionsSchema.default({
    childSeat: false,
    femaleDriver: false,
    pickupPin: false,
    announceArrival: false,
  }),
  paymentMethod: z.enum(PAYMENT_METHOD_TYPES),
  /** Set for "izsaukumi uz laiku" — scheduled rides enter the machine as `scheduled`. */
  scheduledFor: z.coerce.date().optional(),
  /** Multi-taxi orders (transfers): how many cars this order needs. Each becomes its own ride. */
  vehicleCount: z.number().int().min(1).max(5).default(1),
  /** Rider's own price offer in cents (rider_bid pricing model only). */
  offeredPriceCents: positiveCentsSchema.optional(),
});
export type RideRequest = z.infer<typeof rideRequestSchema>;

/**
 * What a rider may put on the wire. `riderId` is omitted by construction, for
 * the same reason `driverLocationPingSchema` refuses to carry a `driverId`: the
 * identity comes from the JWT, and a body-supplied `riderId` would let any
 * authenticated rider book on someone else's account.
 *
 * `.omit()` keeps this a plain `ZodObject`, so it carries every default
 * (`stops: []`, `category: "standard"`, `options`, `vehicleCount: 1`) — which
 * is why the server can re-parse `{ ...body, riderId }` through the full
 * `rideRequestSchema` and get an identical, fully-defaulted `RideRequest`.
 *
 * `paymentMethod` is narrowed to `BOOKABLE_PAYMENT_METHODS`: the wire refuses
 * what settlement cannot finish (#70), and since #317 that is everything but
 * card. `.extend()` keeps this a plain
 * `ZodObject`, and since the subset is contained in `PAYMENT_METHOD_TYPES`,
 * the server's re-parse of `{ ...body, riderId }` through the full
 * `rideRequestSchema` (`rides.service.ts`) still yields an identical,
 * fully-defaulted `RideRequest`.
 */
export const rideRequestBodySchema = rideRequestSchema
  .omit({ riderId: true })
  .extend({ paymentMethod: z.enum(BOOKABLE_PAYMENT_METHODS) });
export type RideRequestBody = z.infer<typeof rideRequestBodySchema>;

/**
 * What `POST /rides/quote` takes (#16) — the booking body minus everything that
 * does not move an `upfront_fixed` price. Sits here, next to the body it is
 * derived from, so the relationship is visible rather than inferred.
 *
 * `.pick()` for the reason `rideRequestBodySchema` uses `.omit()`/`.extend()`:
 * it keeps this a plain `ZodObject`, so it carries every default (`stops: []`,
 * `category: "standard"`, `options`) and the server can re-parse the preview
 * body into a full `RideRequest` the pricing strategy accepts.
 *
 * NO `paymentMethod`. The fare does not depend on it, and requiring one would
 * make the rider choose how to pay before seeing what it costs — the exact
 * inversion the upfront-quote criterion forbids. `docs/research/rider-ux-
 * evidence.md` §7: one price whatever the method, because diverging prices are
 * what creates distrust.
 *
 * DO NOT ADD `vehicleCount` OR `scheduledFor` HERE — and this is the coupling
 * the next field added to this list has to answer to. The preview path calls
 * `PricingService.quote()` directly and therefore skips `RidesService.request`'s
 * guards, so `scheduled_in_past` is unreachable on a preview. The preview prices
 * ONE car: a booking with `vehicleCount` N charges that price per car (#22), so
 * the count never changes the quote. A field added here would let the preview
 * happily price an order the booking path refuses, and the rider would see a
 * quote for a ride they cannot book.
 */
export const rideQuoteBodySchema = rideRequestBodySchema.pick({
  pickup: true,
  stops: true,
  destination: true,
  category: true,
  options: true,
});
export type RideQuoteBody = z.infer<typeof rideQuoteBodySchema>;

/**
 * The `POST /rides/quote` response (#16).
 *
 * DELIBERATELY NO `split`, unlike `rideCreatedSchema`. The commission line is
 * the DRIVER's transparency card (S2-5 — "you keep 85%"); a rider-facing
 * preview has no reason to hold the platform's cut, and returning it would
 * publish the commission to a surface that never renders it.
 */
export const rideQuotePreviewSchema = z.object({ quote: fareQuoteSchema });
export type RideQuotePreview = z.infer<typeof rideQuotePreviewSchema>;

/**
 * How a ride got its driver, with the audit trail for manual overrides.
 * Dina's force-assign is the anketa's most-cited human-in-the-loop feature
 * (S9-2, S9-4), and an override without an actor is an unauditable one.
 */
export const rideAssignmentSchema = z
  .object({
    rideId: z.string().uuid(),
    driverId: z.string().uuid(),
    source: z.enum(ASSIGNMENT_SOURCES),
    /** Required when source === "dispatcher": the force-assign audit trail (S9-2, S9-4). */
    dispatcherId: z.string().uuid().nullable().default(null),
    /** Free-text reason a dispatcher overrode the algorithm — shown in the admin audit view. */
    reason: z.string().max(280).nullable().default(null),
    assignedAt: z.coerce.date(),
  })
  .refine((a) => a.source !== 'dispatcher' || a.dispatcherId !== null, {
    message: 'dispatcher assignments require dispatcherId (audit trail)',
    path: ['dispatcherId'],
  });
export type RideAssignment = z.infer<typeof rideAssignmentSchema>;

/**
 * The routed trip, pickup → stops → destination, as the maps seam measured
 * it when the ride was priced (#260). A property of the ROUTE the price was
 * derived from, not of the quote: `FareQuote` stays money-only, so no
 * pricing strategy has to echo a measurement it did not make.
 *
 * Whole units, as `RouteResult` promises and `CachingMapsProvider` enforces.
 */
export const tripEstimateSchema = z.object({
  distanceMeters: z.number().int().nonnegative(),
  durationSeconds: z.number().int().nonnegative(),
});
export type TripEstimate = z.infer<typeof tripEstimateSchema>;

/** What a driver is shown before accepting — the offer cascade's unit of work. */
export const rideOfferSchema = z.object({
  id: z.string().uuid(),
  rideId: z.string().uuid(),
  driverId: z.string().uuid(),
  /**
   * Flat enum with no transition table by design: offer outcomes already map
   * onto guarded ride transitions (`offered → accepted`, `offered → requested`).
   * The repo has exactly one guarded state machine and it stays that way.
   */
  status: z.enum(OFFER_STATUSES),
  source: z.enum(ASSIGNMENT_SOURCES),
  sentAt: z.coerce.date(),
  /** Cascade deadline; on expiry the ride goes `offered → requested` and re-offers. */
  expiresAt: z.coerce.date(),
  etaSeconds: z.number().int().nonnegative(),
  pickup: addressPointSchema,
  destination: addressPointSchema,
  /** The full fare the RIDER pays — the driver sees it before accepting (S2-5 is the whole wedge). */
  quote: fareQuoteSchema,
  /** What the driver keeps, with the commission line explicit ("you keep 85%"). */
  split: fareSplitSchema,
  /**
   * The trip the card turns into duration and €/km (#260). Null for a ride
   * priced before the columns existed. Defaulted, unlike the wire-only
   * `paymentMethod`, so a new driver binary reading an older api still draws
   * the card (without the line) instead of dropping the offer.
   */
  trip: tripEstimateSchema.nullable().default(null),
  /** 1-based position when this offer came from a geozone queue (S7-2). */
  queuePosition: z.number().int().min(1).optional(),
});
export type RideOffer = z.infer<typeof rideOfferSchema>;

/**
 * The two halves of the driver's transparency card must describe the SAME fare.
 *
 * `fareSplitSchema`'s no-leak refinement proves the split is internally
 * consistent; it cannot see the quote sitting next to it. Without this, an
 * offer built from a stale quote parses clean and the S2-5 card — the whole
 * wedge — reads "€20.00 fare · you keep €4.25".
 *
 * A predicate rather than a `.refine()`, for the reason recorded on
 * `isRideAssignmentConsistent`: `rideOfferSchema` must stay a plain `ZodObject`
 * so #6 can derive a `ride_offers` insert shape from it. Call at the write and
 * emit boundaries (#10/#11).
 */
export function isOfferSplitConsistent(offer: RideOffer): boolean {
  return offer.quote.totalCents === offer.split.totalCents;
}

export function assertOfferSplitConsistent(offer: RideOffer): void {
  if (!isOfferSplitConsistent(offer)) {
    throw new Error(
      `Offer ${offer.id}: split.totalCents ${offer.split.totalCents} does not match quote.totalCents ${offer.quote.totalCents}`,
    );
  }
}

/** The ride record ("RideRecord" in issue #2 and the build playbook). */
export const rideSchema = z.object({
  id: z.string().uuid(),
  /** Groups the N rides of a multi-taxi order. */
  orderId: z.string().uuid(),
  status: z.enum(RIDE_STATUSES),
  riderId: z.string().uuid(),
  driverId: z.string().uuid().nullable(),
  /** Pickup zone — drives queue mode and the district stats Dina asked for (S7-2). */
  geozoneId: z.string().uuid().nullable().default(null),
  /**
   * The OPERATIVE, mutable payment method (`rides.payment_method`) — the rider
   * may change it until `isPaymentMethodLocked()` turns true at `accepted`.
   *
   * Deliberately distinct from `request.paymentMethod`, which is the immutable
   * wire snapshot of "what was asked" and must NEVER be rewritten: rewriting it
   * would destroy the audit record the table docblock describes.
   */
  paymentMethod: z.enum(PAYMENT_METHOD_TYPES),
  request: rideRequestSchema,
  quote: fareQuoteSchema.nullable(),
  /** How this ride got its driver. null until a driver is assigned. */
  assignment: rideAssignmentSchema.nullable().default(null),
  /** Written at completion (#11); null until then. */
  split: fareSplitSchema.nullable().default(null),
  /**
   * How the ride was booked (#63). Defaults `'app'` so pre-#63 ride objects
   * still parse; #19's dispatcher controller is the only writer of `'phone'`.
   */
  bookingChannel: z.enum(BOOKING_CHANNELS).default('app'),
  /**
   * Unguessable handle for the no-login tracking page, minted at creation
   * (#63; #17's share-trip reuses it). Nullable because legacy rows never got
   * one — those rides are simply untrackable, by design.
   */
  trackingToken: trackingTokenSchema.nullable().default(null),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Ride = z.infer<typeof rideSchema>;

/**
 * What a DRIVER's read of their own ride adds (#261). Both fields are
 * nullable and window-gated server-side (`RIDER_*_VISIBLE_STATUSES`), never
 * merely absent: a null says "not now", and the parse fails loudly if the
 * block is missing. The rider's own read never carries it.
 */
export const driverRideRiderSchema = z.object({
  displayName: z.string().min(1).max(120).nullable(),
  phone: phoneSchema.nullable(),
});

/**
 * Dina's booking note cap (#303), shared by the console body that accepts it
 * and the driver read that returns it: raising one alone would make every
 * longer note fail `driverRideSchema` on the driver's read (PR #304 L1).
 */
export const DISPATCHER_NOTE_MAX = 280;

export const driverRideSchema = rideSchema.extend({
  rider: driverRideRiderSchema,
  /**
   * When the rider last asked the driver to call out (#259), from KV (600 s
   * TTL); null off `arrived`. The replay leg: the app re-reads on every
   * foreground and reconnect (`active-ride-state.ts`), so a request missed
   * while backgrounded shows on return. `.default(null)`: a new app reading an
   * api from before this change still parses.
   */
  announceRequestedAt: z.string().datetime().nullable().default(null),
  /**
   * Dina's free-text booking note (#303), phone bookings only. Null outside
   * `DISPATCHER_NOTE_VISIBLE_STATUSES` and when there is none. `.default(null)`:
   * a new app reading an api from before this change still parses.
   */
  dispatcherNote: z
    .string()
    .min(1)
    .max(DISPATCHER_NOTE_MAX)
    .nullable()
    .default(null),
});
export type DriverRide = z.infer<typeof driverRideSchema>;

/**
 * `ride.driverId` is the denormalized field #6 indexes; `assignment.driverId`
 * is the audit record. They must not drift.
 *
 * Deliberately a predicate rather than a `.refine()` on `rideSchema`: a refined
 * schema is a `ZodEffects` and loses `.omit()`/`.pick()`/`.extend()`, which #6
 * needs for Drizzle insert shapes and #9/#11 need for partial reads. Call this
 * at write boundaries (#11).
 */
export function isRideAssignmentConsistent(ride: Ride): boolean {
  return ride.assignment === null || ride.assignment.driverId === ride.driverId;
}

export function assertRideAssignmentConsistent(ride: Ride): void {
  if (!isRideAssignmentConsistent(ride)) {
    throw new Error(
      `Ride ${ride.id}: driverId ${String(ride.driverId)} does not match assignment.driverId ${String(
        ride.assignment?.driverId,
      )}`,
    );
  }
}

/**
 * The settled counterpart of `isOfferSplitConsistent`: what #11 pays the driver
 * must be a cut of what the rider was actually quoted.
 *
 * Checked only when BOTH are present — a quote with no split is the legitimate
 * mid-ride state (the quote lands at request time, the split at completion), so
 * requiring both would fire on every in-flight ride.
 */
export function isRideSplitConsistent(ride: Ride): boolean {
  return (
    ride.quote === null ||
    ride.split === null ||
    ride.quote.totalCents === ride.split.totalCents
  );
}

export function assertRideSplitConsistent(ride: Ride): void {
  if (!isRideSplitConsistent(ride)) {
    throw new Error(
      `Ride ${ride.id}: split.totalCents ${String(ride.split?.totalCents)} does not match quote.totalCents ${String(
        ride.quote?.totalCents,
      )}`,
    );
  }
}

/**
 * The `PATCH /rides/:rideId/payment-method` body (#11).
 *
 * Lives here rather than beside the controller — unlike #10's local
 * `forceAssignBodySchema` — because #17's rider app was its planned
 * cross-surface consumer. No client has ever sent it; kept for the
 * status-based lock.
 *
 * Narrowed to `BOOKABLE_PAYMENT_METHODS` so this route can never write a
 * method settlement cannot finish (#70). Since #317 it can only write `card`;
 * it stays because the lock it enforces is status-based.
 */
export const ridePaymentMethodUpdateSchema = z.object({
  paymentMethod: z.enum(BOOKABLE_PAYMENT_METHODS),
});
export type RidePaymentMethodUpdate = z.infer<
  typeof ridePaymentMethodUpdateSchema
>;

/** A pickup PIN (#258): exactly 4 digits, kept as a string so `0042` survives. */
export const pickupPinSchema = z.string().regex(/^\d{4}$/);
export type PickupPin = z.infer<typeof pickupPinSchema>;

/**
 * The `POST /rides/:rideId/start` body (#258). `pin` is required only on a ride
 * booked with `options.pickupPin`; the api decides that, not the schema.
 *
 * `.default({})` is load-bearing: Express 5 leaves `req.body` undefined when no
 * JSON body is sent, so a bodiless start (every un-pinned ride) parses to "no
 * PIN". The actor comes from the JWT, as with `rideCancelSchema`.
 */
export const rideStartSchema = z
  .object({ pin: pickupPinSchema.optional() })
  .default({});
export type RideStart = z.infer<typeof rideStartSchema>;

/**
 * The rider's own `GET /rides/:rideId` (#258): a `Ride` plus its pickup PIN
 * (null when the rider did not opt in).
 *
 * This is the only RIDE schema that carries the PIN; the one other carrier is
 * `dispatcherPickupPinSchema` (#275), a standalone response for the logged
 * dispatcher read at `arrived`, not a ride shape. `rideSchema` must never gain
 * it: the driver read, `complete`, `settle` and the dispatcher's `RideCreated`
 * are all `rideSchema`, and leaving the PIN off it keeps them clean by
 * construction — a forgotten path strips it rather than leaks it. `.extend`
 * keeps a plain `ZodObject`.
 *
 * `cancelReasonCode` (#326) is the same field `ride:status` carries, for a
 * rider who was not connected when the ride was cancelled.
 */
export const riderRideSchema = rideSchema.extend({
  pickupPin: pickupPinSchema.nullable(),
  cancelReasonCode: z.enum(CANCEL_REASON_CODES).nullable().default(null),
});
export type RiderRide = z.infer<typeof riderRideSchema>;

/**
 * The `POST /rides` response (#9).
 *
 * `split` here is the PLATFORM-BASE preview (`commissionSource:
 * "platform_base"`), computed with NO driver because no driver exists at
 * request time. It is returned and persisted nowhere. #10 re-resolves it per
 * driver for the offer card — a `commissionPctOverride` changes it, so reusing
 * this one would show the wrong number on the card the whole pitch rests on —
 * and #11 writes the settled split to `rides.commission_*`.
 *
 * Not to be confused with `rideSchema.split`, which stays `null` until
 * completion.
 */
export const rideCreatedSchema = z.object({
  ride: rideSchema,
  split: fareSplitSchema,
  /**
   * Present only for `vehicleCount > 1` (#22): every leg (one ride per car,
   * sharing `ride.orderId`) in ascending id order, and the order's status from
   * `orderProgressFor`. `ride` is the lowest-id leg and is also in `legs`.
   */
  order: z
    .object({ progress: orderProgressSchema, legs: z.array(rideSchema) })
    .optional(),
});
export type RideCreated = z.infer<typeof rideCreatedSchema>;
