import { describe, expect, it } from 'vitest';
import { riderPushDataSchema } from '../src/schemas/rider-push';

const RIDE_ID = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

describe('riderPushDataSchema (#326)', () => {
  it.each(['ride_arrived', 'ride_cancelled'])(
    'parses the %s envelope the api builds (expected)',
    (kind) => {
      expect(riderPushDataSchema.parse({ kind, rideId: RIDE_ID })).toEqual({
        kind,
        rideId: RIDE_ID,
      });
    },
  );

  it.each(['offer', 'ride_cancelled_by_driver'])(
    "refuses the driver app's offer kind and the retired %s (edge)",
    (kind) => {
      expect(
        riderPushDataSchema.safeParse({ kind, rideId: RIDE_ID }).success,
      ).toBe(false);
    },
  );

  it('refuses an empty ride id (failure)', () => {
    expect(
      riderPushDataSchema.safeParse({ kind: 'ride_arrived', rideId: '' })
        .success,
    ).toBe(false);
  });
});
