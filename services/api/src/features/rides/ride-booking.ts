import type { Logger } from '@nestjs/common';
import {
  orderProgressFor,
  RT,
  type FareSplit,
  type OrderLegState,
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
 * Puts the rider's live sockets in the room of each ride given (#22): every car
 * of an order, for the ride read and for a booking replay. Best-effort per car,
 * like `notifyRider`: a realtime failure costs live updates, never the answer,
 * and one car's failure does not cost the others their join.
 */
export function joinRideRooms(
  realtime: RealtimeService,
  logger: Logger,
  event: 'ride.read.join_failed' | 'ride.request.notify_failed',
  riderId: string,
  rideIds: readonly string[],
): void {
  for (const rideId of rideIds) {
    try {
      realtime.joinRideRoom(riderId, rideId);
    } catch (error) {
      logger.warn({
        event,
        rideId,
        reason: error instanceof Error ? error.message : 'unknown',
        at: new Date().toISOString(),
      });
    }
  }
}

/**
 * The one order of an order's cars: ascending id. Every leg shares one
 * `created_at` (one transaction), so time cannot decide it. The booking
 * response, the rider's read and the dispatch board all use it, so "car 2" is
 * the same car in each.
 */
export function inLegOrder<T extends { id: string }>(legs: readonly T[]): T[] {
  return [...legs].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * The booking response, for a create and its replay alike (#22). One leg is
 * the one-car response, with no `order` key. `cars` is for a replay, whose cars
 * may have been cancelled since; a car just booked has no reason to give.
 */
export function toRideCreated(
  legs: readonly Ride[],
  split: FareSplit,
  cars: readonly OrderLegState[] = legs.map(({ status }) => ({
    status,
    cancelReasonCode: null,
  })),
): RideCreated {
  const sorted = inLegOrder(legs);
  const [ride] = sorted;
  if (!ride) throw new Error('a booking has at least one ride');
  if (sorted.length === 1) return { ride, split };
  return {
    ride,
    split,
    order: {
      progress: orderProgressFor(cars),
      legs: sorted,
    },
  };
}
