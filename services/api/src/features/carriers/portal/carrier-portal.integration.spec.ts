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
import {
  approvalDecisions,
  carrierUsers,
  drivers,
  rideOffers,
  users,
  vehicles,
  type Db,
} from '@taxi/db';
import {
  authSessionSchema,
  carrierDriverSchema,
  carrierSchema,
  vehicleSchema,
  type Carrier,
  type CarrierDriver,
  type CarrierLicenceList,
  type CarrierTripPage,
  type CarrierVehicle,
  type UserRole,
} from '@taxi/shared';
import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertPastTrip,
  insertUser,
  licenceDriver,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { AuthTokenService, IS_PUBLIC, ROLES_KEY } from '../../auth';
import { TripsRepository } from '../../trips';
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

/** The raw `GET /carrier/trips` body, never a schema parse: zod would strip a leaked key. */
const tripsOf = async (
  http: ReturnType<typeof request>,
  auth: string,
  query = '',
): Promise<CarrierTripPage> =>
  (
    await http
      .get(`/carrier/trips${query}`)
      .set('authorization', auth)
      .expect(200)
  ).body as CarrierTripPage;

const idsOf = (page: CarrierTripPage) => page.trips.map((t) => t.id);

const EMPTY_PAGE = { trips: [], nextBefore: null };

/** The driver's trip keys plus whose it was (#323). */
const CARRIER_TRIP_KEYS =
  'day driverId driverName fareCents id pickupArea reasonCode status time';
const keysOf = (o: object) => Object.keys(o).sort().join(' ');

/** `GET /carrier/trips/export` as `auth`, expecting 200; the raw text. */
const exportOf = async (
  http: ReturnType<typeof request>,
  auth: string,
  query = '',
): Promise<string> =>
  (
    await http
      .get(`/carrier/trips/export${query}`)
      .set('authorization', auth)
      .expect(200)
  ).text;

/** The CSV line of trip `id`, or undefined. */
const csvRowOf = (csv: string, id: string) =>
  csv.split('\r\n').find((line) => line.startsWith(`${id},`));

/** A local wall-clock time in Rīga, converted by Postgres. */
const riga = (local: string): SQL =>
  sql`${local}::timestamp at time zone 'Europe/Riga'`;

const YESTERDAY = sql`now() - interval '1 day'`;

