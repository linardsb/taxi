import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { MapsProvider, RideRequest, TripCard } from '@taxi/shared';
import type { Env } from '../../../common/config/env.schema';
import { InMemoryKeyValueStore } from '../../../../test/harness';
import type { DriverLocationStore } from '../../drivers';
import type { PlatformConfigService } from '../../platform-config';
import type { TripCardService } from '../../trip-card';
import {
  TRACKING_VIEW_MAX_PER_WINDOW,
  TRACKING_VIEW_WINDOW_SECONDS,
  trackingViewRateKey,
} from '../notifications.policy';
import type {
  NotifiableRide,
  NotificationsRepository,
} from '../notifications.repository';
import { TrackingService } from './tracking.service';

/** 16 base64url chars — what `trackingTokenSchema` accepts (#136). */
const TOKEN = 'aaaaaaaaaaaaaaaa';

const CENTRE = { lat: 56.9496, lng: 24.1052 };

const BASE_URL = 'https://sakta.lv';
const RIDER_ID = '22222222-2222-4222-8222-222222222222';

/**
 * A card with `assigned: null` on purpose, and it is the whole trick that keeps
 * the throttle cases small: it skips `positionOf` and `maps.route` entirely
 * while still traversing every line of the throttle. What it does NOT get to
 * skip is the WIRE SCHEMA — `view()` ends in `trackingViewSchema.parse`, so the
 * card and `dispatchPhone` have to be well formed and `updatedAt` a real `Date`.
 */
const card = (assigned: TripCard['assigned'] = null): TripCard => ({
  pickup: 'Centrs',
  destination: 'Lidosta',
  totalCents: 1240,
  rates: {
    baseCents: 200,
    perKmCents: 80,
    perMinuteCents: 15,
    minimumFareCents: 350,
  },
  complaintsEmail: 'sudzibas@example.invalid',
  assigned,
});

const ride = (): NotifiableRide => ({
  id: '11111111-1111-4111-8111-111111111111',
  orderId: '33333333-3333-4333-8333-333333333333',
  status: 'accepted',
  riderId: '22222222-2222-4222-8222-222222222222',
  driverId: null,
  vehicleId: null,
  bookingChannel: 'app',
  trackingToken: TOKEN,
  request: {
    pickup: { label: 'Centrs', location: CENTRE },
    destination: { label: 'Lidosta', location: { lat: 56.9236, lng: 23.9711 } },
    stops: [],
  } as unknown as RideRequest,
  updatedAt: new Date(),
});

const build = () => {
  const kv = new InMemoryKeyValueStore();
  const rideByToken = jest.fn().mockResolvedValue(ride());
  const forRider = jest.fn().mockResolvedValue(card());
  const positionOf = jest.fn();
  const route = jest.fn();
  const riderContact = jest
    .fn()
    .mockResolvedValue({ phone: '+37120000001', language: 'lv' });
  const repository = {
    rideByToken,
    riderContact,
  } as unknown as NotificationsRepository;
  const tripCards = { forRider } as unknown as TripCardService;
  const platformConfig = {
    forCity: jest.fn().mockResolvedValue({ dispatchPhone: '+37167000000' }),
  } as unknown as PlatformConfigService;
  const locations = { positionOf } as unknown as DriverLocationStore;
  const maps = {
    route,
    geocode: jest.fn(),
    reverseGeocode: jest.fn(),
    searchAddress: jest.fn(),
    resolvePlace: jest.fn(),
  } as MapsProvider;
  const env = {
    DEFAULT_CITY_ID: 'city',
    PUBLIC_TRACKING_BASE_URL: BASE_URL,
  } as Env;

  return {
    kv,
    rideByToken,
    riderContact,
    forRider,
    positionOf,
    route,
    service: new TrackingService(
      repository,
      tripCards,
      platformConfig,
      locations,
      maps,
      kv,
      env,
    ),
  };
};

