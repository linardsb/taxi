import { describe, expect, it } from 'vitest';
import {
  isWaitingForDriver,
  orderProgressFor,
  type OrderLegState,
} from '../src/order-status';
import { CANCEL_REASONS } from '../src/reasons';
import { RIDE_STATUSES, type RideStatus } from '../src/ride-state-machine';

/** Legs by status. A dispatcher's cancel is for no driver; no other reason counts. */
const legs = (...statuses: RideStatus[]): OrderLegState[] =>
  statuses.map((status) => ({
    status,
    cancelReasonCode:
      status === 'cancelled_by_dispatcher'
        ? 'dispatcher_no_driver_available'
        : null,
  }));

describe('isWaitingForDriver', () => {
  it('is true up to the offer and the queue, and false from acceptance on (expected)', () => {
    expect(RIDE_STATUSES.filter((s) => isWaitingForDriver(s))).toEqual([
      'scheduled',
      'requested',
      'offered',
      'queued',
    ]);
  });
});

describe('orderProgressFor (#22)', () => {
  it('every leg completed or settled is a completed order with no missing car (expected)', () => {
    expect(orderProgressFor(legs('completed', 'settled', 'completed'))).toEqual(
      {
        status: 'completed',
        missingCars: 0,
      },
    );
  });

  it('a system cancel is a missing car; a driver makes the order active, none makes it pending (expected)', () => {
    expect(
      orderProgressFor(legs('accepted', 'in_progress', 'cancelled_by_system')),
    ).toEqual({ status: 'active', missingCars: 1 });
    expect(
      orderProgressFor(legs('requested', 'offered', 'cancelled_by_system')),
    ).toEqual({ status: 'pending', missingCars: 1 });
    expect(orderProgressFor(legs('scheduled', 'scheduled'))).toEqual({
      status: 'pending',
      missingCars: 0,
    });
  });

  it("a driver cancel or a dispatcher's for no driver is missing; a done leg beside a waiting one is active (edge)", () => {
    expect(
      orderProgressFor(legs('cancelled_by_driver', 'completed', 'completed')),
    ).toEqual({ status: 'completed', missingCars: 1 });
    expect(
      orderProgressFor(
        legs('cancelled_by_dispatcher', 'arriving', 'requested'),
      ),
    ).toEqual({ status: 'active', missingCars: 1 });
    expect(orderProgressFor(legs('completed', 'requested'))).toEqual({
      status: 'active',
      missingCars: 0,
    });
  });

  it("a rider's own cancel is never a missing car; all cancelled is cancelled (failure)", () => {
    expect(orderProgressFor(legs('cancelled_by_rider', 'completed'))).toEqual({
      status: 'completed',
      missingCars: 0,
    });
    expect(
      orderProgressFor(legs('cancelled_by_rider', 'cancelled_by_system')),
    ).toEqual({ status: 'cancelled', missingCars: 1 });
    expect(
      orderProgressFor(legs('cancelled_by_rider', 'cancelled_by_rider')),
    ).toEqual({ status: 'cancelled', missingCars: 0 });
  });

  it.each([...CANCEL_REASONS.dispatcher, null])(
    "a dispatcher's cancel is a missing car only for no driver — %s (edge)",
    (cancelReasonCode) => {
      expect(
        orderProgressFor([
          { status: 'cancelled_by_dispatcher', cancelReasonCode },
          ...legs('accepted'),
        ]),
      ).toEqual({
        status: 'active',
        missingCars:
          cancelReasonCode === 'dispatcher_no_driver_available' ? 1 : 0,
      });
    },
  );
});
