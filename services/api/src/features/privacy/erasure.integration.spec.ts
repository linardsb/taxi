import {
  customers,
  drivers,
  erasureRequests,
  PROTECTED_TABLES,
  rideOffers,
  rides,
  savedPlaces,
  users,
} from '@taxi/db';
import {
  authSessionSchema,
  IDEMPOTENCY_KEY_HEADER,
  isTerminal,
  phoneSchema,
  RIDE_STATUSES,
  rideCreatedSchema,
  type LatLng,
  type Ride,
  type UserRole,
} from '@taxi/shared';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import {
  approveDriver,
  closeClients,
  connectClient,
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { AuthTokenService } from '../auth';
import { DispatchService } from '../dispatch';
import { TripCardService } from '../trip-card';
import { eraseRider } from './erase-rider';
import { reapplyErasures } from './reapply-erasures';

/**
 * A rider's erasure (#320 Part 2, GDPR art. 17): the admin route, what it
 * writes and never writes, the `rides_request_guard` trigger (migration
 * 0034), the erased rider's refused tokens, the 410 on an erased ride, and
 * the re-apply runner.
 *
 * Spec files share one database, so every query and hash here is scoped to
 * a rider, ride or user this file created.
 *
 * `+371450` is this spec file's E.164 range — see phoneFor().
 */
const p = (n: number) => phoneFor('+371450', n);

/** Centre only, as in the lifecycle spec: clear of the RIX queue zone. */
const CENTRE_PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};
const NEAR: LatLng = { lat: 56.961, lng: 24.085 };

const ERASED_PHONE = /^erased:[0-9a-f-]{36}$/;

