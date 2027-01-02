import {
  formatMessage,
  REASON_LABEL_KEYS,
  SMS_DRIVER_CANCELLED_MAX_SEGMENTS,
  type CancelReasonCode,
  type Language,
  type RideStatus,
  type SmsKind,
} from '@taxi/shared';
import { missingCarsSms } from './missing-cars';
import type {
  NotifiableRide,
  NotificationsRepository,
} from './notifications.repository';

/*
 * The phone caller's texts whose body needs a read beyond the ride row, moved
 * out of `RideNotificationsService` for the 500-line cap (#326).
 */

/** The phone rider's arrival text, with their pickup PIN when they have one (#258). */
export async function arrivalSms(
  repository: Pick<NotificationsRepository, 'pickupPin'>,
  rideId: string,
  language: Language,
  plate: string,
): Promise<string> {
  const pin = await repository.pickupPin(rideId);
  return pin === null
    ? formatMessage(language, 'sms.driver_arrived', { plate })
    : formatMessage(language, 'sms.driver_arrived_pin', { plate, pin });
}

export type PhoneCancelKind = Extract<
  SmsKind,
  'car_missing' | 'driver_cancelled'
>;

/**
 * Which text a phone caller gets for a cancel whose reason they may read. A car
 * of a multi-car order that ended with no driver says how many cars are missing
 * (#22). A driver's cancel names the car and the reason, one text per cancel and
 * no count, for a single ride or one car of an order (Linards, 2 Jan). A one-car
 * ride that ended with no driver gets nothing (Linards, 28 Dec). A driver's code
 * is never a no-driver code, so one cancel gets at most one text.
 */
export function phoneCancelKind(
  status: RideStatus,
  carMissing: boolean,
): PhoneCancelKind | null {
  if (carMissing) return 'car_missing';
  return status === 'cancelled_by_driver' ? 'driver_cancelled' : null;
}

/**
 * The text for `kind`, or null when the rider has no contact row. A driver's
 * cancel keeps the ride's driver and car, so the plate is the one the caller was
 * told at assignment. The reason is its label, never the driver's free text.
 */
export async function phoneCancelSms(
  repository: Pick<
    NotificationsRepository,
    'riderContact' | 'orderLegs' | 'driverCard'
  >,
  details: NotifiableRide,
  kind: PhoneCancelKind,
  code: CancelReasonCode,
): Promise<{ phone: string; body: string; maxSegments: number } | null> {
  const rider = await repository.riderContact(details.riderId);
  if (!rider) return null;
  if (kind === 'car_missing') {
    const legs = await repository.orderLegs(details.orderId);
    return {
      phone: rider.phone,
      body: missingCarsSms(rider.language, legs),
      maxSegments: 1,
    };
  }
  const card = details.driverId
    ? await repository.driverCard(details.driverId, details.vehicleId)
    : null;
  return {
    phone: rider.phone,
    body: formatMessage(
      rider.language,
      details.request.vehicleCount > 1
        ? 'sms.driver_cancelled_car'
        : 'sms.driver_cancelled',
      {
        // A plain '-', not '—': GSM-7, so the EN text stays one part.
        plate: card?.plate ?? '-',
        reason: formatMessage(rider.language, REASON_LABEL_KEYS[code]),
      },
    ),
    maxSegments: SMS_DRIVER_CANCELLED_MAX_SEGMENTS,
  };
}
