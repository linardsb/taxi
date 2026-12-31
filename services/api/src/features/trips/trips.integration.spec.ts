import { rideOffers, rides, users } from '@taxi/db';
import {
  authSessionSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  type LatLng,
  type RideCreated,
  type RiderTripPage,
  type TripDetail,
  type TripPage,
} from '@taxi/shared';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  approveDriver,
  createTestApp,
  insertPastRide,
  insertPastTrip,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { AuthTokenService } from '../auth';
import { DispatchService } from '../dispatch';

/**
 * `+371400` is this spec file's E.164 range — see phoneFor(). `users.phone` is
 * unique across a run, so a collision reuses another file's user and its ROLE.
 */
const p = (n: number) => phoneFor('+371400', n);

/** In the seeded zone "Rīgas centrs", which has no queue mode. */
const CENTRE = {
  location: { lat: 56.96, lng: 24.085 },
  address: 'Hanzas iela, Rīga',
};
/** In no seeded zone. */
const TEIKA = {
  location: { lat: 56.9712, lng: 24.18 },
  address: 'Teika, Rīga',
};

const near = (base: LatLng, dLat: number, dLng: number): LatLng => ({
  lat: base.lat + dLat,
  lng: base.lng + dLng,
});
const CLOSE = near(CENTRE.location, 0.001, 0);
const FARTHER = near(CENTRE.location, 0.01, 0.01);

const YESTERDAY = sql`now() - interval '1 day'`;

const LIST_KEYS = 'day fareCents id pickupArea reasonCode status time';
const DETAIL_KEYS =
  'day destination fareCents id pickup pickupArea reasonCode split status time';
const RIDER_KEYS = 'day destination fareCents id pickup status time';
const keysOf = (o: object) => Object.keys(o).sort().join(' ');

type Ride = RideCreated['ride'];
type Driver = { id: string; auth: string };

