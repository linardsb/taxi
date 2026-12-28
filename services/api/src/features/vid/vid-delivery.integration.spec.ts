import { ConsoleLogger, Logger, type LoggerService } from '@nestjs/common';
import {
  drivers,
  rideOffers,
  rides,
  rideSnapshots,
  vehicles,
  vidDeliveries,
} from '@taxi/db';
import {
  authSessionSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  type LatLng,
} from '@taxi/shared';
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import { bodyHash } from '../../../test/fake-vid';
import {
  approveDriver,
  createTestApp,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DispatchService } from '../dispatch';
import { DriverLicenceRepository } from '../drivers';
import { VidDeliverySweeper } from './vid-delivery.sweeper';
import { VidSnapshotService } from './vid-snapshot.service';

/** `+371421` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371421', n);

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

const SEC = 1000;
const MIN = 60 * SEC;

type LogFields = {
  event?: string;
  rideId?: string;
  deliveryId?: string;
  oldestDeliveryId?: string;
  ageSeconds?: number;
};

/**
 * The VID outbox sweeper (#327, part 2) against the fake VID. Ticks are driven
 * by hand, never by sleeping. Every time boundary is derived from a timestamp
 * read back from Postgres, never from the JS clock against the database's: the
 * database runs in a VM whose clock can drift by seconds.
 */
