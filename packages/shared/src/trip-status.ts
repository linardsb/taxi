import type { AssignmentSource, OfferStatus } from './enums';
import type { MessageKey } from './i18n/lv';
import type { RideStatus } from './ride-state-machine';

/**
 * What a past trip counts as for ONE driver (#322, MK 541 p. 7.4). A trip is
 * one `ride_offers` row: every path that involves a driver in a ride writes
 * one. Never stored; `tripStatusFor` is the only place the meaning lives, so
 * the driver's list and the carrier's (#323) cannot disagree. The rider's list
 * (#17) holds accepted offers only and reads those rows through the same table
 * (`acceptedTripStatusFor`), in words of its own.
 */
export const TRIP_STATUSES = [
  /** The driver carried the passenger. */
  'provided',
  /** The driver declined the offer, or cancelled the ride after accepting it. */
  'refused',
  /** The driver had the ride and a dispatcher took it off them. */
  'released',
  /** The driver had the ride and somebody else cancelled it. */
  'cancelled',
  /** The offer expired or was withdrawn unanswered. Never a refusal. */
  'offered',
] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

/** What a ride that a driver took can end as: all an `accepted` offer can be. */
export const ACCEPTED_TRIP_STATUSES = [
  'provided',
  'refused',
  'cancelled',
] as const satisfies readonly TripStatus[];
export type AcceptedTripStatus = (typeof ACCEPTED_TRIP_STATUSES)[number];

/** An `accepted` offer is as finished as its ride. `null` = still running. */
const ACCEPTED_TRIP_STATUS: Record<RideStatus, AcceptedTripStatus | null> = {
  scheduled: null,
  requested: null,
  offered: null,
  queued: null,
  accepted: null,
  arriving: null,
  arrived: null,
  in_progress: null,
  completed: 'provided',
  settled: 'provided',
  cancelled_by_driver: 'refused',
  cancelled_by_rider: 'cancelled',
  cancelled_by_dispatcher: 'cancelled',
  cancelled_by_system: 'cancelled',
};

/** How a ride that a driver took ended; `null` while it still runs. */
export function acceptedTripStatusFor(
  rideStatus: RideStatus,
): AcceptedTripStatus | null {
  return ACCEPTED_TRIP_STATUS[rideStatus];
}

export interface TripFacts {
  offerStatus: OfferStatus;
  source: AssignmentSource;
  /** Set only when the driver answered; never on expiry or revoke. */
  respondedAt: Date | null;
  rideStatus: RideStatus;
}

/** `null` = not a past trip: the offer is still open, or the ride still runs. */
export function tripStatusFor(facts: TripFacts): TripStatus | null {
  switch (facts.offerStatus) {
    case 'pending':
      return null;
    case 'declined':
      return 'refused';
    case 'expired':
      return 'offered';
    case 'revoked':
      // The driver had the ride only if they answered the offer, or a
      // dispatcher put them on it (such a row is only ever born `accepted`).
      return facts.respondedAt !== null || facts.source === 'dispatcher'
        ? 'released'
        : 'offered';
    case 'accepted':
      return acceptedTripStatusFor(facts.rideStatus);
  }
}

/** Label key per status. A status without a string is a compile error here. */
export const TRIP_STATUS_LABEL_KEYS: Record<TripStatus, MessageKey> = {
  provided: 'trip_status.provided',
  refused: 'trip_status.refused',
  released: 'trip_status.released',
  cancelled: 'trip_status.cancelled',
  offered: 'trip_status.offered',
};

/**
 * What the RIDER reads for each ending (#17). `refused` is the driver's side of
 * it: to the rider, the driver cancelled.
 */
export const RIDER_TRIP_STATUS_LABEL_KEYS: Record<
  AcceptedTripStatus,
  MessageKey
> = {
  provided: 'rider.status.completed',
  refused: 'rider.trips.cancelled_by_driver',
  cancelled: 'rider.status.cancelled',
};
