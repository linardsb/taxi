import { describe, expect, it } from 'vitest';
import { BOOKABLE_PAYMENT_METHODS } from '../src/enums';
import {
  pickupPinSchema,
  rideOptionsSchema,
  ridePaymentMethodUpdateSchema,
  rideQuoteBodySchema,
  rideQuotePreviewSchema,
  rideRequestBodySchema,
  rideRequestSchema,
  rideStartSchema,
} from '../src/schemas/ride';

const riga = { lat: 56.9496, lng: 24.1052 };
const uuid = '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f';
const otherUuid = '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d';

describe('rideRequestSchema', () => {
  const base = {
    riderId: '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f',
    pickup: { location: riga, address: 'Brīvības iela 1, Rīga' },
    destination: {
      location: { lat: 56.9236, lng: 23.9711 },
      address: 'Lidosta RIX',
    },
    paymentMethod: 'card',
  };

  it('parses a minimal request with defaults (expected)', () => {
    const parsed = rideRequestSchema.parse(base);
    expect(parsed.category).toBe('standard');
    expect(parsed.vehicleCount).toBe(1);
    expect(parsed.stops).toEqual([]);
    expect(parsed.options.childSeat).toBe(false);
  });

  it('accepts a scheduled multi-taxi order with stops (edge — the differentiators)', () => {
    const parsed = rideRequestSchema.parse({
      ...base,
      stops: [{ location: riga, address: 'Autoosta, Rīga' }],
      scheduledFor: '2026-08-01T06:30:00.000Z',
      vehicleCount: 3,
    });
    expect(parsed.vehicleCount).toBe(3);
    expect(parsed.scheduledFor).toBeInstanceOf(Date);
  });

  it('takes an order of five cars and refuses six (edge + failure — #22)', () => {
    expect(
      rideRequestSchema.parse({ ...base, vehicleCount: 5 }).vehicleCount,
    ).toBe(5);
    expect(
      rideRequestSchema.safeParse({ ...base, vehicleCount: 6 }).success,
    ).toBe(false);
  });

  it('rejects an unknown payment method (failure)', () => {
    expect(
      rideRequestSchema.safeParse({ ...base, paymentMethod: 'crypto' }).success,
    ).toBe(false);
  });

  it("takes a rider's bid through the cents primitive, zero included (failure — #30)", () => {
    expect(
      rideRequestSchema.parse({ ...base, offeredPriceCents: 1500 })
        .offeredPriceCents,
    ).toBe(1500);

    // A €0 bid is not a cheap ride, it is a missing one — which is why this
    // uses `positiveCentsSchema` and not `nonNegativeCentsSchema`. Zero is the
    // single value the two disagree on, so it is the one worth pinning.
    expect(
      rideRequestSchema.safeParse({ ...base, offeredPriceCents: 0 }).success,
    ).toBe(false);
    expect(
      rideRequestSchema.safeParse({ ...base, offeredPriceCents: -100 }).success,
    ).toBe(false);
    // The whole point of the money primitives: no float reaches an amount.
    expect(
      rideRequestSchema.safeParse({ ...base, offeredPriceCents: 15.5 }).success,
    ).toBe(false);
  });
});

