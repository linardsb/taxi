import { GoneException } from '@nestjs/common';

/**
 * What an erasure (#320) writes over a past ride's `request` snapshot: the
 * addresses go, everything else (rider id, category, payment method, price)
 * stays as the record of the ride.
 */
export const ERASED_REQUEST_FIELDS = {
  pickup: null,
  destination: null,
  stops: [],
} as const;

/** True for a stored request whose addresses an erasure removed. */
export function isErasedRequest(request: unknown): boolean {
  return (
    typeof request === 'object' &&
    request !== null &&
    'pickup' in request &&
    request.pickup === null
  );
}

/**
 * Answers 410 `ride_erased` for an erased ride, before a reader parses the
 * request through `rideRequestSchema`, which an erased one no longer passes.
 */
export function assertRequestNotErased(request: unknown): void {
  if (isErasedRequest(request)) throw new GoneException('ride_erased');
}