/** A random active-plate-unique plate: `prefix` and 8 uppercase hex chars. */
const plateOf = (prefix: string) =>
  `${prefix}${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;

/**
 * A car of `driverId` (an existing driver), linked to `carrierId`. `card` is
 * the licence card's expiry: all four card columns set, or none
 * (`vehicles_licence_card_ck`).
 */
const insertCar = async (
  db: Db,
  car: {
    driverId: string;
    carrierId: string | null;
    plate: string;
    card?: string;
    retiredAt?: Date;
  },
): Promise<string> => {
  const [row] = await db
    .insert(vehicles)
    .values({
      driverId: car.driverId,
      carrierId: car.carrierId,
      plate: car.plate,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      passengerSeats: 4,
      retiredAt: car.retiredAt ?? null,
      ...(car.card === undefined
        ? {}
        : {
            licenceCardNumber: `LK-${car.plate}`,
            licenceCardExpiresOn: car.card,
            licenceCardVerifiedBy: 'admin_document_check' as const,
            licenceCardDocumentRef: 'scan-card.pdf',
          }),
    })
    .returning({ id: vehicles.id });
  return row!.id;
};

/** The raw `GET /carrier/licences` body, never a schema parse: zod would strip a leaked key. */
const licencesOf = async (
  http: ReturnType<typeof request>,
  auth: string,
  query = '',
): Promise<CarrierLicenceList> =>
  (
    await http
      .get(`/carrier/licences${query}`)
      .set('authorization', auth)
      .expect(200)
  ).body as CarrierLicenceList;

/** A valid `POST /carrier/vehicles` body for a car of `driverId`. */
const carBody = (driverId: string, plate = plateOf('C')) => ({
  driverId,
  plate,
  make: 'Skoda',
  model: 'Octavia',
  year: 2019,
  passengerSeats: 4,
  hasChildSeat: false,
  licenceCard: {
    number: `LK-${plate}`,
    expiresOn: '2099-12-31',
    documentRef: 'scan-card.pdf',
  },
});

const postCar = (
  http: ReturnType<typeof request>,
  auth: string,
  body: object,
) => http.post('/carrier/vehicles').set('authorization', auth).send(body);

/** `POST /carrier/vehicles` as `auth`, expecting 201; the raw answer. */
const addCar = async (
  http: ReturnType<typeof request>,
  auth: string,
  body: object,
): Promise<CarrierVehicle> =>
  (await postCar(http, auth, body).expect(201)).body as CarrierVehicle;

/** The raw `GET /carrier/vehicles` body, never a schema parse: zod would strip a leaked key. */
const carsOf = async (
  http: ReturnType<typeof request>,
  auth: string,
  query = '',
): Promise<CarrierVehicle[]> =>
  (
    await http
      .get(`/carrier/vehicles${query}`)
      .set('authorization', auth)
      .expect(200)
  ).body as CarrierVehicle[];

/** The raw `GET /admin/vehicles/pending` body: every spec's waiting cars, so assert on your own. */
const waitingCars = async (
  http: ReturnType<typeof request>,
  auth: string,
): Promise<{ vehicleId: string }[]> =>
  (
    await http
      .get('/admin/vehicles/pending')
      .set('authorization', auth)
      .expect(200)
  ).body as { vehicleId: string }[];

/** Every `vehicles` row with `plate`, in any case, retired ones included. */
const carRowsOf = (db: Db, plate: string) =>
  db
    .select()
    .from(vehicles)
    .where(eq(sql`upper(${vehicles.plate})`, plate.toUpperCase()));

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

  // T25: B's id in the query is ignored; B's cursor and B's driver find
  // nothing, never a 404.
  'GET /carrier/trips': async ({ http, authA, authB, a, b, db }) => {
    const rider = await insertUser(db, { phone: p(41), role: 'rider' });
    const aDriver = await addDriver(http, authA, p(42));
    const bDriver = await addDriver(http, authB, p(43));
    const ofA = await insertPastTrip(db, rider.id, aDriver.userId, YESTERDAY, {
      carrierId: a.id,
    });
    // Newer than A's, so a cursor read without the carrier would return A's.
    const ofB = await insertPastTrip(db, rider.id, bDriver.userId, sql`now()`, {
      carrierId: b.id,
    });

    const page = await tripsOf(http, authA, `?carrierId=${b.id}`);

    const ids = idsOf(page);
    expect(ids).toContain(ofA);
    expect(ids).not.toContain(ofB);
    const stamps = await db
      .select({ id: rideOffers.id, carrierId: rideOffers.carrierId })
      .from(rideOffers)
      .where(inArray(rideOffers.id, ids));
    for (const row of stamps)
      expect(row).toEqual({ id: row.id, carrierId: a.id });
    const mine = page.trips.find((t) => t.id === ofA)!;
    expect(keysOf(mine)).toBe(CARRIER_TRIP_KEYS);
    expect(mine).toMatchObject({
      driverId: aDriver.userId,
      driverName: 'Jānis Bērziņš',
      status: 'provided',
      reasonCode: null,
      fareCents: 1240,
    });

    expect(await tripsOf(http, authA, `?before=${ofB}`)).toEqual(EMPTY_PAGE);
    expect(await tripsOf(http, authA, `?driverId=${bDriver.userId}`)).toEqual(
      EMPTY_PAGE,
    );
  },

  // T26: B's id in the query is ignored; the file holds A's trip, not B's.
  'GET /carrier/trips/export': async ({ http, authA, authB, a, b, db }) => {
    const rider = await insertUser(db, { phone: p(44), role: 'rider' });
    const aDriver = await addDriver(http, authA, p(45));
    const bDriver = await addDriver(http, authB, p(46));
    const ofA = await insertPastTrip(db, rider.id, aDriver.userId, YESTERDAY, {
      carrierId: a.id,
    });
    const ofB = await insertPastTrip(db, rider.id, bDriver.userId, YESTERDAY, {
      carrierId: b.id,
    });

    const res = await http
      .get(`/carrier/trips/export?carrierId=${b.id}&lang=lv`)
      .set('authorization', authA)
      .expect(200);

    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="trips.csv"',
    );
    expect(res.text).toContain(ofA);
    expect(res.text).not.toContain(ofB);
  },

  // T48: B's id in the query is ignored; A's carded car is listed, B's is not.
  'GET /carrier/licences': async ({ http, authA, authB, a, b, db }) => {
    const aDriver = await addDriver(http, authA, p(60));
    const bDriver = await addDriver(http, authB, p(61));
    const aPlate = plateOf('LA');
    const ofA = await insertCar(db, {
      driverId: aDriver.userId,
      carrierId: a.id,
      plate: aPlate,
      card: '2099-12-31',
    });
    const ofB = await insertCar(db, {
      driverId: bDriver.userId,
      carrierId: b.id,
      plate: plateOf('LB'),
      card: '2099-12-31',
    });

    const body = await licencesOf(http, authA, `?carrierId=${b.id}`);

    expect(body.carrier).toEqual({
      number: 'ATD-0420',
      expiresOn: '2099-12-31',
      state: 'valid',
    });
    const ids = body.vehicles.map((v) => v.vehicleId);
    expect(ids).toContain(ofA);
    expect(ids).not.toContain(ofB);
    expect(body.vehicles.find((v) => v.vehicleId === ofA)).toEqual({
      vehicleId: ofA,
      plate: aPlate,
      number: `LK-${aPlate}`,
      expiresOn: '2099-12-31',
      state: 'valid',
      status: 'checked',
    });
  },

  // T83a: B's driver is not found, and no car is stored. T83b: B's id, a
  // category and a provenance in the body are stripped; A's carrier and the
  // carrier's attestation are what is written.
  'POST /carrier/vehicles': async ({ http, authA, authB, a, b, db }) => {
    const bDriver = await addDriver(http, authB, p(64));
    const aDriver = await addDriver(http, authA, p(65));

    const foreign = carBody(bDriver.userId);
    const refused = await postCar(http, authA, foreign).expect(404);
    expect(messageOf(refused)).toBe('driver_not_found');
    expect(await carRowsOf(db, foreign.plate)).toEqual([]);

    const sent = carBody(aDriver.userId);
    const added = await addCar(http, authA, {
      ...sent,
      carrierId: b.id,
      category: 'limo',
      licenceCard: { ...sent.licenceCard, verifiedBy: 'admin_document_check' },
    });
    expect(added).toEqual({
      vehicleId: added.vehicleId,
      plate: sent.plate,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      driverName: 'Jānis Bērziņš',
      status: 'pending',
      reason: null,
    });

    const rows = await carRowsOf(db, sent.plate);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: added.vehicleId,
      driverId: aDriver.userId,
      carrierId: a.id,
      category: 'standard',
      licenceCardNumber: sent.licenceCard.number,
      licenceCardExpiresOn: sent.licenceCard.expiresOn,
      licenceCardDocumentRef: sent.licenceCard.documentRef,
      licenceCardVerifiedBy: 'carrier_attestation',
    });
  },

  // T84: B's id in the query is ignored; only A's cars in service are listed,
  // and a driver of B on a car of A is not named.
  'GET /carrier/vehicles': async ({ http, authA, authB, a, b, db }) => {
    const aDriver = await addDriver(http, authA, p(66));
    const bDriver = await addDriver(http, authB, p(67));
    const card = '2099-12-31';
    const own = plateOf('VA');
    const ofA = await insertCar(db, {
      driverId: aDriver.userId,
      carrierId: a.id,
      plate: own,
      card,
    });
    const withBDriver = await insertCar(db, {
      driverId: bDriver.userId,
      carrierId: a.id,
      plate: plateOf('VX'),
      card,
    });
    const retired = await insertCar(db, {
      driverId: aDriver.userId,
      carrierId: a.id,
      plate: plateOf('VR'),
      card,
      retiredAt: new Date(),
    });
    const ofB = await insertCar(db, {
      driverId: bDriver.userId,
      carrierId: b.id,
      plate: plateOf('VB'),
      card,
    });

    const list = await carsOf(http, authA, `?carrierId=${b.id}`);

    const ids = list.map((v) => v.vehicleId);
    expect(ids).toEqual(expect.arrayContaining([ofA, withBDriver]));
    expect(ids).not.toContain(retired);
    expect(ids).not.toContain(ofB);
    const rows = await db
      .select({
        id: vehicles.id,
        carrierId: vehicles.carrierId,
        retiredAt: vehicles.retiredAt,
      })
      .from(vehicles)
      .where(inArray(vehicles.id, ids));
    for (const row of rows)
      expect(row).toEqual({ id: row.id, carrierId: a.id, retiredAt: null });

    expect(list.find((v) => v.vehicleId === ofA)).toEqual({
      vehicleId: ofA,
      plate: own,
      make: 'Skoda',
      model: 'Octavia',
      year: 2019,
      driverName: 'Jānis Bērziņš',
      status: 'checked',
      reason: null,
    });
    expect(
      list.find((v) => v.vehicleId === withBDriver)?.driverName,
    ).toBeNull();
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
  });

  describe('carrier trips', () => {
    let riderId: string;

    beforeAll(async () => {
      riderId = (await insertUser(ctx.db, { phone: p(40), role: 'rider' })).id;
    });

    /** A trip of `driverId` stamped with `carrierId`, as dispatch would. */
    const stamped = (
      driverId: string,
      carrierId: string,
      sentAt: Date | SQL,
      over: Partial<typeof rideOffers.$inferInsert> = {},
    ) =>
      insertPastTrip(ctx.db, riderId, driverId, sentAt, { carrierId, ...over });

    it('T27: lists and exports a trip 5 years and 1 day old: no time floor (edge)', async () => {
      const d = await addDriver(http, authA, p(47));
      const old = await stamped(
        d.userId,
        a.id,
        sql`now() - interval '5 years 1 day'`,
      );

      const page = await tripsOf(http, authA, `?driverId=${d.userId}`);
      expect(idsOf(page)).toEqual([old]);
      expect(csvRowOf(await exportOf(http, authA), old)).toBeDefined();
    });

    it("T28: never lists an unstamped offer, and a moved driver's trips stay with the carrier that stamped them (edge)", async () => {
      // A's driver today, but the offer predates migration 0035: no stamp.
      const unstamped = await addDriver(http, authA, p(48));
      const before0035 = await insertPastTrip(
        ctx.db,
        riderId,
        unstamped.userId,
        YESTERDAY,
      );

      expect(
        await tripsOf(http, authA, `?driverId=${unstamped.userId}`),
      ).toEqual(EMPTY_PAGE);
      expect(idsOf(await tripsOf(http, authA))).not.toContain(before0035);

      const mover = await addDriver(http, authA, p(49));
      const withA = await stamped(
        mover.userId,
        a.id,
        sql`now() - interval '2 days'`,
      );
      await ctx.db
        .update(drivers)
        .set({ carrierId: b.id })
        .where(eq(drivers.userId, mover.userId));
      const withB = await stamped(mover.userId, b.id, YESTERDAY);
      expect((await driverRowOf(ctx.db, mover.userId))?.carrierId).toBe(b.id);

      expect(
        idsOf(await tripsOf(http, authA, `?driverId=${mover.userId}`)),
      ).toEqual([withA]);
      expect(
        idsOf(await tripsOf(http, authB, `?driverId=${mover.userId}`)),
      ).toEqual([withB]);
      expect(idsOf(await tripsOf(http, authB))).not.toContain(withA);
      expect(await exportOf(http, authB)).not.toContain(withA);
    });

    it('T29: from and to are whole Rīga days, both inclusive, across the spring clock change (edge)', async () => {
      const d = await addDriver(http, authA, p(50));
      const at = (local: string) => stamped(d.userId, a.id, riga(local));
      const dayBefore = await at('2026-02-28 23:59:59.999');
      const first = await at('2026-03-01 00:00:00');
      const last = await at('2026-03-31 23:59:59.999');
      const dayAfter = await at('2026-04-01 00:00:00');
      const range = `?driverId=${d.userId}&from=2026-03-01&to=2026-03-31`;

      const page = await tripsOf(http, authA, range);

      expect(page.trips.map((t) => [t.id, t.day, t.time])).toEqual([
        [last, '2026-03-31', '23:59'],
        [first, '2026-03-01', '00:00'],
      ]);
      // Without the bounds all four are there: the bounds did the filtering.
      expect(
        idsOf(await tripsOf(http, authA, `?driverId=${d.userId}`)),
      ).toEqual([dayAfter, last, first, dayBefore]);
      const csv = await exportOf(http, authA, range);
      expect(
        [first, last, dayBefore, dayAfter].map((id) => !!csvRowOf(csv, id)),
      ).toEqual([true, true, false, false]);
    });

    it.each([
      ['from after to', '?from=2026-03-02&to=2026-03-01'],
      ['a from day that does not exist', '?from=2026-02-31'],
      ['a to day that does not exist', '?to=2026-02-31'],
      ['a from day in year 0000', '?from=0000-01-01'],
      ['a to day in year 0000', '?to=0000-12-31'],
    ])(
      'T29: refuses %s with 400 on the list and the export, never a 500 (failure)',
      async (_case, query) => {
        await http
          .get(`/carrier/trips${query}`)
          .set('authorization', authA)
          .expect(400);
        await http
          .get(`/carrier/trips/export${query}`)
          .set('authorization', authA)
          .expect(400);
      },
    );

    it.each([
      [
        'lv',
        51,
        'Brauciena ID,Datums,Laiks,Šoferis,Statusa kods,Statuss,Iemesla kods,Iemesls,Rajons,Cena',
        { refused: 'Atteikts', reason: 'Pārāk tālu', provided: 'Veikts' },
      ],
      [
        'en',
        52,
        'Trip ID,Date,Time,Driver,Status code,Status,Reason code,Reason,Area,Fare',
        { refused: 'Refused', reason: 'Too far', provided: 'Provided' },
      ],
    ] as const)(
      'T30: exports a refusal with its reason and a provided trip with none, labelled in %s (expected)',
      async (lang, n, header, label) => {
        const d = await addDriver(http, authA, p(n));
        const provided = await stamped(
          d.userId,
          a.id,
          riga('2026-06-15 10:00'),
        );
        const refused = await stamped(
          d.userId,
          a.id,
          riga('2026-06-15 10:30'),
          {
            status: 'declined',
            declineReason: 'decline_too_far',
          },
        );

        const csv = await exportOf(
          http,
          authA,
          `?driverId=${d.userId}&lang=${lang}`,
        );

        const name = 'Jānis Bērziņš';
        expect(csv).toBe(
          [
            `\uFEFF${header}`,
            `${refused},2026-06-15,10:30,${name},refused,${label.refused},decline_too_far,${label.reason},,€12.40`,
            `${provided},2026-06-15,10:00,${name},provided,${label.provided},,,,€12.40`,
            '',
          ].join('\r\n'),
        );
      },
    );

    it('T32: exportForCarrier pages through every trip and refuses once the offers READ pass maxRows; a pending offer counts (edge)', async () => {
      const d = await createCarrier('SIA Pārvadātājs D');
      const driver = await insertUser(ctx.db, { phone: p(54), role: 'driver' });
      await ctx.db
        .insert(drivers)
        .values({ userId: driver.id, carrierId: d.id });
      const older = await stamped(
        driver.id,
        d.id,
        sql`now() - interval '3 hours'`,
      );
      // Not a trip, but a row read. Unexpired, so no sweeper touches it.
      await stamped(driver.id, d.id, sql`now() - interval '2 hours'`, {
        status: 'pending',
        respondedAt: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      const newer = await stamped(
        driver.id,
        d.id,
        sql`now() - interval '1 hour'`,
      );
      const repo = ctx.app.get(TripsRepository);
      const scope = { kind: 'carrier' as const, carrierId: d.id };
      const ids = (
        r: Awaited<ReturnType<TripsRepository['exportForCarrier']>>,
      ) => (r === 'too_large' ? r : r.map((t) => t.id));

      expect(ids(await repo.exportForCarrier(scope, 10, 2))).toEqual([
        newer,
        older,
      ]);
      // 3 offers read in two pages of 2, exactly the cap: passes. The extra
      // row a page reads to find the next one is not counted.
      expect(ids(await repo.exportForCarrier(scope, 3, 2))).toEqual([
        newer,
        older,
      ]);
      // 2 trips, but 3 offers read.
      expect(await repo.exportForCarrier(scope, 2, 2)).toBe('too_large');
    });

    it('T44: answers 422 export_too_large and sends no file over the cap (failure)', async () => {
      const spy = jest
        .spyOn(ctx.app.get(TripsRepository), 'exportForCarrier')
        .mockResolvedValueOnce('too_large');
      try {
        const res = await http
          .get('/carrier/trips/export?lang=en')
          .set('authorization', authA)
          .expect(422);

        expect(messageOf(res)).toBe('export_too_large');
        expect(res.headers['content-disposition']).toBeUndefined();
        expect(res.headers['content-type']).not.toContain('text/csv');
        expect(spy).toHaveBeenCalledWith({ kind: 'carrier', carrierId: a.id });
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('carrier licences', () => {
    it('T49: lists only its in-service linked cars, no card first then the earliest expiry, each with its state today (edge)', async () => {
      const d = await createCarrier('SIA Pārvadātājs Licences');
      await ctx.app.get(CarriersRepository).update(d.id, {
        licence: {
          number: 'ATD-0420',
          expiresOn: '2001-01-01',
          documentRef: 'scan-0420.pdf',
        },
      });
      const loginD = await provisionCarrierLogin(ctx.db, {
        phone: p(62),
        registerNumber: d.registerNumber,
      });
      if (loginD.outcome !== 'created') throw new Error(loginD.outcome);
      const authD = await bearer(loginD.userId, 'carrier');

      expect(await licencesOf(http, authD)).toEqual({
        carrier: {
          number: 'ATD-0420',
          expiresOn: '2001-01-01',
          state: 'expired',
        },
        vehicles: [],
      });

      const driver = await addDriver(http, authD, p(63));
      // Reverse-alphabetical, so a plate sort cannot pass for the expiry order.
      const [p1, p2, p3] = [plateOf('Z'), plateOf('M'), plateOf('A')];
      const car = (
        plate: string,
        over: { carrierId?: string | null; card?: string; retiredAt?: Date },
      ) =>
        insertCar(ctx.db, {
          driverId: driver.userId,
          carrierId: d.id,
          plate,
          ...over,
        });
      await car(p3, { card: '2099-12-31' });
      await car(p1, {});
      await car(p2, { card: '2001-01-01' });
      await car(plateOf('R'), { card: '2099-12-31', retiredAt: new Date() });
      await car(plateOf('N'), { card: '2099-12-31', carrierId: null });

      const body = await licencesOf(http, authD);

      expect(body.carrier.state).toBe('expired');
      expect(body.vehicles.map((v) => [v.plate, v.expiresOn, v.state])).toEqual(
        [
          [p1, null, 'none'],
          [p2, '2001-01-01', 'expired'],
          [p3, '2099-12-31', 'valid'],
        ],
      );
      expect(body.vehicles[0]!.number).toBeNull();
    });
  });

  describe('carrier vehicles', () => {
    /** A carrier of its own with a login, so no other test's cars are listed. */
    const carrierWithLogin = async (legalName: string, n: number) => {
      const carrier = await createCarrier(legalName);
      const login = await provisionCarrierLogin(ctx.db, {
        phone: p(n),
        registerNumber: carrier.registerNumber,
      });
      if (login.outcome !== 'created') throw new Error(login.outcome);
      return { id: carrier.id, auth: await bearer(login.userId, 'carrier') };
    };

    const APPROVE = {
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
    };
    const REJECT = {
      decision: 'reject',
      reasonCode: 'reject_requirements_not_met',
    };
    const decide = (id: string, body: object, auth = adminAuth) =>
      http
        .put(`/admin/vehicles/${id}/approval`)
        .set('authorization', auth)
        .send(body);

    const carDecisionsOf = (carId: string) =>
      ctx.db
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.vehicleId, carId))
        .orderBy(asc(approvalDecisions.seq));

    it('T85: refuses a plate in service in any case, its own or another carrier’s, with 409 plate_taken and leaves that car alone (failure)', async () => {
      const holder = await addDriver(http, authA, p(68));
      const sender = await addDriver(http, authA, p(69));
      const bDriver = await addDriver(http, authB, p(70));
      const ownCar = await addCar(http, authA, carBody(holder.userId));
      await decide(ownCar.vehicleId, APPROVE).expect(200);
      const bCar = await addCar(http, authB, carBody(bDriver.userId));

      for (const held of [ownCar, bCar]) {
        const before = await carRowsOf(ctx.db, held.plate);
        const decisions = await carDecisionsOf(held.vehicleId);
        expect(before).toHaveLength(1);
        expect(decisions).toHaveLength(held === ownCar ? 1 : 0);

        // Another driver and another card, so an overwrite would show.
        const sent = carBody(sender.userId, held.plate.toLowerCase());
        expect(sent.plate).not.toBe(held.plate);
        const res = await postCar(http, authA, {
          ...sent,
          licenceCard: { ...sent.licenceCard, number: 'LK-OTHER' },
        });

        expect([res.status, messageOf(res)]).toEqual([409, 'plate_taken']);
        expect(await carRowsOf(ctx.db, held.plate)).toEqual(before);
        expect(await carDecisionsOf(held.vehicleId)).toEqual(decisions);
      }
      expect(
        await ctx.db
          .select()
          .from(vehicles)
          .where(eq(vehicles.driverId, sender.userId)),
      ).toEqual([]);
    });

    describe('where a car stands', () => {
      let auth: string;
      let driverId: string;
      let carrierId: string;
      /** T86a's cars, every card in date. */
      let cars: { id: string; name: string }[];

      const stored = (card?: string) =>
        insertCar(ctx.db, { driverId, carrierId, plate: plateOf('S'), card });
      const added = async () =>
        (await addCar(http, auth, carBody(driverId))).vehicleId;

      beforeAll(async () => {
        const own = await carrierWithLogin('SIA Pārvadātājs Statusi', 71);
        auth = own.auth;
        carrierId = own.id;
        driverId = (await addDriver(http, auth, p(72))).userId;

        const inDate = '2099-12-31';
        cars = [
          { name: 'card by carrier, undecided', id: await added() },
          { name: 'card by admin, undecided', id: await stored(inDate) },
          // The carrier's card: an admin's would count without the approval.
          { name: 'approved', id: await added() },
          // An admin's card: it would count without the rejection.
          { name: 'rejected', id: await stored(inDate) },
          { name: 'no card, undecided', id: await stored() },
          { name: 'no card, approved', id: await stored() },
          { name: 'no card, rejected', id: await stored() },
        ];
        for (const { id, name } of cars) {
          if (name.endsWith('approved')) await decide(id, APPROVE).expect(200);
          if (name.endsWith('rejected')) await decide(id, REJECT).expect(200);
        }
      });

      it('T86a: tells the carrier where each car stands (expected)', async () => {
        const byId = new Map(
          (await carsOf(http, auth)).map((v) => [v.vehicleId, v.status]),
        );

        expect(cars.map((c) => [c.name, byId.get(c.id)])).toEqual([
          ['card by carrier, undecided', 'pending'],
          ['card by admin, undecided', 'checked'],
          ['approved', 'approved'],
          ['rejected', 'rejected'],
          ['no card, undecided', 'no_card'],
          ['no card, approved', 'no_card'],
          ['no card, rejected', 'rejected'],
        ]);
      });

      it('T86b: tells the reason of a rejection, its note only beside reject_other, and never the admin (edge)', async () => {
        const adminName = 'Zigfrīda Administratore';
        const admin = await insertUser(ctx.db, { phone: p(73), role: 'admin' });
        await ctx.db
          .update(users)
          .set({ displayName: adminName })
          .where(eq(users.id, admin.id));
        const namedAuth = await bearer(admin.id, 'admin');
        const hidden = 'Iekšēja piezīme 323-T86b';
        const shown = 'Bojāts numurs';
        const named = await added();
        const other = await added();

        await decide(
          named,
          { ...REJECT, reasonText: hidden },
          namedAuth,
        ).expect(200);
        await decide(
          other,
          {
            decision: 'reject',
            reasonCode: 'reject_other',
            reasonText: shown,
          },
          namedAuth,
        ).expect(200);
        // The note and the admin are on record, so their absence below is the
        // route's doing.
        expect(await carDecisionsOf(named)).toMatchObject([
          { actorId: admin.id, reasonText: hidden },
        ]);

        const res = await http
          .get('/carrier/vehicles')
          .set('authorization', auth)
          .expect(200);

        const reasonOf = (id: string) =>
          (res.body as CarrierVehicle[]).find((v) => v.vehicleId === id)
            ?.reason;
        expect(reasonOf(named)).toEqual({
          code: 'reject_requirements_not_met',
          text: null,
        });
        expect(reasonOf(other)).toEqual({ code: 'reject_other', text: shown });
        expect(res.text).not.toContain(adminName);
        expect(res.text).not.toContain(hidden);
      });

      it('T86c: the licence list says the same, and a card in date is valid only on a car that counts (edge)', async () => {
        const expired = await stored('2001-01-01');
        await decide(expired, REJECT).expect(200);

        const byId = new Map(
          (await licencesOf(http, auth)).vehicles.map((v) => [v.vehicleId, v]),
        );

        expect(
          [...cars, { id: expired, name: 'rejected, card expired' }].map(
            (c) => [c.name, byId.get(c.id)?.status, byId.get(c.id)?.state],
          ),
        ).toEqual([
          ['card by carrier, undecided', 'pending', 'unapproved'],
          ['card by admin, undecided', 'checked', 'valid'],
          ['approved', 'approved', 'valid'],
          ['rejected', 'rejected', 'unapproved'],
          ['no card, undecided', 'no_card', 'none'],
          ['no card, approved', 'no_card', 'none'],
          ['no card, rejected', 'rejected', 'none'],
          ['rejected, card expired', 'rejected', 'expired'],
        ]);
      });

      it('T86d: lists to an admin only the cars in service that wait for a decision, each until it is decided (expected)', async () => {
        const retired = await added();
        await ctx.db
          .update(vehicles)
          .set({ retiredAt: new Date() })
          .where(eq(vehicles.id, retired));
        const waiting = await added();
        const mine = [
          ...cars,
          { id: retired, name: 'retired' },
          { id: waiting, name: 'waiting' },
        ];
        const listed = async () => {
          const ids = (await waitingCars(http, adminAuth)).map(
            (v) => v.vehicleId,
          );
          return mine.filter((c) => ids.includes(c.id)).map((c) => c.name);
        };

        expect(await listed()).toEqual([
          'card by carrier, undecided',
          'waiting',
        ]);
        await decide(waiting, APPROVE).expect(200);
        expect(await listed()).toEqual(['card by carrier, undecided']);
      });

      it('T86e: a row names the car’s own carrier, not its driver’s, also for an approved driver (edge)', async () => {
        const driver = await addDriver(http, auth, p(77));
        // The status alone: `approveDriver` would also card the car as an admin.
        await ctx.db
          .update(drivers)
          .set({ approvalStatus: 'approved' })
          .where(eq(drivers.userId, driver.userId));
        const plate = plateOf('W');
        const { vehicleId } = await addCar(http, auth, {
          ...carBody(driver.userId, plate),
          make: 'Toyota',
          model: 'Prius',
          year: 2021,
        });
        const setCar = (set: Partial<typeof vehicles.$inferInsert>) =>
          ctx.db.update(vehicles).set(set).where(eq(vehicles.id, vehicleId));
        const rowOf = async () =>
          (await waitingCars(http, adminAuth)).find(
            (v) => v.vehicleId === vehicleId,
          );

        await setCar({
          carrierId: b.id,
          createdAt: new Date('2026-12-01T10:00:00Z'),
        });
        const row = {
          vehicleId,
          plate,
          make: 'Toyota',
          model: 'Prius',
          year: 2021,
          carrierName: 'SIA Pārvadātājs B',
          driverId: driver.userId,
          driverName: 'Jānis Bērziņš',
          createdAt: '2026-12-01T10:00:00.000Z',
        };
        expect(await rowOf()).toEqual(row);

        await setCar({ carrierId: null });
        expect(await rowOf()).toEqual({ ...row, carrierName: null });
      });

      it('T86f: lists the undated cars first, by plate, then the longest wait (edge)', async () => {
        const driver = await addDriver(http, auth, p(78));
        const ids = new Map<string, string>();
        // Neither the insert order nor the plate order is the one expected.
        // Four undated: two would often be in plate order without the sort.
        for (const [name, prefix, createdAt] of [
          ['5 December', 'A', new Date('2026-12-05T10:00:00Z')],
          ['undated Z', 'Z', null],
          ['undated W', 'W', null],
          ['1 December', 'B', new Date('2026-12-01T10:00:00Z')],
          ['undated Y', 'Y', null],
          ['undated V', 'V', null],
        ] as const) {
          const body = carBody(driver.userId, plateOf(prefix));
          const { vehicleId } = await addCar(http, auth, body);
          await ctx.db
            .update(vehicles)
            .set({ createdAt })
            .where(eq(vehicles.id, vehicleId));
          ids.set(vehicleId, name);
        }

        const list = await waitingCars(http, adminAuth);

        expect(list.flatMap((v) => ids.get(v.vehicleId) ?? [])).toEqual([
          'undated V',
          'undated W',
          'undated Y',
          'undated Z',
          '1 December',
          '5 December',
        ]);
      });
    });

    it('T88: refuses a blank card number with 400 and stores no car (failure)', async () => {
      const driver = await addDriver(http, authA, p(76));
      const valid = carBody(driver.userId);

      await postCar(http, authA, {
        ...valid,
        licenceCard: { ...valid.licenceCard, number: '   ' },
      }).expect(400);

      expect(await carRowsOf(ctx.db, valid.plate)).toEqual([]);
    });
  });
});
