import {
  formatMessage,
  trackingLink,
  type Language,
  type Ride,
} from '@taxi/shared';

/**
 * The booking confirmation's text: one per booking, for all its cars (#22).
 * `cars` is in the order that numbers them. Only a phone rider gets tracking
 * links, one per car, because the app shows each ride itself. A ride with no
 * token adds no link.
 */
export function bookingConfirmation(
  language: Language,
  cars: readonly Ride[],
  baseUrl: string,
): string {
  const links = cars.flatMap((car) =>
    car.bookingChannel === 'phone' && car.trackingToken
      ? [trackingLink(baseUrl, car.trackingToken, language)]
      : [],
  );
  if (cars.length > 1) {
    return links.length > 0
      ? formatMessage(language, 'sms.booking_confirmed_order_phone', {
          count: cars.length,
          links: links.join('\n'),
        })
      : formatMessage(language, 'sms.booking_confirmed_order', {
          count: cars.length,
        });
  }
  const [link] = links;
  return link === undefined
    ? formatMessage(language, 'sms.booking_confirmed')
    : formatMessage(language, 'sms.booking_confirmed_phone', { link });
}
