import {
  RequestMethod,
  type INestApplication,
  type Type,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { carrierUsers, drivers, users, type Db } from '@taxi/db';
import {
  adminDriverDetailSchema,
  authSessionSchema,
  carrierDriverSchema,
  carrierSchema,
  vehicleSchema,
  type Carrier,
  type CarrierDriver,
  type UserRole,
} from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  licenceDriver,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { AuthTokenService, IS_PUBLIC, ROLES_KEY } from '../../auth';
import { CarriersRepository } from '../carriers.repository';
import { provisionCarrierLogin } from './carrier-portal.repository';
import { CarrierScopeGuard } from './carrier-scope';

/** `+371430` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371430', n);

/** Carriers are never deleted and the DB lives for the run: 11 fresh hex chars. */
const regNo = () => randomUUID().replace(/-/g, '').slice(0, 11);

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

/** A valid `POST /carrier/drivers` body for `phone`. */
const driverBody = (phone: string) => ({
  displayName: 'Jānis Bērziņš',
  phone,
  registerNumber: `TR-${regNo()}`,
  documentRef: 'scan-driver.pdf',
});

/** The `drivers` row of `userId`, or undefined. */
const driverRowOf = async (db: Db, userId: string) =>
  (await db.select().from(drivers).where(eq(drivers.userId, userId)))[0];

/** `POST /carrier/drivers` as `auth`, expecting 201; the parsed answer. */
const addDriver = async (
  http: ReturnType<typeof request>,
  auth: string,
  phone: string,
): Promise<CarrierDriver> =>
  carrierDriverSchema.parse(
    (
      await http
        .post('/carrier/drivers')
        .set('authorization', auth)
        .send(driverBody(phone))
        .expect(201)
    ).body,
  );

const listDrivers = async (
  http: ReturnType<typeof request>,
  auth: string,
  query = '',
): Promise<CarrierDriver[]> =>
  carrierDriverSchema
    .array()
    .parse(
      (
        await http
          .get(`/carrier/drivers${query}`)
          .set('authorization', auth)
          .expect(200)
      ).body,
    );

type Route = {
  key: string;
  method: string;
  path: string;
  roles: UserRole[] | undefined;
  isPublic: boolean;
  guards: unknown[];
};

const asArray = (v: unknown): string[] =>
  v === undefined ? [''] : Array.isArray(v) ? (v as string[]) : [v as string];

const joinPath = (...parts: string[]) =>
  `/${parts
    .map((s) => s.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/')}`;

/**
 * Every HTTP route the app registered, read from Nest's own metadata — not a
 * hand list, so a route added later is in the table without editing this file.
 * Roles and `@Public()` are read the way the global guards read them; guards
 * are merged from class and handler. No global prefix or versioning is set
 * (`main.ts`, `createTestApp`), so class + handler path is the URL.
 */
function discoverRoutes(app: INestApplication): Route[] {
  const reflector = app.get(Reflector);
  const scanner = new MetadataScanner();
  const routes = new Map<string, Route>();
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const cls = wrapper.metatype as Type | null;
      if (!cls) continue;
      const proto = cls.prototype as Record<string, unknown>;
      const classGuards =
        (Reflect.getMetadata(GUARDS_METADATA, cls) as unknown[]) ?? [];
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name] as (...args: unknown[]) => unknown;
        const sub = Reflect.getMetadata(PATH_METADATA, handler) as unknown;
        const verb = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (sub === undefined || verb === undefined) continue;
        const roles = reflector.getAllAndOverride<UserRole[] | undefined>(
          ROLES_KEY,
          [handler, cls],
        );
        const isPublic =
          reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
            handler,
            cls,
          ]) === true;
        const guards = [
          ...classGuards,
          ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]) ??
            []),
        ];
        const method = RequestMethod[verb];
        for (const base of asArray(Reflect.getMetadata(PATH_METADATA, cls))) {
          for (const tail of asArray(sub)) {
            const path = joinPath(base, tail);
            const key = `${method} ${path}`;
            routes.set(key, { key, method, path, roles, isPublic, guards });
          }
        }
      }
    }
  }
  return [...routes.values()];
}