describe('VID delivery sweeper (#327, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let dispatch: DispatchService;
  let sweeper: VidDeliverySweeper;
  let cipher: PersonalDataCipher;
  let cityId: string;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];
  /** Every clear person code this file's drivers hold: none may reach a log. */
  const clearCodes: string[] = [];
  /** Every decrypted body this file has seen: none may reach a log. */
  const clearBodies: string[] = [];

  const logs: { level: string; args: unknown[]; text: string }[] = [];
  const eventsSince = (mark: number, event: string, level?: string) =>
    logs
      .slice(mark)
      .filter(
        (l) =>
          (level === undefined || l.level === level) &&
          (l.args[0] as LogFields | undefined)?.event === event,
      )
      .map((l) => l.args[0] as LogFields);

  // T9: no log line carries a clear person code or a decrypted body.
  let scanned = 0;
  afterEach(() => {
    const text = logs
      .slice(scanned)
      .map((l) => l.text)
      .join('\n');
    scanned = logs.length;
    const bodies = [...clearBodies, ...ctx.vid.received.map((r) => r.body)];
    expect(clearCodes.filter((code) => text.includes(code))).toEqual([]);
    expect(bodies.filter((body) => text.includes(body))).toEqual([]);
  });

  beforeAll(async () => {
    ctx = await createTestApp();
    // The testing logger drops some levels; capture every one, in full.
    const capture =
      (level: string) =>
      (...args: unknown[]) => {
        const text = args
          .map((a) =>
            inspect(a, {
              depth: null,
              maxStringLength: null,
              maxArrayLength: null,
            }),
          )
          .join(' ');
        logs.push({ level, args, text });
      };
    const capturing: LoggerService = {
      log: capture('log'),
      error: capture('error'),
      warn: capture('warn'),
      debug: capture('debug'),
      verbose: capture('verbose'),
      fatal: capture('fatal'),
    };
    ctx.app.useLogger(capturing);

    http = request(ctx.app.getHttpServer());
    dispatch = ctx.app.get(DispatchService);
    sweeper = ctx.app.get(VidDeliverySweeper);
    cipher = ctx.app.get(PersonalDataCipher);
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  // Earlier spec files leave `pending` rows that would otherwise be sent, or
  // a blocked row that would pause the queue. Serial files (`maxWorkers: 1`).
  // The tick on the empty queue clears the sweeper's in-memory stall-alert
  // time, so no case inherits an earlier one's.
  beforeEach(async () => {
    ctx.vid.reset();
    await ctx.db.delete(vidDeliveries);
    await sweeper.tick(Date.now());
  });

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
    // Only a ride a failed case left mid-flight needs retiring.
    const rideIds = createdRides.splice(0);
    if (rideIds.length) {
      await ctx.db
        .update(rides)
        .set({ status: 'cancelled_by_system' })
        .where(
          and(
            inArray(rides.id, rideIds),
            notInArray(rides.status, ['completed', 'settled']),
          ),
        );
    }
  });

  afterAll(async () => {
    await ctx.app.close();
    // The override is global to the worker, not to this app.
    Logger.overrideLogger(new ConsoleLogger());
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

  /**
   * One counter for phones and plates: every ride gets a FRESH driver, rider
   * and car. One driver and car completing twice within a second would build
   * the same body, which VID rightly calls a duplicate.
   */
  let seq = 0;

  /** A licensed driver with a carded car, online near the pickup. */
  async function onlineDriver(n: number) {
    const session = await signIn(p(n), 'driver');
    const auth = `Bearer ${session.accessToken}`;
    const id = session.user.id;
    await http
      .post('/drivers/me/vehicles')
      .set('authorization', auth)
      .send({
        plate: `VD${String(n).padStart(4, '0')}`,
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
    const own = await ctx.app.get(DriverLicenceRepository).findOwn(id);
    clearCodes.push(own!.personCode!);
    return { id, auth };
  }

  /** Booked, offered to this ride only, accepted, and driven to `in_progress`. */
  async function rideInProgress(riderPhone: string, driverAuth: string) {
    const rider = `Bearer ${(await signIn(riderPhone, 'rider')).accessToken}`;
    const res = await http
      .post('/rides')
      .set('authorization', rider)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({
        pickup: CENTRE_PICKUP,
        destination: DESTINATION,
        paymentMethod: 'card',
      })
      .expect(201);
    const { ride } = rideCreatedSchema.parse(res.body);
    createdRides.push(ride.id);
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
    for (const step of ['arriving', 'arrived', 'start'] as const) {
      await http
        .post(`/rides/${ride.id}/${step}`)
        .set('authorization', driverAuth)
        .expect(201);
    }
    return ride.id;
  }

  /**
   * A completed ride with its revision 1 and `pending` delivery. The driver
   * goes offline at once, so the next ride's offer cannot reach them.
   * `badPlate` sets the car's plate before completion, so the record is refused.
   */
  async function completedRide(badPlate?: string): Promise<string> {
    const n = ++seq;
    const d = await onlineDriver(n);
    const rideId = await rideInProgress(p(n + 500), d.auth);
    if (badPlate) {
      // Direct, not `VehiclesRepository.update`, which would drop the car's card.
      const [ride] = await ctx.db
        .select({ vehicleId: rides.vehicleId })
        .from(rides)
        .where(eq(rides.id, rideId));
      await ctx.db
        .update(vehicles)
        .set({ plate: badPlate })
        .where(eq(vehicles.id, ride!.vehicleId!));
    }
    await http
      .post(`/rides/${rideId}/complete`)
      .set('authorization', d.auth)
      .expect(201);
    await ctx.locations.markOffline(cityId, d.id);
    return rideId;
  }

  const snapshotsOf = (rideId: string) =>
    ctx.db
      .select()
      .from(rideSnapshots)
      .where(eq(rideSnapshots.rideId, rideId))
      .orderBy(asc(rideSnapshots.revision));

  /** The ride's delivery row for one revision, read through its snapshot. */
  const deliveryOf = async (rideId: string, revision = 1) => {
    const [row] = await ctx.db
      .select({ delivery: vidDeliveries })
      .from(vidDeliveries)
      .innerJoin(rideSnapshots, eq(rideSnapshots.id, vidDeliveries.snapshotId))
      .where(
        and(
          eq(rideSnapshots.rideId, rideId),
          eq(rideSnapshots.revision, revision),
        ),
      );
    return row!.delivery;
  };

  /** Revision 1's stored body, decrypted as the sweeper would send it. */
  const bodyOf = async (rideId: string) => {
    const [snap] = await snapshotsOf(rideId);
    const body = cipher.decrypt(snap!.bodyEncrypted)!;
    clearBodies.push(body);
    return body;
  };

  /**
   * Rides A then B complete under a 403; one tick blocks A and leaves B.
   * `mark` is the log position before that tick.
   */
  async function blockedPair() {
    ctx.vid.mode = 'forbid';
    const a = await completedRide();
    const b = await completedRide();
    const mark = logs.length;
    await sweeper.tick(Date.now());
    return { a, b, mark };
  }

  /** A completed ride whose revision 1 VID answered 400. */
  async function rejectedRide() {
    const rideId = await completedRide();
    ctx.vid.queue('reject');
    const mark = logs.length;
    await sweeper.tick(Date.now());
    return { rideId, mark };
  }

  it('delivers a completed ride once, byte for byte, and logs the success (expected)', async () => {
    const rideId = await completedRide();
    const mark = logs.length;

    await sweeper.tick(Date.now());

    const delivery = await deliveryOf(rideId);
    expect(delivery.status).toBe('delivered');
    expect(delivery.attempts).toBe(1);
    expect(delivery.receipt).toBe('fake-1');
    expect(ctx.vid.received).toEqual([{ rideId, body: await bodyOf(rideId) }]);
    expect(
      eventsSince(mark, 'ride.vid.delivery_succeeded').map((e) => e.rideId),
    ).toEqual([rideId]);
  });

  it('resends the same bytes after a lost answer once the backoff is due, and VID keeps one record (edge)', async () => {
    const rideId = await completedRide();
    ctx.vid.queue('drop');

    await sweeper.tick(Date.now());

    const lost = await deliveryOf(rideId);
    expect(lost.status).toBe('pending');
    expect(lost.attempts).toBe(1);
    expect(lost.lastResponse).toBe('response_lost');

    // `derived`: attempts = 1 → due 30 s × 2^0 = 30 s after `updated_at`.
    const sentAt = lost.updatedAt.getTime();
    await sweeper.tick(sentAt + 29 * SEC);
    expect(ctx.vid.received).toHaveLength(1);
    expect((await deliveryOf(rideId)).attempts).toBe(1);

    await sweeper.tick(sentAt + 31 * SEC);
    const delivered = await deliveryOf(rideId);
    expect(delivered.status).toBe('delivered');
    expect(delivered.attempts).toBe(2);
    expect(ctx.vid.received).toHaveLength(2);
    const [first, second] = ctx.vid.received;
    expect(bodyHash(second!.body)).toBe(bodyHash(first!.body));
    expect(ctx.vid.recordsFor(rideId)).toBe(1);
  });

  it('marks a body VID already holds on the first send as duplicate (edge)', async () => {
    const rideId = await completedRide();
    ctx.vid.records.set(bodyHash(await bodyOf(rideId)), {
      rideId,
      receipt: 'held',
    });

    await sweeper.tick(Date.now());

    const delivery = await deliveryOf(rideId);
    expect(delivery.status).toBe('duplicate');
    expect(delivery.attempts).toBe(1);
  });

  it('pauses the queue on a 403: only the blocked row is probed, the rest wait (failure)', async () => {
    const { a, b, mark } = await blockedPair();
    const rowA = await deliveryOf(a);

    expect(rowA.status).toBe('blocked');
    expect(rowA.lastResponse).toBe('http_403');
    expect(
      eventsSince(mark, 'ride.vid.delivery_blocked', 'error').map(
        (e) => e.deliveryId,
      ),
    ).toEqual([rowA.id]);
    expect(ctx.vid.received.map((r) => r.rideId)).toEqual([a]);
    expect((await deliveryOf(b)).status).toBe('pending');

    await sweeper.tick(Date.now());

    expect(ctx.vid.received.map((r) => r.rideId)).toEqual([a, a]);
    const rowB = await deliveryOf(b);
    expect(rowB.status).toBe('pending');
    expect(rowB.attempts).toBe(0);
    expect(eventsSince(mark, 'ride.vid.delivery_blocked')).toHaveLength(1);
  }, 60_000);

  it('raises queue_stalled once the oldest row is 15 min old, once per window (failure)', async () => {
    const { a, mark } = await blockedPair();
    const rowA = await deliveryOf(a);
    const createdAt = rowA.createdAt.getTime();

    await sweeper.tick(createdAt + 14 * MIN);
    expect(eventsSince(mark, 'ride.vid.queue_stalled')).toEqual([]);

    await sweeper.tick(createdAt + 16 * MIN);
    await sweeper.tick(createdAt + 16 * MIN);

    const stalled = eventsSince(mark, 'ride.vid.queue_stalled', 'error');
    expect(stalled).toHaveLength(1);
    expect(stalled[0]!.ageSeconds).toBeGreaterThanOrEqual(900);
    expect(stalled[0]!.oldestDeliveryId).toBe(rowA.id);
  }, 60_000);

  it('resumes in the same sweep once VID answers the probe (expected)', async () => {
    const { a, b } = await blockedPair();
    ctx.vid.mode = 'ok';

    await sweeper.tick(Date.now());

    expect((await deliveryOf(a)).status).toBe('delivered');
    expect((await deliveryOf(b)).status).toBe('delivered');
    expect(ctx.vid.received.map((r) => r.rideId)).toEqual([a, a, b]);
  }, 60_000);

  it('refuses a revision while the latest is still pending (failure)', async () => {
    const rideId = await completedRide();

    expect(await ctx.app.get(VidSnapshotService).revise(rideId)).toBe(
      'not_rejected',
    );
    expect(await snapshotsOf(rideId)).toHaveLength(1);
  });

  it('records a 400 as rejected and logs it as an error (failure)', async () => {
    const { rideId, mark } = await rejectedRide();

    const delivery = await deliveryOf(rideId);
    expect(delivery.status).toBe('rejected');
    expect(delivery.lastResponse).toBe('http_400');
    expect(
      eventsSince(mark, 'ride.vid.delivery_rejected', 'error').map(
        (e) => e.rideId,
      ),
    ).toEqual([rideId]);
  });

  it('revises a rejected record as revision 2, keeps its money, and delivers it (expected)', async () => {
    const { rideId } = await rejectedRide();
    const vid = ctx.app.get(VidSnapshotService);

    expect(await vid.revise(rideId)).toBe('revised');

    const [rev1, rev2, ...more] = await snapshotsOf(rideId);
    expect(more).toEqual([]);
    expect(rev2!.revision).toBe(2);
    expect(rev2!.supersedes).toBe(rev1!.id);
    expect(rev2!.fareCents).toBe(rev1!.fareCents);
    const pending = await deliveryOf(rideId, 2);
    expect(pending.status).toBe('pending');
    expect(pending.snapshotId).toBe(rev2!.id);

    await sweeper.tick(Date.now());

    expect((await deliveryOf(rideId, 2)).status).toBe('delivered');
    expect(await vid.revise(rideId)).toBe('not_rejected');
  });

  it('delivers 6 of 6 completed rides with no duplicate across a lost answer (rehearsal counter)', async () => {
    const rideIds: string[] = [];
    for (let i = 0; i < 6; i++) rideIds.push(await completedRide());
    ctx.vid.queue('ok', 'drop');

    await sweeper.tick(Date.now());

    const dropped = await deliveryOf(rideIds[1]!);
    expect(dropped.status).toBe('pending');
    expect(dropped.attempts).toBe(1);
    await sweeper.tick(dropped.updatedAt.getTime() + 31 * SEC);

    const statuses = await Promise.all(
      rideIds.map(async (id) => (await deliveryOf(id)).status),
    );
    expect(statuses).toEqual(Array(6).fill('delivered'));
    expect(ctx.vid.records.size).toBe(6);
    expect(rideIds.map((id) => ctx.vid.recordsFor(id))).toEqual(
      Array(6).fill(1),
    );
    // `derived`: 1 ok + 1 dropped, then the dropped resend + the other 4.
    expect(ctx.vid.received).toHaveLength(7);
  }, 120_000);

  it('dead-letters a row whose body cannot be decrypted and still delivers the rides behind it (failure)', async () => {
    const rideId = await completedRide('VIDTOOLONG901');
    // A refused snapshot writes nothing: insert a record whose body is not this key's.
    expect(await snapshotsOf(rideId)).toHaveLength(0);
    const at = new Date();
    const [snap] = await ctx.db
      .insert(rideSnapshots)
      .values({
        rideId,
        revision: 1,
        carrierRegisterNumber: '40000000001',
        plate: 'AB-1234',
        startedAt: at,
        endedAt: at,
        distanceMeters: 1000,
        distanceSource: 'routed',
        fareCents: 1000,
        commissionCents: 150,
        paymentType: 'paymentCard',
        bodyEncrypted: 'v1.bad',
      })
      .returning({ id: rideSnapshots.id });
    await ctx.db.insert(vidDeliveries).values({ snapshotId: snap!.id });
    // Completed after it, so its row is younger and queued behind the bad one.
    const good = await completedRide();
    const mark = logs.length;

    await sweeper.tick(Date.now());

    const delivery = await deliveryOf(rideId);
    expect(delivery.status).toBe('rejected');
    expect(delivery.lastResponse).toBe('body_unreadable');
    expect(delivery.attempts).toBe(0);
    expect(
      eventsSince(mark, 'ride.vid.delivery_rejected', 'error').map(
        (e) => e.deliveryId,
      ),
    ).toEqual([delivery.id]);
    expect((await deliveryOf(good)).status).toBe('delivered');
    expect(ctx.vid.received.map((r) => r.rideId)).toEqual([good]);
  }, 60_000);
});
