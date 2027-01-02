import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  formatMessage,
  isInStatusSet,
  orderProgressFor,
  type Language,
  type MessageKey,
  type RideStatus,
} from '@taxi/shared';

/*
 * What a rider is told when a car of their multi-car order ends with no driver
 * (#22, Linards's Q1). One rule for the app's push (`riderCancelPush`) and the
 * phone rider's text, so the two cannot disagree.
 */

export type MissingCarsKind = 'none_found' | 'others_coming' | 'book_again';

/**
 * Which message, and how many cars are missing. The others still come only
 * while another car has a driver; a car that is waiting, or already done, is
 * not on its way. With every car cancelled, no car was found. Otherwise the
 * rider may book the missing cars again.
 */
export function missingCarsNotice(legStatuses: readonly RideStatus[]): {
  kind: MissingCarsKind;
  count: number;
} {
  const { status, missingCars } = orderProgressFor(legStatuses);
  const othersComing = legStatuses.some((leg) =>
    isInStatusSet(ACTIVE_DRIVER_RIDE_STATUSES, leg),
  );
  return {
    kind:
      status === 'cancelled'
        ? 'none_found'
        : othersComing
          ? 'others_coming'
          : 'book_again',
    count: missingCars,
  };
}

const SMS_KEY: Record<MissingCarsKind, MessageKey> = {
  none_found: 'sms.order_no_car',
  others_coming: 'sms.order_cars_missing',
  book_again: 'sms.order_cars_missing_rebook',
};

/** The phone rider's missing-car text. */
export function missingCarsSms(
  language: Language,
  legStatuses: readonly RideStatus[],
): string {
  const { kind, count } = missingCarsNotice(legStatuses);
  return formatMessage(language, SMS_KEY[kind], { count });
}
