import { HttpException, Logger, NotFoundException } from '@nestjs/common';
import {
  RT,
  type FareQuote,
  type FareSplit,
  type Ride,
  type RideRequestBody,
} from '@taxi/shared';
import { randomUUID } from 'node:crypto';
import { InMemoryKeyValueStore } from '../../../test/harness';
import type {
  RideNotificationsService,
  TrackingService,
} from '../notifications';
import type { PricingService } from '../pricing';
import type { RealtimeService } from '../realtime';
import {
  DISPATCHER_BOOKING_MAX_PER_WINDOW,
  RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS,
  RIDE_IDEMPOTENCY_TTL_SECONDS,
  RIDE_REQUEST_MAX_PER_WINDOW,
  RIDE_REQUEST_WINDOW_SECONDS,
  rideIdempotencyKey,
} from './rides.policy';
import { RidesService } from './rides.service';
import type { RidesRepository } from './rides.repository';

const RIDER_ID = '8d1f2c3e-4b5a-6c7d-8e9f-0a1b2c3d4e5f';
const DISPATCHER_ID = '9e2a3b4c-5d6e-7f8a-9b0c-1d2e3f4a5b6c';
const CREATED_AT = new Date('2026-08-05T10:00:00.000Z');

const body = {
  pickup: {
    location: { lat: 56.9496, lng: 24.1052 },
    address: 'Brīvības iela 1, Rīga',
  },
  destination: {
    location: { lat: 56.9236, lng: 23.9711 },
    address: 'Lidosta RIX',
  },
  paymentMethod: 'card',
} as unknown as RideRequestBody;

/** A three-car order (#22). */
const three = { ...body, vehicleCount: 3 } as RideRequestBody;

const quote: FareQuote = {
  model: 'upfront_fixed',
  currency: 'EUR',
  totalCents: 1_300,
  breakdown: {
    baseCents: 200,
    distanceCents: 800,
    timeCents: 300,
    discountCents: 0,
  },
};

const split = {
  currency: 'EUR',
  totalCents: 1_300,
  commissionPct: 15,
  commissionSource: 'platform_base',
  commissionCents: 195,
  driverNetCents: 1_105,
} as FareSplit;

/** What the fake `rides.create` reads off each input. */
interface CreateInput {
  orderId: string;
  status: string;
  trackingToken: string;
  request?: { riderId?: string; vehicleCount?: number };
  trip?: unknown;
  createdBy?: unknown;
}

/** A priced route, as `PricingService.quote` returns it (#260). */
const TRIP = { distanceMeters: 11_655, durationSeconds: 1_049 };

