import {
  formatMessage,
  orderProgressFor,
  REASON_LABEL_KEYS,
  type CancelReasonCode,
  type Language,
  type PushMessage,
  type RiderPushData,
  type RideStatus,
} from '@taxi/shared';

/*
 * The app rider's cancel push (#326), moved out of `RideNotificationsService`
 * to keep it under the 500-line cap when #22 added the missing-car wording.
 */

/**
 * The two ways a car ends with no driver: the sweeper's deadline (#326) and
 * Dina giving up on it from the board. Either is a missing car of an order (#22).
 */
export const NO_DRIVER_CODES: readonly CancelReasonCode[] = [
  'system_no_driver_found',
  'dispatcher_no_driver_available',
];

/**
 * How many cars of an order are missing while another of its cars has a
 * driver (#22, Linards's Q1), from the legs' statuses; `null` otherwise, so
 * the rider is never told that cars are coming when none are. `active` only,
 * not `pending`: with no driver at all, every unoffered leg shares one
 * `created_at` and times out in the same sweeper pass, so the first cancel
 * still sees its siblings waiting. The count is `orderProgressFor`'s, the one
 * owner of an order's status.
 */
export function carsMissingWhileOthersCome(
  legStatuses: readonly RideStatus[],
): number | null {
  const progress = orderProgressFor(legStatuses);
  return progress.status === 'active' ? progress.missingCars : null;
}

/**
 * The cancel push, with the reason in the rider's language; or, when
 * `missingCars` is a number, how many cars of the order are missing and that
 * the others still come.
 */
export function riderCancelPush(
  language: Language,
  ride: { id: string; status: RideStatus },
  code: CancelReasonCode,
  missingCars: number | null,
): PushMessage {
  const data = {
    kind: 'ride_cancelled',
    rideId: ride.id,
  } satisfies RiderPushData;
  if (missingCars !== null) {
    return {
      title: formatMessage(language, 'push.rider_order_cars_missing_title'),
      body: formatMessage(language, 'push.rider_order_cars_missing_body', {
        count: missingCars,
      }),
      data,
    };
  }
  return {
    title: formatMessage(
      language,
      ride.status === 'cancelled_by_driver'
        ? 'push.rider_cancelled_by_driver_title'
        : 'push.rider_cancelled_title',
    ),
    body: formatMessage(language, 'push.rider_cancelled_body', {
      reason: formatMessage(language, REASON_LABEL_KEYS[code]),
    }),
    data,
  };
}
