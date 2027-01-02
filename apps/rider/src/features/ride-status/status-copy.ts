import {
  isWaitingForDriver,
  REASON_LABEL_KEYS,
  spaced,
  type CancelReasonCode,
  type MessageKey,
  type RideStatus,
} from '@taxi/shared';
import type { T } from '@/features/i18n';

/**
 * Status → catalog copy. Until a driver accepts it is "finding a car", an offer
 * on a driver's screen included; `accepted` is "a car has been found";
 * `arriving` is "the driver is on the way"; `arrived` is "the car is here";
 * `in_progress` is "the ride has started".
 *
 * `arrived` is called out on its own because #135 stopped sending the
 * `driver_arrived` SMS to app bookings — while this screen is in front this line
 * is the rider's only arrival signal, and `Banner` speaks it; everywhere else
 * they get #17's push.
 *
 * `arriving` says only what the driver's own tap made true (#17). The minutes
 * have their own line below (`useLiveTracking`), which is shown and never
 * spoken: an ETA that changes every few seconds would talk over this one.
 *
 * A cancel says why when the api sent a reason (#326): it sends one only when
 * the rider may read it, so this picks the wording and decides nothing.
 */
function statusKey(
  status: RideStatus | null,
  stillSearching: boolean,
  hasPin: boolean,
  cancelReasonCode: CancelReasonCode | null,
): MessageKey {
  if (status === null || isWaitingForDriver(status)) {
    return stillSearching
      ? 'rider.status.still_searching'
      : 'rider.status.searching';
  }
  if (status.startsWith('cancelled') && cancelReasonCode !== null) {
    return status === 'cancelled_by_driver'
      ? 'rider.status.cancelled_by_driver'
      : 'rider.status.cancelled_with_reason';
  }
  if (status.startsWith('cancelled')) return 'rider.status.cancelled';
  if (isOver(status)) return 'rider.status.completed';
  if (status === 'arrived') {
    return hasPin ? 'rider.status.arrived_pin' : 'rider.status.arrived';
  }
  if (status === 'arriving') return 'rider.status.arriving';
  if (status === 'in_progress') return 'rider.status.in_progress';
  return 'rider.status.matched';
}

/**
 * The ride is finished — nothing more will happen to it, so the only sensible
 * control is a way back to booking.
 *
 * `completed` and `settled` used to fall through to `rider.status.matched`,
 * which told a rider whose ride had ended «Auto ir atrasts».
 */
export function isOver(status: RideStatus): boolean {
  return status === 'completed' || status === 'settled';
}

/**
 * One car's status in words: the status line and the order's rows (#22) both
 * read it from here. The PIN rides in the arrival line, so the one announcement
 * speaks it (#258).
 *
 * No elapsed-minutes placeholder: a counter rendered once at 60 s and never
 * updated would say "1 min" to a rider who has waited five, and keeping it
 * honest costs a ticking timer plus an announcement every minute. The message
 * only has to mean "we are still looking".
 */
export function statusText(
  t: T,
  car: {
    status: RideStatus | null;
    stillSearching: boolean;
    pickupPin: string | null;
    cancelReasonCode: CancelReasonCode | null;
  },
): string {
  return t(
    statusKey(
      car.status,
      car.stillSearching,
      car.pickupPin !== null,
      car.cancelReasonCode,
    ),
    {
      pin: spaced(car.pickupPin ?? ''),
      reason: car.cancelReasonCode
        ? t(REASON_LABEL_KEYS[car.cancelReasonCode])
        : '',
    },
  );
}