function build(
  options: {
    realtimeThrows?: boolean;
    pricingThrows?: boolean;
    /** Parks `pricing.quote` until `releaseQuote()` — a request left in flight. */
    deferQuote?: boolean;
    /** Share a store across two services, so a KEY outlives the service. */
    kv?: InMemoryKeyValueStore;
  } = {},
) {
  /** One shared log, so ORDER is assertable and not just occurrence. */
  const calls: string[] = [];
  const emitted: { event: string; payload: Record<string, unknown> }[] = [];
  let created: CreateInput | undefined;

  /** What the fake repository has "committed", by id — what a replay reads. */
  const committed = new Map<string, { ride: Ride; quote: FareQuote }>();

  let releaseQuote!: () => void;
  const quoteGate = new Promise<void>((resolve) => {
    releaseQuote = resolve;
  });

  const pricing = {
    quote: async () => {
      calls.push('pricing.quote');
      if (options.pricingThrows) throw new Error('maps provider is down');
      if (options.deferQuote) await quoteGate;
      return { quote, split, trip: TRIP };
    },
    previewSplit: () => {
      calls.push('pricing.previewSplit');
      return Promise.resolve(split);
    },
  } as unknown as PricingService;

  /** Every `rides.create` call's inputs, and every ride the fake made. */
  const createCalls: CreateInput[][] = [];
  const madeRides: Ride[] = [];

  const rides = {
    create: (inputs: CreateInput[]) => {
      calls.push('rides.create');
      createCalls.push(inputs);
      created = inputs[0];
      // A FRESH id per ride, deliberately: with a constant, "the repeat
      // returned the same ride id" would hold whether or not the replay path
      // ever ran, and every idempotency test below would pass on the bug.
      const made = inputs.map((input) => {
        const ride = {
          id: randomUUID(),
          orderId: input.orderId,
          // Carried through so `findForRider`'s ownership check has something
          // to compare; without it every rider read here is a 404.
          riderId: input.request?.riderId,
          // The replay reads `request.vehicleCount` to decide on the legs.
          request: input.request,
          status: input.status,
          createdAt: CREATED_AT,
        } as unknown as Ride;
        // A split on the stored row, so a null one in an answer was stripped.
        committed.set(ride.id, { ride: { ...ride, split }, quote });
        madeRides.push(ride);
        return ride;
      });
      return Promise.resolve(made);
    },
    findWithQuote: (rideId: string) => {
      calls.push('rides.findWithQuote');
      return Promise.resolve(committed.get(rideId));
    },
    findOrderLegIds: (orderId: string, riderId: string) => {
      calls.push('rides.findOrderLegIds');
      const ids = [...committed.values()]
        .filter(
          ({ ride }) => ride.orderId === orderId && ride.riderId === riderId,
        )
        .map(({ ride }) => ride.id);
      // Descending, never the answer's order: the query has no ORDER BY.
      return Promise.resolve(ids.sort().reverse());
    },
    // A one-car order is in no answer; every replay here is of one.
    findOrderCars: () => Promise.resolve([]),
    riderCancelReason: () => Promise.resolve(null),
  } as unknown as RidesRepository;

  /**
   * Once armed, the next `joinRideRoom` rewrites every committed ride's status.
   *
   * This is the only way to express "the ride moved DURING the join" against a
   * fake — and it is the case `findForRider`'s second read exists for. Armed by
   * the test rather than by an option, because `notifyRider` also joins, inside
   * `request()`, and a flip there would move the status before the read under
   * test even starts.
   */
  let joinAdvance: string | null = null;

  /** The ride id of every `joinRideRoom` attempt, the throwing ones included. */
  const joined: string[] = [];

  const realtime = {
    joinRideRoom: (_userId: string, rideId: string) => {
      calls.push('joinRideRoom');
      joined.push(rideId);
      if (options.realtimeThrows) throw new Error('socket server is gone');
      if (joinAdvance !== null) {
        for (const [id, entry] of committed) {
          committed.set(id, {
            ...entry,
            ride: { ...entry.ride, status: joinAdvance } as Ride,
          });
        }
        joinAdvance = null;
      }
    },
    emitToRide: (
      _rideId: string,
      event: string,
      payload: Record<string, unknown>,
    ) => {
      calls.push('emitToRide');
      emitted.push({ event, payload });
    },
  } as unknown as RealtimeService;

  const kv = options.kv ?? new InMemoryKeyValueStore();

  // The post-commit SMS hook — fire-and-forget in the service, so a marker in
  // `calls` is all the unit layer needs; the policy itself is specced in
  // features/notifications.
  /** The cars each `onRideCreated` was called with. */
  const notified: (readonly Ride[])[] = [];
  const notifications = {
    onRideCreated: (cars: readonly Ride[]) => {
      calls.push('notifications.onRideCreated');
      notified.push(cars);
      return Promise.resolve();
    },
  } as unknown as RideNotificationsService;

  // The rider's share link (#17). These fake rides carry no token, so a stub
  // that built one would print `/undefined`; the link is specced in
  // `tracking.service.spec.ts`.
  const tracking = {
    shareUrlFor: () => Promise.resolve(() => null),
  } as unknown as TrackingService;

  return {
    service: new RidesService(
      pricing,
      rides,
      realtime,
      kv,
      notifications,
      tracking,
    ),
    calls,
    emitted,
    kv,
    releaseQuote: () => releaseQuote(),
    armJoinAdvance: (status: string) => {
      joinAdvance = status;
    },
    createdStatus: () => created?.status,
    createdTrip: () => created?.trip,
    countOf: (call: string) => calls.filter((c) => c === call).length,
    createCalls,
    madeRides,
    joined,
    notified,
  };
}

/**
 * One `request`, with a FRESH idempotency key unless the test pins one.
 *
 * The default MUST be fresh. Share one across the throttle loops below and
 * their 20 calls become 1 create + 19 replays — the counter charged once, the
 * 21st call served instead of throttled, and the assertion inverting for a
 * reason that has nothing to do with the rate limit.
 */
const req = (
  service: RidesService,
  requestBody: RideRequestBody = body,
  key: string = randomUUID(),
) => service.request(RIDER_ID, key, requestBody);

