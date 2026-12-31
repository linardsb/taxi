import type { Logger } from '@nestjs/common';
import {
  orderProgressFor,
  RT,
  type FareSplit,
  type Ride,
  type RideCreated,
} from '@taxi/shared';
import type { RealtimeService } from '../realtime';

/*
 * `RidesService.book`'s post-commit helpers, moved out of that class (#22) to
 * keep it under the 500-line cap, as #123 moved its guards.
 */

/**
 * Deliberately unable to fail the request: the ride is already committed, and
 * a rider who gets a 500 with no ride id retries — which books a second car.
 * The REST response carries the same data, so a lost event costs the live
 * update, not the ride.
 */
export function notifyRider(
  realtime: RealtimeService,
  logger: Logger,
  riderId: string,
  ride: Ride,
): void {
  try {
    // Join BEFORE emitting, or the rider's own sockets miss the first event.
    // `joinRideRoom` returns void — do not await it. If the rider has no live
    // socket the join is a no-op and the emit reaches nobody, which is
    // correct: the REST response carries the same data.
    realtime.joinRideRoom(riderId, ride.id);
    realtime.emitToRide(ride.id, RT.rideStatus, {
      rideId: ride.id,
      orderId: ride.orderId,
      status: ride.status,
      previousStatus: null,
      reason: null,
      cancelReasonCode: null,
      at: ride.createdAt.toISOString(),
    });
  } catch (error) {
    logger.warn({
      event: 'ride.request.notify_failed',
      rideId: ride.id,
      reason: error instanceof Error ? error.message : 'unknown',
      at: new Date().toISOString(),
    });
  }
}

/**
 * The booking response, for a create and its replay alike (#22). Legs are
 * listed by ascending id, decided here once, so both list them in the same
 * order: every leg shares one `created_at` (one transaction), so time cannot.
 * One leg is the one-car response, with no `order` key.
 */
export function toRideCreated(
  legs: readonly Ride[],
  split: FareSplit,
): RideCreated {
  const sorted = [...legs].sort((a, b) => (a.id < b.id ? -1 : 1));
  const [ride] = sorted;
  if (!ride) throw new Error('a booking has at least one ride');
  if (sorted.length === 1) return { ride, split };
  return {
    ride,
    split,
    order: {
      progress: orderProgressFor(sorted.map((leg) => leg.status)),
      legs: sorted,
    },
  };
}