describe('rideRequestBodySchema', () => {
  const body = {
    pickup: { location: riga, address: 'Brīvības iela 1, Rīga' },
    destination: {
      location: { lat: 56.9236, lng: 23.9711 },
      address: 'Lidosta RIX',
    },
    paymentMethod: 'card',
  };

  it('applies every default without a riderId (expected)', () => {
    const parsed = rideRequestBodySchema.parse(body);
    expect(parsed.stops).toEqual([]);
    expect(parsed.category).toBe('standard');
    expect(parsed.options).toEqual({
      childSeat: false,
      femaleDriver: false,
      pickupPin: false,
      announceArrival: false,
    });
    expect(parsed.vehicleCount).toBe(1);
  });

  it('refuses a cash booking — card is the only bookable method (failure — #317)', () => {
    expect(
      rideRequestBodySchema.safeParse({ ...body, paymentMethod: 'cash' })
        .success,
    ).toBe(false);
  });

  it('re-parses into a full RideRequest once the server adds its own riderId (edge)', () => {
    const parsed = rideRequestSchema.parse({
      ...rideRequestBodySchema.parse(body),
      riderId: uuid,
    });
    expect(parsed.riderId).toBe(uuid);
    expect(parsed.vehicleCount).toBe(1);
  });

  it('strips a smuggled riderId rather than trusting it (failure)', () => {
    // The identity comes from the JWT. zod strips unknown keys silently under
    // its default `strip` mode, so this does NOT throw — it drops the key, and
    // the server's own riderId is the only one that ever reaches the request.
    const parsed = rideRequestBodySchema.parse({ ...body, riderId: otherUuid });
    expect('riderId' in parsed).toBe(false);
  });

  it.each(['balance', 'corporate'])(
    'refuses %s — bookable methods are the settleable ones (failure — #70)',
    (paymentMethod) => {
      expect(
        rideRequestBodySchema.safeParse({ ...body, paymentMethod }).success,
      ).toBe(false);
    },
  );

  it('full rideRequestSchema still accepts balance — the persisted-snapshot property (edge — #70)', () => {
    // The narrowing is wire-only: `rideRequestSchema` is also the shape a
    // stored request snapshot re-parses through on DB reads, so a historical
    // `balance` snapshot must keep parsing.
    expect(
      rideRequestSchema.safeParse({
        ...body,
        paymentMethod: 'balance',
        riderId: uuid,
      }).success,
    ).toBe(true);
  });
});

describe('BOOKABLE_PAYMENT_METHODS', () => {
  it('is card only (expected — #317)', () => {
    expect(BOOKABLE_PAYMENT_METHODS).toEqual(['card']);
  });
});

describe('ridePaymentMethodUpdateSchema', () => {
  it('refuses a switch to cash (failure — #317)', () => {
    expect(
      ridePaymentMethodUpdateSchema.safeParse({ paymentMethod: 'cash' })
        .success,
    ).toBe(false);
  });

  it('accepts a switch to card (expected)', () => {
    expect(
      ridePaymentMethodUpdateSchema.parse({ paymentMethod: 'card' })
        .paymentMethod,
    ).toBe('card');
  });

  it('rejects a method the platform does not take (failure)', () => {
    expect(
      ridePaymentMethodUpdateSchema.safeParse({ paymentMethod: 'crypto' })
        .success,
    ).toBe(false);
  });

  it('refuses a switch to balance — the booking restriction has no side door (failure — #70)', () => {
    expect(
      ridePaymentMethodUpdateSchema.safeParse({ paymentMethod: 'balance' })
        .success,
    ).toBe(false);
  });
});

describe('rideQuoteBodySchema', () => {
  const quoteBody = {
    pickup: { location: riga, address: 'Brīvības iela 1, Rīga' },
    destination: {
      location: { lat: 56.9236, lng: 23.9711 },
      address: 'Lidosta RIX',
    },
  };

  it('parses a minimal preview body with the booking defaults applied (expected)', () => {
    const parsed = rideQuoteBodySchema.parse(quoteBody);
    expect(parsed.stops).toEqual([]);
    expect(parsed.category).toBe('standard');
    expect(parsed.options).toEqual({
      childSeat: false,
      femaleDriver: false,
      pickupPin: false,
      announceArrival: false,
    });
  });

  it('strips paymentMethod rather than rejecting it — `.pick()` is non-strict (edge)', () => {
    // Asserted rather than assumed: the app must not be able to make the fare
    // depend on how the rider pays, and the failure mode if this were strict is
    // a 400 on every preview from a client that sends the booking body.
    const parsed = rideQuoteBodySchema.parse({
      ...quoteBody,
      paymentMethod: 'card',
      vehicleCount: 3,
      scheduledFor: '2030-01-01T00:00:00.000Z',
    });
    expect(parsed).not.toHaveProperty('paymentMethod');
    expect(parsed).not.toHaveProperty('vehicleCount');
    expect(parsed).not.toHaveProperty('scheduledFor');
  });

  it('refuses a body with no destination — a preview needs a corridor (failure)', () => {
    expect(
      rideQuoteBodySchema.safeParse({ pickup: quoteBody.pickup }).success,
    ).toBe(false);
  });
});

