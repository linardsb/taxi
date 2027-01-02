import {
  RIGA_ZONE_IDS,
  approvalDecisions,
  dispatchAuditLog,
  drivers,
  rideEvents,
  rideOffers,
  rides,
  vehicles,
} from '@taxi/db';
import {
  authSessionSchema,
  dispatchBoardEventSchema,
  dispatchRosterSchema,
  driverQueueEventSchema,
  fareSplitSchema,
  formatEur,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  rideOfferEventSchema,
  RT,
  type CancelReasonCode,
  type DispatchBoardEvent,
  type DriverQueueEvent,
  type LatLng,
  type RideOfferEvent,
  type RideOfferRevokedEvent,
  type DispatchUnclaimedEvent,
  type RideCategory,
  orderProgressFor,
  rideOfferSchema,
} from '@taxi/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import {
  approveDriver,
  closeClients,
  connectClient,
  createTestApp,
  phoneFor,
  insertUser,
  licenceDriver,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { AuthTokenService } from '../auth';
import { DriversService } from '../drivers';
import { BoardService } from './board/board.service';
import { DispatchRepository } from './dispatch.repository';
import { MAX_OFFER_ATTEMPTS } from './dispatch.policy';
import { DispatchSweeper } from './dispatch.sweeper';

/** `+371250` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371250', n);

/** Inside the RIX geozone, which ships `queueModeEnabled: true`. */
const RIX_PICKUP = {
  location: { lat: 56.9236, lng: 23.9711 },
  address: 'Lidosta RIX',
};
/** Inside centre only — clear of old_town and autoosta, both of which nest there. */
const CENTRE_PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};

/** Today in Europe/Riga, the business day an expiry is read in (#319). */
const rigaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Riga' }).format(
    new Date(),
  );
