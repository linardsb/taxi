import { describe, expect, it } from 'vitest';
import { orderProgressFor } from '../src/order-status';

describe('orderProgressFor (#22)', () => {
  it('every leg completed or settled is a completed order with no missing car (expected)', () => {
    expect(orderProgressFor(['completed', 'settled', 'completed'])).toEqual({
      status: 'completed',
      missingCars: 0,
    });
  });

  it('a system cancel is a missing car; a driver makes the order active, none makes it pending (expected)', () => {
    expect(
      orderProgressFor(['accepted', 'in_progress', 'cancelled_by_system']),
    ).toEqual({ status: 'active', missingCars: 1 });
    expect(
      orderProgressFor(['requested', 'offered', 'cancelled_by_system']),
    ).toEqual({ status: 'pending', missingCars: 1 });
    expect(orderProgressFor(['scheduled', 'scheduled'])).toEqual({
      status: 'pending',
      missingCars: 0,
    });
  });

  it('a driver or dispatcher cancel is missing; a done leg beside a waiting one is active (edge)', () => {
    expect(
      orderProgressFor(['cancelled_by_driver', 'completed', 'completed']),
    ).toEqual({ status: 'completed', missingCars: 1 });
    expect(
      orderProgressFor(['cancelled_by_dispatcher', 'arriving', 'requested']),
    ).toEqual({ status: 'active', missingCars: 1 });
    expect(orderProgressFor(['completed', 'requested'])).toEqual({
      status: 'active',
      missingCars: 0,
    });
  });

  it("a rider's own cancel is never a missing car; all cancelled is cancelled (failure)", () => {
    expect(orderProgressFor(['cancelled_by_rider', 'completed'])).toEqual({
      status: 'completed',
      missingCars: 0,
    });
    expect(
      orderProgressFor(['cancelled_by_rider', 'cancelled_by_system']),
    ).toEqual({ status: 'cancelled', missingCars: 1 });
    expect(
      orderProgressFor(['cancelled_by_rider', 'cancelled_by_rider']),
    ).toEqual({ status: 'cancelled', missingCars: 0 });
  });
});
