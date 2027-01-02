import { describe, expect, it } from 'vitest';
import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  DISPATCHER_NOTE_VISIBLE_STATUSES,
  isInStatusSet,
  RIDER_NAME_VISIBLE_STATUSES,
  RIDER_PHONE_VISIBLE_STATUSES,
} from '../src/ride-state-machine';
import { driverRideSchema } from '../src/schemas/ride';

const uuid = '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f';
const otherUuid = '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d';

const ride = {
  id: uuid,
  orderId: otherUuid,
  status: 'arrived',
  riderId: uuid,
  driverId: otherUuid,
  paymentMethod: 'card',
  request: {
    riderId: uuid,
    pickup: {
      location: { lat: 56.9496, lng: 24.1052 },
      address: 'Brīvības iela 1, Rīga',
    },
    destination: {
      location: { lat: 56.9236, lng: 23.9711 },
      address: 'Lidosta RIX',
    },
    paymentMethod: 'card',
  },
  quote: null,
  createdAt: '2026-08-03T10:00:00.000Z',
  updatedAt: '2026-08-03T10:00:00.000Z',
};

describe('driverRideSchema (#261)', () => {
  it('parses a ride carrying the rider block (expected)', () => {
    const parsed = driverRideSchema.parse({
      ...ride,
      rider: { displayName: 'Anna', phone: '+37120000003' },
    });
    expect(parsed.rider).toEqual({
      displayName: 'Anna',
      phone: '+37120000003',
    });
  });

  it('parses a withheld block and pins both windows literally (edge)', () => {
    const parsed = driverRideSchema.parse({
      ...ride,
      rider: { displayName: null, phone: null },
    });
    expect(parsed.rider).toEqual({ displayName: null, phone: null });
    // A later edit that widens either window must fail here.
    expect([...RIDER_PHONE_VISIBLE_STATUSES]).toEqual([
      'accepted',
      'arriving',
      'arrived',
    ]);
    expect([...RIDER_NAME_VISIBLE_STATUSES]).toEqual([
      'accepted',
      'arriving',
      'arrived',
      'in_progress',
    ]);
    expect(RIDER_NAME_VISIBLE_STATUSES).toBe(ACTIVE_DRIVER_RIDE_STATUSES);
    expect(isInStatusSet(RIDER_PHONE_VISIBLE_STATUSES, 'arrived')).toBe(true);
    expect(isInStatusSet(RIDER_PHONE_VISIBLE_STATUSES, 'in_progress')).toBe(
      false,
    );
  });

  it('announceRequestedAt defaults to null — an api from before #259 still parses (edge)', () => {
    const parsed = driverRideSchema.parse({
      ...ride,
      rider: { displayName: null, phone: null },
    });
    expect(parsed.announceRequestedAt).toBeNull();
    expect(
      driverRideSchema.parse({
        ...ride,
        rider: { displayName: null, phone: null },
        announceRequestedAt: '2026-09-27T10:00:00.000Z',
      }).announceRequestedAt,
    ).toBe('2026-09-27T10:00:00.000Z');
  });

  it('refuses an announceRequestedAt that is not an ISO datetime (failure)', () => {
    expect(
      driverRideSchema.safeParse({
        ...ride,
        rider: { displayName: null, phone: null },
        announceRequestedAt: 'yesterday',
      }).success,
    ).toBe(false);
  });

  it('rejects a body with no rider block, and a non-E.164 phone (failure)', () => {
    expect(() => driverRideSchema.parse(ride)).toThrow();
    expect(() =>
      driverRideSchema.parse({
        ...ride,
        rider: { displayName: null, phone: '20000003' },
      }),
    ).toThrow();
  });
});

describe('driverRideSchema dispatcherNote (#303)', () => {
  const withRider = { ...ride, rider: { displayName: null, phone: null } };
  // Built here so the length is checked, not stated: LV and RU characters.
  const NOTE_280 = 'Ratiņkrēsls, коляска. '.repeat(13).slice(0, 280);

  it('parses and round-trips a note (expected)', () => {
    expect(
      driverRideSchema.parse({ ...withRider, dispatcherNote: 'Ratiņkrēsls' })
        .dispatcherNote,
    ).toBe('Ratiņkrēsls');
  });

  it('defaults to null, accepts 280 LV+RU characters, pins the window (edge)', () => {
    // An api from before #303 sends no key at all.
    expect(driverRideSchema.parse(withRider).dispatcherNote).toBeNull();
    expect(NOTE_280).toHaveLength(280);
    expect(
      driverRideSchema.parse({ ...withRider, dispatcherNote: NOTE_280 })
        .dispatcherNote,
    ).toBe(NOTE_280);
    // A later edit that widens the window onto the offer must fail here.
    expect([...DISPATCHER_NOTE_VISIBLE_STATUSES]).toEqual([
      'accepted',
      'arriving',
      'arrived',
      'in_progress',
    ]);
    expect(DISPATCHER_NOTE_VISIBLE_STATUSES).toBe(ACTIVE_DRIVER_RIDE_STATUSES);
  });

  it('refuses an empty note and 281 characters (failure)', () => {
    expect(
      driverRideSchema.safeParse({ ...withRider, dispatcherNote: '' }).success,
    ).toBe(false);
    expect(
      driverRideSchema.safeParse({
        ...withRider,
        dispatcherNote: `${NOTE_280}x`,
      }).success,
    ).toBe(false);
  });
});

describe('driverRideSchema trackingToken (#17 Q1)', () => {
  const withRider = { ...ride, rider: { displayName: null, phone: null } };
  const TOKEN = 'aaaaaaaaaaaaaaaa';

  it('drops a token the input carries: no driver response has one (failure)', () => {
    const parsed = driverRideSchema.parse({
      ...withRider,
      trackingToken: TOKEN,
    });
    expect(parsed).not.toHaveProperty('trackingToken');
  });

  it('adds no trackingToken key when the input has none (edge — rideSchema defaults it to null)', () => {
    expect(driverRideSchema.parse(withRider)).not.toHaveProperty(
      'trackingToken',
    );
  });

  it('keeps the rest of the ride (expected)', () => {
    const parsed = driverRideSchema.parse({
      ...withRider,
      trackingToken: TOKEN,
    });
    expect(parsed.id).toBe(uuid);
    expect(parsed.status).toBe('arrived');
    expect(parsed.rider).toEqual({ displayName: null, phone: null });
  });
});