/** The Riga day before today: a licence that expired at 00:00 today. */
const rigaYesterday = () =>
  new Date(Date.parse(`${rigaToday()}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
const licence = (expiresOn: string) => ({
  number: `LIC-${randomUUID().slice(0, 8)}`,
  expiresOn,
  documentRef: 'test-fixture',
});
/** A plate unique in the shared test DB: `prefix` plus random digits. */
const randomPlate = (prefix: string) =>
  `${prefix}${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;

const near = (base: LatLng, dLat: number, dLng: number): LatLng => ({
  lat: base.lat + dLat,
  lng: base.lng + dLng,
});

/** Every Jest fake-timer target except `Date` (spike S9). */
const ALL_TIMERS_BUT_DATE = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

describe('dispatch (integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let sweeper: DispatchSweeper;

  /**
   * Runs one sweeper pass as if it were `ageMs` ago, so the offers it writes
   * carry that `sent_at`/`expires_at` — #316's offer guard forbids editing
   * them afterwards. Fakes ONLY `Date` (spike S9): real timers, sockets and pg
   * keep running.
   */
  async function tickAsOf(ageMs: number): Promise<void> {
    jest.useFakeTimers({
      doNotFake: [...ALL_TIMERS_BUT_DATE],
      now: Date.now() - ageMs,
    });
    try {
      await sweeper.tick();
    } finally {
      jest.useRealTimers();
    }
  }
  let cityId: string;
  let port: number;
  let tokens: AuthTokenService;

  /** Every ride this file creates — reset in afterEach so the sweeper's
   *  oldest-first batch stays dominated by the ride under test. */
  const createdRides: string[] = [];
  /** Every driver this file puts in the location store. */
  const usedDrivers: string[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    port = (
      ctx.app.getHttpServer() as { address(): AddressInfo | null }
    ).address()!.port;
    http = request(ctx.app.getHttpServer());
    sweeper = ctx.app.get(DispatchSweeper);
    tokens = ctx.app.get(AuthTokenService);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  // Order matters: clients first, app second, or jest hangs on open handles.
  afterEach(closeClients);

  afterEach(async () => {
    // Presence is per-test: a driver left online at yesterday's coordinates is
    // a candidate for the next test's pickup.
    for (const driverId of usedDrivers.splice(0)) {
      await ctx.locations.markOffline(cityId, driverId);
    }
    // Retire this file's rides so they never crowd the sweeper's batch. Only
    // ever rides THIS file created — other spec files share the database and
    // assert on their own rows.
    if (createdRides.length) {
      await ctx.db
        .update(rides)
        .set({ status: 'cancelled_by_system' })
        .where(inArray(rides.id, createdRides.splice(0)));
    }
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function signIn(phone: string, role: 'rider' | 'driver' = 'driver') {
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  let plateSeq = 0;
  const nextPlate = () => `DS${String(++plateSeq).padStart(4, '0')}`;

  /** A driver with a car, online, and a live position dispatch can find. */
  async function onlineDriver(
    n: number,
    location: LatLng,
    car: { hasChildSeat?: boolean; pushToken?: string } = {},
  ) {
    const session = await signIn(p(n));
    const auth = `Bearer ${session.accessToken}`;
    const id = session.user.id;

    await http
      .post('/drivers/me/vehicles')
      .set('authorization', auth)
      .send({
        plate: nextPlate(),
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
        hasChildSeat: car.hasChildSeat ?? false,
      })
      .expect(201);

    // Only the tests that assert on the offer push register one (#15); every
    // other driver is skipped server-side with `no_token`, as pre-#15.
    if (car.pushToken) {
      await http
        .put('/drivers/me/push-token')
        .set('authorization', auth)
        .send({ token: car.pushToken })
        .expect(204);
    }

    await approveDriver(ctx.db, id);
    await http
      .put('/drivers/me/status')
      .set('authorization', auth)
      .send({ status: 'online' })
      .expect(200);

    await place(id, location);
    return { id, auth };
  }

  /** Positions go straight into the store: the ping path is a socket concern. */
  async function place(driverId: string, location: LatLng): Promise<void> {
    await ctx.locations.markOnline(cityId, driverId, Date.now());
    await ctx.locations.record(cityId, driverId, location, Date.now());
    if (!usedDrivers.includes(driverId)) usedDrivers.push(driverId);
  }

  /**
   * Books for rider `riderN`. With `vehicleCount` above 1 (#22) the booking is
   * an order: `legs` holds every ride of it, and the ride itself is the
   * lowest-id leg. `token` is the rider's access token.
   */
  async function bookRide(
    riderN: number,
    pickup: typeof RIX_PICKUP,
    options?: { childSeat?: boolean; femaleDriver?: boolean },
    vehicleCount?: number,
  ) {
    const session = await signIn(p(riderN), 'rider');
    const res = await http
      .post('/rides')
      .set('authorization', `Bearer ${session.accessToken}`)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        pickup,
        destination: DESTINATION,
        paymentMethod: 'card',
        ...(options ? { options } : {}),
        ...(vehicleCount ? { vehicleCount } : {}),
      })
      .expect(201);
    const { ride, order } = rideCreatedSchema.parse(res.body);
    const legs = order?.legs ?? [ride];
    createdRides.push(...legs.map((leg) => leg.id));
    return { ...ride, legs, token: session.accessToken };
  }

  const offersFor = (rideId: string) =>
    ctx.db
      .select()
      .from(rideOffers)
      .where(eq(rideOffers.rideId, rideId))
      .orderBy(rideOffers.sentAt);

  const rideRow = async (rideId: string) =>
    (await ctx.db.select().from(rides).where(eq(rides.id, rideId)))[0]!;

  /** The drivers-table status, which #19's release has to put back to `online`. */
  const driverStatus = async (driverId: string) =>
    (
      await ctx.db.select().from(drivers).where(eq(drivers.userId, driverId))
    )[0]!.status;

  /** The driver's carrier right now — what #323 stamps on each new offer. */
  const carrierOf = async (driverId: string) =>
    (
      await ctx.db
        .select({ c: drivers.carrierId })
        .from(drivers)
        .where(eq(drivers.userId, driverId))
    )[0]!.c;

  const pendingOffer = async (rideId: string) =>
    (
      await ctx.db
        .select()
        .from(rideOffers)
        .where(
          and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'pending')),
        )
    )[0];

  /**
   * Waits for one event about THIS ride. Filtering by ride id is not optional:
   * spec files share the test database, so another file's ride can legitimately
   * be dispatched by the same tick.
   */
  function waitFor<T extends { rideId: string }>(
    socket: Socket,
    event: string,
    rideId: string,
    timeoutMs = 2_000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        reject(new Error(`timed out waiting for ${event} on ride ${rideId}`));
      }, timeoutMs);
      function onEvent(payload: T) {
        if (payload.rideId !== rideId) return;
        clearTimeout(timer);
        socket.off(event, onEvent);
        resolve(payload);
      }
      socket.on(event, onEvent);
    });
  }

  const driverSocket = async (driverId: string) =>
    connectClient(
      port,
      (await tokens.issue({ id: driverId, role: 'driver' })).accessToken,
    );

  /**
   * (expected) AC #1 — the cascade end to end: the best candidate is offered,
   * a decline re-offers the next, and the accept assigns the ride and writes
   * the audit row.
   */
  it('offers, re-offers after a decline, and assigns on accept (AC #1)', async () => {
    const nearD = await onlineDriver(1, near(CENTRE_PICKUP.location, 0.001, 0));
    const farD = await onlineDriver(
      2,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const ride = await bookRide(10, CENTRE_PICKUP);

    await sweeper.tick();

    // The NEARER driver is offered first — this pickup is in auto-match mode.
    let live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(nearD.id);
    // The tick's offer carries the driver's carrier (#323).
    expect(live!.carrierId).not.toBeNull();
    expect(live!.carrierId).toBe(await carrierOf(nearD.id));
    expect((await rideRow(ride.id)).status).toBe('offered');
    // The card carries the full fare the RIDER pays (S2-5), not the net.
    const quote = live!.quote as { totalCents: number };
    const split = live!.split as { totalCents: number; driverNetCents: number };
    expect(split.totalCents).toBe(quote.totalCents);
    expect(split.driverNetCents).toBeLessThan(quote.totalCents);

    await http
      .post(`/dispatch/offers/${live!.id}/decline`)
      .set('authorization', nearD.auth)
      .send({ reasonCode: 'decline_too_far' })
      .expect(201);

    // Back to `requested`, so the next tick tries somebody else.
    expect((await rideRow(ride.id)).status).toBe('requested');

    await sweeper.tick();

    live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(farD.id);

    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', farD.auth)
      .expect(201);

    const row = await rideRow(ride.id);
    expect(row.status).toBe('accepted');
    expect(row.driverId).toBe(farD.id);

    const all = await offersFor(ride.id);
    expect(all.map((o) => o.status)).toEqual(['declined', 'accepted']);

    const audit = await ctx.db
      .select()
      .from(dispatchAuditLog)
      .where(eq(dispatchAuditLog.rideId, ride.id));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.source).toBe('auto_match');
    expect(audit[0]!.driverId).toBe(farD.id);
    expect(audit[0]!.dispatcherId).toBeNull();
  });

  /**
   * (edge) AC #2 — geozone queue fairness. The queue-ranked driver beats a
   * strictly nearer one; the SAME drivers under an auto-match pickup produce
   * the opposite answer, which is what proves the mode switched the result
   * rather than the fixture.
   */
  it('offers by queue position in a queue zone, and by distance outside one (AC #2)', async () => {
    const nearD = await onlineDriver(3, near(RIX_PICKUP.location, 0.0005, 0));
    const queuedD = await onlineDriver(
      4,
      near(RIX_PICKUP.location, 0.008, 0.008),
    );

    // `queuedD` waited their turn; `nearD` has not joined the rank at all.
    await ctx.queue.joinBack(RIGA_ZONE_IDS.rix, queuedD.id);

    const queueRide = await bookRide(11, RIX_PICKUP);
    await sweeper.tick();

    const queueOffer = await pendingOffer(queueRide.id);
    // The whole point of "izsaukumi rindas kārtībā": the rank decides.
    expect(queueOffer?.driverId).toBe(queuedD.id);
    expect(queueOffer?.queuePosition).toBe(1);
    expect(queueOffer?.source).toBe('geozone_queue');
    // The zone was resolved and stamped for Dina's district stats.
    expect((await rideRow(queueRide.id)).geozoneId).toBe(RIGA_ZONE_IDS.rix);

    // Clear queuedD's live card, or #61's one-card rule — not the mode switch —
    // would hand the second half to nearD.
    await ctx.db
      .update(rideOffers)
      .set({ status: 'revoked' })
      .where(eq(rideOffers.id, queueOffer!.id));

    // ── the paired half: same two drivers, same relative distances, a pickup
    // in a zone with queue mode OFF ──
    await place(nearD.id, near(CENTRE_PICKUP.location, 0.0005, 0));
    await place(queuedD.id, near(CENTRE_PICKUP.location, 0.008, 0.008));

    const autoRide = await bookRide(12, CENTRE_PICKUP);
    await sweeper.tick();

    const autoOffer = await pendingOffer(autoRide.id);
    // If both halves returned the same driver, the mode never switched and both
    // assertions would be lying.
    expect(autoOffer?.driverId).toBe(nearD.id);
    expect(autoOffer?.source).toBe('auto_match');
    expect(autoOffer?.queuePosition).toBeNull();
  });

  /**
   * (failure) AC #3 — an offer times out, the card is revoked, the ride returns
   * to the pool, and with no candidate left Dina gets the unclaimed alert with
   * the right attempt count.
   */
  it('expires an offer, re-offers, and finally alerts dispatch (AC #3)', async () => {
    const only = await onlineDriver(5, near(CENTRE_PICKUP.location, 0.001, 0));
    const driverSock = await driverSocket(only.id);

    const dispatcher = await insertUser(ctx.db, {
      phone: p(90),
      role: 'dispatcher',
    });
    const dispatchSock = await connectClient(
      port,
      (await tokens.issue({ id: dispatcher.id, role: 'dispatcher' }))
        .accessToken,
    );

    const ride = await bookRide(13, CENTRE_PICKUP);
    // Born overdue: 30 s ago with the 20 s default timeout → expires_at is
    // now − 10 s by the DB clock. #316's offer guard forbids editing it after.
    await tickAsOf(30_000);

    const live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(only.id);

    const revoked = waitFor<RideOfferRevokedEvent>(
      driverSock,
      RT.rideOfferRevoked,
      ride.id,
    );
    const unclaimed = waitFor<DispatchUnclaimedEvent>(
      dispatchSock,
      RT.dispatchUnclaimed,
      ride.id,
    );

    // Time is driven by the DATABASE's clock, not by sleeping: an offer born
    // with a past deadline is overdue to Postgres's own now().
    await sweeper.tick();

    expect((await revoked).reason).toBe('expired');
    const afterExpiry = await offersFor(ride.id);
    expect(afterExpiry[0]!.status).toBe('expired');

    // The only candidate has already been tried, so the ride has nowhere left
    // to go — which is exactly Dina's S9-4 trigger.
    const alert = await unclaimed;
    expect(alert.offerAttempts).toBe(1);
    expect(alert.pickup.address).toBe(CENTRE_PICKUP.address);
    expect((await rideRow(ride.id)).status).toBe('requested');

    // …and it fires ONCE, however many ticks pass.
    let extra = 0;
    const countExtra = (e: DispatchUnclaimedEvent) => {
      if (e.rideId === ride.id) extra += 1;
    };
    dispatchSock.on(RT.dispatchUnclaimed, countExtra);
    // Removed in a `finally`: a listener left attached outlives the test and
    // fires into a closed socket during teardown — and a trailing call is
    // skipped by the assertion failure that most needs a quiet teardown.
    try {
      await sweeper.tick();
      await sweeper.tick();
      expect(extra).toBe(0);
    } finally {
      dispatchSock.off(RT.dispatchUnclaimed, countExtra);
    }
  });

  /**
   * AC #4 — Dina overrides mid-cascade. The pending offer is revoked, the
   * overridden driver's card clears, and the audit row names her.
   */
  it('force-assigns mid-cascade and clears the overridden card (AC #4)', async () => {
    const offered = await onlineDriver(
      6,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const forced = await onlineDriver(
      7,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const offeredSock = await driverSocket(offered.id);

    const dispatcher = await insertUser(ctx.db, {
      phone: p(91),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(14, CENTRE_PICKUP);
    await sweeper.tick();

    const live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(offered.id);

    const cleared = waitFor<RideOfferRevokedEvent>(
      offeredSock,
      RT.rideOfferRevoked,
      ride.id,
    );

    await http
      .post(`/dispatch/rides/${ride.id}/assign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: forced.id, reason: 'caller asked for this car' })
      .expect(201);

    const row = await rideRow(ride.id);
    expect(row.status).toBe('accepted');
    expect(row.driverId).toBe(forced.id);

    // The returned-pairs path from the repository is exercised ONLY here and on
    // a concurrent accept — without this assertion a silently-empty RETURNING
    // would ship green and the overridden driver's card would never clear.
    expect((await cleared).reason).toBe('taken');
    const offerRows = await offersFor(ride.id);
    const revokedRow = offerRows.find((o) => o.driverId === offered.id);
    expect(revokedRow!.status).toBe('revoked');

    // Each row carries its own driver's carrier (#323): the forced offer, made
    // by force-assign, is not stamped with the overridden driver's.
    const acceptedRow = offerRows.find((o) => o.driverId === forced.id);
    expect(acceptedRow!.status).toBe('accepted');
    expect(acceptedRow!.carrierId).not.toBeNull();
    expect(acceptedRow!.carrierId).toBe(await carrierOf(forced.id));
    expect(revokedRow!.carrierId).not.toBeNull();
    expect(revokedRow!.carrierId).toBe(await carrierOf(offered.id));
    expect(acceptedRow!.carrierId).not.toBe(revokedRow!.carrierId);

    const audit = await ctx.db
      .select()
      .from(dispatchAuditLog)
      .where(eq(dispatchAuditLog.rideId, ride.id));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.source).toBe('dispatcher');
    expect(audit[0]!.dispatcherId).toBe(dispatcher.id);
    expect(audit[0]!.reason).toBe('caller asked for this car');
  });

  /**
   * (edge) #323 — a driver with no carrier gets an offer row with no carrier,
   * not a failed insert. The offer is a real tick's, re-pointed at a bare
   * driver row (no `licenceDriver`, so `carrier_id` stays NULL).
   */
  it('stamps no carrier on an offer to a driver with none (#323, edge)', async () => {
    const d = await onlineDriver(340, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(341, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(d.id);

    const bare = await insertUser(ctx.db, { phone: p(342), role: 'driver' });
    await ctx.db.insert(drivers).values({ userId: bare.id });
    expect(await carrierOf(bare.id)).toBeNull();

    const id = randomUUID();
    await ctx.app.get(DispatchRepository).insertOffer(
      rideOfferSchema.parse({
        ...live!,
        id,
        driverId: bare.id,
        status: 'expired',
        queuePosition: live!.queuePosition ?? undefined,
      }),
    );

    const [row] = await ctx.db
      .select()
      .from(rideOffers)
      .where(eq(rideOffers.id, id));
    expect(row!.driverId).toBe(bare.id);
    expect(row!.carrierId).toBeNull();
  });

  /**
   * The other half of force-assign: a ride still sitting in the pool, with no
   * offer out. `requested → accepted` is not a legal transition, so this path
   * walks `requested → offered → accepted` — and the driver need not be
   * eligible, or even online, because overriding the algorithm IS the feature.
   */
  it('force-assigns a pooled ride to an OFFLINE driver and still audits it (edge)', async () => {
    const offline = await onlineDriver(
      27,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    await http
      .put('/drivers/me/status')
      .set('authorization', offline.auth)
      .send({ status: 'offline' })
      .expect(200);
    await ctx.locations.markOffline(cityId, offline.id);

    const dispatcher = await insertUser(ctx.db, {
      phone: p(93),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    // No tick(): the ride is still at `requested` with nobody holding an offer.
    const ride = await bookRide(28, CENTRE_PICKUP);

    await http
      .post(`/dispatch/rides/${ride.id}/assign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: offline.id })
      .expect(201);

    const row = await rideRow(ride.id);
    expect(row.status).toBe('accepted');
    expect(row.driverId).toBe(offline.id);

    // The offer row records what the dispatcher put in front of the driver.
    const all = await offersFor(ride.id);
    expect(all).toHaveLength(1);
    expect(all[0]!.source).toBe('dispatcher');
    expect(all[0]!.status).toBe('accepted');

    const audit = await ctx.db
      .select()
      .from(dispatchAuditLog)
      .where(eq(dispatchAuditLog.rideId, ride.id));
    expect(audit[0]!.dispatcherId).toBe(dispatcher.id);
  });

  it('409s a force-assign onto a ride a driver just accepted (failure)', async () => {
    const winner = await onlineDriver(
      29,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const other = await onlineDriver(
      30,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const dispatcher = await insertUser(ctx.db, {
      phone: p(94),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(31, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', winner.auth)
      .expect(201);

    // `accepted → accepted` is not a transition, so the conditional transition
    // refuses. Swapping the car on an accepted ride is `/reassign` (#19),
    // which releases the driver first — see the reassign block below.
    await http
      .post(`/dispatch/rides/${ride.id}/assign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: other.id })
      .expect(409);

    expect((await rideRow(ride.id)).driverId).toBe(winner.id);
  });

  /**
   * Reassignment (#19), end to end against the real database.
   *
   * The unit spec pins the ORDER of the two transactions against a fake `db`;
   * this pins what the real conditional UPDATEs do, which is the part most
   * likely to be wrong. `unassignDriver` is guarded on the outgoing driver id
   * and `assignDriver` on `driver_id IS NULL`, so the pair has to interlock
   * across two committed transactions — and the vehicle stamp has to be
   * re-taken for the incoming driver rather than left NULL, because the plate
   * is what the rider matches at the kerb.
   */
  it('reassigns an accepted ride: releases the first driver, stamps the second (#19)', async () => {
    const first = await onlineDriver(
      41,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const second = await onlineDriver(
      42,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const dispatcher = await insertUser(ctx.db, {
      phone: p(110),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(43, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', first.auth)
      .expect(201);

    const before = await rideRow(ride.id);
    expect(before.driverId).toBe(first.id);
    expect(before.vehicleId).not.toBeNull();
    expect(await driverStatus(first.id)).toBe('on_ride');

    await http
      .post(`/dispatch/rides/${ride.id}/reassign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: second.id, reason: 'first driver not moving' })
      .expect(201);

    const after = await rideRow(ride.id);
    expect(after.status).toBe('accepted');
    expect(after.driverId).toBe(second.id);
    // Cleared by the release, re-taken by the force-assign — NOT left null.
    expect(after.vehicleId).not.toBeNull();
    expect(after.vehicleId).not.toBe(before.vehicleId);

    // The outgoing driver is free to be offered work again immediately.
    expect(await driverStatus(first.id)).toBe('online');
    expect(await driverStatus(second.id)).toBe('on_ride');

    // Two dispatcher rows against one ride, told apart by the payload — the
    // reason `AuditEntry.payload` exists at all.
    const audit = await ctx.db
      .select()
      .from(dispatchAuditLog)
      .where(eq(dispatchAuditLog.rideId, ride.id));
    const released = audit.find(
      (a) => (a.payload as { event?: string } | null)?.event === 'released',
    );
    expect(released?.driverId).toBe(first.id);
    expect(released?.dispatcherId).toBe(dispatcher.id);
    expect(
      audit.some((a) => a.driverId === second.id && a.source === 'dispatcher'),
    ).toBe(true);
  });

  /**
   * (expected) THE MONEY ASSERTION FOR THE RELEASE (#120 review C1).
   *
   * The two drivers are on DIFFERENT commission rates deliberately: the split
   * is driver-specific, so with both on the platform base the two offer rows
   * agree and the defect this pins is invisible. `findAcceptedOfferSplit` reads
   * the accepted row with `LIMIT 1` and no `ORDER BY`, so a release that left
   * the outgoing driver's row `accepted` would settle the ride on whichever the
   * heap yielded — and the rider-facing total is identical either way, so the
   * `totalCents` guard at completion never fires.
   */
  it('settles a reassigned ride on the INCOMING driver’s commission (#19)', async () => {
    const first = await onlineDriver(
      60,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const second = await onlineDriver(
      61,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    // 10 vs 40, and neither is the platform base — so the assertion fails on a
    // stale row whichever of the two the query happens to return.
    await ctx.db
      .update(drivers)
      .set({ commissionPctOverride: 10 })
      .where(eq(drivers.userId, first.id));
    await ctx.db
      .update(drivers)
      .set({ commissionPctOverride: 40 })
      .where(eq(drivers.userId, second.id));

    const dispatcher = await insertUser(ctx.db, {
      phone: p(114),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(62, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', first.auth)
      .expect(201);

    const outgoing = (await offersFor(ride.id)).find(
      (o) => o.status === 'accepted',
    )!;
    expect(fareSplitSchema.parse(outgoing.split).commissionPct).toBe(10);

    await http
      .post(`/dispatch/rides/${ride.id}/reassign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: second.id })
      .expect(201);

    // ONE accepted row, and it is the incoming driver's. The outgoing row is
    // retired rather than deleted — the audit trail keeps what was shown.
    const afterOffers = await offersFor(ride.id);
    const accepted = afterOffers.filter((o) => o.status === 'accepted');
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.driverId).toBe(second.id);
    expect(afterOffers.find((o) => o.id === outgoing.id)!.status).toBe(
      'revoked',
    );

    const incoming = fareSplitSchema.parse(accepted[0]!.split);
    expect(incoming.commissionPct).toBe(40);

    for (const step of ['arriving', 'arrived', 'start', 'complete'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', second.auth)
        .expect(201);
    }

    const settled = await rideRow(ride.id);
    expect(settled.status).toBe('completed');
    // The driver who did the work, at the rate they were shown.
    expect(settled.commissionPct).toBe(40);
    expect(settled.commissionCents).toBe(incoming.commissionCents);
    expect(settled.driverNetCents).toBe(incoming.driverNetCents);
    // And explicitly NOT the released driver's number.
    expect(settled.commissionCents).not.toBe(
      fareSplitSchema.parse(outgoing.split).commissionCents,
    );
    expect(settled.commissionCents! + settled.driverNetCents!).toBe(
      settled.totalCents,
    );
  });

  /**
   * (expected) The release resets the cascade's budget (#120 review H3).
   *
   * The docblock on `ReassignService` justifies its two-transaction split with
   * "the ride sits in `requested` and the cascade picks it up". Counted over
   * every offer row ever made on the ride, a ride that cascaded through a few
   * candidates before it was accepted is at or over `MAX_OFFER_ATTEMPTS` the
   * moment it is released, and `offerNext` returns without offering — the
   * fallback the split is built on does not run.
   *
   * Asserted against the real release rather than a hand-written audit row:
   * `findLastReleasedAt` has to find what `reassign` actually wrote.
   */
  it('resets the cascade attempt budget when a ride is released (#19)', async () => {
    const first = await onlineDriver(
      63,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const second = await onlineDriver(
      64,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const dispatcher = await insertUser(ctx.db, {
      phone: p(115),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(65, CENTRE_PICKUP);
    // 10 s back, BELOW the 20 s timeout so the accept still lands: the cascade
    // row is born 10 s before the release instead of being backdated after —
    // #316's offer guard freezes `sent_at`.
    await tickAsOf(10_000);
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', first.auth)
      .expect(201);

    // Pad the cascade to the cap with older rows — what a ride that was offered
    // around before somebody took it looks like. Inserts are allowed (#316).
    const existing = await offersFor(ride.id);
    for (let i = existing.length; i < MAX_OFFER_ATTEMPTS; i++) {
      await ctx.db.insert(rideOffers).values({
        ...existing[0]!,
        id: randomUUID(),
        status: 'expired',
        sentAt: new Date(Date.now() - 600_000),
      });
    }
    const repo = ctx.app.get(DispatchRepository);
    expect(await repo.countAttempts(ride.id, null)).toBeGreaterThanOrEqual(
      MAX_OFFER_ATTEMPTS,
    );

    await http
      .post(`/dispatch/rides/${ride.id}/reassign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: second.id })
      .expect(201);

    const releasedAt = await repo.findLastReleasedAt(ride.id);
    expect(releasedAt).not.toBeNull();

    // The REPOSITORY half, against the real release and the real rows: only
    // the override's own offer postdates the release, so the scoped count is
    // far below the cap while the unscoped one is at it.
    //
    // This asserts the number, NOT that the cascade then offers the ride —
    // nothing in this test runs `offerNext`. That `offerNext` passes
    // `findLastReleasedAt`'s result through is pinned separately, in
    // `dispatch.service.spec.ts`; an earlier version of this comment claimed
    // the outcome here and no run in this file produced it.
    const scoped = await repo.countAttempts(ride.id, releasedAt);
    expect(scoped).toBeLessThan(MAX_OFFER_ATTEMPTS);
    expect(scoped).toBeLessThan(await repo.countAttempts(ride.id, null));
  });

  /**
   * (failure) The pre-flight, end to end (#120 review M2).
   *
   * `forceAssign` raises `driver_not_found` in the SECOND transaction, after the
   * release has already committed — so without the pre-flight a stale roster row
   * left the ride with no car while Dina read an error that says nothing
   * happened. The assertion that matters is not the 404: it is that the ride
   * still has its original driver afterwards.
   */
  it('404s a reassign onto an unknown driver WITHOUT releasing the ride (#19, failure)', async () => {
    const first = await onlineDriver(
      66,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const dispatcher = await insertUser(ctx.db, {
      phone: p(116),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(67, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', first.auth)
      .expect(201);

    // A well-formed uuid that is not a driver — the shape a deactivated roster
    // row leaves behind on a console that has not refreshed.
    await http
      .post(`/dispatch/rides/${ride.id}/reassign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: randomUUID() })
      .expect(404);

    const row = await rideRow(ride.id);
    expect(row.status).toBe('accepted');
    expect(row.driverId).toBe(first.id);
    expect(row.vehicleId).not.toBeNull();
    expect(await driverStatus(first.id)).toBe('on_ride');
    // And the release never happened, so no release audit row was written.
    expect(
      await ctx.app.get(DispatchRepository).findLastReleasedAt(ride.id),
    ).toBeNull();
  });

  it('refuses to reassign once the driver has reached the pickup (#19, failure)', async () => {
    const first = await onlineDriver(
      44,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    const second = await onlineDriver(
      45,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const dispatcher = await insertUser(ctx.db, {
      phone: p(111),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const ride = await bookRide(46, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', first.auth)
      .expect(201);
    await http
      .post(`/rides/${ride.id}/arriving`)
      .set('authorization', first.auth)
      .expect(201);
    await http
      .post(`/rides/${ride.id}/arrived`)
      .set('authorization', first.auth)
      .expect(201);

    // A driver standing at the pickup is not reassignable — that is a
    // cancellation, and `arrived → requested` is absent from the table.
    await http
      .post(`/dispatch/rides/${ride.id}/reassign`)
      .set('authorization', dispatcherAuth)
      .send({ driverId: second.id })
      .expect(409);

    const row = await rideRow(ride.id);
    expect(row.status).toBe('arrived');
    expect(row.driverId).toBe(first.id);
  });

  it('lists offline drivers in the override roster (#19)', async () => {
    const gone = await onlineDriver(47, near(CENTRE_PICKUP.location, 0.001, 0));
    await http
      .put('/drivers/me/status')
      .set('authorization', gone.auth)
      .send({ status: 'offline' })
      .expect(200);
    await ctx.locations.markOffline(cityId, gone.id);

    const dispatcher = await insertUser(ctx.db, {
      phone: p(112),
      role: 'dispatcher',
    });
    const dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const res = await http
      .get('/dispatch/drivers')
      .set('authorization', dispatcherAuth)
      .expect(200);

    // The board frame carries the ONLINE set; this read must not, or Dina
    // could never override onto the driver whose app just died (S9-2).
    const roster = dispatchRosterSchema.parse(res.body);
    const row = roster.drivers.find((d) => d.driverId === gone.id);
    expect(row?.status).toBe('offline');
    expect(row?.zoneName).toBeNull();
    expect(row?.vehiclePlate).not.toBeNull();
  });

  it('blocks a driver from reading the override roster (#19, failure)', async () => {
    const d = await onlineDriver(48, near(CENTRE_PICKUP.location, 0.001, 0));
    await http
      .get('/dispatch/drivers')
      .set('authorization', d.auth)
      .expect(403);
  });

  it('sends the offer over the socket with ISO timestamps (expected)', async () => {
    const d = await onlineDriver(8, near(CENTRE_PICKUP.location, 0.001, 0));
    const sock = await driverSocket(d.id);
    const ride = await bookRide(15, CENTRE_PICKUP);

    const offered = waitFor<RideOfferEvent>(sock, RT.rideOffer, ride.id);
    await sweeper.tick();

    const event = await offered;
    expect(event.driverId).toBe(d.id);
    // The wire carries ISO strings where the domain holds Dates — a `Date` here
    // would have thrown inside RT_EVENT_SCHEMAS.parse before it ever left.
    expect(typeof event.expiresAt).toBe('string');
    expect(new Date(event.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(event.quote.totalCents).toBe(event.split.totalCents);
    // The operative method rides on the wire (#15) — `bookRide` books card.
    expect(event.paymentMethod).toBe('card');
    // The ride's stored trip arrives on the card (#260).
    expect(event.trip).toEqual(await storedTrip(ride.id));
    expect(event.trip!.distanceMeters).toBeGreaterThan(0);
  });

  /** The `rides` row's trip pair, as `findWithQuote` would project it (#260). */
  async function storedTrip(rideId: string) {
    const [row] = await ctx.db
      .select({
        distanceMeters: rides.tripDistanceMeters,
        durationSeconds: rides.tripDurationSeconds,
      })
      .from(rides)
      .where(eq(rides.id, rideId));
    return row;
  }

  it('still dispatches a ride priced before trips were stored, with `trip: null` (#260, edge)', async () => {
    const d = await onlineDriver(120, near(CENTRE_PICKUP.location, 0.001, 0));
    const sock = await driverSocket(d.id);
    const ride = await bookRide(121, CENTRE_PICKUP);
    await ctx.db
      .update(rides)
      .set({ tripDistanceMeters: null, tripDurationSeconds: null })
      .where(eq(rides.id, ride.id));

    const offered = waitFor<RideOfferEvent>(sock, RT.rideOffer, ride.id);
    await sweeper.tick();

    const event = await offered;
    expect(event.driverId).toBe(d.id);
    expect(event.trip).toBeNull();
  });

  /** The push tail is fire-and-forget after `tick()`; poll rather than race it. */
  async function waitUntil(
    predicate: () => boolean,
    what: string,
    timeoutMs = 2_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it('pushes every offer with `kind: offer` and the wire offer as data (#15, expected)', async () => {
    const token = 'ExponentPushToken[dispatchintegration01]';
    const d = await onlineDriver(49, near(CENTRE_PICKUP.location, 0.001, 0), {
      pushToken: token,
    });
    const ride = await bookRide(50, CENTRE_PICKUP);
    const before = ctx.push.sent.length;

    await sweeper.tick();

    await waitUntil(() => ctx.push.sent.length > before, 'the offer push');
    const pushed = ctx.push.sent[before]!;
    expect(pushed.token).toBe(token);
    expect(pushed.message.data).toMatchObject({
      kind: 'offer',
      rideId: ride.id,
    });

    // The payload is the same wire event the socket got, so a killed app can
    // draw the card from the notification alone.
    const carried = rideOfferEventSchema.parse(
      JSON.parse(pushed.message.data!.offer!),
    );
    const row = await pendingOffer(ride.id);
    expect(carried.id).toBe(row!.id);
    expect(carried.driverId).toBe(d.id);
    expect(carried.paymentMethod).toBe('card');
    // The push carries the trip too, so a killed app draws the same card (#260).
    expect(carried.trip).toEqual(await storedTrip(ride.id));
    expect(carried.trip!.distanceMeters).toBeGreaterThan(0);
    // The body names the driver's NET, formatted by the shared `formatEur`.
    expect(pushed.message.body).toContain(
      formatEur(carried.split.driverNetCents),
    );
  });

  it('tells a newly ranked driver their queue position over the socket (#15, expected)', async () => {
    const d = await onlineDriver(51, near(RIX_PICKUP.location, 0.0005, 0));
    const sock = await driverSocket(d.id);
    const ranked = new Promise<DriverQueueEvent>((resolve) =>
      sock.once(RT.driverQueue, resolve),
    );
    const ride = await bookRide(52, RIX_PICKUP);
    // The in-memory queue outlives each test in this file, so earlier tests'
    // RIX drivers are still ranked ahead: a newcomer joins the BACK.
    const ahead = (await ctx.queue.snapshot(RIGA_ZONE_IDS.rix)).length;

    // Lazy enrolment happens inside this tick — it is the first `driver:queue`
    // this driver ever receives (no zone-entry enrolment exists).
    await sweeper.tick();

    const event = driverQueueEventSchema.parse(await ranked);
    expect(event).toMatchObject({
      driverId: d.id,
      geozoneId: RIGA_ZONE_IDS.rix,
      geozoneSlug: 'rix',
      position: ahead + 1,
      size: ahead + 1,
    });
    // CONTROL: the ride really went through the queue path.
    expect((await pendingOffer(ride.id))?.source).toBe('geozone_queue');
  });

  it('never offers a ride to an offline driver (edge)', async () => {
    const online = await onlineDriver(
      16,
      near(CENTRE_PICKUP.location, 0.02, 0.02),
    );
    const goneOffline = await onlineDriver(
      17,
      near(CENTRE_PICKUP.location, 0.0005, 0),
    );

    // Nearer, but no longer present. Redis presence and `drivers.status` are
    // two stores and both must agree.
    await http
      .put('/drivers/me/status')
      .set('authorization', goneOffline.auth)
      .send({ status: 'offline' })
      .expect(200);

    const ride = await bookRide(18, CENTRE_PICKUP);
    await sweeper.tick();

    expect((await pendingOffer(ride.id))?.driverId).toBe(online.id);
  });

  /**
   * #61 chain B — one LIVE card per driver, platform-wide. Two rides, one
   * driver: the second ride waits rather than dealing the same driver a second
   * card, and the skip is a wait, not a ban — the card's resolution frees them.
   */
  it('never deals a second card to a driver already holding one (#61 chain B — edge)', async () => {
    const only = await onlineDriver(36, near(CENTRE_PICKUP.location, 0.001, 0));
    // A booked strictly before B: `findAwaitingDispatch` is oldest-first, so
    // the assertions below rely on A being dealt first.
    const rideA = await bookRide(37, CENTRE_PICKUP);
    const rideB = await bookRide(38, CENTRE_PICKUP);

    await sweeper.tick();

    // One card out, on the older ride; the newer ride got nothing and stays in
    // the pool rather than double-booking the only driver.
    expect((await pendingOffer(rideA.id))?.driverId).toBe(only.id);
    expect(await pendingOffer(rideB.id)).toBeUndefined();
    expect((await rideRow(rideB.id)).status).toBe('requested');

    // Resolve the card: the driver is offerable again the very next tick.
    const card = await pendingOffer(rideA.id);
    await http
      .post(`/dispatch/offers/${card!.id}/decline`)
      .set('authorization', only.auth)
      .send({ reasonCode: 'decline_too_far' })
      .expect(201);

    await sweeper.tick();

    // Ride B now gets the driver (ride A's tried set is spent — it goes to
    // Dina's unclaimed alert, which is deduped and fine).
    expect((await pendingOffer(rideB.id))?.driverId).toBe(only.id);
  });

  /**
   * #61 chain A, end to end — the issue's five-step chain replayed exactly:
   * offer → socket drop writes `offline` → accept still succeeds (that is the
   * hole) → going online mid-ride answers 409, because the rides table decides
   * where `drivers.status` lies.
   */
  it('refuses to go online for a driver who accepted while offline (#61 chain A — failure)', async () => {
    const d = await onlineDriver(39, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(40, CENTRE_PICKUP);

    await sweeper.tick();
    const live = await pendingOffer(ride.id);
    expect(live?.driverId).toBe(d.id);

    // What the location gateway's handleDisconnect calls: status → `offline`.
    await ctx.app
      .get(DriversService)
      .markOfflineByServer(d.id, 'socket_disconnected');

    // The accept SUCCEEDS — nothing on this path checks presence, and the
    // `online`-only claim inside it matches nothing. That is the hole.
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', d.auth)
      .expect(201);
    expect((await rideRow(ride.id)).driverId).toBe(d.id);

    // Mid-ride, a lost socket must not resurrect them as a candidate.
    const res = await http
      .put('/drivers/me/status')
      .set('authorization', d.auth)
      .send({ status: 'online' })
      .expect(409);
    expect((res.body as { message: string }).message).toBe('driver_on_ride');

    const [row] = await ctx.db
      .select()
      .from(drivers)
      .where(eq(drivers.userId, d.id));
    expect(row!.status).toBe('offline');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
  });

  it('goes straight to unclaimed when an option excludes everyone (edge)', async () => {
    // Every online driver has no child seat, so nobody is eligible.
    await onlineDriver(19, near(CENTRE_PICKUP.location, 0.001, 0), {
      hasChildSeat: false,
    });
    const dispatcher = await insertUser(ctx.db, {
      phone: p(92),
      role: 'dispatcher',
    });
    const dispatchSock = await connectClient(
      port,
      (await tokens.issue({ id: dispatcher.id, role: 'dispatcher' }))
        .accessToken,
    );

    const ride = await bookRide(20, CENTRE_PICKUP, { childSeat: true });
    const unclaimed = waitFor<DispatchUnclaimedEvent>(
      dispatchSock,
      RT.dispatchUnclaimed,
      ride.id,
    );

    await sweeper.tick();

    expect((await unclaimed).offerAttempts).toBe(0);
    // No offer row was ever written — nobody was eligible to receive one.
    expect(await offersFor(ride.id)).toHaveLength(0);
    expect((await rideRow(ride.id)).status).toBe('requested');
  });

  it('409s an accept on an already-expired offer (failure)', async () => {
    const d = await onlineDriver(21, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(22, CENTRE_PICKUP);
    await tickAsOf(30_000); // born overdue — see the AC #3 expiry case

    const live = await pendingOffer(ride.id);

    // The `expires_at > now()` predicate decides, and it is conditional — so
    // this is a 409, never a 500.
    await http
      .post(`/dispatch/offers/${live!.id}/accept`)
      .set('authorization', d.auth)
      .expect(409);

    expect((await rideRow(ride.id)).status).toBe('offered');
  });

  it('lets exactly one of two concurrent accepts win (failure)', async () => {
    const a = await onlineDriver(23, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(24, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);

    const accept = () =>
      http
        .post(`/dispatch/offers/${live!.id}/accept`)
        .set('authorization', a.auth);

    const [first, second] = await Promise.all([accept(), accept()]);
    const codes = [first.status, second.status].sort();

    // One 201 and one 409 — the conditional UPDATE decides, and the loser gets
    // a conflict rather than a 500.
    expect(codes).toEqual([201, 409]);
    expect((await rideRow(ride.id)).driverId).toBe(a.id);
  });

  /**
   * The rolled-back half of a concurrent accept, asserted over a REAL socket
   * rather than a fake: the loser must receive neither `ride:assigned` nor a
   * `ride:status` of `accepted`. Every emit is post-commit, so a transaction
   * that rolled back leaves nothing on any phone — and this is the only place a
   * genuine rollback happens.
   */
  it('emits nothing to the loser of a concurrent accept (edge)', async () => {
    const a = await onlineDriver(32, near(CENTRE_PICKUP.location, 0.001, 0));
    const sock = await driverSocket(a.id);

    const assigned: unknown[] = [];
    const acceptedStatuses: unknown[] = [];
    const ride = await bookRide(33, CENTRE_PICKUP);
    await sweeper.tick();
    const live = await pendingOffer(ride.id);

    sock.on(RT.rideAssigned, (e: { rideId: string }) => {
      if (e.rideId === ride.id) assigned.push(e);
    });
    sock.on(RT.rideStatus, (e: { rideId: string; status: string }) => {
      if (e.rideId === ride.id && e.status === 'accepted') {
        acceptedStatuses.push(e);
      }
    });
    // Awaited rather than slept on, so the FIRST event's arrival is
    // deterministic; the window afterwards only has to catch a second one.
    const firstAssigned = waitFor(sock, RT.rideAssigned, ride.id);

    const accept = () =>
      http
        .post(`/dispatch/offers/${live!.id}/accept`)
        .set('authorization', a.auth);
    const [first, second] = await Promise.all([accept(), accept()]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);

    await firstAssigned;
    // Any emit from the ROLLED-BACK accept would land in this window.
    await new Promise((resolve) => setTimeout(resolve, 250));

    // Exactly ONE of each — the winner's. The loser's rollback emitted nothing,
    // which is the whole reason emits live outside the transaction.
    expect(assigned).toHaveLength(1);
    expect(acceptedStatuses).toHaveLength(1);
  });

  /**
   * The cascade is bounded. Without this the engine would cycle candidates
   * forever while the rider watches nothing happen.
   */
  it('stops offering once MAX_OFFER_ATTEMPTS is reached and alerts instead (edge)', async () => {
    const d = await onlineDriver(34, near(CENTRE_PICKUP.location, 0.001, 0));
    const dispatcher = await insertUser(ctx.db, {
      phone: p(95),
      role: 'dispatcher',
    });
    const dispatchSock = await connectClient(
      port,
      (await tokens.issue({ id: dispatcher.id, role: 'dispatcher' }))
        .accessToken,
    );

    const ride = await bookRide(35, CENTRE_PICKUP);

    // Five spent attempts, all already resolved — so a candidate IS still
    // available and only the cap stops the cascade.
    const spent = Array.from({ length: MAX_OFFER_ATTEMPTS }, () => ({
      rideId: ride.id,
      driverId: d.id,
      status: 'expired' as const,
      source: 'auto_match' as const,
      sentAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() - 30_000),
      etaSeconds: 60,
      pickup: CENTRE_PICKUP,
      destination: DESTINATION,
      quote: {},
      split: {},
    }));
    await ctx.db.insert(rideOffers).values(spent);

    const unclaimed = waitFor<DispatchUnclaimedEvent>(
      dispatchSock,
      RT.dispatchUnclaimed,
      ride.id,
    );

    await sweeper.tick();

    expect((await unclaimed).offerAttempts).toBe(MAX_OFFER_ATTEMPTS);
    // No sixth offer was written.
    expect(await offersFor(ride.id)).toHaveLength(MAX_OFFER_ATTEMPTS);
    expect((await rideRow(ride.id)).status).toBe('requested');
  });

  it('refuses a force-assign from a driver token (failure)', async () => {
    const d = await onlineDriver(25, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(26, CENTRE_PICKUP);

    // The audit trail is only worth something if it cannot be written by the
    // person it would name.
    await http
      .post(`/dispatch/rides/${ride.id}/assign`)
      .set('authorization', d.auth)
      .send({ driverId: d.id })
      .expect(403);
  });

  it('serves the board snapshot to a dispatcher, wire-schema clean (expected)', async () => {
    const d = await onlineDriver(96, near(CENTRE_PICKUP.location, 0.001, 0));
    const ride = await bookRide(97, CENTRE_PICKUP);
    const dispatcher = await insertUser(ctx.db, {
      phone: p(98),
      role: 'dispatcher',
    });
    const auth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const res = await http
      .get('/dispatch/board')
      .set('authorization', auth)
      .expect(200);

    // Parsed through the SAME schema the socket cadence parses with — the
    // one-shape-two-transports guarantee, through the real guard chain.
    const board = dispatchBoardEventSchema.parse(res.body);
    const boardRide = board.rides.find((r) => r.rideId === ride.id);
    expect(boardRide?.status).toBe('requested');
    expect(boardRide?.unclaimedSeconds).toBeGreaterThanOrEqual(0);
    const boardDriver = board.drivers.find((dr) => dr.driverId === d.id);
    expect(boardDriver?.phone).toBe(p(96));
    expect(boardDriver?.location?.lat).toBeCloseTo(
      CENTRE_PICKUP.location.lat + 0.001,
      3,
    );
  });

  it('names the pickup zone for a positioned driver (edge)', async () => {
    // CENTRE_PICKUP sits inside the seeded centre polygon only, so the zone
    // name on the frame is deterministic.
    const d = await onlineDriver(99, CENTRE_PICKUP.location);
    const dispatcher = await insertUser(ctx.db, {
      phone: p(100),
      role: 'dispatcher',
    });
    const auth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;

    const res = await http
      .get('/dispatch/board')
      .set('authorization', auth)
      .expect(200);

    const board = dispatchBoardEventSchema.parse(res.body);
    const boardDriver = board.drivers.find((dr) => dr.driverId === d.id);
    expect(boardDriver?.zoneName).toBeTruthy();
    expect(boardDriver?.zoneName).not.toBe('centre'); // the NAME, not the slug
  });

  it('refuses the board snapshot to a driver token (failure)', async () => {
    const d = await onlineDriver(101, near(CENTRE_PICKUP.location, 0.002, 0));

    await http.get('/dispatch/board').set('authorization', d.auth).expect(403);
  });

  describe('licence gate (#319)', () => {
    let adminAuth: string;
    let dispatcherAuth: string;
    const bearer = async (n: number, role: 'admin' | 'dispatcher') => {
      const u = await insertUser(ctx.db, { phone: p(n), role });
      return `Bearer ${(await tokens.issue({ id: u.id, role })).accessToken}`;
    };

    beforeAll(async () => {
      adminAuth = await bearer(300, 'admin');
      dispatcherAuth = await bearer(301, 'dispatcher');
    });

    const messageOf = (res: request.Response) =>
      (res.body as { message: string }).message;

    const setCard = (carId: string, expiresOn: string) =>
      http
        .patch(`/admin/vehicles/${carId}`)
        .set('authorization', adminAuth)
        .send({ licenceCard: licence(expiresOn) })
        .expect(200);

    /**
     * `POST /carrier/vehicles` (#323) writes a carrier's card on a new car
     * only; these drivers already have their car, so SQL marks it.
     */
    const markCarrierEntered = async (carId: string) => {
      const marked = await ctx.db
        .update(vehicles)
        .set({ licenceCardVerifiedBy: 'carrier_attestation' })
        .where(eq(vehicles.id, carId))
        .returning({ id: vehicles.id });
      expect(marked).toHaveLength(1);
    };

    interface CarSpec {
      category?: RideCategory;
      hasChildSeat?: boolean;
      plate?: string;
    }

    /**
     * A driver whose cars are added, licensed and (by `approveDriver`)
     * approved; categories set through the admin route. Not online.
     */
    async function licensedDriver(n: number, cars: CarSpec[] = [{}]) {
      const session = await signIn(p(n));
      const auth = `Bearer ${session.accessToken}`;
      const id = session.user.id;
      const ids: string[] = [];
      for (const car of cars) {
        const res = await http
          .post('/drivers/me/vehicles')
          .set('authorization', auth)
          .send({
            plate: car.plate ?? nextPlate(),
            make: 'Skoda',
            model: 'Octavia',
            year: 2019,
            passengerSeats: 4,
            hasChildSeat: car.hasChildSeat ?? false,
          })
          .expect(201);
        ids.push((res.body as { id: string }).id);
      }
      await approveDriver(ctx.db, id);
      for (const [i, car] of cars.entries())
        if (car.category)
          await http
            .patch(`/admin/vehicles/${ids[i]}`)
            .set('authorization', adminAuth)
            .send({ category: car.category })
            .expect(200);
      return { id, auth, cars: ids };
    }

    const goOnline = (auth: string) =>
      http
        .put('/drivers/me/status')
        .set('authorization', auth)
        .send({ status: 'online' });

    async function onlineAt(
      d: { id: string; auth: string },
      location: LatLng,
    ): Promise<void> {
      await goOnline(d.auth).expect(200);
      await place(d.id, location);
    }

    /** `bookRide` with a category (#319's vip cases). */
    async function bookWith(
      riderN: number,
      body: { category?: RideCategory; childSeat?: boolean } = {},
    ) {
      const session = await signIn(p(riderN), 'rider');
      const res = await http
        .post('/rides')
        .set('authorization', `Bearer ${session.accessToken}`)
        .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
        .send({
          pickup: CENTRE_PICKUP,
          destination: DESTINATION,
          paymentMethod: 'card',
          ...(body.category ? { category: body.category } : {}),
          ...(body.childSeat
            ? {
                options: {
                  childSeat: true,
                  femaleDriver: false,
                  pickupPin: false,
                  announceArrival: false,
                },
              }
            : {}),
        })
        .expect(201);
      const { ride } = rideCreatedSchema.parse(res.body);
      createdRides.push(ride.id);
      return ride;
    }

    const offersTo = async (rideId: string, driverId: string) =>
      (await offersFor(rideId)).filter((o) => o.driverId === driverId);

    const accept = (offerId: string, auth: string) =>
      http
        .post(`/dispatch/offers/${offerId}/accept`)
        .set('authorization', auth);

    const assign = (rideId: string, driverId: string) =>
      http
        .post(`/dispatch/rides/${rideId}/assign`)
        .set('authorization', dispatcherAuth)
        .send({ driverId });

    const NEAR = near(CENTRE_PICKUP.location, 0.001, 0);
    const FAR = near(CENTRE_PICKUP.location, 0.02, 0.02);

    it('licence gate T1 (#319): a licensed driver approved through the route records one decision, goes online and receives the offer (expected)', async () => {
      const session = await signIn(p(310));
      const auth = `Bearer ${session.accessToken}`;
      const id = session.user.id;
      await http
        .post('/drivers/me/vehicles')
        .set('authorization', auth)
        .send({
          plate: nextPlate(),
          make: 'Skoda',
          model: 'Octavia',
          year: 2019,
          passengerSeats: 4,
        })
        .expect(201);
      await licenceDriver(ctx.db, id);

      await http
        .put(`/admin/drivers/${id}/approval`)
        .set('authorization', adminAuth)
        .send({ decision: 'approve', reasonCode: 'approve_checks_passed' })
        .expect(200);
      const decisions = await ctx.db
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.driverId, id));
      expect(decisions).toHaveLength(1);

      await onlineAt({ id, auth }, NEAR);
      const sock = await driverSocket(id);
      const ride = await bookWith(311);
      const offered = waitFor<RideOfferEvent>(sock, RT.rideOffer, ride.id);
      await sweeper.tick();

      expect((await offered).driverId).toBe(id);
      expect((await pendingOffer(ride.id))?.driverId).toBe(id);
    });

    it('licence gate T5 (#319): an online driver whose card expired after going online gets no offer; the next driver does (edge)', async () => {
      const expired = await licensedDriver(312);
      const valid = await licensedDriver(313);
      await onlineAt(expired, NEAR);
      await onlineAt(valid, FAR);

      await setCard(expired.cars[0]!, rigaYesterday());
      // The stated precondition: the expiry changed neither store.
      expect(await driverStatus(expired.id)).toBe('online');
      expect(ctx.locations.isOnline(cityId, expired.id)).toBe(true);

      const ride = await bookWith(314);
      await sweeper.tick();

      expect(await offersTo(ride.id, expired.id)).toHaveLength(0);
      expect((await pendingOffer(ride.id))?.driverId).toBe(valid.id);
    });

    it('licence gate T6 (#319): accepting a pending offer after the card expired is a 409 licence_invalid; the ride stays offered and unassigned (failure)', async () => {
      const d = await licensedDriver(315);
      await onlineAt(d, NEAR);
      const ride = await bookWith(316);
      await sweeper.tick();
      const offer = await pendingOffer(ride.id);
      expect(offer?.driverId).toBe(d.id);

      await setCard(d.cars[0]!, rigaYesterday());

      const res = await accept(offer!.id, d.auth).expect(409);
      expect(messageOf(res)).toBe('licence_invalid');
      const row = await rideRow(ride.id);
      expect(row.status).toBe('offered');
      expect(row.driverId).toBeNull();
      expect((await pendingOffer(ride.id))?.id).toBe(offer!.id);
    });

    it('licence gate T7 (#319): force-assigning a driver whose card expired yesterday is a 409 licence_invalid; the ride is unchanged (failure)', async () => {
      const d = await licensedDriver(317);
      await setCard(d.cars[0]!, rigaYesterday());
      const ride = await bookWith(318);
      const before = await rideRow(ride.id);

      const res = await assign(ride.id, d.id).expect(409);
      expect(messageOf(res)).toBe('licence_invalid');
      const after = await rideRow(ride.id);
      expect(after.status).toBe(before.status);
      expect(after.driverId).toBeNull();
      expect(after.vehicleId).toBe(before.vehicleId);
      expect(await offersTo(ride.id, d.id)).toHaveLength(0);
    });

    it('licence gate T8 (#319): reassigning onto a driver whose card expired yesterday is a 409 licence_invalid; the ride keeps its driver and status (failure)', async () => {
      const first = await licensedDriver(319);
      const incoming = await licensedDriver(320);
      await onlineAt(first, NEAR);
      const ride = await bookWith(321);
      await sweeper.tick();
      const offer = await pendingOffer(ride.id);
      expect(offer?.driverId).toBe(first.id);
      await accept(offer!.id, first.auth).expect(201);
      await setCard(incoming.cars[0]!, rigaYesterday());
      const before = await rideRow(ride.id);

      const res = await http
        .post(`/dispatch/rides/${ride.id}/reassign`)
        .set('authorization', dispatcherAuth)
        .send({ driverId: incoming.id, reason: 'first driver not moving' })
        .expect(409);
      expect(messageOf(res)).toBe('licence_invalid');

      const after = await rideRow(ride.id);
      expect(after.status).toBe('accepted');
      expect(after.driverId).toBe(first.id);
      expect(after.vehicleId).toBe(before.vehicleId);
      // The release never ran.
      expect(await driverStatus(first.id)).toBe('on_ride');
    });

    it('licence gate T9 (#319): a valid standard car and a vip car expired yesterday — not offered a vip ride; offered and assigned a standard ride on the standard car (edge)', async () => {
      const d = await licensedDriver(322, [{}, { category: 'vip' }]);
      const [standardCar, vipCar] = d.cars as [string, string];
      await setCard(vipCar, rigaYesterday());
      await onlineAt(d, NEAR);

      const dispatchSock = await connectClient(
        port,
        dispatcherAuth.replace('Bearer ', ''),
      );
      const vipRide = await bookWith(323, { category: 'vip' });
      const unclaimed = waitFor<DispatchUnclaimedEvent>(
        dispatchSock,
        RT.dispatchUnclaimed,
        vipRide.id,
      );
      await sweeper.tick();
      // Positive control: the tick reached the vip ride and found nobody.
      expect((await unclaimed).offerAttempts).toBe(0);
      expect(await offersTo(vipRide.id, d.id)).toHaveLength(0);

      const standardRide = await bookWith(324);
      await sweeper.tick();
      const offer = await pendingOffer(standardRide.id);
      expect(offer?.driverId).toBe(d.id);
      await accept(offer!.id, d.auth).expect(201);
      expect((await rideRow(standardRide.id)).vehicleId).toBe(standardCar);
    });

    it('licence gate T9b (#319): force-assigning that driver onto a vip ride records the valid standard car, never the expired vip one (edge)', async () => {
      const d = await licensedDriver(325, [{}, { category: 'vip' }]);
      const [standardCar, vipCar] = d.cars as [string, string];
      await setCard(vipCar, rigaYesterday());
      const ride = await bookWith(326, { category: 'vip' });

      await assign(ride.id, d.id).expect(201);
      const row = await rideRow(ride.id);
      expect(row.driverId).toBe(d.id);
      expect(row.vehicleId).toBe(standardCar);
    });

    it('licence gate T69 (#323): force-assigning onto a vip ride records the standard car when the vip car’s card is the carrier’s and undecided (edge)', async () => {
      const d = await licensedDriver(350, [{}, { category: 'vip' }]);
      const [standardCar, vipCar] = d.cars as [string, string];
      const ride = await bookWith(351, { category: 'vip' });
      await markCarrierEntered(vipCar);

      await assign(ride.id, d.id).expect(201);
      const row = await rideRow(ride.id);
      expect(row.driverId).toBe(d.id);
      expect(row.vehicleId).toBe(standardCar);
    });

    it('licence gate T10 (#319): offered a standard ride, then the standard car expires — accept is a 409 licence_invalid even with a valid vip car (failure)', async () => {
      const d = await licensedDriver(327, [{}, { category: 'vip' }]);
      const [standardCar] = d.cars as [string, string];
      await onlineAt(d, NEAR);
      const ride = await bookWith(328);
      await sweeper.tick();
      const offer = await pendingOffer(ride.id);
      expect(offer?.driverId).toBe(d.id);

      await setCard(standardCar, rigaYesterday());

      expect(messageOf(await accept(offer!.id, d.auth).expect(409))).toBe(
        'licence_invalid',
      );
      const row = await rideRow(ride.id);
      expect(row.status).toBe('offered');
      expect(row.driverId).toBeNull();
    });

    it('licence gate T10b (#319): offered a child-seat ride on car A, then A expires — accept is a 409 licence_invalid when valid car B has no child seat (failure)', async () => {
      const d = await licensedDriver(329, [
        { hasChildSeat: true },
        { hasChildSeat: false },
      ]);
      const [carA] = d.cars as [string, string];
      await onlineAt(d, NEAR);
      const ride = await bookWith(330, { childSeat: true });
      await sweeper.tick();
      const offer = await pendingOffer(ride.id);
      expect(offer?.driverId).toBe(d.id);

      await setCard(carA, rigaYesterday());

      expect(messageOf(await accept(offer!.id, d.auth).expect(409))).toBe(
        'licence_invalid',
      );
      const row = await rideRow(ride.id);
      expect(row.status).toBe('offered');
      expect(row.driverId).toBeNull();
    });

    it('licence gate T11 (#319): the roster lists a licensed driver, drops one whose card expired, and shows only the valid plate of a two-car driver (edge)', async () => {
      const aaPlate = randomPlate('AA');
      const zzPlate = randomPlate('ZZ');
      const licensed = await licensedDriver(331);
      const expired = await licensedDriver(332);
      const twoCars = await licensedDriver(333, [
        { plate: aaPlate },
        { plate: zzPlate },
      ]);
      // Names sorting early, so ROSTER_LIMIT cannot page them out.
      for (const [d, name] of [
        [licensed, 'AAA T11 licensed'],
        [expired, 'AAA T11 expired'],
        [twoCars, 'AAA T11 two cars'],
      ] as const)
        await http
          .patch(`/admin/drivers/${d.id}`)
          .set('authorization', adminAuth)
          .send({ displayName: name })
          .expect(200);

      const roster = async () =>
        dispatchRosterSchema.parse(
          (
            await http
              .get('/dispatch/drivers')
              .set('authorization', dispatcherAuth)
              .expect(200)
          ).body,
        ).drivers;

      // Positive controls: listed, and `min(plate)` is AA… while both count.
      const before = await roster();
      expect(before.map((r) => r.driverId)).toContain(expired.id);
      expect(before.find((r) => r.driverId === twoCars.id)?.vehiclePlate).toBe(
        aaPlate,
      );

      await setCard(expired.cars[0]!, rigaYesterday());
      await setCard(twoCars.cars[0]!, rigaYesterday());

      const after = await roster();
      const ids = after.map((r) => r.driverId);
      expect(ids).toContain(licensed.id);
      expect(ids).not.toContain(expired.id);
      expect(after.find((r) => r.driverId === twoCars.id)?.vehiclePlate).toBe(
        zzPlate,
      );
    });

    /** Waits until another backend blocks on a lock with `table` in its query. */
    async function waitForLockOn(table: string): Promise<void> {
      const deadline = Date.now() + 5_000;
      for (;;) {
        const { rows } = await ctx.db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database()
                AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND query ILIKE ${`%${table}%`}`,
        );
        if (rows[0]!.n >= 1) return;
        if (Date.now() > deadline)
          throw new Error(`accept did not wait on ${table} within 5 s`);
        await new Promise((r) => setTimeout(r, 25));
      }
    }

    it.each([
      [
        'a licence card corrected to yesterday',
        334,
        'vehicles',
        async (
          tx: { execute: typeof ctx.db.execute },
          d: { carId: string; carrierId: string },
        ) => {
          await tx.execute(
            sql`UPDATE vehicles SET licence_card_expires_on = ${rigaYesterday()} WHERE id = ${d.carId}`,
          );
        },
      ],
      [
        'a carrier suspension',
        336,
        'carriers',
        async (
          tx: { execute: typeof ctx.db.execute },
          d: { carId: string; carrierId: string },
        ) => {
          await tx.execute(
            sql`SELECT id FROM carriers WHERE id = ${d.carrierId} FOR UPDATE`,
          );
          await tx.execute(
            sql`UPDATE carriers SET status = 'suspended' WHERE id = ${d.carrierId}`,
          );
        },
      ],
    ] as const)(
      'licence gate T16 (#319): an accept racing %s waits for it, then is a 409 licence_invalid (edge — the share locks)',
      async (_label, n, table, write) => {
        const d = await licensedDriver(n);
        await onlineAt(d, NEAR);
        const [row] = await ctx.db
          .select({ carrierId: drivers.carrierId })
          .from(drivers)
          .where(eq(drivers.userId, d.id));
        const ride = await bookWith(n + 1);
        await sweeper.tick();
        const offer = await pendingOffer(ride.id);
        expect(offer?.driverId).toBe(d.id);

        let settled = false;
        let inFlight: Promise<request.Response> | undefined;
        await ctx.db.transaction(async (tx) => {
          await write(tx, { carId: d.cars[0]!, carrierId: row!.carrierId! });
          // supertest sends on `.then`.
          inFlight = accept(offer!.id, d.auth).then((r) => {
            settled = true;
            return r;
          });
          await waitForLockOn(table);
          expect(settled).toBe(false);
          expect((await pendingOffer(ride.id))?.id).toBe(offer!.id);
          // Returning commits the writer and releases its lock.
        });

        const res = await inFlight!;
        expect(res.status).toBe(409);
        expect(messageOf(res)).toBe('licence_invalid');
        const after = await rideRow(ride.id);
        expect(after.status).toBe('offered');
        expect(after.driverId).toBeNull();
      },
    );
  });

  it('ends an app ride nobody took as no driver found, never a phone ride (#326)', async () => {
    const app = await bookRide(420, RIX_PICKUP);
    const phone = await bookRide(421, RIX_PICKUP);
    // Older than the seeded 600 s. The shared settings row stays as it is:
    // every spec's tick() reads it.
    const backdate = sql`now() - interval '601 seconds'`;
    await ctx.db
      .update(rides)
      .set({ createdAt: backdate })
      .where(eq(rides.id, app.id));
    await ctx.db
      .update(rides)
      .set({ createdAt: backdate, bookingChannel: 'phone' })
      .where(eq(rides.id, phone.id));

    await sweeper.tick();

    expect((await rideRow(app.id)).status).toBe('cancelled_by_system');
    expect((await rideRow(phone.id)).status).not.toBe('cancelled_by_system');
    const events = await ctx.db
      .select()
      .from(rideEvents)
      .where(
        and(
          eq(rideEvents.rideId, app.id),
          eq(rideEvents.toStatus, 'cancelled_by_system'),
        ),
      );
    expect(events).toEqual([
      expect.objectContaining({
        actorKind: 'system',
        actorId: null,
        reasonCode: 'system_no_driver_found',
      }),
    ]);
  });

  describe('multi-car orders (#22)', () => {
    /** Each leg's pending offer, in leg order; `undefined` for a leg with none. */
    const offersOf = (legs: readonly { id: string }[]) =>
      Promise.all(legs.map((leg) => pendingOffer(leg.id)));

    const progressOf = async (legs: readonly { id: string }[]) =>
      orderProgressFor(
        await Promise.all(
          legs.map(async (leg) => ({
            status: (await rideRow(leg.id)).status,
            // Only a dispatcher's cancel is judged by its reason; none is here.
            cancelReasonCode: null,
          })),
        ),
      );

    /**
     * T14's set-up: two drivers for a 3-car order. Both accept the legs they
     * are offered, then the leg nobody was offered is backdated past the
     * seeded 600 s no-driver deadline and a second tick ends it. Which leg goes
     * unoffered is not deterministic (every leg shares one `created_at`), so
     * it is found as the leg with no pending offer after the first tick.
     */
    async function partlyServedOrder(
      base: number,
      beforeBook?: (riderN: number) => Promise<void>,
    ) {
      const ds = [
        await onlineDriver(base, near(CENTRE_PICKUP.location, 0.001, 0)),
        await onlineDriver(base + 1, near(CENTRE_PICKUP.location, 0, 0.001)),
      ];
      if (beforeBook) await beforeBook(base + 2);
      const order = await bookRide(base + 2, CENTRE_PICKUP, undefined, 3);
      await sweeper.tick();

      const offers = await offersOf(order.legs);
      const offered = order.legs.filter((_, i) => offers[i]);
      const unoffered = order.legs.filter((_, i) => !offers[i]);
      expect(offered).toHaveLength(2);
      expect(unoffered).toHaveLength(1);
      const live = offers.filter((o) => o !== undefined);
      expect(new Set(live.map((o) => o.driverId)).size).toBe(2);

      const accepted: { legId: string; auth: string }[] = [];
      for (const offer of live) {
        const d = ds.find((x) => x.id === offer.driverId)!;
        await http
          .post(`/dispatch/offers/${offer.id}/accept`)
          .set('authorization', d.auth)
          .expect(201);
        accepted.push({ legId: offer.rideId, auth: d.auth });
      }

      await ctx.db
        .update(rides)
        .set({ createdAt: sql`now() - interval '601 seconds'` })
        .where(eq(rides.id, unoffered[0]!.id));
      await sweeper.tick();

      return { order, unoffered: unoffered[0]!, accepted };
    }

    it('offers each leg to its own driver in one tick (expected)', async () => {
      const ds = [
        await onlineDriver(430, near(CENTRE_PICKUP.location, 0.001, 0)),
        await onlineDriver(431, near(CENTRE_PICKUP.location, 0, 0.001)),
        await onlineDriver(432, near(CENTRE_PICKUP.location, 0.001, 0.001)),
      ];
      const order = await bookRide(433, CENTRE_PICKUP, undefined, 3);
      await sweeper.tick();
      const offers = await offersOf(order.legs);

      expect(order.legs).toHaveLength(3);
      expect(offers.every((o) => o !== undefined)).toBe(true);
      expect(new Set(offers.map((o) => o?.rideId)).size).toBe(3);
      const drivers = new Set(offers.map((o) => o?.driverId));
      expect(drivers.size).toBe(3);
      for (const d of ds) expect(drivers).toContain(d.id);
    });

    it('ends only the leg no driver took, and the order stays active one car short (edge)', async () => {
      const { order, unoffered, accepted } = await partlyServedOrder(438);

      const ended = await rideRow(unoffered.id);
      expect(ended.status).toBe('cancelled_by_system');
      const events = await ctx.db
        .select()
        .from(rideEvents)
        .where(
          and(
            eq(rideEvents.rideId, unoffered.id),
            eq(rideEvents.toStatus, 'cancelled_by_system'),
          ),
        );
      expect(events).toEqual([
        expect.objectContaining({ reasonCode: 'system_no_driver_found' }),
      ]);
      for (const { legId } of accepted) {
        expect((await rideRow(legId)).status).toBe('accepted');
      }
      expect(await progressOf(order.legs)).toEqual({
        status: 'active',
        missingCars: 1,
      });
    });

    it("counts a driver's cancel as a second missing car (failure)", async () => {
      const { order, accepted } = await partlyServedOrder(441);
      const [dropped, kept] = accepted;

      await http
        .post(`/rides/${dropped!.legId}/cancel`)
        .set('authorization', dropped!.auth)
        .send({
          reasonCode: 'driver_vehicle_problem',
          reasonText: 'car trouble',
        })
        .expect(201);

      expect((await rideRow(dropped!.legId)).status).toBe(
        'cancelled_by_driver',
      );
      expect((await rideRow(kept!.legId)).status).toBe('accepted');
      expect(await progressOf(order.legs)).toEqual({
        status: 'active',
        missingCars: 2,
      });
    });

    it("tells the rider's socket which leg found no driver (edge)", async () => {
      const seen: {
        rideId: string;
        orderId: string;
        status: string;
        cancelReasonCode: string | null;
      }[] = [];
      const { order, unoffered } = await partlyServedOrder(444, async (n) => {
        // BEFORE the booking: `joinRideRoom` reaches only sockets that exist
        // at that instant.
        const session = await signIn(p(n), 'rider');
        const sock = await connectClient(port, session.accessToken);
        sock.on(RT.rideStatus, (e: (typeof seen)[number]) => seen.push(e));
      });

      const match = () =>
        seen.find(
          (e) =>
            e.rideId === unoffered.id && e.status === 'cancelled_by_system',
        );
      const deadline = Date.now() + 2_000;
      while (!match() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(match()).toMatchObject({
        rideId: unoffered.id,
        orderId: order.orderId,
        cancelReasonCode: 'system_no_driver_found',
      });
    });

    const dispatcherToken = async (n: number) => {
      const user = await insertUser(ctx.db, {
        phone: p(n),
        role: 'dispatcher',
      });
      return (await tokens.issue({ id: user.id, role: 'dispatcher' }))
        .accessToken;
    };

    it('puts every car of the order on the board, over HTTP and the socket (expected)', async () => {
      const { order, unoffered, accepted } = await partlyServedOrder(450);
      const single = await bookRide(453, CENTRE_PICKUP);
      const token = await dispatcherToken(454);
      const socket = await connectClient(port, token);
      const nextFrame = new Promise<DispatchBoardEvent>((resolve) =>
        socket.once(RT.dispatchBoard, resolve),
      );

      const res = await http
        .get('/dispatch/board')
        .set('authorization', `Bearer ${token}`)
        .expect(200);
      await ctx.app.get(BoardService).emitFrame();

      const ids = order.legs.map((leg) => leg.id);
      const live = accepted.map((a) => a.legId);
      for (const frame of [
        dispatchBoardEventSchema.parse(res.body),
        dispatchBoardEventSchema.parse(await nextFrame),
      ]) {
        expect(frame.orders.filter((o) => o.orderId === order.orderId)).toEqual(
          [
            {
              orderId: order.orderId,
              cars: [...ids].sort().map((rideId) => ({
                rideId,
                status:
                  rideId === unoffered.id ? 'cancelled_by_system' : 'accepted',
                cancelReasonCode:
                  rideId === unoffered.id ? 'system_no_driver_found' : null,
              })),
            },
          ],
        );
        expect(frame.orders.map((o) => o.orderId)).not.toContain(
          single.orderId,
        );
        // The ended car is in the order only.
        expect(
          frame.rides
            .map((r) => r.rideId)
            .filter((id) => [...ids, single.id].includes(id))
            .sort(),
        ).toEqual([...live, single.id].sort());
      }
    });

    /** A phone order booked by a dispatcher, its cars in the order that numbers them. */
    async function phoneOrder(base: number, vehicleCount: number) {
      const caller = p(base);
      const auth = `Bearer ${await dispatcherToken(base + 1)}`;
      const key = randomUUID();
      /** Books the order; called again, it replays the booking. */
      const book = async () => {
        const res = await http
          .post('/dispatch/bookings')
          .set('authorization', auth)
          .set(IDEMPOTENCY_KEY_HEADER, key)
          .send({
            callerPhone: caller,
            pickup: CENTRE_PICKUP,
            destination: DESTINATION,
            paymentMethod: 'card',
            vehicleCount,
          })
          .expect(201);
        return rideCreatedSchema.parse(res.body).order!;
      };
      const ids = (await book()).legs.map((leg) => leg.id).sort();
      createdRides.push(...ids);

      const cancel = (rideId: string, reasonCode: CancelReasonCode) =>
        http
          .post(`/rides/${rideId}/cancel`)
          .set('authorization', auth)
          .send({ reasonCode })
          .expect(201);
      const cancelNoDriver = (rideId: string) =>
        cancel(rideId, 'dispatcher_no_driver_available');
      /** The caller's missing-car texts, once there are `count` of them. */
      const missingCarTexts = async (count: number) => {
        const texts = () =>
          ctx.sms
            .messagesFor(caller)
            .filter((text) => /trūkst auto|neviens auto/.test(text));
        const deadline = Date.now() + 3_000;
        while (texts().length < count && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return texts();
      };
      return { ids, auth, book, cancel, cancelNoDriver, missingCarTexts };
    }

    /** A phone order of three whose car 2 a dispatcher gave to an offline driver. */
    async function phoneOrderWithCar2Assigned(base: number) {
      const offline = await onlineDriver(
        base,
        near(CENTRE_PICKUP.location, 0.001, 0),
      );
      await http
        .put('/drivers/me/status')
        .set('authorization', offline.auth)
        .send({ status: 'offline' })
        .expect(200);
      await ctx.locations.markOffline(cityId, offline.id);

      const order = await phoneOrder(base + 1, 3);
      await http
        .post(`/dispatch/rides/${order.ids[1]}/assign`)
        .set('authorization', order.auth)
        .send({ driverId: offline.id })
        .expect(201);
      return { ...order, driverId: offline.id };
    }

    it('force-assigns car 2 of a phone order to an offline driver and leaves the others waiting (expected)', async () => {
      const { ids, driverId } = await phoneOrderWithCar2Assigned(455);

      const cars = await Promise.all(ids.map(rideRow));

      expect(cars.map((c) => [c.status, c.driverId])).toEqual([
        ['requested', null],
        ['accepted', driverId],
        ['requested', null],
      ]);
    });

    it('texts the caller how many cars are missing while car 2 still comes (expected)', async () => {
      const { ids, cancelNoDriver, missingCarTexts } =
        await phoneOrderWithCar2Assigned(458);
      const oneMissing =
        'Jūsu pasūtījumā trūkst auto: 1. Pārējie auto joprojām ir ceļā.';

      await cancelNoDriver(ids[0]!);
      expect(await missingCarTexts(1)).toEqual([oneMissing]);
      await cancelNoDriver(ids[2]!);

      expect(await missingCarTexts(2)).toEqual([
        oneMissing,
        'Jūsu pasūtījumā trūkst auto: 2. Pārējie auto joprojām ir ceļā.',
      ]);
      expect((await rideRow(ids[1]!)).status).toBe('accepted');
    });

    it("counts no car cancelled at the rider's request, in the text or on the board (edge)", async () => {
      const { ids, auth, cancel, cancelNoDriver, missingCarTexts } =
        await phoneOrderWithCar2Assigned(463);

      // First, so a text it wrongly sent would be there before car 3's.
      await cancel(ids[0]!, 'dispatcher_rider_request');
      await cancelNoDriver(ids[2]!);

      expect(await missingCarTexts(1)).toEqual([
        'Jūsu pasūtījumā trūkst auto: 1. Pārējie auto joprojām ir ceļā.',
      ]);
      const res = await http
        .get('/dispatch/board')
        .set('authorization', auth)
        .expect(200);
      const { cars } = dispatchBoardEventSchema
        .parse(res.body)
        .orders.find((o) => o.cars.some((car) => car.rideId === ids[0]))!;
      expect(cars).toEqual([
        {
          rideId: ids[0],
          status: 'cancelled_by_dispatcher',
          cancelReasonCode: 'dispatcher_rider_request',
        },
        { rideId: ids[1], status: 'accepted', cancelReasonCode: null },
        {
          rideId: ids[2],
          status: 'cancelled_by_dispatcher',
          cancelReasonCode: 'dispatcher_no_driver_available',
        },
      ]);
      expect(orderProgressFor(cars).missingCars).toBe(1);
    });

    it('replays a booking with the car that went missing since (edge)', async () => {
      const { ids, book, cancelNoDriver } = await phoneOrder(466, 2);

      await cancelNoDriver(ids[0]!);

      expect((await book()).progress).toEqual({
        status: 'pending',
        missingCars: 1,
      });
    });

    it('texts the caller to book again when no car of the order is found (failure)', async () => {
      const { ids, cancelNoDriver, missingCarTexts } = await phoneOrder(461, 2);
      const oneMissing =
        'Jūsu pasūtījumā trūkst auto: 1. Varat pasūtīt atsevišķi.';

      await cancelNoDriver(ids[0]!);
      expect(await missingCarTexts(1)).toEqual([oneMissing]);
      await cancelNoDriver(ids[1]!);

      expect(await missingCarTexts(2)).toEqual([
        oneMissing,
        'Jūsu pasūtījumam neviens auto nav atrasts. Varat pasūtīt vēlreiz.',
      ]);
    });
  });
});