describe('RidesService', () => {
  it('joins the ride room before emitting, with an ISO timestamp (expected)', async () => {
    const { service, calls, emitted } = build();

    const result = await req(service);

    // The ordering IS the bug this test exists to catch: emit first and the
    // rider's own sockets miss the first event.
    expect(calls.indexOf('joinRideRoom')).toBeLessThan(
      calls.indexOf('emitToRide'),
    );

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.event).toBe(RT.rideStatus);
    // A `Date` here would throw inside RealtimeService.emit's parse — the wire
    // carries ISO strings.
    expect(emitted[0]!.payload.at).toBe(CREATED_AT.toISOString());
    expect(emitted[0]!.payload.previousStatus).toBeNull();
    expect(emitted[0]!.payload.status).toBe('requested');

    expect(result.split.commissionSource).toBe('platform_base');
  });

  it('creates a future-dated request at status scheduled (edge)', async () => {
    const { service, createdStatus } = build();

    await req(service, {
      ...body,
      scheduledFor: new Date(Date.now() + 2 * 60 * 60 * 1000),
    });

    expect(createdStatus()).toBe('scheduled');
  });

  describe('multi-car orders (#22)', () => {
    it('writes three legs under one orderId from ONE quote, in ONE create (expected)', async () => {
      const { service, countOf, createCalls } = build();

      await req(service, three);

      // One paid Routes call for the order, not one per car.
      expect(countOf('pricing.quote')).toBe(1);
      // One call is one transaction: a list of three inputs, not three calls.
      expect(createCalls).toHaveLength(1);
      const inputs = createCalls[0]!;
      expect(inputs).toHaveLength(3);
      expect(new Set(inputs.map((i) => i.orderId)).size).toBe(1);
      // Each car gets its own tracking link.
      expect(new Set(inputs.map((i) => i.trackingToken)).size).toBe(3);
    });

    it('returns every leg, the lowest id as ride, emits once per leg and confirms once per order (expected)', async () => {
      const { service, emitted, madeRides, countOf, notified } = build();

      const result = await req(service, three);

      expect(result.order?.legs).toHaveLength(3);
      expect(result.order?.progress).toEqual({
        status: 'pending',
        missingCars: 0,
      });
      // The ids the FAKE minted, not read back off `order.legs`: that would
      // check the production sort against itself.
      const ascending = madeRides.map((r) => r.id).sort();
      expect(result.ride.id).toBe(ascending[0]);

      expect(countOf('emitToRide')).toBe(3);
      expect(new Set(emitted.map((e) => e.payload.rideId)).size).toBe(3);
      // One call per order (#22), with every car in the order that numbers them.
      expect(notified.map((cars) => cars.map((r) => r.id))).toEqual([
        ascending,
      ]);
    });

    it('counts bookings, not cars, against the rider cap (failure)', async () => {
      const { service } = build();

      for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW; i += 1) {
        await expect(req(service, three)).resolves.toBeDefined();
      }

      const error: unknown = await req(service, three).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    });

    it('answers a one-car booking with no order key and one input (edge)', async () => {
      const { service, createCalls } = build();

      const result = await req(service, { ...body, vehicleCount: 1 });

      expect(result).not.toHaveProperty('order');
      expect(createCalls).toHaveLength(1);
      expect(createCalls[0]).toHaveLength(1);
    });

    it('resolves the phone caller once and stamps every leg with the dispatcher (expected)', async () => {
      const { service, createCalls } = build();
      const resolveRiderId = jest.fn(() => Promise.resolve(RIDER_ID));
      const createdBy = { kind: 'dispatcher' as const, id: DISPATCHER_ID };

      await service.requestForCaller(
        { phone: '+37120000000', resolveRiderId, createdBy },
        randomUUID(),
        three,
        DISPATCHER_ID,
        null,
      );

      expect(resolveRiderId).toHaveBeenCalledTimes(1);
      const inputs = createCalls[0]!;
      expect(inputs).toHaveLength(3);
      expect(new Set(inputs.map((i) => i.orderId)).size).toBe(1);
      for (const input of inputs) expect(input.createdBy).toEqual(createdBy);
    });
  });

  it('rejects a scheduled pickup in the past (failure)', async () => {
    const { service, calls } = build();

    await expect(
      req(service, { ...body, scheduledFor: new Date(Date.now() - 60_000) }),
    ).rejects.toThrow(/scheduled_in_past/);

    expect(calls).toEqual([]);
  });

  it('throttles a rider past the window cap without spending a maps call (failure)', async () => {
    // The <€100/mo guardrail: the route cache does NOT save you here, because a
    // caller varying coordinates by >~11 m gets a fresh paid call every time.
    const { service, calls } = build();

    for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW; i += 1) {
      await req(service);
    }
    const spentWhileAllowed = calls.length;

    await expect(req(service)).rejects.toThrow(/too_many_requests/);

    // The rejected request cost nothing — no quote, no row.
    expect(calls.length).toBe(spentWhileAllowed);
  });

  it('lets a dispatcher book past the RIDER cap on the phone path (edge — H2)', async () => {
    // The subject moved to the dispatcher in Phase B; the MAGNITUDE had not.
    // Plan Q7's motivating case is a venue booking 25 cars in ten minutes, and
    // against the rider's 20 those bookings 21–25 answered 429 — the exact
    // scenario the subject was moved to serve. The window is FIXED, not
    // sliding, so that is a ~9-minute lockout mid-shift, not a brief ceiling.
    const { service } = build();
    const bookAsDispatcher = () =>
      service.request(RIDER_ID, randomUUID(), body, 'phone', DISPATCHER_ID);

    for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW + 5; i += 1) {
      await expect(bookAsDispatcher()).resolves.toBeDefined();
    }
  });

  it('still throttles a dispatcher at her own cap (failure — H2)', async () => {
    const { service, calls } = build();
    const bookAsDispatcher = () =>
      service.request(RIDER_ID, randomUUID(), body, 'phone', DISPATCHER_ID);

    for (let i = 0; i < DISPATCHER_BOOKING_MAX_PER_WINDOW; i += 1) {
      await bookAsDispatcher();
    }
    const spentWhileAllowed = calls.length;

    await expect(bookAsDispatcher()).rejects.toThrow(/too_many_requests/);
    // Raised, not removed: the rejected booking still costs no paid Routes call.
    expect(calls.length).toBe(spentWhileAllowed);
  });

  it('keeps the rider and dispatcher counters apart (edge — H2)', async () => {
    // One person can hold both roles in a small operator. A shared key would
    // spend a dispatcher's booking quota on their own rider requests.
    const { service } = build();

    for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW; i += 1) {
      await req(service);
    }
    await expect(req(service)).rejects.toThrow(/too_many_requests/);

    // The dispatcher path, keyed on the SAME id, is untouched by that.
    await expect(
      service.request(RIDER_ID, randomUUID(), body, 'phone', RIDER_ID),
    ).resolves.toBeDefined();
  });

  it('lets the same rider through once the window rolls over (edge)', async () => {
    const { service, kv } = build();

    for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW; i += 1) {
      await req(service);
    }
    await expect(req(service)).rejects.toThrow(/too_many_requests/);

    // 601s reopens the rate window and does NOT expire an 86400s idempotency
    // key — which is why the call below needs the fresh key `req()` mints.
    kv.advance(RIDE_REQUEST_WINDOW_SECONDS + 1);

    await expect(req(service)).resolves.toBeDefined();
  });

  it('does not charge quota for a request rejected at the boundary (edge)', async () => {
    // The cap bounds paid Routes calls, and a rejected request never reaches
    // one. Charging it quota would lock out a rider whose app sends a bad body
    // while buying nothing against an attacker — whose invalid requests already
    // cost nothing. Pins the ordering: with the cap at the top of `request`,
    // the valid request below is throttled instead of served.
    const { service, calls } = build();

    for (let i = 0; i <= RIDE_REQUEST_MAX_PER_WINDOW; i += 1) {
      await expect(
        req(service, { ...body, scheduledFor: new Date(Date.now() - 60_000) }),
      ).rejects.toThrow(/scheduled_in_past/);
    }

    expect(calls).toEqual([]);
    await expect(req(service)).resolves.toBeDefined();
  });

  it('logs ride.request.failed when the spending path throws (failure)', async () => {
    // Without this the only trace of a 500 on POST /rides is Nest's default
    // exception log — no riderId, no category, nothing to tell "one rider, one
    // corridor" from "maps is down".
    const { service } = build({ pricingThrows: true });
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();

    await expect(req(service)).rejects.toThrow(/maps provider is down/);

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.request.failed',
        riderId: RIDER_ID,
        reason: 'maps provider is down',
      }),
    );
    logged.mockRestore();
  });

  it("stores the priced route's trip on the ride (#260, expected)", async () => {
    const { service, createdTrip } = build();

    await req(service);

    expect(createdTrip()).toEqual(TRIP);
  });

  it('returns the committed ride even when the socket emit fails (failure)', async () => {
    // The ride is already committed. A 500 here would send the rider back to
    // tap Book again — which books a second car to the same kerb.
    const { service, calls } = build({ realtimeThrows: true });

    const result = await req(service);

    expect(result.ride.id).toBeDefined();
    expect(calls).toContain('rides.create');
  });

  describe('idempotency', () => {
    it('replays the same ride for a repeated key, spending no maps call (expected, AC#1)', async () => {
      const { service, countOf } = build();
      const key = randomUUID();

      const first = await req(service, body, key);
      const second = await req(service, body, key);

      expect(second.ride.id).toBe(first.ride.id);
      expect(second.split).toEqual(first.split);
      // THE assertion. One row is what the rider sees; one quote is what proves
      // the replay never reached the paid Routes call.
      expect(countOf('rides.create')).toBe(1);
      expect(countOf('pricing.quote')).toBe(1);
    });

    it('creates a second ride for a genuinely different request (edge, AC#2)', async () => {
      const { service, countOf } = build();

      const first = await req(service);
      const second = await req(service);

      expect(second.ride.id).not.toBe(first.ride.id);
      expect(countOf('rides.create')).toBe(2);
    });

    it('creates a new ride when the key comes back outside the window (edge, AC#3)', async () => {
      const { service, kv, countOf } = build();
      const key = randomUUID();

      const first = await req(service, body, key);
      kv.advance(RIDE_IDEMPOTENCY_TTL_SECONDS + 1);
      const second = await req(service, body, key);

      // An expired reservation must be reservable again — otherwise a rider's
      // key is theirs for life.
      expect(second.ride.id).not.toBe(first.ride.id);
      expect(countOf('rides.create')).toBe(2);
    });

    it('409s a repeat that lands while the first is still in flight (failure)', async () => {
      // A genuine double-tap is ~200 ms apart, and the first request holds the
      // reservation across a config read, a route call and a transaction — so
      // the second one lands mid-flight. Waiting for it would tie up a
      // connection; the client retries the 409 and gets the ride.
      const { service, releaseQuote, countOf } = build({ deferQuote: true });
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const key = randomUUID();

      // Deliberately not awaited: this one is parked inside `pricing.quote`.
      const inFlight = req(service, body, key);

      await expect(req(service, body, key)).rejects.toThrow(
        /idempotent_request_in_progress/,
      );

      releaseQuote();
      await expect(inFlight).resolves.toBeDefined();
      // The harm the ticket names — two cars to one kerb — is prevented either
      // way; only the response shape differs.
      expect(countOf('rides.create')).toBe(1);
      warned.mockRestore();
    });

    it('releases the key when the first attempt fails, so a retry still books (failure)', async () => {
      // A maps outage — or a single 429 — must not burn the rider's key for the
      // next 24 h. Without the release, every honest retry below 409s forever.
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const failing = build({ pricingThrows: true });
      const key = randomUUID();

      await expect(req(failing.service, body, key)).rejects.toThrow(
        /maps provider is down/,
      );
      logged.mockRestore();

      expect(
        await failing.kv.get(rideIdempotencyKey(RIDER_ID, key)),
      ).toBeNull();

      // A new service over the SAME store: the point under test is the key's
      // lifetime, not the instance's.
      const healthy = build({ kv: failing.kv });
      await expect(req(healthy.service, body, key)).resolves.toBeDefined();
      expect(healthy.countOf('rides.create')).toBe(1);
    });

    it('expires a stranded pending marker in minutes, not a day (failure)', async () => {
      // A process death between `rides.create` committing and
      // `recordIdempotency` running leaves the key at `pending` with nobody to
      // clear it. On the settled key's 24 h window the rider — who never got a
      // 201, so holds no ride id — would 409 for a day while the sweeper puts a
      // car on their kerb. The parked request below IS that window held open.
      const { service, kv, releaseQuote } = build({ deferQuote: true });
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const key = randomUUID();
      const stored = rideIdempotencyKey(RIDER_ID, key);

      const inFlight = req(service, body, key);
      await expect(req(service, body, key)).rejects.toThrow(
        /idempotent_request_in_progress/,
      );

      // The TTL assertion is the one that bites: without it a marker written
      // with the settled window still 409s here and the test passes on the bug.
      expect(await kv.ttl(stored)).toBeLessThanOrEqual(
        RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS,
      );
      kv.advance(RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS + 1);
      expect(await kv.get(stored)).toBeNull();

      releaseQuote();
      await expect(inFlight).resolves.toBeDefined();
      warned.mockRestore();
    });

    it('keeps replaying a settled key past the pending window (edge)', async () => {
      // The other half of the short marker: `recordIdempotency` promotes a key
      // that settled to the full window. Shortening BOTH would be the tempting
      // simplification, and it would silently cut the rider's retry window from
      // a day to two minutes.
      const { service, kv, countOf } = build();
      const key = randomUUID();

      const first = await req(service, body, key);
      kv.advance(RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS + 1);
      const second = await req(service, body, key);

      expect(second.ride.id).toBe(first.ride.id);
      expect(countOf('rides.create')).toBe(1);
    });

    it('does not charge rate-limit quota for a replay (edge)', async () => {
      // Pins the ordering decision: the reservation sits ABOVE the rate limit,
      // because the cap bounds paid Routes calls and a replay reaches none.
      // Charging it would throttle exactly the rider this feature protects.
      const { service, countOf } = build();
      const key = randomUUID();

      await req(service, body, key);
      for (let i = 0; i < RIDE_REQUEST_MAX_PER_WINDOW + 5; i += 1) {
        await req(service, body, key);
      }

      expect(countOf('pricing.quote')).toBe(1);
      // One booking has been charged, not twenty-six — so a NEW booking is
      // still served.
      await expect(req(service)).resolves.toBeDefined();
    });
  });

  describe('findForRider', () => {
    it('reads, joins, then reads AGAIN — the snapshot is taken after the join (edge)', async () => {
      const { service, calls, armJoinAdvance } = build();
      const created = await req(service);
      calls.length = 0;

      // The ride moves DURING the join. A snapshot taken before it — the
      // shape this route shipped with — would return `requested`, while the
      // `offered` event went to a room this socket had not yet entered: lost
      // to the body AND to the socket, with no later `connect` to try again.
      armJoinAdvance('offered');

      const read = await service.findForRider(RIDER_ID, created.ride.id);

      expect(calls).toEqual([
        'rides.findWithQuote',
        'joinRideRoom',
        'rides.findWithQuote',
      ]);
      expect(read.status).toBe('offered');
    });

    it('joins only AFTER the ownership check clears (failure)', async () => {
      const { service, calls } = build();
      const created = await req(service);
      calls.length = 0;

      await expect(
        service.findForRider(DISPATCHER_ID, created.ride.id),
      ).rejects.toThrow(NotFoundException);

      // The order is the security property: joining first would put a
      // stranger's socket in the room the 404 is about to deny them.
      expect(calls).toEqual(['rides.findWithQuote']);
      expect(calls).not.toContain('joinRideRoom');
    });

    it('strips the split even when the row carries one (edge)', async () => {
      const { service } = build();
      const created = await req(service);

      const read = await service.findForRider(RIDER_ID, created.ride.id);

      expect(read.split).toBeNull();
    });

    it('joins every car of the order, then reads them all into legs (expected — #22)', async () => {
      const { service, calls, joined, madeRides } = build();
      await req(service, three);
      const ids = madeRides.map((r) => r.id).sort();
      calls.length = 0;
      joined.length = 0;

      // The middle car: first in neither the lookup's order nor the answer's.
      const read = await service.findForRider(RIDER_ID, ids[1]!);

      expect(calls).toEqual([
        'rides.findWithQuote',
        'rides.findOrderLegIds',
        ...Array<string>(3).fill('joinRideRoom'),
        ...Array<string>(3).fill('rides.findWithQuote'),
      ]);
      expect([...joined].sort()).toEqual(ids);
      expect(read.id).toBe(ids[1]);
      expect(read.legs.map((leg) => leg.id)).toEqual(ids);
      expect([read, ...read.legs].map((ride) => ride.split)).toEqual([
        null,
        null,
        null,
        null,
      ]);
    });

    it('tries every car and still answers with all three when each join throws (failure — #22)', async () => {
      const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const { service, joined, madeRides } = build({ realtimeThrows: true });
      const created = await req(service, three);
      const ids = madeRides.map((r) => r.id).sort();
      joined.length = 0;

      const read = await service.findForRider(RIDER_ID, created.ride.id);

      expect([...joined].sort()).toEqual(ids);
      expect(read.legs.map((leg) => leg.id)).toEqual(ids);
      warned.mockRestore();
    });
  });
});