const isCarrierRoute = (r: Route) =>
  (r.roles ?? []).includes('carrier') || /^\/carrier(\/|$)/.test(r.path);

/** `:param` → a random uuid; the guard refuses before any pipe reads it. */
const fill = (path: string) =>
  path.replace(/:[A-Za-z0-9_]+/g, () => randomUUID());

/**
 * Routes with neither `@Public()` nor `@Roles()`: any authenticated user, by
 * design. Excluded from the 403 sweep by name; each handler was read and acts
 * only on the token's own `sub`. The sweep asserts this list equals what it
 * discovers, so a new such route fails here until someone looks at it.
 */
const ANY_AUTHENTICATED: string[] = [];

type ProbeCtx = {
  http: ReturnType<typeof request>;
  authA: string;
  authB: string;
  a: Carrier;
  b: Carrier;
  db: Db;
};

/**
 * One probe per carrier route, run by T3: carrier A's token, carrier B's id
 * wherever the request can carry one, and the answer must be A's own data or a
 * 404. T3 also fails if a carrier route has no entry here.
 */
const CASES: Record<string, (c: ProbeCtx) => Promise<void>> = {
  'GET /carrier/me': async ({ http, authA, a, b }) => {
    const res = await http
      .get(`/carrier/me?carrierId=${b.id}`)
      .set('authorization', authA)
      .expect(200);
    const body = carrierSchema.parse(res.body);
    expect(body.id).toBe(a.id);
    expect(body.legalName).toBe(a.legalName);
  },

  // T9: B's id and a person code in the body are stripped; A's carrier and
  // the carrier's attestation are what is written.
  'POST /carrier/drivers': async ({ http, authA, a, b, db }) => {
    const sent = driverBody(p(22));
    const res = await http
      .post('/carrier/drivers')
      .set('authorization', authA)
      .send({ ...sent, carrierId: b.id, personCode: '000000-00000' })
      .expect(201);
    const body = carrierDriverSchema.parse(res.body);
    expect(body).toMatchObject({
      displayName: sent.displayName,
      phone: sent.phone,
      approvalStatus: 'pending',
      registerNumber: sent.registerNumber,
      notice: null,
    });

    const row = await driverRowOf(db, body.userId);
    expect(row).toMatchObject({
      carrierId: a.id,
      approvalStatus: 'pending',
      licenceVerifiedBy: 'carrier_attestation',
      taxiRegisterNumber: sent.registerNumber,
      licenceDocumentRef: sent.documentRef,
      personCodeEncrypted: null,
    });
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, body.userId));
    expect(user).toMatchObject({ phone: sent.phone, role: 'driver' });
  },

  // T10: B's driver never reaches A's list, whatever id A's request names.
  'GET /carrier/drivers': async ({ http, authA, authB, a, b, db }) => {
    const bDriver = await addDriver(http, authB, p(23));
    const aDriver = await addDriver(http, authA, p(24));

    const list = await listDrivers(http, authA, `?carrierId=${b.id}`);

    const ids = list.map((d) => d.userId);
    expect(ids).toContain(aDriver.userId);
    expect(ids).not.toContain(bDriver.userId);
    for (const id of ids)
      expect({ id, carrierId: (await driverRowOf(db, id))?.carrierId }).toEqual(
        { id, carrierId: a.id },
      );
  },
};

