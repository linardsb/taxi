import type { CancelReasonCode, PickupPin, Ride } from '@taxi/shared';

/**
 * One car as `GET /rides/:rideId` hands it to a rider: the ride row with
 * `split` FORCED NULL, never merely absent.
 *
 * A `Promise<Ride>` signature let a future edit `return found.ride` and
 * typecheck cleanly — `rideSchema.split` is `fareSplitSchema.nullable()`, so the
 * commission line is a legal value there and only an integration test stood
 * between it and a rider surface. Saying it in the type makes the guarantee
 * structural instead of a docblock.
 *
 * NOT a cross-surface contract, so it does not belong in `@taxi/shared`: the
 * wire schema is `riderRideSchema`, which the app already imports. This
 * narrows the api's own return type and nothing else.
 *
 * `pickupPin` goes the opposite way (#258): ADDED here, and absent from `Ride`
 * by construction, so this is the only api type that carries it. The wire
 * schema for this read is `riderRideSchema`. `cancelReasonCode` (#326) is added
 * the same way: null unless the rider may read why the ride was cancelled.
 * `trackingUrl` (#17) is this car's share link, from `shareUrl`.
 */
export type RiderVisibleLeg = Omit<Ride, 'split'> & {
  split: null;
  pickupPin: PickupPin | null;
  cancelReasonCode: CancelReasonCode | null;
  trackingUrl: string | null;
};

/**
 * The whole answer (#22): the car asked for, plus every car of its order in
 * `inLegOrder`, itself included; `legs` is empty for a one-car ride.
 */
export type RiderVisibleRide = RiderVisibleLeg & { legs: RiderVisibleLeg[] };

export function toRiderLeg(
  snap: { ride: Ride; pickupPin: PickupPin | null },
  cancelReasonCode: CancelReasonCode | null,
  shareUrl: (token: string | null) => string | null,
): RiderVisibleLeg {
  return {
    ...snap.ride,
    split: null,
    pickupPin: snap.pickupPin,
    cancelReasonCode,
    trackingUrl: shareUrl(snap.ride.trackingToken),
  };
}
