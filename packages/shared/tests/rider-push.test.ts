import { describe, expect, it } from 'vitest';
import { riderPushDataSchema } from '../src/schemas/rider-push';

const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const ORDER_ID = '1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d';

describe('riderPushDataSchema (#326)', () => {
  it.each(['ride_arrived', 'ride_cancelled'])(
    'parses the %s envelope the api builds (expected)',
    (kind) => {
      expect(
        riderPushDataSchema.parse({ kind, rideId: RIDE_ID, orderId: ORDER_ID }),
      ).toEqual({
        kind,
        rideId: RIDE_ID,
        orderId: ORDER_ID,
      });
    },
  );

  it("refuses the driver app's offer kind (edge)", () => {
    expect(
      riderPushDataSchema.safeParse({
        kind: 'offer',
        rideId: RIDE_ID,
        orderId: ORDER_ID,
      }).success,
    ).toBe(false);
  });

  it('refuses an empty ride id (failure)', () => {
    expect(
      riderPushDataSchema.safeParse({
        kind: 'ride_arrived',
        rideId: '',
        orderId: ORDER_ID,
      }).success,
    ).toBe(false);
  });

  it.each(['ride_arrived', 'ride_cancelled'])(
    'refuses %s without the order id the app hides a push by (failure — #22)',
    (kind) => {
      expect(
        riderPushDataSchema.safeParse({ kind, rideId: RIDE_ID }).success,
      ).toBe(false);
    },
  );
});