describe('rider erasure (#320, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let dispatch: DispatchService;
  let cityId: string;
  let port: number;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];

  // One counter for every phone this file mints, so no two cases share a user.
  let phoneSeq = 0;
  const nextPhone = () => p(++phoneSeq);

  beforeAll(async () => {
    ctx = await createTestApp();
    port = (
      ctx.app.getHttpServer() as { address(): AddressInfo | null }
    ).address()!.port;
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    dispatch = ctx.app.get(DispatchService);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  afterEach(closeClients);

  // Scoped to THIS file's drivers and rides. Only a ride a case left open is
  // retired: a blanket status write would overwrite the settled rides.
  afterEach(async () => {
    const driverIds = usedDrivers.splice(0);
    for (const driverId of driverIds) {
      await ctx.locations.markOffline(cityId, driverId);
    }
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
    const rideIds = createdRides.splice(0);
    if (rideIds.length) {
      await ctx.db
        .update(rides)
        .set({ status: 'cancelled_by_system' })
        .where(
          and(
            inArray(rides.id, rideIds),
            notInArray(rides.status, RIDE_STATUSES.filter(isTerminal)),
          ),
        );
    }
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  // ---- fixtures ----

  async function signIn(phone: string, role: 'rider' | 'driver') {
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  /**
   * A signed-in rider with a card enrolled. Card-only since #317, and no
   * enrolment API exists before #321, so the refs are written directly, as
   * payments.integration does.
   */
  async function rider() {
    const phone = nextPhone();
    const session = await signIn(phone, 'rider');
    await ctx.db
      .update(users)
      .set({
        paymentCustomerRef: `cus_test_erasure_${phoneSeq}`,
        paymentInstrumentRef: `pm_test_erasure_${phoneSeq}`,
      })
      .where(eq(users.id, session.user.id));
    return {
      id: session.user.id,
      phone,
      token: session.accessToken,
      auth: `Bearer ${session.accessToken}`,
    };
  }

  /** Staff roles have no sign-in, so the row is inserted. */
  async function actor(role: UserRole) {
    const user = await insertUser(ctx.db, { phone: nextPhone(), role });
    const { accessToken } = await tokens.issue({ id: user.id, role });
    return { id: user.id, auth: `Bearer ${accessToken}` };
  }

  // `ER`: plates are unique across the shared test DB, and every other spec
  // file owns its own prefix.
  let plateSeq = 0;
  const nextPlate = () => `ER${String(++plateSeq).padStart(4, '0')}`;

  /** A licensed driver with a carded car, online near the pickup. */
  async function onlineDriver() {
    const session = await signIn(nextPhone(), 'driver');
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
    // After the car: `licenceDriver` cards only the cars that exist.
    await approveDriver(ctx.db, id);
    await http
      .put('/drivers/me/status')
      .set('authorization', auth)
      .send({ status: 'online' })
      .expect(200);
    await ctx.locations.markOnline(cityId, id, Date.now());
    await ctx.locations.record(cityId, id, NEAR, Date.now());
    usedDrivers.push(id);
    return { id, auth };
  }

  async function book(riderAuth: string): Promise<Ride> {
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

  /** A ride the rider booked and cancelled: terminal, never dispatched. */
  async function cancelledRide(riderAuth: string): Promise<Ride> {
    const ride = await book(riderAuth);
    await http
      .post(`/rides/${ride.id}/cancel`)
      .set('authorization', riderAuth)
      .send({ reasonCode: 'rider_other', reasonText: 'changed my mind' })
      .expect(201);
    return ride;
  }

  /** Booked, offered to this ride only, accepted and driven to `completed`. */
  async function completedRide(riderAuth: string, driverAuth: string) {
    const ride = await book(riderAuth);
    await dispatch.offerNext({
      id: ride.id,
      orderId: ride.orderId,
      riderId: ride.riderId,
      geozoneId: ride.geozoneId,
      request: ride.request,
      createdAt: ride.createdAt,
      bookingChannel: ride.bookingChannel,
    });
    const [offer] = await ctx.db
      .select()
      .from(rideOffers)
      .where(
        and(eq(rideOffers.rideId, ride.id), eq(rideOffers.status, 'pending')),
      );
    await http
      .post(`/dispatch/offers/${offer!.id}/accept`)
      .set('authorization', driverAuth)
      .expect(201);
    for (const step of ['arriving', 'arrived', 'start', 'complete'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', driverAuth)
        .expect(201);
    }
    return ride;
  }

  const settle = (rideId: string, driverAuth: string) =>
    http
      .post(`/rides/${rideId}/settle`)
      .set('authorization', driverAuth)
      .expect(201);

  /** A settled ride: completed, then settled by its driver. */
  async function settledRide(riderAuth: string) {
    const d = await onlineDriver();
    const ride = await completedRide(riderAuth, d.auth);
    await settle(ride.id, d.auth);
    return { ride, driver: d };
  }

  const erase = (userId: string, adminAuth: string) =>
    http
      .post(`/admin/riders/${userId}/erasure`)
      .set('authorization', adminAuth);

  const userRow = async (id: string) =>
    (await ctx.db.select().from(users).where(eq(users.id, id)))[0]!;

  const rideRow = async (id: string) =>
    (await ctx.db.select().from(rides).where(eq(rides.id, id)))[0]!;

  const erasureRowsFor = (userId: string) =>
    ctx.db
      .select()
      .from(erasureRequests)
      .where(eq(erasureRequests.userId, userId));

  /** The addresses gone, every other request key as it was. */
  const erasedRequest = (before: unknown) => ({
    ...(before as Record<string, unknown>),
    pickup: null,
    destination: null,
    stops: [],
  });

  // ---- T1 ----

  it('T1 erases the personal data on the user, the customer row and the saved places (expected)', async () => {
    const admin = await actor('admin');
    const r = await rider();
    await ctx.db
      .update(users)
      .set({
        displayName: 'Anna B.',
        email: 'anna@example.test',
        pushToken: 'ExponentPushToken[erasure-t1]',
      })
      .where(eq(users.id, r.id));
    const [customer] = await ctx.db
      .insert(customers)
      .values({ userId: r.id, label: 'Anna B. (regulārā)', notes: 'Purvciems' })
      .returning();
    await ctx.db.insert(savedPlaces).values({
      customerId: customer!.id,
      kind: 'pickup',
      address: 'Brīvības iela 1, Rīga',
      lat: 56.95,
      lng: 24.11,
    });

    // The premise: every field the erasure must clear holds a value.
    const before = await userRow(r.id);
    expect(before.displayName).not.toBeNull();
    expect(before.email).not.toBeNull();
    expect(before.pushToken).not.toBeNull();
    expect(phoneSchema.safeParse(before.phone).success).toBe(true);
    expect(
      await ctx.db
        .select()
        .from(savedPlaces)
        .where(eq(savedPlaces.customerId, customer!.id)),
    ).toHaveLength(1);

    const res = await erase(r.id, admin.auth).expect(201);

    const after = await userRow(r.id);
    expect(after.phone).not.toBe(before.phone);
    expect(after.phone).toMatch(ERASED_PHONE);
    expect(phoneSchema.safeParse(after.phone).success).toBe(false);
    expect(after.displayName).toBeNull();
    expect(after.email).toBeNull();
    expect(after.pushToken).toBeNull();

    const [cust] = await ctx.db
      .select()
      .from(customers)
      .where(eq(customers.id, customer!.id));
    expect(cust!.label).toBeNull();
    expect(cust!.notes).toBeNull();
    expect(
      await ctx.db
        .select()
        .from(savedPlaces)
        .where(eq(savedPlaces.customerId, customer!.id)),
    ).toHaveLength(0);

    const rows = await erasureRowsFor(r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.addressesErased).toBe(true);
    expect(res.body).toEqual({
      userId: r.id,
      erasedAt: rows[0]!.erasedAt.toISOString(),
      addressesErased: true,
      ridesErased: 0,
      cashRidesSkipped: 0,
    });
  });

  // ---- T2 ----

  /** Protected tables that hold per-ride rows: those with a `ride_id` column. */
  async function rideScopedProtectedTables(): Promise<string[]> {
    const names = PROTECTED_TABLES.map((t) => t.table);
    const result = await ctx.db.execute<{ table_name: string }>(
      sql`SELECT table_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND column_name = 'ride_id'
            AND table_name IN (${sql.join(
              names.map((n) => sql`${n}`),
              sql`, `,
            )})
          ORDER BY table_name`,
    );
    return result.rows.map((r) => r.table_name);
  }

  /** Row count and md5 over this file's rows of one table, in a fixed order. */
  async function digest(table: string, rideIds: string[]) {
    const ids = sql.join(
      rideIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const result = await ctx.db.execute<{ n: number; md5: string | null }>(
      sql`SELECT count(*)::int AS n,
                 md5(string_agg(t::text, '|' ORDER BY t::text)) AS md5
          FROM ${sql.identifier(table)} t
          WHERE t.ride_id IN (${ids})`,
    );
    return result.rows[0]!;
  }

  it('T2 nulls the addresses of a settled and a cancelled ride and leaves every protected row untouched (expected)', async () => {
    const admin = await actor('admin');
    const r = await rider();

    // A `completed` ride is NOT terminal (`completed → settled` remains), so
    // the erasure is refused while it waits for settlement.
    const d = await onlineDriver();
    const done = await completedRide(r.auth, d.auth);
    const refused = await erase(r.id, admin.auth).expect(409);
    expect(refused.body).toMatchObject({ message: 'rider_has_open_ride' });
    expect(await erasureRowsFor(r.id)).toHaveLength(0);
    expect((await userRow(r.id)).phone).toBe(r.phone);

    await settle(done.id, d.auth);
    const cancelled = await cancelledRide(r.auth);
    const rideIds = [done.id, cancelled.id];
    const settledBefore = await rideRow(done.id);
    const cancelledBefore = await rideRow(cancelled.id);
    expect(settledBefore.status).toBe('settled');
    expect(cancelledBefore.status).toBe('cancelled_by_rider');

    const tables = await rideScopedProtectedTables();
    // A filter that matched nothing would make the loop below vacuous.
    expect(tables).toEqual(['ride_events', 'ride_offers', 'ride_snapshots']);
    const before = new Map<string, string | null>();
    for (const table of tables) {
      const { n, md5 } = await digest(table, rideIds);
      // Two empty sets hash the same: the rider must have rows here first.
      expect({ table, hasRows: n >= 1 }).toEqual({ table, hasRows: true });
      before.set(table, md5);
    }

    const res = await erase(r.id, admin.auth).expect(201);
    expect(res.body).toMatchObject({
      userId: r.id,
      addressesErased: true,
      ridesErased: 2,
      cashRidesSkipped: 0,
    });

    for (const [ride, was] of [
      [done.id, settledBefore],
      [cancelled.id, cancelledBefore],
    ] as const) {
      const now = await rideRow(ride);
      expect(now.request).toEqual(erasedRequest(was.request));
      expect(now.riderId).toBe(r.id);
      expect(now.status).toBe(was.status);
    }

    for (const table of tables) {
      const { md5 } = await digest(table, rideIds);
      expect({ table, md5 }).toEqual({ table, md5: before.get(table) });
    }
  });

  // ---- T3 ----

  it('T3 keeps the ride addresses when ERASE_ADDRESSES is false and records that (edge)', async () => {
    const r = await rider();
    const ride = await cancelledRide(r.auth);
    const before = await rideRow(ride.id);
    const admin = await actor('admin');

    // Through the endpoint, so the app's flag is what reaches `eraseRider`.
    const env = ctx.app.get<Env>(APP_ENV);
    env.ERASE_ADDRESSES = false;
    let result: { ridesErased: number };
    try {
      result = (await erase(r.id, admin.auth).expect(201)).body as {
        ridesErased: number;
      };
    } finally {
      env.ERASE_ADDRESSES = true;
    }

    expect(result.ridesErased).toBe(0);
    expect((await rideRow(ride.id)).request).toEqual(before.request);
    // The rest of the erasure still happened.
    expect((await userRow(r.id)).phone).toMatch(ERASED_PHONE);
    const rows = await erasureRowsFor(r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.addressesErased).toBe(false);
  });

  // ---- T4 ----

  it('T4 refuses a dispatcher, an open ride, a non-rider, an unknown user and a non-uuid (failure)', async () => {
    const admin = await actor('admin');
    const dispatcher = await actor('dispatcher');
    const r = await rider();

    await erase(r.id, dispatcher.auth).expect(403);
    expect(await erasureRowsFor(r.id)).toHaveLength(0);

    await book(r.auth); // `requested`: open
    const open = await erase(r.id, admin.auth).expect(409);
    expect(open.body).toMatchObject({ message: 'rider_has_open_ride' });
    expect(await erasureRowsFor(r.id)).toHaveLength(0);
    expect((await userRow(r.id)).phone).toBe(r.phone);

    const driver = await actor('driver');
    const notRider = await erase(driver.id, admin.auth).expect(409);
    expect(notRider.body).toMatchObject({ message: 'not_a_rider' });
    expect(await erasureRowsFor(driver.id)).toHaveLength(0);

    const unknown = await erase(randomUUID(), admin.auth).expect(404);
    expect(unknown.body).toMatchObject({ message: 'rider_not_found' });

    await http
      .post('/admin/riders/not-a-uuid/erasure')
      .set('authorization', admin.auth)
      .expect(400);
  });

  // ---- T5 ----

  it('T5 refuses a direct write of rides.request outside an erasure (failure)', async () => {
    const r = await rider();
    const ride = await cancelledRide(r.auth);
    const before = await rideRow(ride.id);

    const err = await ctx.db
      .update(rides)
      .set({ request: erasedRequest(before.request) })
      .where(eq(rides.id, ride.id))
      .then(
        () => undefined,
        (e: unknown) => e,
      );

    // Drizzle wraps the driver's error (`DrizzleQueryError`) as `cause`.
    expect(err).toBeInstanceOf(Error);
    expect(((err as Error).cause as Error | undefined)?.message).toMatch(
      /^protected_record:/,
    );

    expect((await rideRow(ride.id)).request).toEqual(before.request);
  });

  // ---- T6 ----

  it("T6 refuses the erased rider's token on REST and the socket, and leaves another rider's working (failure)", async () => {
    const admin = await actor('admin');
    const r = await rider();
    const other = await rider();
    const ownRide = await cancelledRide(r.auth);
    const otherRide = await cancelledRide(other.auth);

    // The premise: the token works before the erasure, on both channels.
    await http
      .get(`/rides/${ownRide.id}`)
      .set('authorization', r.auth)
      .expect(200);
    (await connectClient(port, r.token)).close();

    await erase(r.id, admin.auth).expect(201);

    const refused = await http
      .get(`/rides/${ownRide.id}`)
      .set('authorization', r.auth)
      .expect(401);
    expect(refused.body).toMatchObject({ message: 'invalid_token' });
    await expect(connectClient(port, r.token)).rejects.toBeDefined();

    await http
      .get(`/rides/${otherRide.id}`)
      .set('authorization', other.auth)
      .expect(200);
    await expect(connectClient(port, other.token)).resolves.toBeDefined();
  });

  // ---- T7 ----

  it('T7 answers 410 ride_erased to the driver read, the public tracking page and the trip card of an erased ride (expected)', async () => {
    const admin = await actor('admin');
    const r = await rider();
    const { ride, driver } = await settledRide(r.auth);
    const token = (await rideRow(ride.id)).trackingToken!;
    expect(token).toBeTruthy();

    // The premise: both reads answer something other than `ride_erased`.
    await http
      .get(`/rides/${ride.id}`)
      .set('authorization', driver.auth)
      .expect(200);
    const trackBefore = await http.get(`/track/${token}`);
    expect((trackBefore.body as { message?: string }).message).not.toBe(
      'ride_erased',
    );

    await erase(r.id, admin.auth).expect(201);

    const driverRead = await http
      .get(`/rides/${ride.id}`)
      .set('authorization', driver.auth)
      .expect(410);
    expect(driverRead.body).toMatchObject({ message: 'ride_erased' });
    const track = await http.get(`/track/${token}`).expect(410);
    expect(track.body).toMatchObject({ message: 'ride_erased' });
    // The trip card (#326) has no caller that reaches it for an erased rider,
    // whose token is refused, so its service is asked directly.
    await expect(
      ctx.app.get(TripCardService).forRider(r.id, ride.id),
    ).rejects.toMatchObject({ status: 410, message: 'ride_erased' });
  });

  // ---- T8 ----

  it("T8 re-applies a file's erasure, keeping its erased_at, idempotently, and skips an unknown user (expected + edge)", async () => {
    const r = await rider();
    const ride = await cancelledRide(r.auth);
    const rideBefore = await rideRow(ride.id);
    // Non-zero milliseconds, so a truncation to seconds would show.
    const erasedAt = new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 678));
    const unknownId = randomUUID();
    const file = [
      { userId: r.id, erasedAt, addressesErased: true },
      { userId: unknownId, erasedAt, addressesErased: true },
    ];
    // The premise: no table row, and the rider not yet erased.
    expect(await erasureRowsFor(r.id)).toHaveLength(0);
    expect((await userRow(r.id)).phone).toBe(r.phone);

    const first = await reapplyErasures(ctx.db, file);

    // `applied` counts every row in the shared table: only ours are checked.
    expect(first.skippedUnknownUser).toBe(1);
    const erasedPhone = (await userRow(r.id)).phone;
    expect(erasedPhone).toMatch(ERASED_PHONE);
    const rows = await erasureRowsFor(r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.erasedAt.getTime()).toBe(erasedAt.getTime());
    expect(rows[0]!.addressesErased).toBe(true);
    expect((await rideRow(ride.id)).request).toEqual(
      erasedRequest(rideBefore.request),
    );
    expect(await erasureRowsFor(unknownId)).toHaveLength(0);

    const second = await reapplyErasures(ctx.db, file);

    expect(second.skippedUnknownUser).toBe(1);
    expect((await userRow(r.id)).phone).toBe(erasedPhone);
    const again = await erasureRowsFor(r.id);
    expect(again).toHaveLength(1);
    expect(again[0]!.erasedAt.getTime()).toBe(erasedAt.getTime());
  });

  // ---- T9 ----

  it('T9 erasing twice keeps one row, the first erased_at and the first phone token (edge)', async () => {
    const admin = await actor('admin');
    const r = await rider();

    const first = await erase(r.id, admin.auth).expect(201);
    const phone = (await userRow(r.id)).phone;
    const [row] = await erasureRowsFor(r.id);

    const second = await erase(r.id, admin.auth).expect(201);

    expect((await userRow(r.id)).phone).toBe(phone);
    const rows = await erasureRowsFor(r.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.erasedAt.getTime()).toBe(row!.erasedAt.getTime());
    expect((second.body as { erasedAt: string }).erasedAt).toBe(
      (first.body as { erasedAt: string }).erasedAt,
    );
  });

  // ---- T11 ----

  it('T11 leaves a live ride alone and counts it when erasing directly (edge)', async () => {
    const r = await rider();
    const ride = await book(r.auth);
    const before = await rideRow(ride.id);
    expect(before.status).toBe('requested');

    const result = await ctx.db.transaction((tx) =>
      eraseRider(tx, r.id, { eraseAddresses: true }),
    );

    expect(result).toEqual({
      ridesErased: 0,
      cashRidesSkipped: 0,
      liveRidesSkipped: 1,
    });
    expect((await rideRow(ride.id)).request).toEqual(before.request);
  });
});
