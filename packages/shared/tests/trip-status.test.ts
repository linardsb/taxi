import { describe, expect, it } from 'vitest';
import { tripStatusFor, type TripFacts } from '../src/trip-status';

const ANSWERED = new Date('2026-10-01T09:00:00Z');

const facts = (over: Partial<TripFacts>): TripFacts => ({
  offerStatus: 'accepted',
  source: 'auto_match',
  respondedAt: null,
  rideStatus: 'requested',
  ...over,
});

describe('tripStatusFor', () => {
  it('declined is refused, expired is offered, pending is no trip yet (expected)', () => {
    expect(
      tripStatusFor(facts({ offerStatus: 'declined', respondedAt: ANSWERED })),
    ).toBe('refused');
    expect(tripStatusFor(facts({ offerStatus: 'expired' }))).toBe('offered');
    expect(
      tripStatusFor(facts({ offerStatus: 'pending', rideStatus: 'offered' })),
    ).toBeNull();
  });

  it('a revoked offer is released only if the driver had the ride (edge)', () => {
    const revoked = (over: Partial<TripFacts>) =>
      tripStatusFor(facts({ offerStatus: 'revoked', ...over }));

    expect(revoked({ respondedAt: ANSWERED })).toBe('released');
    expect(revoked({ source: 'dispatcher' })).toBe('released');
    expect(revoked({ source: 'auto_match' })).toBe('offered');
  });

  it.each([
    ['completed', 'provided'],
    ['settled', 'provided'],
    ['cancelled_by_driver', 'refused'],
    ['cancelled_by_rider', 'cancelled'],
    ['cancelled_by_dispatcher', 'cancelled'],
    ['cancelled_by_system', 'cancelled'],
  ] as const)(
    'accepted on a %s ride is %s (expected)',
    (rideStatus, expected) => {
      expect(tripStatusFor(facts({ respondedAt: ANSWERED, rideStatus }))).toBe(
        expected,
      );
    },
  );

  it('accepted on a ride still in progress is no trip yet (failure)', () => {
    expect(
      tripStatusFor(
        facts({ respondedAt: ANSWERED, rideStatus: 'in_progress' }),
      ),
    ).toBeNull();
  });
});
