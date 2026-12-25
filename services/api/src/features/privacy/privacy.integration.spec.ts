import { Logger } from '@nestjs/common';
import { drivers, rideOffers, rides, staffAccessLog, users } from '@taxi/db';
import {
  adminDriverDetailSchema,
  authSessionSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  type LatLng,
  type Ride,
  type UserRole,
} from '@taxi/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  approveDriver,
  createTestApp,
  insertUser,
  licenceDriver,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { AuthTokenService } from '../auth';
import { DispatchService } from '../dispatch';
import { StaffAccessLogSweeper } from './index';
import { StaffAccessLogRepository } from './staff-access-log.repository';

/**
 * The staff access log (#320, K11): one `staff_access_log` row per successful
 * staff read of personal data on a `@StaffAccess` route, none for a refused
 * one, and the 365-day purge.
 *
 * The table is shared by every suite that hits a decorated route, so every
 * query here is filtered by an actor this file created, and every case uses a
 * FRESH staff user: "exactly one row" holds only for an actor that did
 * nothing else.
 *
 * `+371420` is this spec file's E.164 range — see phoneFor().
 */
const p = (n: number) => phoneFor('+371420', n);

/** Inside centre, clear of queue-mode zones — see the lifecycle spec. */
const CENTRE_PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};
const NEAR_PICKUP: LatLng = {
  lat: CENTRE_PICKUP.location.lat + 0.001,
  lng: CENTRE_PICKUP.location.lng,
};
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

const DAY_MS = 86_400_000;

