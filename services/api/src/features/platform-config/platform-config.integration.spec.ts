import { Logger } from '@nestjs/common';
import { platformConfig, rides, users } from '@taxi/db';
import {
  IDEMPOTENCY_KEY_HEADER,
  platformConfigSchema,
  rideCreatedSchema,
  type PlatformConfigUpdate,
} from '@taxi/shared';
import { and, eq, inArray, like } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { APP_ENV, type Env } from '../../common/config/env.schema';
import { AuthTokenService } from '../auth';

/** `+371460` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371460', n);

const CENTRE = {
  location: { lat: 56.9496, lng: 24.1052 },
  address: 'Brīvības iela 1, Rīga',
};
const RIX = {
  location: { lat: 56.9236, lng: 23.9711 },
  address: 'Lidosta RIX',
};

/** Every field differs from the seeded row; T6 checks that it does. */
const CHANGED: PlatformConfigUpdate = {
  commissionPct: 18.5,
  hourlyGuaranteeCents: 1500,
  weeklyGuaranteeCents: 50000,
  driverDebtLimitCents: 7500,
  defaultDispatchMode: 'geozone_queue',
  offerTimeoutSeconds: 25,
  unclaimedAlertSeconds: 90,
  dispatchPhone: p(900),
};

describe('GET/PUT /admin/platform-config (#20, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let cityId: string;
  let adminId: string;
  let adminAuth: string;
  let dispatcherAuth: string;
  let riderAuth: string;
  /** The eight settings as this spec found them, written back after each test. */
  let original: PlatformConfigUpdate;

  const readRow = async () =>
    (
      await ctx.db
        .select()
        .from(platformConfig)
        .where(eq(platformConfig.cityId, cityId))
    )[0]!;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    cityId = ctx.app.get<Env>(APP_ENV).DEFAULT_CITY_ID;
    const tokens = ctx.app.get(AuthTokenService);
    const signedIn = async (
      n: number,
      role: 'admin' | 'dispatcher' | 'rider',
    ) => {
      const { id } = await insertUser(ctx.db, { phone: p(n), role });
      const { accessToken } = await tokens.issue({ id, role });
      return { id, auth: `Bearer ${accessToken}` };
    };
    ({ id: adminId, auth: adminAuth } = await signedIn(1, 'admin'));
    ({ auth: dispatcherAuth } = await signedIn(2, 'dispatcher'));
    ({ auth: riderAuth } = await signedIn(3, 'rider'));

    const row = await readRow();
    original = {
      commissionPct: row.commissionPct,
      hourlyGuaranteeCents: row.hourlyGuaranteeCents,
      weeklyGuaranteeCents: row.weeklyGuaranteeCents,
      driverDebtLimitCents: row.driverDebtLimitCents,
      defaultDispatchMode: row.defaultDispatchMode,
      offerTimeoutSeconds: row.offerTimeoutSeconds,
      unclaimedAlertSeconds: row.unclaimedAlertSeconds,
      dispatchPhone: row.dispatchPhone,
    };
  });

  // Every spec shares this one row and the pool of waiting rides.
  afterEach(async () => {
    jest.restoreAllMocks();
    await ctx.db
      .update(platformConfig)
      .set(original)
      .where(eq(platformConfig.cityId, cityId));
    await ctx.db
      .update(rides)
      .set({ status: 'cancelled_by_system' })
      .where(
        and(
          inArray(rides.status, ['requested', 'offered']),
          inArray(
            rides.riderId,
            ctx.db
              .select({ id: users.id })
              .from(users)
              .where(like(users.phone, '+371460%')),
          ),
        ),
      );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const get = (auth = adminAuth) =>
    http.get('/admin/platform-config').set('authorization', auth);
  const put = (body: object, auth = adminAuth) =>
    http.put('/admin/platform-config').set('authorization', auth).send(body);

  /** A fresh key each time: a reused one replays the first ride. */
  const book = async () => {
    const res = await http
      .post('/rides')
      .set('authorization', riderAuth)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({ pickup: CENTRE, destination: RIX, paymentMethod: 'card' })
      .expect(201);
    return rideCreatedSchema.parse(res.body);
  };

  it('T5: a new commission is in force at the next booking, with no restart (expected)', async () => {
    const first = await book();
    expect(first.split.commissionPct).toBe(15);

    await put({ ...original, commissionPct: 20 }).expect(200);

    const second = await book();
    expect(second.ride.id).not.toBe(first.ride.id);
    expect(second.split.commissionPct).toBe(20);
    for (const { split } of [first, second])
      expect(split.commissionCents + split.driverNetCents).toBe(
        split.totalCents,
      );
    expect(second.split.totalCents).toBe(first.split.totalCents);
    expect(second.split.commissionCents).toBeGreaterThan(
      first.split.commissionCents,
    );
  });

  it('T6: all eight settings are stored, and both guarantees switch off again (expected)', async () => {
    for (const [field, value] of Object.entries(original))
      expect(CHANGED[field as keyof PlatformConfigUpdate]).not.toBe(value);

    const guaranteesOff = {
      ...CHANGED,
      hourlyGuaranteeCents: null,
      weeklyGuaranteeCents: null,
    };
    for (const body of [CHANGED, guaranteesOff]) {
      const saved = await put(body).expect(200);
      const read = await get().expect(200);
      // Raw bodies: the schema's defaults would hide a field left out.
      for (const res of [saved, read]) {
        expect(res.body).toMatchObject({ ...body, cityId });
        platformConfigSchema.parse(res.body);
      }
      expect(await readRow()).toMatchObject(body);
    }
  });

  it('T7: a dispatcher and a rider get 403, no token gets 401, and nothing is written (failure)', async () => {
    const before = await readRow();

    for (const auth of [dispatcherAuth, riderAuth]) {
      await get(auth).expect(403);
      await put(CHANGED, auth).expect(403);
    }
    await http.get('/admin/platform-config').expect(401);
    await http.put('/admin/platform-config').send(CHANGED).expect(401);

    expect(await readRow()).toEqual(before);
  });

  it('T8: a missing field, a named city and an oversized number are 400s, and nothing is written (failure)', async () => {
    const before = await readRow();
    const { hourlyGuaranteeCents: _omitted, ...withoutGuarantee } = CHANGED;

    for (const body of [
      withoutGuarantee,
      { ...CHANGED, cityId },
      { ...CHANGED, driverDebtLimitCents: 2147483648 },
    ]) {
      const res = await put(body).expect(400);
      expect((res.body as { message: string }).message).toBe(
        'validation_failed',
      );
    }

    expect(await readRow()).toEqual(before);
  });

  it('T9: one log line names the admin and only the changed fields, with the phone masked (expected)', async () => {
    // Real length, 8 digits after +371; phoneFor() makes 6.
    const oldPhone = '+37146000901';
    const newPhone = '+37146000902';
    await ctx.db
      .update(platformConfig)
      .set({ dispatchPhone: oldPhone })
      .where(eq(platformConfig.cityId, cityId));
    const spies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level),
    );

    await put({
      ...original,
      commissionPct: 17,
      dispatchPhone: newPhone,
    }).expect(200);

    const logged = spies.flatMap((spy) => spy.mock.calls as unknown[][]);
    const events = logged
      .map(([entry]) => entry as { event?: string; changed?: unknown })
      .filter((entry) => entry?.event === 'admin.platform_config.updated');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ cityId, actorId: adminId });
    expect(events[0]!.changed).toEqual({
      commissionPct: { from: original.commissionPct, to: 17 },
      dispatchPhone: { from: '+371*****901', to: '+371*****902' },
    });
    const text = inspect(logged, { depth: null });
    expect(text).not.toContain(oldPhone);
    expect(text).not.toContain(newPhone);
  });
});
