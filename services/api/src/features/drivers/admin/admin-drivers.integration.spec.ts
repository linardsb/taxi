import { Logger } from '@nestjs/common';
import {
  approvalDecisions,
  drivers,
  rideOffers,
  rides,
  users,
  vehicles,
} from '@taxi/db';
import {
  adminDriverDetailSchema,
  adminDriverSummarySchema,
  adminVehicleSchema,
  authSessionSchema,
  dispatchRosterSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  vehicleSchema,
  type LatLng,
  type StatusDecision,
} from '@taxi/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  approveDriver,
  createTestApp,
  insertUser,
  licenceDriver,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { APP_ENV, type Env } from '../../../common/config/env.schema';
import { AuthTokenService } from '../../auth';
import { DispatchSweeper } from '../../dispatch/dispatch.sweeper';
import { AdminDriversRepository } from './admin-drivers.repository';

/** `+371340` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371340', n);

/** Inside centre only — the dispatch spec's auto-match pickup. */
const CENTRE_PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};
const NEAR_PICKUP: LatLng = { lat: 56.961, lng: 24.085 };
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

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

describe('admin drivers (#20, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let cityId: string;
  let tokens: AuthTokenService;
  let adminId: string;
  let adminAuth: string;
  let dispatcherAuth: string;
  let riderAuth: string;
  let riderId: string;

  const usedDrivers: string[] = [];
  const createdRides: string[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
    tokens = ctx.app.get(AuthTokenService);
    const bearer = async (
      n: number,
      role: 'admin' | 'dispatcher' | 'rider',
    ) => {
      const u = await insertUser(ctx.db, { phone: p(n), role });
      if (role === 'rider') riderId = u.id;
      if (role === 'admin') adminId = u.id;
      return `Bearer ${(await tokens.issue({ id: u.id, role })).accessToken}`;
    };
    adminAuth = await bearer(1, 'admin');
    dispatcherAuth = await bearer(2, 'dispatcher');
    riderAuth = await bearer(3, 'rider');
  });

  afterEach(async () => {
    const ids = usedDrivers.splice(0);
    for (const id of ids) await ctx.locations.markOffline(cityId, id);
    if (ids.length)
      await ctx.db
        .update(drivers)
        .set({ status: 'offline' })
        .where(inArray(drivers.userId, ids));
    if (createdRides.length)
      await ctx.db
        .update(rides)
        .set({ status: 'cancelled_by_system' })
        .where(inArray(rides.id, createdRides.splice(0)));
  });

  afterAll(async () => {
    jest.restoreAllMocks();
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
  const nextPlate = () => `AD${String(++plateSeq).padStart(4, '0')}`;

  /**
   * A self-registered driver with one car — `pending`, as sign-up leaves them
   * — whose carrier, licence data and card are on record (#319), so approval
   * is refused for nothing but the case under test.
   */
  async function pendingDriver(n: number) {
    const session = await signIn(p(n), 'driver');
    const auth = `Bearer ${session.accessToken}`;
    const res = await http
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
    await licenceDriver(ctx.db, session.user.id);
    usedDrivers.push(session.user.id);
    return { id: session.user.id, auth, car: vehicleSchema.parse(res.body) };
  }

  const goOnline = (auth: string) =>
    http
      .put('/drivers/me/status')
      .set('authorization', auth)
      .send({ status: 'online' });

  /** `PUT /admin/drivers/:id/approval` with any body — the schema's cases. */
  const putApproval = (id: string, body: object, auth = adminAuth) =>
    http
      .put(`/admin/drivers/${id}/approval`)
      .set('authorization', auth)
      .send(body);

  /** A decision with its reason (#319). */
  const decide = (
    id: string,
    decision: StatusDecision,
    reasonCode: string,
    auth = adminAuth,
    reasonText?: string,
  ) =>
    putApproval(
      id,
      {
        decision,
        reasonCode,
        ...(reasonText === undefined ? {} : { reasonText }),
      },
      auth,
    );

  const approve = (id: string) =>
    decide(id, 'approve', 'approve_checks_passed');
  const reject = (id: string) =>
    decide(id, 'reject', 'reject_requirements_not_met');
  const suspend = (id: string) =>
    decide(id, 'suspend', 'suspend_safety_concern');
  const reinstate = (id: string) =>
    decide(id, 'reinstate', 'reinstate_issue_resolved');

  /** A driver's `approval_decisions` rows, oldest first. */
  const decisionsOf = (driverId: string) =>
    ctx.db
      .select()
      .from(approvalDecisions)
      .where(eq(approvalDecisions.driverId, driverId))
      .orderBy(asc(approvalDecisions.seq));

  /** The decisions in an admin detail response, as the client parses them. */
  const historyIn = (res: request.Response) =>
    adminDriverDetailSchema.parse(res.body).decisions;

  const getDetail = (id: string) =>
    http
      .get(`/admin/drivers/${id}`)
      .set('authorization', adminAuth)
      .expect(200);

  /** The database's own clock, so `decided_at` is compared on one clock. */
  const dbNow = async () =>
    new Date(
      (
        await ctx.db.execute<{ now: string }>(
          sql`SELECT clock_timestamp()::text AS now`,
        )
      ).rows[0]!.now,
    );

  const rosterIds = async () =>
    dispatchRosterSchema
      .parse(
        (
          await http
            .get('/dispatch/drivers')
            .set('authorization', dispatcherAuth)
            .expect(200)
        ).body,
      )
      .drivers.map((x) => x.driverId);

  const row = async (id: string) =>
    (await ctx.db.select().from(drivers).where(eq(drivers.userId, id)))[0]!;

  /** An approved driver online in both stores, near the centre pickup. */
  async function onlineApprovedDriver(n: number) {
    const d = await pendingDriver(n);
    await approve(d.id).expect(200);
    await goOnline(d.auth).expect(200);
    await ctx.locations.markOnline(cityId, d.id, Date.now());
    await ctx.locations.record(cityId, d.id, NEAR_PICKUP, Date.now());
    return d;
  }

  it('refuses a pending driver online, then lets them on once approved (edge → expected, AC A2)', async () => {
    const d = await pendingDriver(10);

    const refused = await goOnline(d.auth).expect(409);
    expect(messageOf(refused)).toBe('driver_not_approved');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);

    // The review queue lists them with the plate and the tier they would bill at.
    const queue = await http
      .get('/admin/drivers?approval=pending')
      .set('authorization', adminAuth)
      .expect(200);
    const listed = adminDriverSummarySchema
      .array()
      .parse(queue.body)
      .find((s) => s.userId === d.id);
    expect(listed?.vehicles).toEqual([
      { plate: d.car.plate, category: 'standard' },
    ]);
    expect(listed?.phone).toBe(p(10));

    const approved = await approve(d.id).expect(200);
    expect(adminDriverDetailSchema.parse(approved.body).approvalStatus).toBe(
      'approved',
    );

    await goOnline(d.auth).expect(200);
    expect((await row(d.id)).status).toBe('online');
  });

  it('rejecting an online driver takes them offline in both stores (expected, AC A4)', async () => {
    const d = await onlineApprovedDriver(11);
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);

    const res = await reject(d.id).expect(200);
    const detail = adminDriverDetailSchema.parse(res.body);
    expect(detail.approvalStatus).toBe('rejected');
    expect(detail.status).toBe('offline');

    expect((await row(d.id)).status).toBe('offline');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
    // And they cannot put themselves back.
    expect(messageOf(await goOnline(d.auth).expect(409))).toBe(
      'driver_not_approved',
    );
  });

  it('a reject landing between go-online’s commit and its Redis write still ends offline (edge, PR #309 L1)', async () => {
    const d = await pendingDriver(22);
    await approve(d.id).expect(200);

    // Forces the interleaving: the go-online `UPDATE` has committed, and the
    // admin's whole reject runs before the driver's `markOnline` lands.
    const markOnline = ctx.locations.markOnline.bind(ctx.locations);
    const spy = jest
      .spyOn(ctx.locations, 'markOnline')
      .mockImplementationOnce(async (...args) => {
        await reject(d.id).expect(200);
        return markOnline(...args);
      });
    try {
      const res = await goOnline(d.auth).expect(409);
      expect(messageOf(res)).toBe('driver_not_approved');
    } finally {
      spy.mockRestore();
    }

    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
    expect((await row(d.id)).status).toBe('offline');
  });

  it('T7: refuses suspending or rejecting an on-ride driver, records nothing and leaves approval unchanged (failure, AC A4)', async () => {
    const d = await onlineApprovedDriver(12);
    await ctx.db
      .update(drivers)
      .set({ status: 'on_ride' })
      .where(eq(drivers.userId, d.id));
    // The set-up's approval is the one decision.
    expect(await decisionsOf(d.id)).toHaveLength(1);

    expect(messageOf(await suspend(d.id).expect(409))).toBe('driver_on_ride');
    expect(messageOf(await reject(d.id).expect(409))).toBe('driver_on_ride');
    const after = await row(d.id);
    expect(after.approvalStatus).toBe('approved');
    expect(after.status).toBe('on_ride');
    expect((await decisionsOf(d.id)).map((x) => x.decision)).toEqual([
      'approve',
    ]);
  });

  it('T7: refuses suspending or rejecting an OFFLINE driver who holds an accepted ride, records nothing (failure, #61 chain A)', async () => {
    // `drivers.status` says offline, so only the fresh rides-table read in
    // `setApproval` sees the ride.
    const d = await pendingDriver(17);
    await approve(d.id).expect(200);
    const [ride] = await ctx.db
      .insert(rides)
      .values({
        orderId: randomUUID(),
        status: 'accepted',
        riderId,
        driverId: d.id,
        request: {},
        paymentMethod: 'card',
        category: 'standard',
      })
      .returning({ id: rides.id });
    createdRides.push(ride!.id);
    expect((await row(d.id)).status).toBe('offline');

    expect(messageOf(await suspend(d.id).expect(409))).toBe('driver_on_ride');
    expect(messageOf(await reject(d.id).expect(409))).toBe('driver_on_ride');
    expect((await row(d.id)).approvalStatus).toBe('approved');
    expect((await decisionsOf(d.id)).map((x) => x.decision)).toEqual([
      'approve',
    ]);
  });

  it('T11: keeps a pending or suspended driver out of the force-assign roster (edge, AC A2, AC4)', async () => {
    const pending = await pendingDriver(18);
    const approved = await pendingDriver(19);
    const suspended = await pendingDriver(34);
    await approve(approved.id).expect(200);
    await approve(suspended.id).expect(200);
    // Listed while approved, so its absence below is the suspension's doing.
    expect(await rosterIds()).toContain(suspended.id);
    await suspend(suspended.id).expect(200);

    // Other specs' drivers may be listed too: membership, never equality.
    const ids = await rosterIds();
    expect(ids).toContain(approved.id);
    expect(ids).not.toContain(pending.id);
    expect(ids).not.toContain(suspended.id);
  });

  it('T6: refuses dispatcher and rider tokens (403) and anonymous (401) on every route (failure, AC A3)', async () => {
    const routes = [
      () => http.get('/admin/drivers'),
      () => http.get(`/admin/drivers/${UNKNOWN_ID}`),
      () => http.patch(`/admin/drivers/${UNKNOWN_ID}`).send({ isFemale: true }),
      () =>
        http
          .put(`/admin/drivers/${UNKNOWN_ID}/approval`)
          .send({ decision: 'approve', reasonCode: 'approve_checks_passed' }),
      () =>
        http.patch(`/admin/vehicles/${UNKNOWN_ID}`).send({ category: 'limo' }),
      () =>
        http
          .put(`/admin/vehicles/${UNKNOWN_ID}/approval`)
          .send({ decision: 'approve', reasonCode: 'approve_checks_passed' }),
      () => http.post(`/admin/vehicles/${UNKNOWN_ID}/retire`),
      () => http.get('/admin/vehicles/pending'),
    ];
    for (const route of routes) {
      // The message, not the status: `insufficient_role` is only the guard's.
      for (const auth of [dispatcherAuth, riderAuth]) {
        const res = await route().set('authorization', auth).expect(403);
        expect(messageOf(res)).toBe('insufficient_role');
      }
      await route().expect(401);
    }
  });

  it('category is the admin’s to set; a driver’s edit cannot change it (expected, AC A6)', async () => {
    const d = await pendingDriver(13);

    const set = await http
      .patch(`/admin/vehicles/${d.car.id}`)
      .set('authorization', adminAuth)
      .send({ category: 'limo' })
      .expect(200);
    expect(vehicleSchema.parse(set.body).category).toBe('limo');

    // An installed app still sending `category` has it stripped, not refused.
    const own = await http
      .patch(`/drivers/me/vehicles/${d.car.id}`)
      .set('authorization', d.auth)
      .send({ category: 'standard', make: 'Škoda' })
      .expect(200);
    const car = vehicleSchema.parse(own.body);
    expect(car.make).toBe('Škoda');
    expect(car.category).toBe('limo');

    // Category alone strips to an empty patch.
    await http
      .patch(`/drivers/me/vehicles/${d.car.id}`)
      .set('authorization', d.auth)
      .send({ category: 'standard' })
      .expect(400);
  });

  it('an admin vehicle patch cannot re-parent the car, even past the schema (edge, PR #309 L2)', async () => {
    const owner = await pendingDriver(20);
    const other = await pendingDriver(21);
    const repo = ctx.app.get(AdminDriversRepository);

    // Simulates `adminVehicleUpdateSchema` losing its `.omit()`: the
    // repository's allowlist is the guard that must still hold.
    const smuggled = { make: 'Škoda', driverId: other.id, id: randomUUID() };
    const car = await repo.updateVehicle(owner.car.id, smuggled);

    expect(car?.make).toBe('Škoda');
    expect(car?.id).toBe(owner.car.id);
    expect(await repo.vehicleOwner(owner.car.id)).toBe(owner.id);
  });

  it('sets and clears the commission override, distinct from absent (edge, AC A5)', async () => {
    const d = await pendingDriver(14);
    const patch = (body: object) =>
      http
        .patch(`/admin/drivers/${d.id}`)
        .set('authorization', adminAuth)
        .send(body)
        .expect(200);

    await patch({ commissionPctOverride: 0, displayName: 'Anna' });
    expect((await row(d.id)).commissionPctOverride).toBe(0);

    // A patch without the key leaves it.
    const kept = await patch({ isFemale: true });
    const detail = adminDriverDetailSchema.parse(kept.body);
    expect(detail.profile.commissionPctOverride).toBe(0);
    expect(detail.displayName).toBe('Anna');

    await patch({ commissionPctOverride: null });
    expect((await row(d.id)).commissionPctOverride).toBeNull();
  });

  it("retiring an online driver's only car takes them offline and hides it from the detail (expected, AC A5, #316)", async () => {
    const d = await onlineApprovedDriver(15);

    // The DELETE route is gone (#316).
    await http
      .delete(`/admin/vehicles/${d.car.id}`)
      .set('authorization', adminAuth)
      .expect(404);

    await http
      .post(`/admin/vehicles/${d.car.id}/retire`)
      .set('authorization', adminAuth)
      .expect(204);

    expect((await row(d.id)).status).toBe('offline');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
    const detail = await http
      .get(`/admin/drivers/${d.id}`)
      .set('authorization', adminAuth)
      .expect(200);
    expect((detail.body as { vehicles: unknown[] }).vehicles).toEqual([]);

    // A retired car is a record, not editable: it reads as not found.
    expect(
      messageOf(
        await http
          .patch(`/admin/vehicles/${d.car.id}`)
          .set('authorization', adminAuth)
          .send({ category: 'vip' })
          .expect(404),
      ),
    ).toBe('vehicle_not_found');
  });

  it('answers 404 with a code for an unknown driver or vehicle (failure)', async () => {
    const as = <T extends request.Test>(t: T) =>
      t.set('authorization', adminAuth).expect(404);

    expect(messageOf(await as(http.get(`/admin/drivers/${UNKNOWN_ID}`)))).toBe(
      'driver_not_found',
    );
    expect(
      messageOf(
        await as(
          http.put(`/admin/drivers/${UNKNOWN_ID}/approval`).send({
            decision: 'reject',
            reasonCode: 'reject_requirements_not_met',
          }),
        ),
      ),
    ).toBe('driver_not_found');
    expect(
      messageOf(
        await as(
          http.patch(`/admin/drivers/${UNKNOWN_ID}`).send({ isFemale: true }),
        ),
      ),
    ).toBe('driver_not_found');
    expect(
      messageOf(
        await as(
          http.patch(`/admin/vehicles/${UNKNOWN_ID}`).send({ category: 'vip' }),
        ),
      ),
    ).toBe('vehicle_not_found');
    expect(
      messageOf(await as(http.post(`/admin/vehicles/${UNKNOWN_ID}/retire`))),
    ).toBe('vehicle_not_found');
  });

  it.each([
    ['suspended', 33, suspend],
    ['rejected', 16, reject],
  ] as const)(
    'T10: refuses an accept from a driver %s while the offer was on screen (failure, AC A2, AC4)',
    async (_label, n, revoke) => {
      const d = await onlineApprovedDriver(n);
      const booked = await http
        .post('/rides')
        .set('authorization', riderAuth)
        .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
        .send({
          pickup: CENTRE_PICKUP,
          destination: DESTINATION,
          paymentMethod: 'card',
        })
        .expect(201);
      const { ride } = rideCreatedSchema.parse(booked.body);
      createdRides.push(ride.id);

      await ctx.app.get(DispatchSweeper).tick();
      const [offer] = await ctx.db
        .select()
        .from(rideOffers)
        .where(
          and(eq(rideOffers.rideId, ride.id), eq(rideOffers.status, 'pending')),
        );
      expect(offer?.driverId).toBe(d.id);

      await revoke(d.id).expect(200);
      expect((await row(d.id)).status).toBe('offline');

      const refused = await http
        .post(`/dispatch/offers/${offer!.id}/accept`)
        .set('authorization', d.auth)
        .expect(409);
      expect(messageOf(refused)).toBe('driver_not_approved');

      // The whole accept rolled back: the ride is still on offer and unassigned.
      const [after] = await ctx.db
        .select()
        .from(rides)
        .where(eq(rides.id, ride.id));
      expect(after!.status).toBe('offered');
      expect(after!.driverId).toBeNull();
    },
  );

  it('T2: an admin approves a pending driver with a reason — one decision with reason, admin and time; they go online (expected, AC1)', async () => {
    const d = await pendingDriver(23);
    expect(await decisionsOf(d.id)).toHaveLength(0);

    const before = await dbNow();
    const res = await approve(d.id).expect(200);
    const after = await dbNow();
    expect(adminDriverDetailSchema.parse(res.body).approvalStatus).toBe(
      'approved',
    );

    const rows = await decisionsOf(d.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      driverId: d.id,
      carrierId: null,
      vehicleId: null,
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: null,
      actorId: adminId,
    });
    expect(rows[0]!.decidedAt.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
    expect(rows[0]!.decidedAt.getTime()).toBeLessThanOrEqual(after.getTime());

    await goOnline(d.auth).expect(200);
    expect((await row(d.id)).status).toBe('online');
  });

  it('T3: suspending an online driver takes them offline in Postgres, Redis and the roster; reinstating lets them back on (expected, AC2)', async () => {
    const d = await onlineApprovedDriver(24);
    // Positive controls: every store has them before the suspension.
    expect((await row(d.id)).status).toBe('online');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(true);
    expect(await rosterIds()).toContain(d.id);

    const res = await suspend(d.id).expect(200);
    const detail = adminDriverDetailSchema.parse(res.body);
    expect(detail.approvalStatus).toBe('suspended');
    expect(detail.status).toBe('offline');

    const after = await row(d.id);
    expect(after.approvalStatus).toBe('suspended');
    expect(after.status).toBe('offline');
    expect(ctx.locations.isOnline(cityId, d.id)).toBe(false);
    expect(await rosterIds()).not.toContain(d.id);
    expect(messageOf(await goOnline(d.auth).expect(409))).toBe(
      'driver_not_approved',
    );

    const back = await reinstate(d.id).expect(200);
    expect(adminDriverDetailSchema.parse(back.body).approvalStatus).toBe(
      'approved',
    );
    await goOnline(d.auth).expect(200);
    expect((await row(d.id)).status).toBe('online');
    expect((await decisionsOf(d.id)).map((x) => x.decision)).toEqual([
      'approve',
      'suspend',
      'reinstate',
    ]);
  });

  it('T4: two identical concurrent approvals give one 200 and one 409, and one decision (edge — the row lock, AC2)', async () => {
    const d = await pendingDriver(25);
    expect((await row(d.id)).approvalStatus).toBe('pending');
    let inFlight: Promise<request.Response>[] = [];

    await ctx.db.transaction(async (tx) => {
      // Hold the driver's row lock so both requests are in flight together.
      await tx.execute(
        sql`SELECT user_id FROM drivers WHERE user_id = ${d.id} FOR UPDATE`,
      );
      // supertest sends on `.then`, so both are on the wire before we wait.
      inFlight = [approve(d.id).then((r) => r), approve(d.id).then((r) => r)];

      const deadline = Date.now() + 5_000;
      for (;;) {
        const { rows } = await ctx.db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database()
                AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND query ILIKE '%drivers%'`,
        );
        if (rows[0]!.n >= 2) break;
        if (Date.now() > deadline)
          throw new Error(
            `only ${rows[0]!.n} of 2 requests waited on the driver lock within 5 s`,
          );
        await new Promise((r) => setTimeout(r, 25));
      }
      // Returning commits and releases the lock.
    });
    const responses = await Promise.all(inFlight);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(messageOf(responses.find((r) => r.status === 409)!)).toBe(
      'decision_not_allowed',
    );
    expect(await decisionsOf(d.id)).toHaveLength(1);
    expect((await row(d.id)).approvalStatus).toBe('approved');
  });

  it('T5: a body without a reason, the old `{ status }` body, and `*_other` without a note are 400s that record nothing (failure, AC3)', async () => {
    const d = await pendingDriver(26);
    // The schema's other refusals are @taxi/shared's tests' (approval.test.ts).
    const bodies = [
      { decision: 'approve' },
      { status: 'pending' },
      { decision: 'reject', reasonCode: 'reject_other', reasonText: '   ' },
    ];
    for (const body of bodies) {
      const res = await putApproval(d.id, body);
      expect([JSON.stringify(body), res.status]).toEqual([
        JSON.stringify(body),
        400,
      ]);
    }
    expect(await decisionsOf(d.id)).toHaveLength(0);
    expect((await row(d.id)).approvalStatus).toBe('pending');

    // The same `reject_other` with its note goes through (edge).
    await decide(
      d.id,
      'reject',
      'reject_other',
      adminAuth,
      'Dokumenti nav derīgi',
    ).expect(200);
    const rows = await decisionsOf(d.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reasonText).toBe('Dokumenti nav derīgi');
  });

  it('T8: approving an approved driver or reinstating a pending one is a 409 decision_not_allowed that records nothing (failure)', async () => {
    const approved = await pendingDriver(30);
    await approve(approved.id).expect(200);
    const pending = await pendingDriver(31);

    expect(messageOf(await approve(approved.id).expect(409))).toBe(
      'decision_not_allowed',
    );
    expect(messageOf(await reinstate(pending.id).expect(409))).toBe(
      'decision_not_allowed',
    );
    // Suspending a pending driver is not a move either.
    expect(messageOf(await suspend(pending.id).expect(409))).toBe(
      'decision_not_allowed',
    );

    expect((await row(approved.id)).approvalStatus).toBe('approved');
    expect(await decisionsOf(approved.id)).toHaveLength(1);
    expect((await row(pending.id)).approvalStatus).toBe('pending');
    expect(await decisionsOf(pending.id)).toHaveLength(0);
  });

  it('T9: an admin token naming no user is a 401 invalid_token; the status does not change and no log line carries the note (failure, D6)', async () => {
    const d = await pendingDriver(32);
    const ghost = `Bearer ${(await tokens.issue({ id: randomUUID(), role: 'admin' })).accessToken}`;
    const note = 'Privāta piezīme 319-d';
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    try {
      const res = await decide(
        d.id,
        'approve',
        'approve_checks_passed',
        ghost,
        note,
      );
      expect(res.status).toBe(401);
      expect(messageOf(res)).toBe('invalid_token');
      // `inspect`, not `JSON.stringify`: an Error argument stringifies to `{}`.
      const logged = inspect(
        spies.map((s) => s.mock.calls),
        { depth: 10 },
      );
      expect(logged).not.toContain(note);
    } finally {
      for (const s of spies) s.mockRestore();
    }

    expect((await row(d.id)).approvalStatus).toBe('pending');
    expect(await decisionsOf(d.id)).toHaveLength(0);
  });

  describe('licence gate (#319): approve and reinstate', () => {
    const carrierOf = async (id: string) => (await row(id)).carrierId!;

    const expireCard = (carId: string) =>
      http
        .patch(`/admin/vehicles/${carId}`)
        .set('authorization', adminAuth)
        .send({ licenceCard: licence(rigaYesterday()) })
        .expect(200);

    /**
     * T2d: the refusal names `code`, records no decision and changes no
     * approval status.
     */
    async function expectRefused(
      id: string,
      decision: (id: string) => request.Test,
      code: string,
    ) {
      const before = await row(id);
      const decisionsBefore = (await decisionsOf(id)).length;

      const res = await decision(id).expect(409);
      expect(messageOf(res)).toBe(code);

      const after = await row(id);
      expect(after.approvalStatus).toBe(before.approvalStatus);
      expect(after.status).toBe(before.status);
      expect(await decisionsOf(id)).toHaveLength(decisionsBefore);
    }

    it('licence gate T2 + T2d (#319): approving with a carrier licence expired yesterday is a 409 carrier_licence_expired that records nothing (failure)', async () => {
      const d = await pendingDriver(50);
      await http
        .patch(`/admin/carriers/${await carrierOf(d.id)}`)
        .set('authorization', adminAuth)
        .send({ licence: licence(rigaYesterday()) })
        .expect(200);

      await expectRefused(d.id, approve, 'carrier_licence_expired');
      expect((await row(d.id)).approvalStatus).toBe('pending');
    });

    it('licence gate T2 + T2d (#319): approving with the only licence card expired yesterday is a 409 no_licensed_vehicle that records nothing (failure)', async () => {
      const d = await pendingDriver(51);
      await expireCard(d.car.id);

      await expectRefused(d.id, approve, 'no_licensed_vehicle');
      expect((await row(d.id)).approvalStatus).toBe('pending');
    });

    it('licence gate T2b + T2d (#319): approving with a register number but no person code is a 409 driver_licence_incomplete that records nothing (failure)', async () => {
      const d = await pendingDriver(53);
      // No route clears the person code alone: an absent `personCode` keeps
      // the stored one. Clear, then re-enter the licence without one.
      for (const licenceBody of [
        null,
        { registerNumber: 'TR-319043', documentRef: 'test-fixture' },
      ])
        await http
          .patch(`/admin/drivers/${d.id}`)
          .set('authorization', adminAuth)
          .send({ licence: licenceBody })
          .expect(200);
      const stored = await row(d.id);
      expect(stored.taxiRegisterNumber).toBe('TR-319043');
      expect(stored.personCodeEncrypted).toBeNull();

      await expectRefused(d.id, approve, 'driver_licence_incomplete');
    });

    it('licence gate T2b + T2d (#319): approving with a suspended carrier is a 409 carrier_not_active that records nothing (failure)', async () => {
      const d = await pendingDriver(54);
      await http
        .put(`/admin/carriers/${await carrierOf(d.id)}/approval`)
        .set('authorization', adminAuth)
        .send({ decision: 'suspend', reasonCode: 'suspend_documents_expired' })
        .expect(200);

      await expectRefused(d.id, approve, 'carrier_not_active');
    });

    it('licence gate T2b + T2d (#319): approving with no carrier linked is a 409 carrier_not_active that records nothing (failure)', async () => {
      const d = await pendingDriver(55);
      await http
        .patch(`/admin/drivers/${d.id}`)
        .set('authorization', adminAuth)
        .send({ carrierId: null })
        .expect(200);
      expect((await row(d.id)).carrierId).toBeNull();

      await expectRefused(d.id, approve, 'carrier_not_active');
    });

    it('licence gate T2c + T2d (#319): reinstating a suspended driver whose card expired yesterday is a 409 no_licensed_vehicle that records nothing (failure)', async () => {
      const d = await pendingDriver(56);
      await approve(d.id).expect(200);
      await suspend(d.id).expect(200);
      await expireCard(d.car.id);

      await expectRefused(d.id, reinstate, 'no_licensed_vehicle');
      expect((await row(d.id)).approvalStatus).toBe('suspended');
      expect((await decisionsOf(d.id)).map((x) => x.decision)).toEqual([
        'approve',
        'suspend',
      ]);
    });
  });

  it("T27: the harness's approveDriver approves only a still-pending driver; a suspended one stays suspended (edge, D4, AC8)", async () => {
    const d = await pendingDriver(35);

    // The pending case still goes through, with no decision: migration 0016's shape.
    await approveDriver(ctx.db, d.id);
    expect((await row(d.id)).approvalStatus).toBe('approved');
    expect(await decisionsOf(d.id)).toHaveLength(0);

    await suspend(d.id).expect(200);
    await approveDriver(ctx.db, d.id);

    expect((await row(d.id)).approvalStatus).toBe('suspended');
    expect((await decisionsOf(d.id)).map((x) => x.decision)).toEqual([
      'suspend',
    ]);
    expect(messageOf(await goOnline(d.auth).expect(409))).toBe(
      'driver_not_approved',
    );
  });

  it('H3: PUT, PATCH and GET each carry the one decision about this driver, and no other driver’s (expected)', async () => {
    const other = await pendingDriver(36);
    await approve(other.id).expect(200);
    expect(await decisionsOf(other.id)).toHaveLength(1);
    const d = await pendingDriver(37);

    const put = await approve(d.id).expect(200);
    const patched = await http
      .patch(`/admin/drivers/${d.id}`)
      .set('authorization', adminAuth)
      .send({ isFemale: true })
      .expect(200);
    const got = await getDetail(d.id);

    const [stored] = await decisionsOf(d.id);
    const expected = [
      {
        id: stored!.id,
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        reasonText: null,
        // The shared admin has no display name.
        actorName: null,
        decidedAt: stored!.decidedAt,
      },
    ];
    expect(historyIn(put)).toEqual(expected);
    expect(historyIn(patched)).toEqual(expected);
    expect(historyIn(got)).toEqual(expected);
  });

  it('H4: lists approve, suspend and reinstate newest first, the note on its own entry (expected)', async () => {
    const d = await pendingDriver(38);
    await approve(d.id).expect(200);
    await decide(
      d.id,
      'suspend',
      'suspend_safety_concern',
      adminAuth,
      'Sūdzība',
    ).expect(200);
    await reinstate(d.id).expect(200);

    const history = historyIn(await getDetail(d.id));
    expect(history.map((x) => [x.decision, x.reasonText])).toEqual([
      ['reinstate', null],
      ['suspend', 'Sūdzība'],
      ['approve', null],
    ]);
  });

  it('H5: orders by seq, not by time — the last row written is first though its time is oldest (edge)', async () => {
    const d = await pendingDriver(39);
    await approve(d.id).expect(200);
    const decidedAt = new Date('2020-01-01T00:00:00Z');
    await ctx.db.insert(approvalDecisions).values({
      driverId: d.id,
      decision: 'suspend',
      reasonCode: 'suspend_safety_concern',
      actorId: adminId,
      decidedAt,
    });

    const history = historyIn(await getDetail(d.id));
    expect(history.map((x) => x.decision)).toEqual(['suspend', 'approve']);
    expect(history[0]!.decidedAt).toEqual(decidedAt);
  });

  it('H6: names the admin who decided (expected)', async () => {
    const d = await pendingDriver(40);
    const dina = await insertUser(ctx.db, { phone: p(41), role: 'admin' });
    await ctx.db
      .update(users)
      .set({ displayName: 'Dina Ozola' })
      .where(eq(users.id, dina.id));
    const dinaAuth = `Bearer ${(await tokens.issue({ id: dina.id, role: 'admin' })).accessToken}`;

    const res = await decide(
      d.id,
      'approve',
      'approve_checks_passed',
      dinaAuth,
    ).expect(200);
    expect(historyIn(res)[0]?.actorName).toBe('Dina Ozola');
  });

  it('H7: a driver approved before decisions were recorded has an empty history (edge)', async () => {
    const d = await pendingDriver(42);
    await approveDriver(ctx.db, d.id);

    const detail = adminDriverDetailSchema.parse((await getDetail(d.id)).body);
    expect(detail.approvalStatus).toBe('approved');
    expect(detail.decisions).toEqual([]);
  });

  describe('vehicle approval (#323)', () => {
    /** `PUT /admin/vehicles/:id/approval` with any body. */
    const putCar = (carId: string, body: object, auth = adminAuth) =>
      http
        .put(`/admin/vehicles/${carId}/approval`)
        .set('authorization', auth)
        .send(body);
    const approveCar = (carId: string, auth = adminAuth) =>
      putCar(
        carId,
        { decision: 'approve', reasonCode: 'approve_checks_passed' },
        auth,
      );
    const rejectCar = (carId: string) =>
      putCar(carId, {
        decision: 'reject',
        reasonCode: 'reject_requirements_not_met',
      });

    const patchCar = (carId: string, body: object) =>
      http
        .patch(`/admin/vehicles/${carId}`)
        .set('authorization', adminAuth)
        .send(body)
        .expect(200);

    /** A car's `approval_decisions` rows, oldest first. */
    const carDecisionsOf = (carId: string) =>
      ctx.db
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.vehicleId, carId))
        .orderBy(asc(approvalDecisions.seq));

    /**
     * `POST /carrier/vehicles` writes a carrier's card on a new car only; these
     * drivers already have their car, so SQL marks it.
     */
    const markCarrierEntered = async (carId: string) => {
      const marked = await ctx.db
        .update(vehicles)
        .set({ licenceCardVerifiedBy: 'carrier_attestation' })
        .where(eq(vehicles.id, carId))
        .returning({ id: vehicles.id });
      expect(marked).toHaveLength(1);
    };

    /** `pendingDriver`, named to sort early so ROSTER_LIMIT cannot page them out. */
    async function rosterDriver(n: number) {
      const d = await pendingDriver(n);
      await ctx.db
        .update(users)
        .set({ displayName: `AAA vehicle approval ${n}` })
        .where(eq(users.id, d.id));
      return d;
    }

    const goOffline = (auth: string) =>
      http
        .put('/drivers/me/status')
        .set('authorization', auth)
        .send({ status: 'offline' })
        .expect(200);

    /** A named admin, so a decision's `actorName` is checked against a value. */
    async function namedAdmin(n: number, displayName: string) {
      const u = await insertUser(ctx.db, { phone: p(n), role: 'admin' });
      await ctx.db.update(users).set({ displayName }).where(eq(users.id, u.id));
      const { accessToken } = await tokens.issue({ id: u.id, role: 'admin' });
      return { id: u.id, auth: `Bearer ${accessToken}` };
    }

    it('T61 (#323): reject with a note, then approve — both recorded with reason, note and admin, on that car only (expected, AC1)', async () => {
      const d = await pendingDriver(60);
      const second = vehicleSchema.parse(
        (
          await http
            .post('/drivers/me/vehicles')
            .set('authorization', d.auth)
            .send({
              plate: nextPlate(),
              make: 'Toyota',
              model: 'Corolla',
              year: 2020,
              passengerSeats: 4,
            })
            .expect(201)
        ).body,
      );
      const dina = await namedAdmin(61, 'Dina Ozola');
      // The driver has a decision of their own, which no car may show.
      await approve(d.id).expect(200);

      const rejected = await putCar(
        d.car.id,
        {
          decision: 'reject',
          reasonCode: 'reject_other',
          reasonText: 'Bojāts numurs',
        },
        dina.auth,
      ).expect(200);
      expect(
        adminVehicleSchema
          .parse(rejected.body)
          .decisions.map((x) => x.decision),
      ).toEqual(['reject']);
      const approved = await approveCar(d.car.id, dina.auth).expect(200);

      const rows = await carDecisionsOf(d.car.id);
      expect(rows).toHaveLength(2);
      for (const r of rows)
        expect(r).toMatchObject({
          vehicleId: d.car.id,
          driverId: null,
          carrierId: null,
          actorId: dina.id,
        });

      const expected = [
        {
          id: rows[1]!.id,
          decision: 'approve',
          reasonCode: 'approve_checks_passed',
          reasonText: null,
          actorName: 'Dina Ozola',
          decidedAt: rows[1]!.decidedAt,
        },
        {
          id: rows[0]!.id,
          decision: 'reject',
          reasonCode: 'reject_other',
          reasonText: 'Bojāts numurs',
          actorName: 'Dina Ozola',
          decidedAt: rows[0]!.decidedAt,
        },
      ];
      const answer = adminVehicleSchema.parse(approved.body);
      expect(answer.id).toBe(d.car.id);
      expect(answer.decisions).toEqual(expected);

      const detail = adminDriverDetailSchema.parse(
        (await getDetail(d.id)).body,
      );
      expect(detail.vehicles).toHaveLength(2);
      const listed = (id: string) =>
        detail.vehicles.find((v) => v.id === id)?.decisions;
      expect(listed(d.car.id)).toEqual(expected);
      expect(listed(second.id)).toEqual([]);
      // Nor does the driver's own history gain the car's decisions.
      expect(detail.decisions.map((x) => x.reasonCode)).toEqual([
        'approve_checks_passed',
      ]);
    });

    it('T62 (#323): a car whose card the carrier entered counts only once approved — driver approval, go-online and the roster (failure → expected, AC2)', async () => {
      const d = await rosterDriver(62);
      await markCarrierEntered(d.car.id);

      expect(messageOf(await approve(d.id).expect(409))).toBe(
        'no_licensed_vehicle',
      );
      expect(await decisionsOf(d.id)).toHaveLength(0);
      expect(await rosterIds()).not.toContain(d.id);

      await approveCar(d.car.id).expect(200);

      await approve(d.id).expect(200);
      await goOnline(d.auth).expect(200);
      expect((await row(d.id)).status).toBe('online');
      expect(await rosterIds()).toContain(d.id);
    });

    it('T63 (#323): rejecting the car drops an online driver from the roster and refuses go-online; the newest decision by seq, not by time, brings them back (edge, AC2, D1)', async () => {
      const d = await rosterDriver(63);
      await markCarrierEntered(d.car.id);
      await approveCar(d.car.id).expect(200);
      await approve(d.id).expect(200);
      await goOnline(d.auth).expect(200);
      expect(await rosterIds()).toContain(d.id);

      await rejectCar(d.car.id).expect(200);
      expect(await rosterIds()).not.toContain(d.id);
      await goOffline(d.auth);
      expect(messageOf(await goOnline(d.auth).expect(409))).toBe(
        'licence_invalid',
      );

      // Written last, so the highest `seq`, but with the oldest time.
      await ctx.db.insert(approvalDecisions).values({
        vehicleId: d.car.id,
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        actorId: adminId,
        decidedAt: new Date('2020-01-01T00:00:00Z'),
      });
      expect(await rosterIds()).toContain(d.id);
      await goOnline(d.auth).expect(200);
    });

    it('T64 (#323): a rejected car never counts, though an admin entered its card, until an admin approves it (failure → expected, AC2)', async () => {
      const d = await rosterDriver(64);
      await approve(d.id).expect(200);
      await goOnline(d.auth).expect(200);
      expect(await rosterIds()).toContain(d.id);

      await rejectCar(d.car.id).expect(200);
      expect(await rosterIds()).not.toContain(d.id);
      await goOffline(d.auth);
      expect(messageOf(await goOnline(d.auth).expect(409))).toBe(
        'licence_invalid',
      );

      // A new card from an admin does not lift the rejection.
      const patched = adminVehicleSchema.parse(
        (await patchCar(d.car.id, { licenceCard: licence(rigaToday()) })).body,
      );
      expect(patched.licenceCard?.verifiedBy).toBe('admin_document_check');
      expect(patched.decisions.map((x) => x.decision)).toEqual(['reject']);
      expect(await rosterIds()).not.toContain(d.id);

      await approveCar(d.car.id).expect(200);
      expect(await rosterIds()).toContain(d.id);
      await goOnline(d.auth).expect(200);
    });

    it('T65 (#323): on an undecided car, a patch without the card leaves it the carrier’s; an admin’s new card counts without a decision (edge, AC2, D3)', async () => {
      const d = await rosterDriver(65);
      await approve(d.id).expect(200);
      await markCarrierEntered(d.car.id);

      const first = adminVehicleSchema.parse(
        (await patchCar(d.car.id, { category: 'limo' })).body,
      );
      expect(first.category).toBe('limo');
      expect(first.licenceCard?.verifiedBy).toBe('carrier_attestation');
      expect(await rosterIds()).not.toContain(d.id);

      const second = adminVehicleSchema.parse(
        (await patchCar(d.car.id, { licenceCard: licence(rigaToday()) })).body,
      );
      expect(second.licenceCard?.verifiedBy).toBe('admin_document_check');
      expect(second.decisions).toEqual([]);
      expect(await rosterIds()).toContain(d.id);
    });

    it('T66 (#323): a repeat, suspend, reinstate, no reason, an unknown car and a retired car are refused and record nothing (failure, AC1)', async () => {
      const d = await pendingDriver(66);
      await approveCar(d.car.id).expect(200);

      const notAllowed = [
        { decision: 'approve', reasonCode: 'approve_checks_passed' },
        // Allowed from `approved` for a driver, never for a car.
        { decision: 'suspend', reasonCode: 'suspend_safety_concern' },
        { decision: 'reinstate', reasonCode: 'reinstate_issue_resolved' },
      ];
      for (const body of notAllowed) {
        const res = await putCar(d.car.id, body);
        expect([body.decision, res.status, messageOf(res)]).toEqual([
          body.decision,
          409,
          'decision_not_allowed',
        ]);
      }
      await putCar(d.car.id, { decision: 'reject' }).expect(400);
      expect(messageOf(await rejectCar(UNKNOWN_ID).expect(404))).toBe(
        'vehicle_not_found',
      );
      expect((await carDecisionsOf(d.car.id)).map((x) => x.decision)).toEqual([
        'approve',
      ]);

      await http
        .post(`/admin/vehicles/${d.car.id}/retire`)
        .set('authorization', adminAuth)
        .expect((r) => expect(r.status).toBeLessThan(300));
      // `reject` is the move an approved car in service may take.
      expect(messageOf(await rejectCar(d.car.id).expect(404))).toBe(
        'vehicle_not_found',
      );
      expect((await carDecisionsOf(d.car.id)).map((x) => x.decision)).toEqual([
        'approve',
      ]);
    });

    it('T67 (#323): two identical concurrent approvals give one 200 and one 409, and one decision (edge — the row lock, AC1)', async () => {
      const d = await pendingDriver(67);
      let inFlight: Promise<request.Response>[] = [];

      await ctx.db.transaction(async (tx) => {
        // Hold the car's row lock so both requests are in flight together.
        await tx.execute(
          sql`SELECT id FROM vehicles WHERE id = ${d.car.id} FOR UPDATE`,
        );
        // supertest sends on `.then`, so both are on the wire before we wait.
        inFlight = [
          approveCar(d.car.id).then((r) => r),
          approveCar(d.car.id).then((r) => r),
        ];

        const deadline = Date.now() + 5_000;
        for (;;) {
          const { rows } = await ctx.db.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM pg_stat_activity
                WHERE datname = current_database()
                  AND pid <> pg_backend_pid()
                  AND wait_event_type = 'Lock'
                  AND query ILIKE '%vehicles%'`,
          );
          if (rows[0]!.n >= 2) break;
          if (Date.now() > deadline)
            throw new Error(
              `only ${rows[0]!.n} of 2 requests waited on the vehicle lock within 5 s`,
            );
          await new Promise((r) => setTimeout(r, 25));
        }
        // Returning commits and releases the lock.
      });
      const responses = await Promise.all(inFlight);

      expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(messageOf(responses.find((r) => r.status === 409)!)).toBe(
        'decision_not_allowed',
      );
      expect(await carDecisionsOf(d.car.id)).toHaveLength(1);
    });

    it('T68 (#323): a token naming no user is a 401 that records nothing; a real decision logs one event without its note (failure → expected, AC1, D8)', async () => {
      const d = await pendingDriver(68);
      const ghost = `Bearer ${(await tokens.issue({ id: randomUUID(), role: 'admin' })).accessToken}`;
      const note = 'Privāta piezīme 323-c';
      const body = {
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        reasonText: note,
      };
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(),
      );

      try {
        const res = await putCar(d.car.id, body, ghost);
        expect(res.status).toBe(401);
        expect(messageOf(res)).toBe('invalid_token');
        expect(await carDecisionsOf(d.car.id)).toHaveLength(0);

        await putCar(d.car.id, body).expect(200);
        // The note was sent and stored, so its absence below is the log's doing.
        expect(
          (await carDecisionsOf(d.car.id)).map((x) => x.reasonText),
        ).toEqual([note]);

        const calls = spies.map((s) => s.mock.calls);
        const events = calls
          .flat(2)
          .filter(
            (x: unknown) =>
              (x as { event?: string } | undefined)?.event ===
              'driver.vehicle.approval_changed',
          );
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          vehicleId: d.car.id,
          driverId: d.id,
          actorId: adminId,
          decision: 'approve',
          reasonCode: 'approve_checks_passed',
          from: 'pending',
          to: 'approved',
          at: expect.any(String) as string,
        });
        // `inspect`, not `JSON.stringify`: an Error argument stringifies to `{}`.
        expect(inspect(calls, { depth: 10 })).not.toContain(note);
      } finally {
        for (const s of spies) s.mockRestore();
      }
    });

    it('T89 (#323): refuses a card filled in for a plate the driver has since changed with 409 plate_changed and saves nothing; with the new plate it is stored (failure → expected)', async () => {
      const d = await pendingDriver(69);
      const card = licence(rigaToday());
      await patchCar(d.car.id, { licenceCard: card });
      const newPlate = nextPlate();
      const changed = await http
        .patch(`/drivers/me/vehicles/${d.car.id}`)
        .set('authorization', d.auth)
        .send({ plate: newPlate })
        .expect(200);
      expect(vehicleSchema.parse(changed.body)).toMatchObject({
        plate: newPlate,
        licenceCard: null,
      });

      const save = (expectedPlate: string) =>
        http
          .patch(`/admin/vehicles/${d.car.id}`)
          .set('authorization', adminAuth)
          .send({ category: 'limo', licenceCard: { ...card, expectedPlate } });
      const carRow = async () =>
        (
          await ctx.db
            .select({
              plate: vehicles.plate,
              category: vehicles.category,
              cardNumber: vehicles.licenceCardNumber,
              cardVerifiedBy: vehicles.licenceCardVerifiedBy,
            })
            .from(vehicles)
            .where(eq(vehicles.id, d.car.id))
        )[0];

      const refused = await save(d.car.plate);
      expect([refused.status, messageOf(refused)]).toEqual([
        409,
        'plate_changed',
      ]);
      expect(await carRow()).toEqual({
        plate: newPlate,
        category: 'standard',
        cardNumber: null,
        cardVerifiedBy: null,
      });

      await save(newPlate).expect(200);
      expect(await carRow()).toEqual({
        plate: newPlate,
        category: 'limo',
        cardNumber: card.number,
        cardVerifiedBy: 'admin_document_check',
      });
    });

    it('T90 (#323): saves a new plate and its card at once when expectedPlate is the old plate in any case; an unknown car is still a 404 (expected → failure)', async () => {
      const d = await pendingDriver(70);
      const card = licence(rigaToday());
      const newPlate = nextPlate();
      const expectedPlate = d.car.plate.toLowerCase();
      expect(expectedPlate).not.toBe(d.car.plate);

      const saved = await patchCar(d.car.id, {
        plate: newPlate,
        licenceCard: { ...card, expectedPlate },
      });
      // The raw body: a parse would strip an `expectedPlate` that came back.
      expect(saved.body).toMatchObject({ id: d.car.id, plate: newPlate });
      expect((saved.body as { licenceCard: unknown }).licenceCard).toEqual({
        ...card,
        verifiedBy: 'admin_document_check',
      });

      const unknown = await http
        .patch(`/admin/vehicles/${UNKNOWN_ID}`)
        .set('authorization', adminAuth)
        .send({ licenceCard: { ...card, expectedPlate } });
      expect([unknown.status, messageOf(unknown)]).toEqual([
        404,
        'vehicle_not_found',
      ]);
    });
  });
});
