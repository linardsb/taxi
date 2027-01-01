import {
  formatMessage,
  REASON_LABEL_KEYS,
  type CancelReasonCode,
  type Language,
  type OrderProgress,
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
 * The cancel push, with the reason in the rider's language. `order` is given
 * when a car of a multi-car order ended with no driver (#22, Linards's Q1):
 * the push then says how many cars are missing. Only an `active` order, one
 * where another car has a driver, also says that the others still come. In
 * every other case no car is on its way, so it says the rider may book again:
 * with no driver at all, all the cars time out in one sweeper pass and the
 * first cancel still sees its siblings waiting (`pending`).
 */
export function riderCancelPush(
  language: Language,
  ride: { id: string; orderId: string; status: RideStatus },
  code: CancelReasonCode,
  order: OrderProgress | null,
): PushMessage {
  const data = {
    kind: 'ride_cancelled',
    rideId: ride.id,
    orderId: ride.orderId,
  } satisfies RiderPushData;
  if (order !== null) {
    return {
      title: formatMessage(language, 'push.rider_order_cars_missing_title'),
      body: formatMessage(
        language,
        order.status === 'active'
          ? 'push.rider_order_cars_missing_body'
          : 'push.rider_order_cars_missing_rebook_body',
        { count: order.missingCars },
      ),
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