describe('TrackingService — the tracking page throttle', () => {
  it('a normal poll sequence is never throttled (expected — AC #1)', async () => {
    // Exactly at the limit, not one below: this is the off-by-one that would
    // 429 the live page for a viewer doing nothing wrong.
    const { rideByToken, service } = build();

    for (let i = 0; i < TRACKING_VIEW_MAX_PER_WINDOW; i += 1) {
      const page = await service.view(TOKEN);
      expect(page.state).toBe('assigned');
    }

    expect(rideByToken).toHaveBeenCalledTimes(TRACKING_VIEW_MAX_PER_WINDOW);
  });

  it('the request past the limit answers 429 with a positive retryAfterSeconds (failure — AC #1)', async () => {
    const { service } = build();
    for (let i = 0; i < TRACKING_VIEW_MAX_PER_WINDOW; i += 1) {
      await service.view(TOKEN);
    }

    const error: unknown = await service.view(TOKEN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpException);
    const rejection = error as HttpException;
    expect(rejection.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    const body = rejection.getResponse() as {
      message: string;
      retryAfterSeconds: number;
    };
    expect(body.message).toBe('too_many_requests');
    // Never 0: the key can expire between the INCR and the TTL read, and
    // "retry in 0 seconds" reads as "retry now" on a rejection.
    expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });

  it('the throttle spends no database read and no paid route call (edge — AC #1)', async () => {
    // THE assertion that makes this a spend control rather than a politeness
    // feature. The throttle sits after the shape check and before the read.
    const { rideByToken, route, service } = build();
    for (let i = 0; i < TRACKING_VIEW_MAX_PER_WINDOW; i += 1) {
      await service.view(TOKEN);
    }
    const reads = rideByToken.mock.calls.length;

    await expect(service.view(TOKEN)).rejects.toThrow(HttpException);

    expect(rideByToken.mock.calls.length).toBe(reads);
    expect(route).not.toHaveBeenCalled();
  });

  it('the window expires and the token is served again (edge)', async () => {
    const { kv, service } = build();
    for (let i = 0; i < TRACKING_VIEW_MAX_PER_WINDOW; i += 1) {
      await service.view(TOKEN);
    }
    await expect(service.view(TOKEN)).rejects.toThrow(HttpException);

    kv.advance(TRACKING_VIEW_WINDOW_SECONDS + 1);

    const page = await service.view(TOKEN);
    expect(page.state).toBe('assigned');
  });

  it('a malformed token is rejected before it can mint a rate key (edge)', async () => {
    // Shape-first ordering, pinned: throttling before validating would let
    // arbitrary junk mint unbounded Redis keys, one per string tried.
    const { kv, rideByToken, service } = build();

    await expect(service.view('not-a-token')).rejects.toThrow(
      'tracking_token_unknown',
    );

    expect(await kv.get(trackingViewRateKey('not-a-token'))).toBeNull();
    expect(rideByToken).not.toHaveBeenCalled();
  });
});

describe('TrackingService — whose position the page shows', () => {
  it("reads the position of the card's driver, not of the one on the ride row (edge — a swap between the two reads, #326)", async () => {
    const onTheRow = '33333333-3333-4333-8333-333333333333';
    const onTheCard = '44444444-4444-4444-8444-444444444444';
    const { rideByToken, forRider, positionOf, route, service } = build();
    rideByToken.mockResolvedValue({ ...ride(), driverId: onTheRow });
    forRider.mockResolvedValue(
      card({
        driverId: onTheCard,
        carrierName: null,
        carrierRegisterNumber: null,
        driverName: 'Anna Kalniņa',
        driverPhotoUrl: null,
        driverRegisterNumber: null,
        plate: 'CD5678',
      }),
    );
    positionOf.mockResolvedValue({ location: CENTRE, atMs: Date.now() });
    route.mockResolvedValue({ distanceMeters: 900, durationSeconds: 120 });

    const page = await service.view(TOKEN);

    expect(page.position).toMatchObject(CENTRE);
    expect(positionOf.mock.calls).toEqual([['city', onTheCard]]);
  });
});

describe('TrackingService.shareUrlFor — the rider share link (#17 Q2)', () => {
  it("builds the link on the rider's stored language path, with the scheme (expected)", async () => {
    const { riderContact, service } = build();
    riderContact.mockResolvedValue({ phone: '+37120000001', language: 'en' });

    const shareUrl = await service.shareUrlFor(RIDER_ID);

    expect(shareUrl(TOKEN)).toBe(`https://sakta.lv/e/${TOKEN}`);
    expect(riderContact).toHaveBeenCalledWith(RIDER_ID);
  });

  it('falls back to LV with no users row, and reads the row once for any number of cars (edge)', async () => {
    const { riderContact, service } = build();
    riderContact.mockResolvedValue(undefined);

    const shareUrl = await service.shareUrlFor(RIDER_ID);
    const other = 'bbbbbbbbbbbbbbbb';

    expect([shareUrl(TOKEN), shareUrl(other), shareUrl(TOKEN)]).toEqual([
      `https://sakta.lv/t/${TOKEN}`,
      `https://sakta.lv/t/${other}`,
      `https://sakta.lv/t/${TOKEN}`,
    ]);
    expect(riderContact).toHaveBeenCalledTimes(1);
  });

  it('gives null for a legacy ride with no token, in any language (failure)', async () => {
    const { riderContact, service } = build();
    riderContact.mockResolvedValue({ phone: '+37120000001', language: 'ru' });

    const shareUrl = await service.shareUrlFor(RIDER_ID);

    expect(shareUrl(null)).toBeNull();
    expect(shareUrl(TOKEN)).toBe(`https://sakta.lv/r/${TOKEN}`);
  });

  it('a failed users read costs the link, never the rider read: null for every token, one warn (failure)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { riderContact, service } = build();
    riderContact.mockRejectedValue(new Error('connection terminated'));

    const shareUrl = await service.shareUrlFor(RIDER_ID);

    expect(shareUrl(TOKEN)).toBeNull();
    expect(shareUrl(null)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.notifications.share_url_failed',
        riderId: RIDER_ID,
      }),
    );
    // The log carries no contact detail: no phone field, no digits of one.
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('phone');
    expect(logged).not.toContain('+371');
    warn.mockRestore();
  });
});
