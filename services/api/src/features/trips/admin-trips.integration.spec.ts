import { carriers, drivers } from '@taxi/db';
import type { AdminTripPage, UserRole } from '@taxi/shared';
import { sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createTestApp,
  insertPastRide,
  insertPastTrip,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { AuthTokenService } from '../auth';
import { TripsRepository } from './trips.repository';

/** `+371480` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371480', n);

/** A local wall-clock time in Rīga, converted by Postgres. */
const riga = (local: string): SQL =>
  sql`${local}::timestamp at time zone 'Europe/Riga'`;

/** Window W: June 1995, which no other spec writes. */
const W = 'from=1995-06-01&to=1995-06-30';

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

const keysOf = (o: object) => Object.keys(o).sort().join(' ');

describe('admin trips (#20, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let adminAuth: string;
  let dispatcherAuth: string;
  let carrierAuth: string;
  let riderAuth: string;
  let riderId: string;
  let driverB: string;
  let r1b: string;
  let r2c: string;
  let r3b: string;
  let r4c: string;
  let r5a: string;
  let r6b: string;

  /** The raw `GET /admin/trips` body, never a schema parse: zod would strip a leaked key. */
  const tripsOf = async (query: string): Promise<AdminTripPage> =>
    (
      await http
        .get(`/admin/trips?${query}`)
        .set('authorization', adminAuth)
        .expect(200)
    ).body as AdminTripPage;

  const idsOf = (page: AdminTripPage) => page.trips.map((t) => t.id);

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    const tokens = ctx.app.get(AuthTokenService);
    const user = (n: number, role: UserRole) =>
      insertUser(ctx.db, { phone: p(n), role });
    const bearer = async (n: number, role: UserRole) => {
      const u = await user(n, role);
      return `Bearer ${(await tokens.issue({ id: u.id, role })).accessToken}`;
    };
    adminAuth = await bearer(1, 'admin');
    dispatcherAuth = await bearer(2, 'dispatcher');
    carrierAuth = await bearer(3, 'carrier');
    riderAuth = await bearer(4, 'rider');
    riderId = (await user(5, 'rider')).id;

    const driver = async (n: number) => {
      const u = await user(n, 'driver');
      await ctx.db.insert(drivers).values({ userId: u.id });
      return u.id;
    };
    const driverA = await driver(10);
    driverB = await driver(11);
    const driverC = await driver(12);

    const carrier = async (legalName: string, n: number) => {
      const [row] = await ctx.db
        .insert(carriers)
        .values({
          legalName,
          registerNumber: randomUUID().replace(/-/g, '').slice(0, 11),
          vatStatus: 'registered',
          licenceNumber: `ATD-048${n}`,
          licenceExpiresOn: '2099-12-31',
          licenceVerifiedBy: 'admin_document_check',
          licenceDocumentRef: `scan-048${n}.pdf`,
        })
        .returning({ id: carriers.id });
      return row!.id;
    };
    const x = await carrier('SIA Alfa', 1);
    const y = await carrier('SIA Beta', 2);

    // R1: settled; A declined at 06-10 09:00, B accepted at 09:01 for X.
    const r1 = await insertPastRide(ctx.db, riderId, 'settled');
    await insertPastTrip(ctx.db, riderId, driverA, riga('1995-06-10 09:00'), {
      rideId: r1,
      status: 'declined',
      declineReason: 'decline_too_far',
    });
    r1b = await insertPastTrip(
      ctx.db,
      riderId,
      driverB,
      riga('1995-06-10 09:01'),
      { rideId: r1, carrierId: x },
    );
    // R2: settled; C accepted at 06-11 10:00, no carrier.
    r2c = await insertPastTrip(
      ctx.db,
      riderId,
      driverC,
      riga('1995-06-11 10:00'),
      { rideId: await insertPastRide(ctx.db, riderId, 'settled') },
    );
    // R3: cancelled by the rider; B accepted at 06-12 11:00 for Y.
    r3b = await insertPastTrip(
      ctx.db,
      riderId,
      driverB,
      riga('1995-06-12 11:00'),
      {
        rideId: await insertPastRide(ctx.db, riderId, 'cancelled_by_rider'),
        carrierId: y,
      },
    );
    // R4: still running; C accepted at 06-13.
    r4c = await insertPastTrip(
      ctx.db,
      riderId,
      driverC,
      riga('1995-06-13 12:00'),
      { rideId: await insertPastRide(ctx.db, riderId, 'in_progress') },
    );
    // R5: offered; a pending offer to A at 06-14. Unexpired, so no sweeper touches it.
    r5a = await insertPastTrip(
      ctx.db,
      riderId,
      driverA,
      riga('1995-06-14 12:00'),
      {
        rideId: await insertPastRide(ctx.db, riderId, 'offered'),
        status: 'pending',
        respondedAt: null,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    );
    // R6: cancelled by the system; B's offer at 06-15, answered, then revoked.
    r6b = await insertPastTrip(
      ctx.db,
      riderId,
      driverB,
      riga('1995-06-15 12:00'),
      {
        rideId: await insertPastRide(ctx.db, riderId, 'cancelled_by_system'),
        status: 'revoked',
      },
    );
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('A1: lists each accepted ride once, every carrier and none, with carrier and commission on a provided trip only (expected)', async () => {
    const page = await tripsOf(W);

    expect(idsOf(page)).toEqual([r3b, r2c, r1b]);
    const byId = (id: string) => page.trips.find((t) => t.id === id)!;
    expect(byId(r1b)).toMatchObject({
      status: 'provided',
      fareCents: 1240,
      commissionCents: 186,
      carrierName: 'SIA Alfa',
    });
    expect(byId(r2c).carrierName).toBeNull();
    expect(byId(r3b)).toMatchObject({
      status: 'cancelled',
      fareCents: null,
      commissionCents: null,
      carrierName: 'SIA Beta',
    });
  });

  it('A2: leaves out the running ride, the pending offer and the released ride (edge)', async () => {
    const ids = idsOf(await tripsOf(W));

    expect(ids).not.toContain(r4c);
    expect(ids).not.toContain(r5a);
    expect(ids).not.toContain(r6b);
  });

  it('A3: filters by driver, and from and to are whole Rīga days (edge)', async () => {
    expect(idsOf(await tripsOf(`${W}&driverId=${driverB}`))).toEqual([
      r3b,
      r1b,
    ]);

    const july = (local: string) =>
      insertPastTrip(ctx.db, riderId, driverB, riga(local));
    const last = await july('1995-07-11 23:59');
    await july('1995-07-12 00:00');

    expect(idsOf(await tripsOf('from=1995-07-01&to=1995-07-11'))).toEqual([
      last,
    ]);
  });

  it('A4: pages with before, and refuses a before that is no uuid (failure)', async () => {
    expect(idsOf(await tripsOf(`before=${r3b}&${W}`))).toEqual([r2c, r1b]);

    await http
      .get('/admin/trips?before=x')
      .set('authorization', adminAuth)
      .expect(400);
  });

  it.each(['/admin/trips', '/admin/trips/export'])(
    'A5: %s answers 403 to a dispatcher, a carrier and a rider, and 401 with no token (failure)',
    async (path) => {
      for (const auth of [dispatcherAuth, carrierAuth, riderAuth])
        await http.get(path).set('authorization', auth).expect(403);
      await http.get(path).expect(401);
    },
  );

  it('A6: a row holds exactly the carrier columns plus carrier and commission, no rider key (failure — a leaked field)', async () => {
    const page = await tripsOf(W);

    for (const trip of page.trips)
      expect(keysOf(trip)).toBe(
        'carrierName commissionCents day driverId driverName fareCents id pickupArea reasonCode status time',
      );
  });

  it('A7: exports the same trips as a CSV with fare, carrier and commission (expected)', async () => {
    const res = await http
      .get(`/admin/trips/export?${W}&lang=en`)
      .set('authorization', adminAuth)
      .expect(200);

    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="trips.csv"',
    );
    const [header, ...rest] = res.text.split('\r\n');
    expect(header).toMatch(/,Fare,Carrier,Commission$/);
    const data = rest.filter((line) => line !== '');
    expect(data).toHaveLength(3);
    const rowOf = (id: string) => data.find((l) => l.startsWith(`${id},`))!;
    expect(rowOf(r1b)).toMatch(/,€12\.40,SIA Alfa,€1\.86$/);
    expect(rowOf(r3b)).toMatch(/,,SIA Beta,$/);
  });

  it('A8: exportForAdmin refuses once the offers read pass maxRows, and the route answers 422 with no file (failure)', async () => {
    const repo = ctx.app.get(TripsRepository);
    const scope = {
      kind: 'admin' as const,
      from: '1995-06-01',
      to: '1995-06-30',
    };

    expect(await repo.exportForAdmin(scope, 3, 1)).toBe('too_large');
    const all = await repo.exportForAdmin(scope, 4, 1);
    expect(all === 'too_large' ? all : all.map((t) => t.id)).toEqual([
      r3b,
      r2c,
      r1b,
    ]);

    const spy = jest
      .spyOn(repo, 'exportForAdmin')
      .mockResolvedValueOnce('too_large');
    try {
      const res = await http
        .get(`/admin/trips/export?${W}&lang=en`)
        .set('authorization', adminAuth)
        .expect(422);

      expect(messageOf(res)).toBe('export_too_large');
      expect(res.headers['content-disposition']).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});
