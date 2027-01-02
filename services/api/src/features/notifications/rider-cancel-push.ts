import {
  formatMessage,
  REASON_LABEL_KEYS,
  type CancelReasonCode,
  type Language,
  type MessageKey,
  type PushMessage,
  type RiderPushData,
  type RideStatus,
} from '@taxi/shared';
import { missingCarsNotice, type MissingCarsKind } from './missing-cars';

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

const MISSING_CARS_PUSH: Record<
  MissingCarsKind,
  { title: MessageKey; body: MessageKey }
> = {
  none_found: {
    title: 'push.rider_order_no_car_title',
    body: 'push.rider_order_cars_missing_rebook_body',
  },
  others_coming: {
    title: 'push.rider_order_cars_missing_title',
    body: 'push.rider_order_cars_missing_body',
  },
  book_again: {
    title: 'push.rider_order_cars_missing_title',
    body: 'push.rider_order_cars_missing_rebook_body',
  },
};

/**
 * The cancel push, with the reason in the rider's language. `legStatuses` is
 * given when a car of a multi-car order ended with no driver (#22, Linards's
 * Q1): the push then says how many cars are missing, in the wording
 * `missingCarsNotice` picks. With no driver at all, all the cars time out in
 * one sweeper pass, and the last cancel says that no car was found.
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
    const { kind, count } = missingCarsNotice(legStatuses);
    const { title, body } = MISSING_CARS_PUSH[kind];
    return {
      title: formatMessage(language, title),
      body: formatMessage(language, body, { count }),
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
