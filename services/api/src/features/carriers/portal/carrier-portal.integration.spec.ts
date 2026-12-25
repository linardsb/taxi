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
import { carrierUsers, users } from '@taxi/db';
import { carrierSchema, type Carrier, type UserRole } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { AuthTokenService, IS_PUBLIC, ROLES_KEY } from '../../auth';
import { CarriersRepository } from '../carriers.repository';
import { provisionCarrierLogin } from './carrier-portal.repository';
import { CarrierScopeGuard } from './carrier-scope';

/** `+371420` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371420', n);

/** Carriers are never deleted and the DB lives for the run: 11 fresh hex chars. */
const regNo = () => randomUUID().replace(/-/g, '').slice(0, 11);

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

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
  a: Carrier;
  b: Carrier;
};

/**
 * One probe per carrier route (T2): carrier A's token, carrier B's id wherever
 * the request can carry one, and the answer must be A's own data or a 404.
 * T3 fails if a carrier route has no entry here.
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
};

describe('carrier portal (#323, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let routes: Route[];
  let a: Carrier;
  let b: Carrier;
  let authA: string;
  let unlinkedAuth: string;
  let dispatcherAuth: string;
  let adminAuth: string;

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
    const dispatcher = await insertUser(ctx.db, {
      phone: p(3),
      role: 'dispatcher',
    });
    dispatcherAuth = await bearer(dispatcher.id, 'dispatcher');
    const admin = await insertUser(ctx.db, { phone: p(4), role: 'admin' });
    adminAuth = await bearer(admin.id, 'admin');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const carrierRoutes = () => routes.filter(isCarrierRoute);

  it('T1: serves carrier A its own record on GET /carrier/me (expected)', async () => {
    const res = await http
      .get('/carrier/me')
      .set('authorization', authA)
      .expect(200);

    const body = carrierSchema.parse(res.body);
    expect(body.id).toBe(a.id);
    expect(body.legalName).toBe(a.legalName);
  });

  it("T2: ignores carrier B's id in the query and still answers A's own record (edge)", async () => {
    await CASES['GET /carrier/me']!({ http, authA, a, b });
  });

  it('T3: every carrier route is carrier-only, scope-guarded and probed (failure — a route without the decorator or a probe)', async () => {
    const found = carrierRoutes();

    expect(found.map((r) => r.key)).toEqual(['GET /carrier/me']);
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
    for (const r of found) await CASES[r.key]!({ http, authA, a, b });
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

  it.each([
    ['dispatcher', () => dispatcherAuth],
    ['admin', () => adminAuth],
  ])(
    'T6: refuses a %s token on GET /carrier/me with 403 insufficient_role (failure)',
    async (_role, auth) => {
      const res = await http
        .get('/carrier/me')
        .set('authorization', auth())
        .expect(403);
      expect(messageOf(res)).toBe('insufficient_role');
    },
  );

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
});