describe('carrier portal (#323, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let routes: Route[];
  let a: Carrier;
  let b: Carrier;
  let authA: string;
  let authB: string;
  let adminAuth: string;
  let unlinkedAuth: string;

  const bearer = async (id: string, role: UserRole) =>
    `Bearer ${(await tokens.issue({ id, role })).accessToken}`;

  const createCarrier = (legalName: string) =>
    ctx.app.get(CarriersRepository).create({
      legalName,
      registerNumber: regNo(),
      vatStatus: 'registered',
      licence: {
        number: 'ATD-0420',
        expiresOn: '2099-12-31',
        documentRef: 'scan-0420.pdf',
      },
    });

  const linkOf = async (userId: string) =>
    ctx.db.select().from(carrierUsers).where(eq(carrierUsers.userId, userId));

  const userOf = async (phone: string) =>
    (await ctx.db.select().from(users).where(eq(users.phone, phone)))[0];

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    routes = discoverRoutes(ctx.app);

    a = await createCarrier('SIA Pārvadātājs A');
    b = await createCarrier('SIA Pārvadātājs B');

    const loginA = await provisionCarrierLogin(ctx.db, {
      phone: p(1),
      registerNumber: a.registerNumber,
    });
    if (loginA.outcome !== 'created') throw new Error(loginA.outcome);
    authA = await bearer(loginA.userId, 'carrier');

    const unlinked = await insertUser(ctx.db, { phone: p(2), role: 'carrier' });
    unlinkedAuth = await bearer(unlinked.id, 'carrier');

    const loginB = await provisionCarrierLogin(ctx.db, {
      phone: p(20),
      registerNumber: b.registerNumber,
    });
    if (loginB.outcome !== 'created') throw new Error(loginB.outcome);
    authB = await bearer(loginB.userId, 'carrier');

    const admin = await insertUser(ctx.db, { phone: p(21), role: 'admin' });
    adminAuth = await bearer(admin.id, 'admin');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const carrierRoutes = () => routes.filter(isCarrierRoute);

  it('T3: every carrier route is carrier-only, scope-guarded and probed (failure — a route without the decorator or a probe)', async () => {
    const found = carrierRoutes();

    for (const r of found) {
      expect({ key: r.key, roles: r.roles }).toEqual({
        key: r.key,
        roles: ['carrier'],
      });
      expect({
        key: r.key,
        scoped: r.guards.includes(CarrierScopeGuard),
      }).toEqual({ key: r.key, scoped: true });
    }
    expect(Object.keys(CASES).sort()).toEqual(found.map((r) => r.key).sort());
    for (const r of found)
      await CASES[r.key]!({ http, authA, authB, a, b, db: ctx.db });
  });

  it('T4: refuses a carrier user with no carrier_users row on every carrier route (failure)', async () => {
    const found = carrierRoutes();
    expect(found.length).toBeGreaterThan(0);

    for (const r of found) {
      const res = await http[r.method.toLowerCase() as 'get'](fill(r.path)).set(
        'authorization',
        unlinkedAuth,
      );
      expect({
        key: r.key,
        status: res.status,
        message: messageOf(res),
      }).toEqual({ key: r.key, status: 403, message: 'carrier_not_linked' });
    }
  });

  it('T5: refuses a carrier token on every non-public, non-carrier route with 403 insufficient_role (failure)', async () => {
    const guarded = routes.filter((r) => !r.isPublic && !isCarrierRoute(r));
    const anyAuthenticated = guarded.filter((r) => !r.roles?.length);
    expect(anyAuthenticated.map((r) => r.key).sort()).toEqual(
      [...ANY_AUTHENTICATED].sort(),
    );

    const swept = guarded.filter((r) => r.roles?.length);
    const keys = swept.map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining(['GET /dispatch/board', 'GET /admin/carriers']),
    );
    expect(swept.length).toBeGreaterThan(20);

    const misses: { key: string; status: number; message: string }[] = [];
    for (const r of swept) {
      const res = await http[r.method.toLowerCase() as 'get'](fill(r.path)).set(
        'authorization',
        authA,
      );
      if (res.status !== 403 || messageOf(res) !== 'insufficient_role')
        misses.push({
          key: r.key,
          status: res.status,
          message: messageOf(res),
        });
    }
    expect(misses).toEqual([]);
  });

  describe('provisionCarrierLogin', () => {
    it('T7: creates a carrier login linked to A, then answers unchanged (expected)', async () => {
      const phone = p(10);

      const first = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: a.registerNumber,
      });

      expect(first).toMatchObject({
        outcome: 'created',
        carrierId: a.id,
        legalName: a.legalName,
      });
      const row = await userOf(phone);
      expect(row?.role).toBe('carrier');
      expect((await linkOf(row!.id)).map((l) => l.carrierId)).toEqual([a.id]);

      const second = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: a.registerNumber,
      });

      expect(second).toEqual({
        outcome: 'unchanged',
        userId: row!.id,
        carrierId: a.id,
        legalName: a.legalName,
      });
      expect(await linkOf(row!.id)).toHaveLength(1);
    });

    it("T8a: refuses a driver's phone and leaves its role alone (failure — one phone, one role)", async () => {
      const phone = p(11);
      const driver = await insertUser(ctx.db, { phone, role: 'driver' });

      const result = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: a.registerNumber,
      });

      expect(result).toEqual({ outcome: 'role_taken', role: 'driver' });
      expect((await userOf(phone))?.role).toBe('driver');
      expect(await linkOf(driver.id)).toHaveLength(0);
    });

    it('T8b: refuses an unknown register number and creates no user (failure)', async () => {
      const phone = p(12);

      const result = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: regNo(),
      });

      expect(result).toEqual({ outcome: 'carrier_not_found' });
      expect(await userOf(phone)).toBeUndefined();
    });

    it('T8c: refuses to relink a phone linked to A when provisioned for B (edge)', async () => {
      const phone = p(13);
      await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: a.registerNumber,
      });

      const result = await provisionCarrierLogin(ctx.db, {
        phone,
        registerNumber: b.registerNumber,
      });

      expect(result).toEqual({ outcome: 'linked_elsewhere' });
      const row = await userOf(phone);
      expect((await linkOf(row!.id)).map((l) => l.carrierId)).toEqual([a.id]);
    });
  });

  describe('carrier drivers', () => {
    const aDriverIds = async () =>
      (
        await ctx.db
          .select({ id: drivers.userId })
          .from(drivers)
          .where(eq(drivers.carrierId, a.id))
      ).map((r) => r.id);

    it.each([
      ['rider', 25],
      ['dispatcher', 26],
      ['driver', 27],
      ['carrier', 28],
    ] as const)(
      'T11: refuses a phone held by a %s with 409 phone_taken and leaves that user alone (failure — one phone, one role)',
      async (role, n) => {
        const phone = p(n);
        const held = await insertUser(ctx.db, { phone, role });
        const before = await aDriverIds();

        const res = await http
          .post('/carrier/drivers')
          .set('authorization', authA)
          .send(driverBody(phone))
          .expect(409);

        expect(messageOf(res)).toBe('phone_taken');
        expect(await userOf(phone)).toMatchObject({
          id: held.id,
          role,
          displayName: null,
        });
        expect(await driverRowOf(ctx.db, held.id)).toBeUndefined();
        expect((await aDriverIds()).sort()).toEqual(before.sort());
      },
    );

    it.each([
      [
        'documentRef missing',
        (() => {
          const { documentRef: _omit, ...rest } = driverBody(p(29));
          return rest;
        })(),
      ],
      ['registerNumber blank', { ...driverBody(p(30)), registerNumber: '   ' }],
      ['phone not E.164', driverBody('371430031')],
    ])(
      'T12: refuses a body with %s with 400 and creates no user (failure)',
      async (_case, body) => {
        await http
          .post('/carrier/drivers')
          .set('authorization', authA)
          .send(body)
          .expect(400);

        expect(await userOf(body.phone)).toBeUndefined();
      },
    );

    it('T13: answers [] to a carrier with no drivers (edge)', async () => {
      const c = await createCarrier('SIA Pārvadātājs C');
      const loginC = await provisionCarrierLogin(ctx.db, {
        phone: p(31),
        registerNumber: c.registerNumber,
      });
      if (loginC.outcome !== 'created') throw new Error(loginC.outcome);

      expect(
        await listDrivers(http, await bearer(loginC.userId, 'carrier')),
      ).toEqual([]);
    });

    it("T14: shows a rejected driver the admin's reason and an approved driver no notice (expected — driverApprovalNotice's gate)", async () => {
      const rejected = await addDriver(http, authA, p(32));
      const approved = await addDriver(http, authA, p(33));

      await http
        .put(`/admin/drivers/${rejected.userId}/approval`)
        .set('authorization', adminAuth)
        .send({ decision: 'reject', reasonCode: 'reject_requirements_not_met' })
        .expect(200);

      // Approval needs every eligibility item (driver-eligibility.ts), each
      // through its owner: A active, a person code, a carded car.
      await http
        .put(`/admin/carriers/${a.id}/approval`)
        .set('authorization', adminAuth)
        .send({ decision: 'approve', reasonCode: 'approve_checks_passed' })
        .expect(200);
      await http
        .patch(`/admin/drivers/${approved.userId}`)
        .set('authorization', adminAuth)
        .send({
          licence: {
            registerNumber: approved.registerNumber,
            personCode: '010190-12345',
            documentRef: 'scan-driver.pdf',
          },
        })
        .expect(200);
      const car = await http
        .post('/drivers/me/vehicles')
        .set('authorization', await bearer(approved.userId, 'driver'))
        .send({
          plate: `CP${randomUUID().replace(/-/g, '').slice(0, 8)}`,
          make: 'Skoda',
          model: 'Octavia',
          year: 2019,
          passengerSeats: 4,
        })
        .expect(201);
      vehicleSchema.parse(car.body);
      await licenceDriver(ctx.db, approved.userId);
      await http
        .put(`/admin/drivers/${approved.userId}/approval`)
        .set('authorization', adminAuth)
        .send({ decision: 'approve', reasonCode: 'approve_checks_passed' })
        .expect(200);

      const list = await listDrivers(http, authA);
      const byId = new Map(list.map((d) => [d.userId, d]));

      expect(byId.get(rejected.userId)).toMatchObject({
        approvalStatus: 'rejected',
        notice: { reason: { code: 'reject_requirements_not_met' } },
      });
      expect(byId.get(approved.userId)?.approvalStatus).toBe('approved');
      expect(byId.get(approved.userId)?.notice).toBeNull();
    });

    it('T15: the driver takes over the carrier-added user at first OTP sign-in (expected)', async () => {
      const phone = p(34);
      const added = await addDriver(http, authA, phone);

      await http
        .post('/auth/otp/request')
        .send({ phone, role: 'driver' })
        .expect(200);
      const res = await http
        .post('/auth/otp/verify')
        .send({ phone, code: ctx.sms.lastCodeFor(phone)! })
        .expect(200);

      const session = authSessionSchema.parse(res.body);
      expect(session.user.id).toBe(added.userId);
      expect(session.user.role).toBe('driver');
    });

    it("T16: the admin reads the carrier's attestation on the added driver (expected)", async () => {
      const added = await addDriver(http, authA, p(35));

      const res = await http
        .get(`/admin/drivers/${added.userId}`)
        .set('authorization', adminAuth)
        .expect(200);

      const detail = adminDriverDetailSchema.parse(res.body);
      expect(detail.approvalStatus).toBe('pending');
      expect(detail.licence).toEqual({
        registerNumber: added.registerNumber,
        documentRef: 'scan-driver.pdf',
        verifiedBy: 'carrier_attestation',
        hasPersonCode: false,
      });
    });
  });
});
