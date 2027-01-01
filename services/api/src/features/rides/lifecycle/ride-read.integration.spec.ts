import { drivers, rideOffers, rides, users } from '@taxi/db';
import {
  authSessionSchema,
  driverRideSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  riderLiveRidesSchema,
  riderRideSchema,
  rideSchema,
  RT,
  type LatLng,
  type RideOfferEvent,
  type RideStatusEvent,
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
  type TestApp,
} from '../../../../test/harness';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { AuthTokenService } from '../../auth';
import { DispatchService } from '../../dispatch';
import { RideLifecycleService } from './ride-lifecycle.service';

/**
 * `GET /rides/:rideId` with a DRIVER token (#15): the read that re-joins a
 * reconnected driver socket to its ride room, and the role matrix around it.
 *
 * `+371300` is this spec file's E.164 range — see phoneFor() and the list in
 * `ride-lifecycle.integration.spec.ts`.
 */
const p = (n: number) => phoneFor('+371300', n);

/** Inside centre only, clear of old_town and autoosta — see the lifecycle spec. */
const CENTRE_PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};

const near = (base: LatLng, dLat: number, dLng: number): LatLng => ({
  lat: base.lat + dLat,
  lng: base.lng + dLng,
});

describe('GET /rides/:rideId as a driver (integration, #15)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let dispatch: DispatchService;
  let tokens: AuthTokenService;
  let cityId: string;
  let port: number;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    port = (
      ctx.app.getHttpServer() as { address(): AddressInfo | null }
    ).address()!.port;
    http = request(ctx.app.getHttpServer());
    dispatch = ctx.app.get(DispatchService);
    tokens = ctx.app.get(AuthTokenService);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  afterEach(closeClients);

  afterEach(async () => {
    const driverIds = usedDrivers.splice(0);
    for (const driverId of driverIds) {
      await ctx.locations.markOffline(cityId, driverId);
    }
    // Retiring a ride by hand never runs the lifecycle, so it never releases
    // `on_ride` — put this file's drivers back, and only this file's.
    if (driverIds.length) {
      await ctx.db
        .update(drivers)
        .set({ status: 'online' })
        .where(
          and(
            inArray(drivers.userId, driverIds),
            eq(drivers.status, 'on_ride'),
          ),
        );
    }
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

  async function signIn(phone: string, role: 'rider' | 'driver') {
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  let plateSeq = 0;
  const nextPlate = () => `RR${String(++plateSeq).padStart(4, '0')}`;

  async function onlineDriver(n: number, location: LatLng, pushToken?: string) {
    const session = await signIn(p(n), 'driver');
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
        hasChildSeat: false,
      })
      .expect(201);
    if (pushToken) {
      await http
        .put('/drivers/me/push-token')
        .set('authorization', auth)
        .send({ token: pushToken })
        .expect(204);
    }
    await approveDriver(ctx.db, id);
    await http
      .put('/drivers/me/status')
      .set('authorization', auth)
      .send({ status: 'online' })
      .expect(200);

    await ctx.locations.markOnline(cityId, id, Date.now());
    await ctx.locations.record(cityId, id, location, Date.now());
    usedDrivers.push(id);
    return { id, auth, token: session.accessToken };
  }

  async function rider(n: number) {
    const session = await signIn(p(n), 'rider');
    return {
      id: session.user.id,
      auth: `Bearer ${session.accessToken}`,
      token: session.accessToken,
    };
  }

  async function dispatcher(n: number) {
    const user = await insertUser(ctx.db, { phone: p(n), role: 'dispatcher' });
    const { accessToken } = await tokens.issue({
      id: user.id,
      role: 'dispatcher',
    });
    return { id: user.id, auth: `Bearer ${accessToken}` };
  }

  async function book(riderAuth: string) {
    const res = await http
      .post('/rides')
      .set('authorization', riderAuth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        pickup: CENTRE_PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
      })
      .expect(201);
    const { ride } = rideCreatedSchema.parse(res.body);
    createdRides.push(ride.id);
    return ride;
  }

  /** THIS ride only — never `DispatchSweeper.tick()`, which would reach other files' rides. */
  const offerTo = (ride: Awaited<ReturnType<typeof book>>) =>
    dispatch.offerNext({
      id: ride.id,
      orderId: ride.orderId,
      riderId: ride.riderId,
      geozoneId: ride.geozoneId,
      request: ride.request,
      createdAt: ride.createdAt,
      bookingChannel: ride.bookingChannel,
    });

  const pendingOffer = async (rideId: string) =>
    (
      await ctx.db
        .select()
        .from(rideOffers)
        .where(
          and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'pending')),
        )
    )[0];

  const rideRow = async (rideId: string) =>
    (await ctx.db.select().from(rides).where(eq(rides.id, rideId)))[0]!;

  async function bookAndAccept(riderAuth: string, driverAuth: string) {
    const ride = await book(riderAuth);
    await offerTo(ride);
    const offer = await pendingOffer(ride.id);
    await http
      .post(`/dispatch/offers/${offer!.id}/accept`)
      .set('authorization', driverAuth)
      .expect(201);
    return ride;
  }

  /**
   * `stop` is not optional housekeeping: a listener left attached outlives the
   * test and fires into a closed socket during teardown — the same hazard
   * `dispatch.integration.spec.ts` detaches for explicitly.
   */
  function collectStatuses(socket: Socket): {
    seen: RideStatusEvent[];
    stop: () => void;
  } {
    const seen: RideStatusEvent[] = [];
    const onStatus = (e: RideStatusEvent) => seen.push(e);
    socket.on(RT.rideStatus, onStatus);
    return { seen, stop: () => void socket.off(RT.rideStatus, onStatus) };
  }

  async function waitForCount(
    count: () => number,
    expected: number,
    timeoutMs = 3_000,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (count() < expected) {
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${expected} ride:status events, saw ${count()}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

  /**
   * (expected + the C1 edge) The app's real order: reconnect, re-read, keep
   * stepping. Socket A is joined by `emitAssigned` at accept; socket B,
   * connected AFTER that, is in the user and driver rooms only. Until the
   * driver's `GET /rides/:rideId` runs, B hears NOTHING — and after it, the
   * very next transition arrives on B.
   */
  it('a driver socket connected after accept hears ride:status only once GET /rides/:rideId has run', async () => {
    const d = await onlineDriver(1, near(CENTRE_PICKUP.location, 0.001, 0));
    const r = await rider(50);

    const a = await connectClient(port, d.token);
    const ride = await bookAndAccept(r.auth, d.auth);
    a.close();

    const b = await connectClient(port, d.token);
    const { seen, stop } = collectStatuses(b);

    // `finally`, not a trailing call: an assertion failure below would
    // otherwise skip the detach and leave the listener firing into a closing
    // socket during teardown — noise on exactly the run whose output you are
    // trying to read.
    try {
      await http
        .post(`/rides/${ride.id}/arriving`)
        .set('authorization', d.auth)
        .expect(201);
      await settle();
      // CONTROL first: the ride DID move, so B's silence below is the missing
      // room membership, never a dispatch that did nothing.
      expect((await rideRow(ride.id)).status).toBe('arriving');
      expect(seen.filter((e) => e.rideId === ride.id)).toEqual([]);

      // What the app does on every `connect`. This is the join.
      const res = await http
        .get(`/rides/${ride.id}`)
        .set('authorization', d.auth)
        .expect(200);
      const body = rideSchema.parse(res.body);
      expect(body.driverId).toBe(d.id);
      expect(body.status).toBe('arriving');
      expect(body.paymentMethod).toBe('card');

      await http
        .post(`/rides/${ride.id}/arrived`)
        .set('authorization', d.auth)
        .expect(201);

      const mine = () => seen.filter((e) => e.rideId === ride.id);
      await waitForCount(() => mine().length, 1);
      expect(mine()[0]).toMatchObject({
        status: 'arrived',
        previousStatus: 'arriving',
      });
    } finally {
      stop();
    }
  });

  it('404s a driver reading a ride assigned to someone else, with the same shape as a missing ride (failure)', async () => {
    const d1 = await onlineDriver(2, near(CENTRE_PICKUP.location, 0.001, 0));
    const d2 = await onlineDriver(3, near(CENTRE_PICKUP.location, 0.03, 0.03));
    const r = await rider(51);

    const ride = await bookAndAccept(r.auth, d1.auth);

    const foreign = await http
      .get(`/rides/${ride.id}`)
      .set('authorization', d2.auth)
      .expect(404);
    const missing = await http
      .get(`/rides/${randomUUID()}`)
      .set('authorization', d2.auth)
      .expect(404);
    expect((foreign.body as { message: string }).message).toBe(
      'ride_not_found',
    );
    expect((missing.body as { message: string }).message).toBe(
      'ride_not_found',
    );
  });

  it('gives the rider the ride without the split and the driver the same ride WITH it (expected — R1)', async () => {
    const d = await onlineDriver(4, near(CENTRE_PICKUP.location, 0.001, 0));
    const r = await rider(52);

    const ride = await bookAndAccept(r.auth, d.auth);
    for (const step of ['arriving', 'arrived', 'start', 'complete'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', d.auth)
        .expect(201);
    }
    // CONTROL: settled in the database, so a null below is a projection.
    expect((await rideRow(ride.id)).commissionCents).not.toBeNull();

    const riderRes = await http
      .get(`/rides/${ride.id}`)
      .set('authorization', r.auth)
      .expect(200);
    // On the RAW body: `rideSchema.parse` strips unknown keys, so asserting on
    // the parsed object would pass against a leak of the driver's block (#261).
    expect(riderRes.body).not.toHaveProperty('rider');
    const asRider = rideSchema.parse(riderRes.body);
    expect(asRider.status).toBe('completed');
    expect(asRider.split).toBeNull();

    const asDriver = rideSchema.parse(
      (
        await http
          .get(`/rides/${ride.id}`)
          .set('authorization', d.auth)
          .expect(200)
      ).body,
    );
    expect(asDriver.status).toBe('completed');
    expect(asDriver.split).not.toBeNull();
    // The receipt's constant arithmetic, from the persisted split.
    expect(
      asDriver.split!.commissionCents + asDriver.split!.driverNetCents,
    ).toBe(asDriver.split!.totalCents);
    expect(asDriver.split!.totalCents).toBe(asDriver.quote!.totalCents);
  });

  it('gives the driver the rider block inside its windows, and nothing after (expected + edge — #261)', async () => {
    const d = await onlineDriver(6, near(CENTRE_PICKUP.location, 0.001, 0));
    const r = await rider(54);
    // No product path sets a rider name yet (#269), so the test writes it.
    await ctx.db
      .update(users)
      .set({ displayName: 'Anna Bērziņa' })
      .where(eq(users.id, r.id));

    const ride = await bookAndAccept(r.auth, d.auth);
    const riderBlock = async () =>
      driverRideSchema.parse(
        (
          await http
            .get(`/rides/${ride.id}`)
            .set('authorization', d.auth)
            .expect(200)
        ).body,
      ).rider;
    const both = { displayName: 'Anna Bērziņa', phone: p(54) };

    expect(await riderBlock()).toEqual(both);
    for (const step of ['arriving', 'arrived'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', d.auth)
        .expect(201);
      expect(await riderBlock()).toEqual(both);
    }

    // Edge: the rider is in the car — the name stays, the phone does not.
    await http
      .post(`/rides/${ride.id}/start`)
      .set('authorization', d.auth)
      .expect(201);
    expect(await riderBlock()).toEqual({
      displayName: 'Anna Bērziņa',
      phone: null,
    });

    // Edge: the ride is over — both withheld, on the reply and on a re-read.
    const completed = await http
      .post(`/rides/${ride.id}/complete`)
      .set('authorization', d.auth)
      .expect(201);
    const nothing = { displayName: null, phone: null };
    expect(
      driverRideSchema.parse((completed.body as { ride: unknown }).ride).rider,
    ).toEqual(nothing);
    expect(await riderBlock()).toEqual(nothing);
  });

  it('refuses a dispatcher token on this route (failure)', async () => {
    const d = await onlineDriver(5, near(CENTRE_PICKUP.location, 0.001, 0));
    const r = await rider(53);
    const dina = await dispatcher(60);

    const ride = await bookAndAccept(r.auth, d.auth);

    await http
      .get(`/rides/${ride.id}`)
      .set('authorization', dina.auth)
      .expect(403);
  });
  // ---- #303: Dina's booking note reaches the assigned driver, and no one else ----

  /** 280 characters mixing Latvian and Russian; the length is asserted, not stated. */
  const NOTE_280 =
    'Ratiņkrēsls, zvanīt pie vārtiem. Инвалидная коляска, ждать у ворот. '
      .repeat(5)
      .slice(0, 280);
  const MARKER = 'Инвалидная коляска';

  async function bookByPhone(
    dispatcherAuth: string,
    callerPhone: string,
    dispatcherNote: string | null,
  ) {
    const res = await http
      .post('/dispatch/bookings')
      .set('authorization', dispatcherAuth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        callerPhone,
        pickup: CENTRE_PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
        dispatcherNote,
      })
      .expect(201);
    const { ride } = rideCreatedSchema.parse(res.body);
    createdRides.push(ride.id);
    return { ride, raw: JSON.stringify(res.body) };
  }

  async function acceptOffer(rideId: string, driverAuth: string) {
    const offer = await pendingOffer(rideId);
    await http
      .post(`/dispatch/offers/${offer!.id}/accept`)
      .set('authorization', driverAuth)
      .expect(201);
  }

  const driverNote = async (rideId: string, auth: string) =>
    driverRideSchema.parse(
      (
        await http
          .get(`/rides/${rideId}`)
          .set('authorization', auth)
          .expect(200)
      ).body,
    ).dispatcherNote;

  function waitForEvent<T extends { rideId: string }>(
    socket: Socket,
    event: string,
    rideId: string,
    timeoutMs = 3_000,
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

  async function waitUntil(predicate: () => boolean, what: string) {
    const deadline = Date.now() + 3_000;
    while (!predicate()) {
      if (Date.now() > deadline)
        throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it('gives the assigned driver the note for the whole active ride, and nobody else ever (expected + edge — #303)', async () => {
    expect(NOTE_280).toHaveLength(280);
    const d = await onlineDriver(
      7,
      near(CENTRE_PICKUP.location, 0.001, 0),
      'ExponentPushToken[ridereadnote00001]',
    );
    const socket = await connectClient(port, d.token);
    const dina = await dispatcher(61);

    const { ride, raw } = await bookByPhone(dina.auth, p(55), NOTE_280);
    expect(raw).not.toContain(MARKER);

    // D3 on both offer legs: never before accept.
    const offered = waitForEvent<RideOfferEvent>(socket, RT.rideOffer, ride.id);
    const pushesBefore = ctx.push.sent.length;
    await offerTo(ride);
    expect(JSON.stringify(await offered)).not.toContain(MARKER);
    await waitUntil(
      () =>
        ctx.push.sent
          .slice(pushesBefore)
          .some((s) => s.message.data?.rideId === ride.id),
      'the offer push',
    );
    const offerPush = ctx.push.sent
      .slice(pushesBefore)
      .find((s) => s.message.data?.rideId === ride.id)!;
    expect(offerPush.message.data?.offer).toBeDefined();
    expect(offerPush.message.data?.offer).not.toContain(MARKER);

    await acceptOffer(ride.id, d.auth);
    // Byte for byte through Postgres.
    expect(await driverNote(ride.id, d.auth)).toBe(NOTE_280);

    // The rider's own read never carries it.
    const caller = await signIn(p(55), 'rider');
    const riderBody = (
      await http
        .get(`/rides/${ride.id}`)
        .set('authorization', `Bearer ${caller.accessToken}`)
        .expect(200)
    ).body as Record<string, unknown>;
    expect(riderBody).not.toHaveProperty('dispatcherNote');
    expect(JSON.stringify(riderBody)).not.toContain(MARKER);

    for (const step of ['arriving', 'arrived', 'start'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', d.auth)
        .expect(201);
      expect(await driverNote(ride.id, d.auth)).toBe(NOTE_280);
    }

    const completed = await http
      .post(`/rides/${ride.id}/complete`)
      .set('authorization', d.auth)
      .expect(201);
    expect(
      driverRideSchema.parse((completed.body as { ride: unknown }).ride)
        .dispatcherNote,
    ).toBeNull();
    expect(await driverNote(ride.id, d.auth)).toBeNull();
  });

  it('gives no note for a blank one or an app booking (edge — #303)', async () => {
    const dina = await dispatcher(63);
    const d9 = await onlineDriver(9, near(CENTRE_PICKUP.location, 0.001, 0));
    const { ride: phoneRide } = await bookByPhone(dina.auth, p(57), '   ');
    await offerTo(phoneRide);
    await acceptOffer(phoneRide.id, d9.auth);

    // One candidate per offer: d9 is now on_ride, and only online drivers are offered.
    const d10 = await onlineDriver(10, near(CENTRE_PICKUP.location, 0.001, 0));
    const r = await rider(58);
    const appRide = await book(r.auth);
    await offerTo(appRide);
    await acceptOffer(appRide.id, d10.auth);

    expect(await driverNote(phoneRide.id, d9.auth)).toBeNull();
    expect(await driverNote(appRide.id, d10.auth)).toBeNull();
    const rows = await ctx.db
      .select({ note: rides.dispatcherNote })
      .from(rides)
      .where(inArray(rides.id, [phoneRide.id, appRide.id]));
    expect(rows.map((row) => row.note)).toEqual([null, null]);
  });

  // ---- #326: why the ride was cancelled reaches the rider, when it may ----

  async function riderOnAcceptedRide(riderNo: number, driverNo: number) {
    const d = await onlineDriver(
      driverNo,
      near(CENTRE_PICKUP.location, 0.001, 0),
    );
    return {
      d,
      ...(await riderOnRide(riderNo, (auth) => bookAndAccept(auth, d.auth))),
    };
  }

  /** The app's own order: book, connect, then the read that joins the ride room. */
  async function riderOnRide(
    riderNo: number,
    bookRide: (riderAuth: string) => Promise<{ id: string; orderId: string }>,
  ) {
    const r = await rider(riderNo);
    const pushToken = `ExponentPushToken[ridereadcancel${riderNo}]`;
    await http
      .put('/riders/me/push-token')
      .set('authorization', r.auth)
      .send({ token: pushToken })
      .expect(204);
    const ride = await bookRide(r.auth);
    const socket = await connectClient(port, r.token);
    const read = async () =>
      (
        await http
          .get(`/rides/${ride.id}`)
          .set('authorization', r.auth)
          .expect(200)
      ).body as unknown;
    expect(riderRideSchema.parse(await read()).cancelReasonCode).toBeNull();
    return {
      ride,
      read,
      socket,
      nextStatus: (rideId = ride.id) =>
        waitForEvent<RideStatusEvent>(socket, RT.rideStatus, rideId),
      pushes: () => ctx.push.sent.filter((s) => s.token === pushToken),
    };
  }

  it("a driver's cancel reaches the rider with its reason: event, read and push (expected — #326)", async () => {
    const { d, ride, read, nextStatus, pushes } = await riderOnAcceptedRide(
      56,
      11,
    );

    const status = nextStatus();
    await http
      .post(`/rides/${ride.id}/cancel`)
      .set('authorization', d.auth)
      .send({ reasonCode: 'driver_vehicle_problem' })
      .expect(201);

    expect(await status).toMatchObject({
      status: 'cancelled_by_driver',
      cancelReasonCode: 'driver_vehicle_problem',
    });
    expect(riderRideSchema.parse(await read())).toMatchObject({
      status: 'cancelled_by_driver',
      cancelReasonCode: 'driver_vehicle_problem',
    });
    await waitUntil(() => pushes().length > 0, 'the cancel push');
    expect(pushes().map((s) => s.message.data)).toEqual([
      { kind: 'ride_cancelled', rideId: ride.id, orderId: ride.orderId },
    ]);
  });

  it("a dispatcher's reason code stays off the rider's read (edge — #326)", async () => {
    const { ride, read } = await riderOnAcceptedRide(59, 12);
    const dina = await dispatcher(64);

    await http
      .post(`/rides/${ride.id}/cancel`)
      .set('authorization', dina.auth)
      .send({ reasonCode: 'dispatcher_rider_request' })
      .expect(201);

    // On the RAW body: a parse would strip a leak under another key.
    const body = await read();
    expect(body).toMatchObject({ cancelReasonCode: null });
    expect(JSON.stringify(body)).not.toContain('dispatcher_rider_request');
  });

  it('no driver found reaches the rider with its reason: event, read and push (expected — #326)', async () => {
    const { ride, read, nextStatus, pushes } = await riderOnRide(65, book);

    const status = nextStatus();
    // What the sweeper's deadline pass calls (`dispatch.sweeper.ts`).
    await ctx.app.get(RideLifecycleService).cancel({
      rideId: ride.id,
      eventActor: 'system',
      actorId: null,
      reasonCode: 'system_no_driver_found',
      reasonText: null,
    });

    const shown = {
      status: 'cancelled_by_system',
      cancelReasonCode: 'system_no_driver_found',
    };
    expect(await status).toMatchObject(shown);
    expect(riderRideSchema.parse(await read())).toMatchObject(shown);
    await waitUntil(() => pushes().length > 0, 'the cancel push');
    expect(pushes().map((s) => s.message.data)).toEqual([
      { kind: 'ride_cancelled', rideId: ride.id, orderId: ride.orderId },
    ]);
  });

  it("Dina's «no driver available» reaches the rider (edge — #326)", async () => {
    const { ride, read, nextStatus, pushes } = await riderOnRide(66, book);
    const dina = await dispatcher(67);

    const status = nextStatus();
    await http
      .post(`/rides/${ride.id}/cancel`)
      .set('authorization', dina.auth)
      .send({ reasonCode: 'dispatcher_no_driver_available' })
      .expect(201);

    const shown = { cancelReasonCode: 'dispatcher_no_driver_available' };
    expect(await status).toMatchObject(shown);
    expect(riderRideSchema.parse(await read())).toMatchObject(shown);
    await waitUntil(() => pushes().length > 0, 'the cancel push');
  });

  // ---- #22: one read of one car covers every car of the order ----

  /** A three-car order: the first car, and the ids of all three. */
  async function bookThree(riderAuth: string) {
    const res = await http
      .post('/rides')
      .set('authorization', riderAuth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        pickup: CENTRE_PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
        vehicleCount: 3,
        options: { pickupPin: true },
      })
      .expect(201);
    const created = rideCreatedSchema.parse(res.body);
    const ids = created.order!.legs.map((leg) => leg.id);
    createdRides.push(...ids);
    return { ride: created.ride, ids };
  }

  const cancelNoDriver = (rideId: string) =>
    ctx.app.get(RideLifecycleService).cancel({
      rideId,
      eventActor: 'system',
      actorId: null,
      reasonCode: 'system_no_driver_found',
      reasonText: null,
    });

  it('reading one car of three brings live news and the state of them all (expected — #22)', async () => {
    let ids: string[] = [];
    const { ride, read, nextStatus, pushes } = await riderOnRide(
      68,
      async (auth) => {
        const three = await bookThree(auth);
        ids = three.ids;
        return three.ride;
      },
    );
    const others = ids.filter((id) => id !== ride.id);
    expect(others).toHaveLength(2);

    // The socket connected after the booking, so only the read of car 1 can
    // have put it in the rooms of cars 2 and 3.
    const heard = Promise.all(others.map((id) => nextStatus(id)));
    for (const rideId of others) await cancelNoDriver(rideId);
    const gone = {
      status: 'cancelled_by_system',
      cancelReasonCode: 'system_no_driver_found',
    };
    expect(await heard).toMatchObject([gone, gone]);

    const { legs } = riderRideSchema.parse(await read());
    expect(legs).toHaveLength(3);
    expect(legs.find((leg) => leg.id === ride.id)).toMatchObject({
      status: 'requested',
      cancelReasonCode: null,
    });
    for (const id of others) {
      expect(legs.find((leg) => leg.id === id)).toMatchObject(gone);
    }

    // Each car's own PIN. Two of three random PINs may be equal, so compare
    // with the rows; not all equal proves the rows do not share one.
    for (const leg of legs) {
      expect(leg.pickupPin).toMatch(/^\d{4}$/);
      expect(leg.pickupPin).toBe((await rideRow(leg.id)).pickupPin);
    }
    expect(new Set(legs.map((leg) => leg.pickupPin)).size).toBeGreaterThan(1);

    await waitUntil(() => pushes().length > 1, 'both cancel pushes');
  });

  it("leaves a car of the order that is not the caller's out of their read and its room (failure — #22)", async () => {
    const stranger = await rider(70);
    let ids: string[] = [];
    let moved = '';
    // Moved before the read the app makes, which is the one that joins rooms.
    const { ride, read, socket, nextStatus } = await riderOnRide(
      69,
      async (auth) => {
        const three = await bookThree(auth);
        ids = three.ids;
        moved = ids.find((id) => id !== three.ride.id)!;
        await ctx.db
          .update(rides)
          .set({ riderId: stranger.id })
          .where(eq(rides.id, moved));
        return three.ride;
      },
    );
    const own = ids.find((id) => id !== ride.id && id !== moved)!;

    const heard = collectStatuses(socket);
    const ownHeard = nextStatus(own);
    await cancelNoDriver(moved);
    await cancelNoDriver(own);
    // The caller's own car proves the socket hears the order at all.
    await ownHeard;
    await settle();
    heard.stop();
    expect(heard.seen.map((e) => e.rideId)).toEqual([own]);

    const { legs } = riderRideSchema.parse(await read());
    expect(legs.map((leg) => leg.id).sort()).toEqual([ride.id, own].sort());
  });

  it("GET /rides lists the caller's cars still coming, oldest first, and nobody else's (expected — #22)", async () => {
    const r = await rider(71);
    const other = await rider(72);
    const d = await onlineDriver(13, near(CENTRE_PICKUP.location, 0.001, 0));
    const accepted = await bookAndAccept(r.auth, d.auth);
    const done = await book(r.auth);
    const dropped = await book(r.auth);
    await ctx.db
      .update(rides)
      .set({ status: 'completed' })
      .where(eq(rides.id, done.id));
    await ctx.db
      .update(rides)
      .set({ status: 'cancelled_by_rider' })
      .where(eq(rides.id, dropped.id));
    const { ride: first, ids } = await bookThree(r.auth);
    await book(other.auth);
    // Booked last, made oldest: the list follows the rides' age, not the
    // order the rows were written in.
    await ctx.db
      .update(rides)
      .set({ createdAt: sql`${rides.createdAt} - interval '1 hour'` })
      .where(eq(rides.orderId, first.orderId));

    const res = await http
      .get('/rides')
      .set('authorization', r.auth)
      .expect(200);

    // One order's cars share their age, so they follow by id.
    expect(riderLiveRidesSchema.parse(res.body).rides).toEqual([
      ...[...ids].sort().map((rideId) => ({ rideId, orderId: first.orderId })),
      { rideId: accepted.id, orderId: accepted.orderId },
    ]);
  });
});
