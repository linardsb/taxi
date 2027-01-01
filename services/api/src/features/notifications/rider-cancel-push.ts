import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  formatMessage,
  isInStatusSet,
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
 * The cancel push, with the reason in the rider's language. `legStatuses` is
 * given when a car of a multi-car order ended with no driver (#22, Linards's
 * Q1): the push then says how many cars are missing. It says that the others
 * still come only while another car has a driver; a car that is waiting, or
 * already done, is not on its way. Otherwise it says the rider may book again.
 * With no driver at all, all the cars time out in one sweeper pass, and the
 * last cancel, with every car cancelled, says that no car was found.
 */
export function riderCancelPush(
  language: Language,
  ride: { id: string; orderId: string; status: RideStatus },
  code: CancelReasonCode,
  legStatuses: readonly RideStatus[] | null,
): PushMessage {
  const data = {
    kind: 'ride_cancelled',
    rideId: ride.id,
    orderId: ride.orderId,
  } satisfies RiderPushData;
  if (legStatuses !== null) {
    const order = orderProgressFor(legStatuses);
    const othersComing = legStatuses.some((status) =>
      isInStatusSet(ACTIVE_DRIVER_RIDE_STATUSES, status),
    );
    return {
      title: formatMessage(
        language,
        order.status === 'cancelled'
          ? 'push.rider_order_no_car_title'
          : 'push.rider_order_cars_missing_title',
      ),
      body: formatMessage(
        language,
        othersComing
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