describe('staff access log (#320, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let dispatch: DispatchService;
  let cityId: string;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];

  // Every phone this file mints comes from one counter, so no two cases share
  // a user — and no case shares an actor with another.
  let phoneSeq = 0;
  const nextPhone = () => p(++phoneSeq);

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    dispatch = ctx.app.get(DispatchService);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  // Scoped to THIS file's drivers and rides — spec files share one database.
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

  /** A fresh user with a token; staff roles have no sign-in, so the row is inserted. */
  async function actor(role: UserRole) {
    const phone = nextPhone();
    const user = await insertUser(ctx.db, { phone, role });
    const { accessToken } = await tokens.issue({ id: user.id, role });
    return { id: user.id, phone, auth: `Bearer ${accessToken}` };
  }

  /** A driver an admin can open: `licenceDriver` creates the `drivers` row. */
  async function adminVisibleDriver() {
    const d = await actor('driver');
    await licenceDriver(ctx.db, d.id);
    return d;
  }

  const rowsFor = (actorId: string) =>
    ctx.db
      .select()
      .from(staffAccessLog)
      .where(eq(staffAccessLog.actorId, actorId));

  /** The one row an actor's single read wrote — fails unless there is exactly one. */
  async function onlyRowFor(actorId: string) {
    const rows = await rowsFor(actorId);
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  // ---- T1 ----

  it('T1 writes one row for an admin opening a driver, naming the driver and the route template (expected)', async () => {
    const admin = await actor('admin');
    const driver = await adminVisibleDriver();

    const res = await http
      .get(`/admin/drivers/${driver.id}`)
      .set('authorization', admin.auth)
      .expect(200);
    // The premise: the handler really returned the driver.
    expect(adminDriverDetailSchema.parse(res.body).userId).toBe(driver.id);

    const row = await onlyRowFor(admin.id);
    expect(row.subjectId).toBe(driver.id);
    expect(row.route).toBe('GET /admin/drivers/:id');
    expect(row.accessedAt).toBeInstanceOf(Date);
  });

  // ---- T2: the other seven decorated routes ----

  it.each([
    ['admin', 'GET /admin/drivers', '/admin/drivers'],
    ['dispatcher', 'GET /dispatch/board', '/dispatch/board'],
    ['dispatcher', 'GET /dispatch/drivers', '/dispatch/drivers'],
    ['dispatcher', 'GET /customers/venues', '/customers/venues'],
  ] as const)(
    'T2 writes one row with no subject for a %s list read on %s (expected)',
    async (role, route, path) => {
      const staff = await actor(role);

      await http.get(path).set('authorization', staff.auth).expect(200);

      const row = await onlyRowFor(staff.id);
      expect(row.subjectId).toBeNull();
      expect(row.route).toBe(route);
    },
  );

  it('T2 writes one row naming the found user for a lookup of a known phone (expected)', async () => {
    const dina = await actor('dispatcher');
    const caller = await actor('rider');

    const res = await http
      .get('/customers/lookup')
      .query({ phone: caller.phone })
      .set('authorization', dina.auth)
      .expect(200);
    expect((res.body as { userId: string }).userId).toBe(caller.id);

    const row = await onlyRowFor(dina.id);
    expect(row.subjectId).toBe(caller.id);
    expect(row.route).toBe('GET /customers/lookup');
  });

  it('T2 writes one row with no subject for a lookup that finds nobody (edge)', async () => {
    const dina = await actor('dispatcher');
    const unknown = nextPhone();

    const res = await http
      .get('/customers/lookup')
      .query({ phone: unknown })
      .set('authorization', dina.auth)
      .expect(200);
    // Nest answers a `null` return with an empty body (see the customers spec).
    expect(res.text).toBe('');

    const row = await onlyRowFor(dina.id);
    expect(row.subjectId).toBeNull();
    expect(row.route).toBe('GET /customers/lookup');
  });

  it("T2 writes one row naming the customer's user for POST /customers (expected)", async () => {
    const dina = await actor('dispatcher');
    const venuePhone = nextPhone();

    await http
      .post('/customers')
      .set('authorization', dina.auth)
      .send({ phone: venuePhone, label: 'Hotel Roma', isVenue: true })
      .expect(201);

    // Against the database's user for that phone, not the response body.
    const [user] = await ctx.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phone, venuePhone));
    expect(user).toBeDefined();

    const row = await onlyRowFor(dina.id);
    expect(row.subjectId).toBe(user!.id);
    expect(row.route).toBe('POST /customers');
  });

  // ---- pickup PIN set-up, as in `ride-pickup-pin.integration.spec.ts` ----

  async function signIn(phone: string, role: 'rider' | 'driver') {
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    return authSessionSchema.parse(res.body);
  }

  // `SA`: plates are unique across the shared test DB, and every other spec
  // file owns its own prefix.
  let plateSeq = 0;
  const nextPlate = () => `SA${String(++plateSeq).padStart(4, '0')}`;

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
    await approveDriver(ctx.db, id);
    await http
      .put('/drivers/me/status')
      .set('authorization', auth)
      .send({ status: 'online' })
      .expect(200);

    await ctx.locations.markOnline(cityId, id, Date.now());
    await ctx.locations.record(cityId, id, NEAR_PICKUP, Date.now());
    usedDrivers.push(id);
    return { id, auth };
  }

  /** Dispatches THIS ride only (never the sweeper — see the lifecycle spec). */
  async function accept(ride: Ride, driverAuth: string) {
    await dispatch.offerNext({
      id: ride.id,
      orderId: ride.orderId,
      riderId: ride.riderId,
      geozoneId: ride.geozoneId,
      request: ride.request,
      createdAt: ride.createdAt,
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
  }

  it('T2 writes one row naming the ride for a pickup PIN read (expected)', async () => {
    const booker = await actor('dispatcher');
    const d = await onlineDriver();
    const booked = await http
      .post('/dispatch/bookings')
      .set('authorization', booker.auth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        callerPhone: nextPhone(),
        pickup: CENTRE_PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
        options: { pickupPin: true },
      })
      .expect(201);
    const { ride } = rideCreatedSchema.parse(booked.body);
    createdRides.push(ride.id);
    await accept(ride, d.auth);
    for (const step of ['arriving', 'arrived'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', d.auth)
        .expect(201);
    }

    // A different dispatcher reads it, so her one row is this read's.
    const reader = await actor('dispatcher');
    await http
      .get(`/rides/${ride.id}/pickup-pin`)
      .set('authorization', reader.auth)
      .expect(200);

    const row = await onlyRowFor(reader.id);
    expect(row.subjectId).toBe(ride.id);
    expect(row.route).toBe('GET /rides/:rideId/pickup-pin');
  });

  // ---- T3 ----

  it("T3 keeps the queried phone out of every column of a lookup's row, found or not (edge)", async () => {
    const dina = await actor('dispatcher');
    const caller = await actor('rider');
    const unknown = nextPhone();

    for (const phone of [caller.phone, unknown]) {
      await http
        .get('/customers/lookup')
        .query({ phone })
        .set('authorization', dina.auth)
        .expect(200);
    }

    const rows = await rowsFor(dina.id);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      // The template, never `req.url`, which carries `?phone=`.
      expect(row.route).toBe('GET /customers/lookup');
      const all = JSON.stringify(row);
      for (const phone of [caller.phone, unknown]) {
        expect(all).not.toContain(phone.slice(1));
      }
    }
  });

  // ---- T4, T5: no row for a refused read or an undecorated route ----

  it('T4 writes no row when a guard, a pipe or the handler refuses the read (failure)', async () => {
    const driver = await adminVisibleDriver();
    const rider = await actor('rider');
    const admin = await actor('admin');

    // RolesGuard: a rider on an admin route.
    await http
      .get(`/admin/drivers/${driver.id}`)
      .set('authorization', rider.auth)
      .expect(403);
    // The `:id` pipe: not a uuid.
    await http
      .get('/admin/drivers/not-a-uuid')
      .set('authorization', admin.auth)
      .expect(400);
    // The handler itself: no such driver.
    await http
      .get(`/admin/drivers/${UNKNOWN_ID}`)
      .set('authorization', admin.auth)
      .expect(404);

    expect(await rowsFor(rider.id)).toHaveLength(0);
    expect(await rowsFor(admin.id)).toHaveLength(0);
  });

  it('T5 writes no row for an undecorated route — GET /drivers/me as a driver (edge)', async () => {
    const driver = await actor('driver');

    await http.get('/drivers/me').set('authorization', driver.auth).expect(200);

    expect(await rowsFor(driver.id)).toHaveLength(0);
  });

  // ---- T11 ----

  it('T11 fails the read with a 500 and no driver data when the row cannot be written (failure)', async () => {
    const admin = await actor('admin');
    const driver = await adminVisibleDriver();
    const repo = ctx.app.get(StaffAccessLogRepository);
    const record = jest
      .spyOn(repo, 'record')
      .mockRejectedValueOnce(new Error('staff_access_log down'));
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    try {
      const res = await http
        .get(`/admin/drivers/${driver.id}`)
        .set('authorization', admin.auth);

      // The premise: the handler succeeded and reached the write.
      expect(record).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(500);
      const body = JSON.stringify(res.body);
      expect(body).not.toContain(driver.id);
      expect(body).not.toContain(driver.phone);
      expect(adminDriverDetailSchema.safeParse(res.body).success).toBe(false);
    } finally {
      record.mockRestore();
      error.mockRestore();
    }
    expect(await rowsFor(admin.id)).toHaveLength(0);

    // The same read with the write working returns the driver — so the 500
    // above was the failed write, not a missing driver.
    const ok = await http
      .get(`/admin/drivers/${driver.id}`)
      .set('authorization', admin.auth)
      .expect(200);
    expect(adminDriverDetailSchema.parse(ok.body).userId).toBe(driver.id);
    expect(await rowsFor(admin.id)).toHaveLength(1);
  });

  // ---- T6, T7: the purge ----

  // In the PAST: `tick` deletes across the whole table, and a cutoff a year
  // before 2020 cannot reach a row any other case wrote today.
  const NOW_MS = Date.UTC(2020, 0, 1);

  it('T6 purges rows strictly older than 365 days and keeps the one exactly at the cutoff (expected + edge)', async () => {
    const actorId = randomUUID();
    const aged = (days: number) => new Date(NOW_MS - days * DAY_MS);
    await ctx.db.insert(staffAccessLog).values(
      [364, 365, 366].map((days) => ({
        actorId,
        subjectId: null,
        route: 'GET /admin/drivers',
        accessedAt: aged(days),
      })),
    );

    try {
      await ctx.app.get(StaffAccessLogSweeper).tick(NOW_MS);

      const left = (await rowsFor(actorId))
        .map((row) => row.accessedAt.getTime())
        .sort((a, b) => b - a);
      expect(left).toEqual([aged(364).getTime(), aged(365).getTime()]);
    } finally {
      await ctx.db
        .delete(staffAccessLog)
        .where(eq(staffAccessLog.actorId, actorId));
    }
  });

  it('T7 resolves and logs purge_failed at error level when the purge query fails (failure)', async () => {
    const repo = ctx.app.get(StaffAccessLogRepository);
    const purge = jest
      .spyOn(repo, 'purgeOlderThan')
      .mockRejectedValueOnce(new Error('db down'));
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    try {
      await expect(
        ctx.app.get(StaffAccessLogSweeper).tick(NOW_MS),
      ).resolves.toBeUndefined();
      expect(purge).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'privacy.staff_access.purge_failed',
        }),
      );
    } finally {
      purge.mockRestore();
      error.mockRestore();
    }
  });
});
