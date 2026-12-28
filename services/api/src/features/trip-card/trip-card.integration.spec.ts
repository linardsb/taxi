import { carriers, drivers, rides, users, vehicles } from '@taxi/db';
import {
  IDEMPOTENCY_KEY_HEADER,
  RIDE_STATUSES,
  isTerminal,
  rideCreatedSchema,
  type Ride,
  type RideStatus,
  type UserRole,
} from '@taxi/shared';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  approveDriver,
  createTestApp,
  insertPastRide,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { AuthTokenService } from '../auth';

/**
 * The rider's trip card (#326, K8). Every ride here is assigned by a
 * dispatcher, so no driver has to be online.
 *
 * `+371470` is this spec file's E.164 range and `TC` its plate prefix: spec
 * files share one database.
 */
const p = (n: number) => phoneFor('+371470', n);

const PICKUP = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
const DESTINATION = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};

describe('GET /rides/:rideId/trip-card (#326, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let dina: Awaited<ReturnType<typeof actor>>;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];
  let phoneSeq = 0;
  let plateSeq = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    dina = await actor('dispatcher');
  });

  // Only this file's rows, and only a ride a case left open.
  afterEach(async () => {
    const driverIds = usedDrivers.splice(0);
    if (driverIds.length) {
      await ctx.db
        .update(drivers)
        .set({ status: 'offline' })
        .where(inArray(drivers.userId, driverIds));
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

  async function actor(role: UserRole) {
    const user = await insertUser(ctx.db, { phone: p(++phoneSeq), role });
    const { accessToken } = await tokens.issue({ id: user.id, role });
    return { id: user.id, auth: `Bearer ${accessToken}` };
  }

  /** A licensed driver with a car, and what the card should say of them. */
  async function driver(displayName: string) {
    const d = await actor('driver');
    const plate = `TC${String(++plateSeq).padStart(4, '0')}`;
    await ctx.db.insert(drivers).values({ userId: d.id });
    await ctx.db.insert(vehicles).values({
      driverId: d.id,
      plate,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      passengerSeats: 4,
    });
    await ctx.db.update(users).set({ displayName }).where(eq(users.id, d.id));
    await approveDriver(ctx.db, d.id);
    const [record] = await ctx.db
      .select({
        carrierId: drivers.carrierId,
        registerNumber: drivers.taxiRegisterNumber,
        carrierName: carriers.legalName,
        carrierRegisterNumber: carriers.registerNumber,
      })
      .from(drivers)
      .innerJoin(carriers, eq(carriers.id, drivers.carrierId))
      .where(eq(drivers.userId, d.id));
    // A name of its own: the harness gives every carrier the same one.
    const carrierName = `Pārvadātājs ${plate} SIA`;
    await ctx.db
      .update(carriers)
      .set({ legalName: carrierName })
      .where(eq(carriers.id, record!.carrierId!));
    usedDrivers.push(d.id);
    return {
      ...d,
      carrierId: record!.carrierId!,
      assigned: {
        driverId: d.id,
        carrierName,
        carrierRegisterNumber: record!.carrierRegisterNumber,
        driverName: displayName,
        driverPhotoUrl: null,
        driverRegisterNumber: record!.registerNumber!,
        plate,
      },
    };
  }

  async function book(riderAuth: string): Promise<Ride> {
    const res = await http
      .post('/rides')
      .set('authorization', riderAuth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        pickup: PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
      })
      .expect(201);
    const { ride } = rideCreatedSchema.parse(res.body);
    createdRides.push(ride.id);
    return ride;
  }

  const dispatchTo = (
    verb: 'assign' | 'reassign',
    rideId: string,
    driverId: string,
  ) =>
    http
      .post(`/dispatch/rides/${rideId}/${verb}`)
      .set('authorization', dina.auth)
      .send({ driverId })
      .expect(201);

  const readCard = (rideId: string, auth: string) =>
    http.get(`/rides/${rideId}/trip-card`).set('authorization', auth);

  const setStatus = (rideId: string, status: RideStatus) =>
    ctx.db.update(rides).set({ status }).where(eq(rides.id, rideId));

  /** Everything on the card but the driver, for a `standard` ride. */
  const expectedCard = (ride: Ride) => ({
    pickup: PICKUP.address,
    destination: DESTINATION.address,
    totalCents: ride.quote!.totalCents,
    rates: {
      baseCents: 200,
      perKmCents: 80,
      perMinuteCents: 15,
      minimumFareCents: 350,
    },
    complaintsEmail: 'placeholder-sudzibas@example.invalid',
  });

  it('T1 gives an accepted ride its carrier, driver, car, price, rates and addresses, and nothing else (expected)', async () => {
    const r = await actor('rider');
    const d = await driver('Jānis Bērziņš');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, d.id);

    const res = await readCard(ride.id, r.auth).expect(200);

    // The raw body, whole: a person code or any other field would fail this.
    expect(res.body).toEqual({ ...expectedCard(ride), assigned: d.assigned });
  });

  it('T2 gives a ride with no driver yet everything but the driver (edge)', async () => {
    const r = await actor('rider');
    const ride = await book(r.auth);

    const res = await readCard(ride.id, r.auth).expect(200);

    expect(res.body).toEqual({ ...expectedCard(ride), assigned: null });
  });

  it("T3 answers one 404 for another rider's ride, an unknown one and one never priced, and 403 to a driver (failure)", async () => {
    const r = await actor('rider');
    const other = await actor('rider');
    const d = await driver('Jānis Bērziņš');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, d.id);
    const unpriced = await insertPastRide(ctx.db, r.id);

    const refusals = [
      await readCard(ride.id, other.auth).expect(404),
      await readCard(randomUUID(), r.auth).expect(404),
      await readCard(unpriced, r.auth).expect(404),
    ].map((res) => res.body as { message: string });

    expect(refusals[0]!.message).toBe('ride_not_found');
    expect(refusals[1]).toEqual(refusals[0]);
    expect(refusals[2]).toEqual(refusals[0]);
    await readCard(ride.id, d.auth).expect(403);
  });

  it('T4 names only the second driver after a reassignment (edge — a car swap)', async () => {
    const r = await actor('rider');
    const first = await driver('Jānis Bērziņš');
    const second = await driver('Anna Kalniņa');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, first.id);
    await dispatchTo('reassign', ride.id, second.id);

    const res = await readCard(ride.id, r.auth).expect(200);

    expect(res.body).toEqual({
      ...expectedCard(ride),
      assigned: second.assigned,
    });
  });

  it('T5 keeps the carrier the ride was accepted under, and says null for a missing name (edge)', async () => {
    const r = await actor('rider');
    const d = await driver('Jānis Bērziņš');
    const elsewhere = await driver('Anna Kalniņa');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, d.id);
    await ctx.db
      .update(drivers)
      .set({ carrierId: elsewhere.carrierId })
      .where(eq(drivers.userId, d.id));
    await ctx.db
      .update(users)
      .set({ displayName: null })
      .where(eq(users.id, d.id));

    const res = await readCard(ride.id, r.auth).expect(200);

    expect(res.body).toMatchObject({
      assigned: { ...d.assigned, driverName: null },
    });
  });

  it('T6 hides the driver once they cancel, though the ride keeps their id (failure)', async () => {
    const r = await actor('rider');
    const d = await driver('Jānis Bērziņš');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, d.id);
    await http
      .post(`/rides/${ride.id}/cancel`)
      .set('authorization', d.auth)
      .send({ reasonCode: 'driver_vehicle_problem' })
      .expect(201);
    const [row] = await ctx.db
      .select({ status: rides.status, driverId: rides.driverId })
      .from(rides)
      .where(eq(rides.id, ride.id));
    expect(row).toEqual({ status: 'cancelled_by_driver', driverId: d.id });

    const res = await readCard(ride.id, r.auth).expect(200);

    expect(res.body).toEqual({ ...expectedCard(ride), assigned: null });
  });

  it('T7 still names the driver of a settled ride (expected)', async () => {
    const r = await actor('rider');
    const d = await driver('Jānis Bērziņš');
    const ride = await book(r.auth);
    await dispatchTo('assign', ride.id, d.id);
    await setStatus(ride.id, 'settled');

    const res = await readCard(ride.id, r.auth).expect(200);

    expect(res.body).toEqual({ ...expectedCard(ride), assigned: d.assigned });
  });
});
