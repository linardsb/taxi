import { ConsoleLogger, Logger, type LoggerService } from '@nestjs/common';
import {
  carriers,
  drivers,
  rideEvents,
  rideOffers,
  rides,
  rideSnapshots,
  vehicles,
  vidDeliveries,
} from '@taxi/db';
import {
  authSessionSchema,
  fareSplitSchema,
  IDEMPOTENCY_KEY_HEADER,
  rideCreatedSchema,
  type LatLng,
} from '@taxi/shared';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  approveDriver,
  closeClients,
  createTestApp,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { PersonalDataCipher } from '../../common/crypto/personal-data-cipher';
import { DispatchService } from '../dispatch';
import { DriverLicenceRepository } from '../drivers';
import { VidSnapshotService } from './vid-snapshot.service';

/** `+371420` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371420', n);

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

const REFUSED = 'ride.vid.snapshot_refused';

describe('VID record at completion (#327, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let dispatch: DispatchService;
  let cityId: string;

  const createdRides: string[] = [];
  const usedDrivers: string[] = [];
  /** Every clear person code this file's drivers hold: none may reach a log. */
  const clearCodes: string[] = [];

  const logs: { level: string; args: unknown[]; text: string }[] = [];
  const logTextSince = (mark: number) =>
    logs
      .slice(mark)
      .map((l) => l.text)
      .join('\n');

  let scanned = 0;
  afterEach(() => {
    const text = logTextSince(scanned);
    scanned = logs.length;
    expect(clearCodes.filter((code) => text.includes(code))).toEqual([]);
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
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
  });

  afterEach(closeClients);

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

  let plateSeq = 0;
  const nextPlate = () => `VS${String(++plateSeq).padStart(4, '0')}`;

  /** A licensed driver with a carded car, online near the pickup. */
  async function onlineDriver(n: number) {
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
    return { id, auth, personCode: own!.personCode! };
  }

  async function riderAuth(n: number) {
    const session = await signIn(p(n), 'rider');
    return `Bearer ${session.accessToken}`;
  }

  /** Booked, offered to this ride only, accepted, and driven to `in_progress`. */
  async function rideInProgress(rider: string, driverAuth: string) {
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

  const complete = (rideId: string, driverAuth: string) =>
    http.post(`/rides/${rideId}/complete`).set('authorization', driverAuth);

  const rideRow = async (rideId: string) =>
    (await ctx.db.select().from(rides).where(eq(rides.id, rideId)))[0]!;

  const snapshotsOf = (rideId: string) =>
    ctx.db.select().from(rideSnapshots).where(eq(rideSnapshots.rideId, rideId));

  const deliveriesOf = (rideId: string) =>
    ctx.db
      .select({ delivery: vidDeliveries })
      .from(vidDeliveries)
      .innerJoin(rideSnapshots, eq(rideSnapshots.id, vidDeliveries.snapshotId))
      .where(eq(rideSnapshots.rideId, rideId))
      .then((rows) => rows.map((r) => r.delivery));

  const statusAt = async (
    rideId: string,
    status: 'in_progress' | 'completed',
  ) =>
    (
      await ctx.db
        .select({ at: rideEvents.occurredAt })
        .from(rideEvents)
        .where(
          and(
            eq(rideEvents.rideId, rideId),
            eq(rideEvents.kind, 'status'),
            eq(rideEvents.toStatus, status),
          ),
        )
    )[0]!.at;

  const setPlate = async (rideId: string, plate: string) => {
    // Direct, not `VehiclesRepository.update`, which would drop the car's card.
    const { vehicleId } = await rideRow(rideId);
    await ctx.db
      .update(vehicles)
      .set({ plate })
      .where(eq(vehicles.id, vehicleId!));
  };

  /** T7's situation: the car's plate breaks VID's rule at completion. */
  async function completedWithBadPlate(n: number, badPlate: string) {
    const d = await onlineDriver(n);
    const rideId = await rideInProgress(await riderAuth(n + 50), d.auth);
    await setPlate(rideId, badPlate);
    const mark = logs.length;
    await complete(rideId, d.auth).expect(201);
    return { d, rideId, mark };
  }

  it('writes revision 1 of the ride facts and one pending delivery at completion (expected)', async () => {
    const d = await onlineDriver(1);
    const rideId = await rideInProgress(await riderAuth(51), d.auth);
    await complete(rideId, d.auth).expect(201);

    const ride = await rideRow(rideId);
    expect(ride.status).toBe('completed');
    // A null distance would refuse the snapshot on `Distance`, not test it.
    expect(ride.tripDistanceMeters).not.toBeNull();

    const [carrier] = await ctx.db
      .select({ registerNumber: carriers.registerNumber })
      .from(drivers)
      .innerJoin(carriers, eq(carriers.id, drivers.carrierId))
      .where(eq(drivers.userId, d.id));
    const [car] = await ctx.db
      .select({ plate: vehicles.plate })
      .from(vehicles)
      .where(eq(vehicles.id, ride.vehicleId!));

    const snaps = await snapshotsOf(rideId);
    expect(snaps).toHaveLength(1);
    const snap = snaps[0]!;
    expect(snap.revision).toBe(1);
    expect(snap.supersedes).toBeNull();
    expect(snap.distanceSource).toBe('routed');
    expect(snap.distanceMeters).toBe(ride.tripDistanceMeters);
    expect(snap.fareCents).toBe(ride.totalCents);
    expect(snap.commissionCents).toBe(ride.commissionCents);
    expect(snap.carrierRegisterNumber).toBe(carrier!.registerNumber);
    expect(snap.plate).toBe(car!.plate);
    expect(snap.startedAt.getTime()).toBe(
      (await statusAt(rideId, 'in_progress')).getTime(),
    );
    expect(snap.endedAt.getTime()).toBe(
      (await statusAt(rideId, 'completed')).getTime(),
    );

    const deliveries = await ctx.db
      .select()
      .from(vidDeliveries)
      .where(eq(vidDeliveries.snapshotId, snap.id));
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.status).toBe('pending');
    expect(deliveries[0]!.attempts).toBe(0);

    const body = JSON.parse(
      ctx.app.get(PersonalDataCipher).decrypt(snap.bodyEncrypted)!,
    ) as { DriversPersonCode: string };
    const own = await ctx.app.get(DriverLicenceRepository).findOwn(d.id);
    expect(body.DriversPersonCode).toBe(own!.personCode);
    expect(snap.bodyEncrypted).not.toContain(own!.personCode!);
  });

  it('writes one record under two concurrent completes (edge)', async () => {
    const d = await onlineDriver(2);
    const rideId = await rideInProgress(await riderAuth(52), d.auth);

    const [first, second] = await Promise.all([
      complete(rideId, d.auth),
      complete(rideId, d.auth),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);

    expect(await snapshotsOf(rideId)).toHaveLength(1);
    expect(await deliveriesOf(rideId)).toHaveLength(1);
  });

  it('completes a ride whose plate breaks VID rules, writes no record and logs the field name (failure)', async () => {
    const { d, rideId, mark } = await completedWithBadPlate(3, 'VIDTOOLONG003');

    const ride = await rideRow(rideId);
    expect(ride.status).toBe('completed');
    expect(ride.commissionPct).not.toBeNull();
    expect(ride.commissionSource).not.toBeNull();
    expect(ride.commissionCents).not.toBeNull();
    expect(ride.driverNetCents).not.toBeNull();

    expect(await snapshotsOf(rideId)).toHaveLength(0);
    expect(await deliveriesOf(rideId)).toHaveLength(0);

    const refused = logs
      .slice(mark)
      .filter(
        (l) =>
          l.level === 'error' &&
          (l.args[0] as { event?: string } | undefined)?.event === REFUSED,
      );
    expect(refused).toHaveLength(1);
    expect((refused[0]!.args[0] as { fields: string[] }).fields).toEqual([
      'NumberPlate',
    ]);
    expect(logTextSince(0)).not.toContain(d.personCode);
  });

  it('writes revision 1 once the data is repaired, and refuses a second (edge)', async () => {
    const { rideId } = await completedWithBadPlate(4, 'VIDTOOLONG004');
    expect(await snapshotsOf(rideId)).toHaveLength(0);

    await setPlate(rideId, 'AB-1234');
    const [accepted] = await ctx.db
      .select({ split: rideOffers.split })
      .from(rideOffers)
      .where(
        and(eq(rideOffers.rideId, rideId), eq(rideOffers.status, 'accepted')),
      );
    const split = fareSplitSchema.parse(accepted!.split);
    const vid = ctx.app.get(VidSnapshotService);

    await ctx.db.transaction((tx) => vid.record(tx, rideId, split));

    const snaps = await snapshotsOf(rideId);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]!.revision).toBe(1);
    expect(snaps[0]!.plate).toBe('AB-1234');
    const deliveries = await deliveriesOf(rideId);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.status).toBe('pending');

    const err: unknown = await ctx.db
      .transaction((tx) => vid.record(tx, rideId, split))
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /ride_snapshots_ride_revision_uix/,
    );

    expect(await snapshotsOf(rideId)).toHaveLength(1);
    expect(await deliveriesOf(rideId)).toHaveLength(1);
  });
});