describe('rideQuotePreviewSchema', () => {
  const quote = {
    model: 'upfront_fixed',
    currency: 'EUR',
    totalCents: 840,
    breakdown: {
      baseCents: 200,
      distanceCents: 540,
      timeCents: 100,
      discountCents: 0,
    },
  };

  it('carries the quote a rider is shown before booking (expected)', () => {
    expect(rideQuotePreviewSchema.parse({ quote }).quote.totalCents).toBe(840);
  });

  it("drops a split rather than forwarding it — the commission is the driver's card, not the rider's (edge)", () => {
    const parsed = rideQuotePreviewSchema.parse({
      quote,
      split: {
        currency: 'EUR',
        totalCents: 840,
        commissionPct: 15,
        commissionSource: 'platform_base',
        commissionCents: 126,
        driverNetCents: 714,
      },
    });
    expect(parsed).not.toHaveProperty('split');
  });

  it('refuses a preview with no quote (failure)', () => {
    expect(rideQuotePreviewSchema.safeParse({}).success).toBe(false);
  });
});

describe('rideOptionsSchema.pickupPin (#258)', () => {
  it('defaults to off (expected)', () => {
    expect(rideOptionsSchema.parse({}).pickupPin).toBe(false);
  });

  it('parses a legacy options object with no pickupPin to false, never undefined (edge)', () => {
    expect(
      rideOptionsSchema.parse({ childSeat: true, femaleDriver: false }),
    ).toEqual({
      childSeat: true,
      femaleDriver: false,
      pickupPin: false,
      announceArrival: false,
    });
  });
});

describe('rideOptionsSchema.announceArrival (#259)', () => {
  it('defaults to off, and carries an opt-in (expected)', () => {
    expect(rideOptionsSchema.parse({}).announceArrival).toBe(false);
    expect(
      rideOptionsSchema.parse({ announceArrival: true }).announceArrival,
    ).toBe(true);
  });

  it('parses a legacy options object with no announceArrival to false (edge)', () => {
    expect(
      rideOptionsSchema.parse({
        childSeat: false,
        femaleDriver: false,
        pickupPin: true,
      }).announceArrival,
    ).toBe(false);
  });

  it('refuses a non-boolean (failure)', () => {
    expect(
      rideOptionsSchema.safeParse({ announceArrival: 'yes' }).success,
    ).toBe(false);
  });
});

describe('pickupPinSchema (#258)', () => {
  it.each(['0000', '4821'])('accepts %s (expected)', (pin) => {
    expect(pickupPinSchema.parse(pin)).toBe(pin);
  });

  it.each(['482', '48211', 'a821', ' 482', 4821])(
    'rejects %j (failure)',
    (pin) => {
      expect(pickupPinSchema.safeParse(pin).success).toBe(false);
    },
  );
});

describe('rideStartSchema (#258)', () => {
  it('parses an absent body (Express 5: undefined) to no PIN (edge)', () => {
    expect(rideStartSchema.parse(undefined)).toEqual({});
  });

  it('keeps a leading-zero PIN as a string (expected)', () => {
    expect(rideStartSchema.parse({ pin: '0042' })).toEqual({ pin: '0042' });
  });

  it('rejects a short PIN (failure)', () => {
    expect(rideStartSchema.safeParse({ pin: '42' }).success).toBe(false);
  });
});
