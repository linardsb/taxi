import { z } from 'zod';
import { CANCEL_REASON_CODES } from '../reasons';
import { pickupPinSchema, rideSchema } from './ride';

/**
 * One car as its own rider reads it (#258): a `Ride` plus its pickup PIN (null
 * when the rider did not opt in).
 *
 * This and `riderRideSchema` below, which extends it, are the only RIDE schemas
 * that carry the PIN; the one other carrier is `dispatcherPickupPinSchema`
 * (#275), a standalone response for the logged dispatcher read at `arrived`,
 * not a ride shape. `rideSchema` must never gain it: the dispatcher's
 * `RideCreated` is `rideSchema`, and the driver read, `complete` and `settle`
 * are `rideSchema` without `trackingToken` (#17). Leaving the PIN off it keeps
 * them clean by construction — a forgotten path strips it rather than leaks it.
 * `.extend` keeps a plain `ZodObject`.
 *
 * `cancelReasonCode` (#326) is the same field `ride:status` carries, for a
 * rider who was not connected when the ride was cancelled.
 *
 * `trackingUrl` (#17's share-trip) is this car's tracking page, built by the
 * api from `PUBLIC_TRACKING_BASE_URL` in the rider's stored language; null for
 * a legacy ride without a token. The app shares it as it is.
 */
export const riderLegSchema = rideSchema.extend({
  pickupPin: pickupPinSchema.nullable(),
  cancelReasonCode: z.enum(CANCEL_REASON_CODES).nullable().default(null),
  trackingUrl: z.string().url().nullable().default(null),
});
export type RiderLeg = z.infer<typeof riderLegSchema>;

/**
 * The rider's own `GET /rides/:rideId`. `legs` (#22) is every car of a
 * multi-car order, this one included, in ascending id order; `[]` for a
 * one-car ride. The order's status is `orderProgressFor` over the
 * legs, and is not sent.
 */
export const riderRideSchema = riderLegSchema.extend({
  legs: z.array(riderLegSchema).default([]),
});
export type RiderRide = z.infer<typeof riderRideSchema>;

/**
 * The rider's `GET /rides` (#22): each of their cars still waiting for or with
 * a driver, oldest first, so the app can switch between orders. Ids only: the
 * ride read above is what returns a car, and joins its room.
 */
export const riderLiveRidesSchema = z.object({
  rides: z.array(
    z.object({ rideId: z.string().uuid(), orderId: z.string().uuid() }),
  ),
});
export type RiderLiveRides = z.infer<typeof riderLiveRidesSchema>;