describe('driver trips (integration, #322)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let dispatch: DispatchService;
  let cityId: string;
  let dinaAuth: string;
  let pastRiderId: string;

  /** Every ride booked through a route — retired in afterEach. */
  const createdRides: string[] = [];
  const usedDrivers: string[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    dispatch = ctx.app.get(DispatchService);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;

    const d = await insertUser(ctx.db, { phone: p(90), role: 'dispatcher' });
    const { accessToken } = await ctx.app
      .get(AuthTokenService)
      .issue({ id: d.id, role: 'dispatcher' });
    dinaAuth = `Bearer ${accessToken}`;
    const r = await insertUser(ctx.db, { phone: p(91), role: 'rider' });
    pastRiderId = r.id;
  });

  afterEach(async () => {
    for (const driverId of usedDrivers.splice(0)) {
      await ctx.locations.markOffline(cityId, driverId);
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

  const get = (path: string, auth: string) =>
    http.get(path).set('authorization', auth);

  async function post(path: string, auth: string, body: object = {}) {
    return http
      .post(path)
      .set('authorization', auth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send(body)
      .expect(201);
  }

  async function signIn(n: number, role: 'rider' | 'driver'): Promise<Driver> {
    const phone = p(n);
    await http.post('/auth/otp/request').send({ phone, role }).expect(200);
    const code = ctx.sms.lastCodeFor(phone)!;
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code })
      .expect(200);
    const session = authSessionSchema.parse(res.body);
    const auth = `Bearer ${session.accessToken}`;
    // Provisions the `drivers` row — `ride_offers.driver_id` FKs it.
    if (role === 'driver') await get('/drivers/me', auth).expect(200);
    return { id: session.user.id, auth };
  }

  async function onlineDriver(n: number, location: LatLng) {
    const d = await signIn(n, 'driver');
    await post('/drivers/me/vehicles', d.auth, {
      plate: `TH${String(n).padStart(4, '0')}`,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      passengerSeats: 4,
      hasChildSeat: false,
    });
    await approveDriver(ctx.db, d.id);
    await http
      .put('/drivers/me/status')
      .set('authorization', d.auth)
      .send({ status: 'online' })
      .expect(200);
    await ctx.locations.markOnline(cityId, d.id, Date.now());
    await ctx.locations.record(cityId, d.id, location, Date.now());
    usedDrivers.push(d.id);
    return d;
  }

  async function bookVia(path: string, auth: string, over: object = {}) {
    const trip = { pickup: CENTRE, destination: TEIKA, paymentMethod: 'card' };
    const res = await post(path, auth, { ...trip, ...over });
    const { ride } = rideCreatedSchema.parse(res.body);
    createdRides.push(ride.id);
    return ride;
  }

  const book = async (n: number, over?: object) =>
    bookVia('/rides', (await signIn(n, 'rider')).auth, over);

  const offersOf = (rideId: string, driverId: string) =>
    ctx.db
      .select()
      .from(rideOffers)
      .where(
        and(eq(rideOffers.rideId, rideId), eq(rideOffers.driverId, driverId)),
      );

  /** ONE ride, never `DispatchSweeper.tick()` — that acts on every open ride. */
  async function offerTo(ride: Ride, driverId: string): Promise<string> {
    const { id, orderId, riderId, geozoneId, bookingChannel, createdAt } = ride;
    const awaiting = {
      id,
      orderId,
      riderId,
      geozoneId,
      bookingChannel,
      createdAt,
    };
    await dispatch.offerNext({ ...awaiting, request: ride.request });
    const offers = await offersOf(ride.id, driverId);
    const pending = offers.filter((o) => o.status === 'pending');
    expect(pending).toHaveLength(1);
    return pending[0]!.id;
  }

  async function offerAndAccept(ride: Ride, d: Driver) {
    const offerId = await offerTo(ride, d.id);
    await post(`/dispatch/offers/${offerId}/accept`, d.auth);
    return offerId;
  }

  const decline = (offerId: string, d: Driver) =>
    post(`/dispatch/offers/${offerId}/decline`, d.auth, {
      reasonCode: 'decline_too_far',
    });

  const cancel = (ride: Ride, d: Driver) =>
    post(`/rides/${ride.id}/cancel`, d.auth, {
      reasonCode: 'driver_vehicle_problem',
    });

  async function drive(ride: Ride, d: Driver) {
    for (const step of ['arriving', 'arrived', 'start', 'complete']) {
      await post(`/rides/${ride.id}/${step}`, d.auth);
    }
  }

  const pastRide = () => insertPastRide(ctx.db, pastRiderId);

  const pastTrip = (
    driverId: string,
    sentAt: Date | SQL,
    over?: Partial<typeof rideOffers.$inferInsert>,
  ) => insertPastTrip(ctx.db, pastRiderId, driverId, sentAt, over);

  /** The raw body, never a schema parse: zod would strip a leaked key. */
  async function list(d: Driver, before?: string) {
    const query = before ? `?before=${before}` : '';
    const res = await get(`/drivers/me/trips${query}`, d.auth).expect(200);
    const page = res.body as TripPage;
    const rows = page.trips.map((t) => [t.id, t.status, t.reasonCode]);
    return { page, rows, text: res.text };
  }

  const getTrip = (d: Driver, id: string) =>
    get(`/drivers/me/trips/${id}`, d.auth);

  async function open(d: Driver, id: string) {
    const res = await getTrip(d, id).expect(200);
    return { trip: res.body as TripDetail, text: res.text };
  }

  it('lists settled trips newest first and opens each by its id (expected)', async () => {
    const a = await signIn(1, 'driver');
    const old = await pastTrip(a.id, sql`now() - interval '80 days'`);
    const recent = await pastTrip(a.id, YESTERDAY);

    const { page, rows } = await list(a);
    expect(rows).toEqual([
      [recent, 'provided', null],
      [old, 'provided', null],
    ]);
    expect(page.nextBefore).toBeNull();
    expect((await open(a, recent)).trip.id).toBe(recent);
    expect((await open(a, old)).trip.id).toBe(old);
  });

  it('opens the window at Rīga midnight 92 calendar days ago, to the millisecond (edge)', async () => {
    const a = await signIn(2, 'driver');
    // In SQL: after a clock change, 92 * 24 h back is not local midnight.
    const midnight = sql`((now() at time zone 'Europe/Riga')::date - 92)::timestamp at time zone 'Europe/Riga'`;
    const inside = await pastTrip(a.id, midnight);
    const outside = await pastTrip(
      a.id,
      sql`(${midnight}) - interval '1 millisecond'`,
    );

    const { page, rows } = await list(a);
    expect(rows).toEqual([[inside, 'provided', null]]);
    expect(page.trips[0]!.time).toBe('00:00');
    await open(a, inside);
    await getTrip(a, outside).expect(404);
  });

  it('gives each driver their own refusal and reason on one ride (expected)', async () => {
    const a = await onlineDriver(3, CLOSE);
    const b = await onlineDriver(4, FARTHER);
    const ride = await book(50);
    const declined = await offerTo(ride, a.id);
    await decline(declined, a);
    const cancelled = await offerAndAccept(ride, b);
    await cancel(ride, b);

    const ofA = await list(a);
    expect(ofA.rows).toEqual([[declined, 'refused', 'decline_too_far']]);
    expect(ofA.page.trips[0]!.pickupArea).toBe('Rīgas centrs');
    expect((await list(b)).rows).toEqual([
      [cancelled, 'refused', 'driver_vehicle_problem'],
    ]);
  });

  it('never shows a later driver’s cancel reason on a decline without one (failure)', async () => {
    const a = await signIn(5, 'driver');
    const b = await onlineDriver(6, CLOSE);
    const ride = await book(51);
    // Inserted, not posted: the route is about to require a decline reason.
    const declined = await pastTrip(a.id, new Date(), {
      rideId: ride.id,
      status: 'declined',
      declineReason: null,
    });
    await offerAndAccept(ride, b);
    await cancel(ride, b);

    expect((await list(a)).rows).toEqual([[declined, 'refused', null]]);
    expect((await open(a, declined)).trip.reasonCode).toBeNull();
  });

  it('a reassigned ride is released for the first driver, provided for the second (expected)', async () => {
    const a = await onlineDriver(7, CLOSE);
    const b = await onlineDriver(8, FARTHER);
    const ride = await book(52);
    const accepted = await offerAndAccept(ride, a);
    await post(`/dispatch/rides/${ride.id}/reassign`, dinaAuth, {
      driverId: b.id,
    });
    await drive(ride, b);

    expect((await list(a)).rows).toEqual([[accepted, 'released', null]]);
    const ofB = (await list(b)).page.trips;
    expect(ofB.map((t) => t.status)).toEqual(['provided']);
  });

  it('never counts an expired or withdrawn card as a refusal (edge)', async () => {
    const a = await onlineDriver(9, CLOSE);
    const b = await onlineDriver(10, FARTHER);
    const first = await book(53);
    const expired = await offerTo(first, a.id);
    // The sweeper's own step for one overdue card, on this ride only.
    await dispatch.expireOffer({
      id: expired,
      rideId: first.id,
      driverId: a.id,
    });

    const second = await book(54);
    const card = await offerTo(second, a.id);
    const rideUrl = `/dispatch/rides/${second.id}`;
    await post(`${rideUrl}/assign`, dinaAuth, { driverId: a.id });
    await post(`${rideUrl}/reassign`, dinaAuth, { driverId: b.id });
    // B's reason must not appear on A's rows for the same ride.
    await cancel(second, b);
    const forced = (await offersOf(second.id, a.id)).find((o) => o.id !== card);

    expect((await list(a)).rows).toEqual([
      [forced!.id, 'released', null],
      [card, 'offered', null],
      [expired, 'offered', null],
    ]);
  });

  it('pages 51 trips without losing one of two sent at the same instant (edge)', async () => {
    const a = await signIn(11, 'driver');
    const b = await signIn(12, 'driver');
    const rideId = await pastRide();
    const newest = Date.now() - 86_400_000;
    const ids: string[] = [];
    for (let i = 0; i < 51; i++) {
      // Rows 50 and 51, the page edge, share one `sent_at`.
      const sentAt = new Date(newest - Math.min(i, 49) * 60_000);
      ids.push(await pastTrip(a.id, sentAt, { rideId }));
    }

    const one = (await list(a)).page;
    expect(one.trips).toHaveLength(50);
    expect(one.trips.slice(0, 49).map((t) => t.id)).toEqual(ids.slice(0, 49));
    expect(one.nextBefore).not.toBeNull();
    const two = (await list(a, one.nextBefore!)).page;
    expect(two.trips).toHaveLength(1);
    expect(two.nextBefore).toBeNull();
    // 51 rows equal to 51 distinct ids: none missing, none twice.
    const seen = [...one.trips, ...two.trips].map((t) => t.id);
    expect(seen.sort()).toEqual([...ids].sort());

    // Newer than all of A's, so an unscoped `before` would return A's trips.
    const foreign = await pastTrip(b.id, new Date(), { rideId });
    const none = (await list(a, foreign)).page;
    expect(none).toEqual({ trips: [], nextBefore: null });
    await get('/drivers/me/trips?before=not-a-uuid', a.auth).expect(400);
  });

  it('answers another driver’s trip like a missing one, and refuses a rider (failure)', async () => {
    const a = await signIn(13, 'driver');
    const b = await signIn(14, 'driver');
    const r = await signIn(55, 'rider');
    const ofB = await pastTrip(b.id, YESTERDAY);
    await open(b, ofB);

    const foreign = await getTrip(a, ofB).expect(404);
    const missing = await getTrip(a, randomUUID()).expect(404);
    expect(foreign.body).toMatchObject({ message: 'trip_not_found' });
    expect(foreign.body).toEqual(missing.body);
    await get('/drivers/me/trips', r.auth).expect(403);
    await getTrip(r, ofB).expect(403);
  });

  it('carries only the agreed fields: no rider, no note, no address in the list (failure)', async () => {
    const a = await onlineDriver(15, CLOSE);
    const callerName = 'Ilze Paraugs';
    const dispatcherNote = 'Klients ratiņkrēslā';
    const call = async (n: number) => {
      const caller = { callerPhone: p(n), callerName, dispatcherNote };
      const ride = await bookVia('/dispatch/bookings', dinaAuth, caller);
      // The absences below mean something only if the booking stored these.
      const [stored] = await ctx.db
        .select({ name: users.displayName, note: rides.dispatcherNote })
        .from(rides)
        .innerJoin(users, eq(users.id, rides.riderId))
        .where(eq(rides.id, ride.id));
      expect(stored).toEqual({ name: callerName, note: dispatcherNote });
      return ride;
    };
    const carried = await call(60);
    const provided = await offerAndAccept(carried, a);
    await drive(carried, a);
    const refused = await offerTo(await call(61), a.id);
    await decline(refused, a);

    const { page, rows, text } = await list(a);
    expect(rows).toEqual([
      [refused, 'refused', 'decline_too_far'],
      [provided, 'provided', null],
    ]);
    expect(keysOf(page)).toBe('nextBefore trips');
    expect(page.trips.map(keysOf)).toEqual([LIST_KEYS, LIST_KEYS]);
    expect(text).not.toContain(CENTRE.address);
    expect(text).not.toContain(TEIKA.address);

    const details = [await open(a, provided), await open(a, refused)];
    for (const { trip } of details) {
      expect(keysOf(trip)).toBe(DETAIL_KEYS);
      expect(trip.pickup).toBe(CENTRE.address);
      expect(trip.destination).toBe(TEIKA.address);
    }
    const all = [text, ...details.map((d) => d.text)].join('\n');
    for (const secret of [callerName, dispatcherNote, p(60), p(61)]) {
      expect(all).not.toContain(secret);
    }
  });

  it('shows the split of a provided trip only (expected)', async () => {
    const a = await signIn(16, 'driver');
    const provided = await pastTrip(a.id, YESTERDAY);
    const refused = await pastTrip(a.id, YESTERDAY, {
      status: 'declined',
      declineReason: 'decline_too_far',
    });

    const { page } = await list(a);
    expect(page.trips.map((t) => t.fareCents)).toEqual([1240, 1240]);
    const { trip } = await open(a, provided);
    expect(trip.fareCents).toBe(1240);
    expect(trip.split!.driverNetCents).toBe(1054);
    expect((await open(a, refused)).trip.split).toBeNull();
  });

  it('hides a trip until its ride ends, and names no area outside every zone (edge)', async () => {
    const a = await onlineDriver(17, near(TEIKA.location, 0.001, 0));
    const ride = await book(56, { pickup: TEIKA, destination: CENTRE });
    const expectHidden = async (id: string) => {
      expect((await list(a)).rows).toEqual([]);
      await getTrip(a, id).expect(404);
    };
    const offerId = await offerTo(ride, a.id);
    await expectHidden(offerId);
    await post(`/dispatch/offers/${offerId}/accept`, a.auth);
    await expectHidden(offerId);

    await drive(ride, a);
    const { page, rows } = await list(a);
    expect(rows).toEqual([[offerId, 'provided', null]]);
    expect(page.trips[0]!.pickupArea).toBeNull();
  });

  /** As `list`, for the rider's own history (#17): raw body, never a schema parse. */
  async function history(r: Driver, before?: string) {
    const query = before ? `?before=${before}` : '';
    const res = await get(`/riders/me/trips${query}`, r.auth).expect(200);
    const page = res.body as RiderTripPage;
    const rows = page.trips.map((t) => [t.id, t.status, t.fareCents]);
    return { page, rows };
  }

  const riderCancel = (ride: Ride, r: Driver) =>
    post(`/rides/${ride.id}/cancel`, r.auth, {
      reasonCode: 'rider_changed_plans',
    });

  it('#17 lists a rider’s settled rides newest first, with no time floor (expected)', async () => {
    const rider = await signIn(70, 'rider');
    const a = await signIn(18, 'driver');
    const old = await insertPastTrip(
      ctx.db,
      rider.id,
      a.id,
      sql`now() - interval '100 days'`,
    );
    const recent = await insertPastTrip(ctx.db, rider.id, a.id, YESTERDAY);

    const { page } = await history(rider);
    const trip = {
      status: 'provided',
      pickup: 'Hanzas iela, Rīga',
      destination: 'Teika, Rīga',
      fareCents: 1240,
    };
    expect(page.trips).toHaveLength(2);
    expect(page.trips[0]).toMatchObject({ id: recent, ...trip });
    expect(page.trips[1]).toMatchObject({ id: old, ...trip });
    expect(page.nextBefore).toBeNull();
  });

  it('#17 shows a ride once, after it ends, whoever declined it first (edge)', async () => {
    const rider = await signIn(71, 'rider');
    const a = await onlineDriver(19, CLOSE);
    const b = await onlineDriver(20, FARTHER);
    const ride = await bookVia('/rides', rider.auth);
    await decline(await offerTo(ride, a.id), a);
    const accepted = await offerAndAccept(ride, b);
    expect((await history(rider)).page.trips).toEqual([]);

    await drive(ride, b);
    const { rows } = await history(rider);
    expect(rows).toEqual([[accepted, 'provided', expect.any(Number)]]);
  });

  it('#17 shows a reassigned ride once, as the second driver’s cancel (edge)', async () => {
    const rider = await signIn(72, 'rider');
    const a = await onlineDriver(21, CLOSE);
    const b = await onlineDriver(22, FARTHER);
    const ride = await bookVia('/rides', rider.auth);
    await offerAndAccept(ride, a);
    await post(`/dispatch/rides/${ride.id}/reassign`, dinaAuth, {
      driverId: b.id,
    });
    await cancel(ride, b);

    const ofB = await offersOf(ride.id, b.id);
    expect(ofB).toHaveLength(1);
    expect((await history(rider)).rows).toEqual([
      [ofB[0]!.id, 'refused', null],
    ]);
  });

  it('#17 lists a rider’s own cancel only when a driver had taken the ride (edge)', async () => {
    const rider = await signIn(73, 'rider');
    const a = await onlineDriver(23, CLOSE);
    const taken = await bookVia('/rides', rider.auth);
    const accepted = await offerAndAccept(taken, a);
    await riderCancel(taken, rider);
    // Offered but not taken: without a card there would be no row to leave out.
    const untaken = await bookVia('/rides', rider.auth);
    await offerTo(untaken, a.id);
    await riderCancel(untaken, rider);

    expect((await history(rider)).rows).toEqual([
      [accepted, 'cancelled', null],
    ]);
  });

  it('#17 pages by the rider’s own trips only, and refuses a driver and a bad cursor (failure)', async () => {
    const rider = await signIn(74, 'rider');
    const a = await signIn(24, 'driver');
    const old = await insertPastTrip(
      ctx.db,
      rider.id,
      a.id,
      sql`now() - interval '2 days'`,
    );
    const recent = await insertPastTrip(ctx.db, rider.id, a.id, YESTERDAY);
    expect((await history(rider, recent)).rows).toEqual([
      [old, 'provided', 1240],
    ]);

    // Another rider's, newer than both: an unscoped `before` would return both.
    const foreign = await pastTrip(a.id, new Date());
    const none = (await history(rider, foreign)).page;
    expect(none).toEqual({ trips: [], nextBefore: null });
    await get('/riders/me/trips', a.auth).expect(403);
    await get('/riders/me/trips?before=x', rider.auth).expect(400);
  });

  it('#17 carries only the agreed fields to the rider (failure)', async () => {
    const rider = await signIn(75, 'rider');
    const a = await onlineDriver(25, CLOSE);
    const ride = await bookVia('/rides', rider.auth);
    await offerAndAccept(ride, a);
    await drive(ride, a);

    const { page } = await history(rider);
    expect(keysOf(page)).toBe('nextBefore trips');
    expect(page.trips.map(keysOf)).toEqual([RIDER_KEYS]);
  });
});
