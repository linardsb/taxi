import { Logger } from '@nestjs/common';
import { approvalDecisions, carriers, carrierVersions } from '@taxi/db';
import { carrierSchema } from '@taxi/shared';
import { asc, DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { AuthTokenService } from '../auth';
import { CarriersRepository } from './carriers.repository';

/**
 * `+371380` is this spec file's E.164 range — see phoneFor(). (`+371370` is
 * already the driver-licence spec's.)
 */
const p = (n: number) => phoneFor('+371380', n);

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

/** Carriers are never deleted and the test DB lives for the run: a fresh number each time. */
const regNo = () => randomUUID().replace(/-/g, '').slice(0, 11);

const carrierBody = () => ({
  legalName: 'SIA Lēmums',
  registerNumber: regNo(),
  vatStatus: 'registered',
  licence: {
    number: 'ATD-0002',
    expiresOn: '2027-03-31',
    documentRef: 'scan-0002.pdf',
  },
});

describe('PUT /admin/carriers/:id/approval (#319, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let adminId: string;
  let adminAuth: string;
  let dispatcherAuth: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    const admin = await insertUser(ctx.db, { phone: p(1), role: 'admin' });
    adminId = admin.id;
    adminAuth = `Bearer ${(await tokens.issue({ id: admin.id, role: 'admin' })).accessToken}`;
    const dispatcher = await insertUser(ctx.db, {
      phone: p(2),
      role: 'dispatcher',
    });
    dispatcherAuth = `Bearer ${(await tokens.issue({ id: dispatcher.id, role: 'dispatcher' })).accessToken}`;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  const createCarrier = async () =>
    carrierSchema.parse(
      (
        await http
          .post('/admin/carriers')
          .set('authorization', adminAuth)
          .send(carrierBody())
          .expect(201)
      ).body,
    );

  const decide = (id: string, body: object, auth = adminAuth) =>
    http
      .put(`/admin/carriers/${id}/approval`)
      .set('authorization', auth)
      .send(body);

  const statusOf = async (id: string) =>
    (
      await ctx.db
        .select({ status: carriers.status })
        .from(carriers)
        .where(eq(carriers.id, id))
    )[0]!.status;

  const decisionsOf = (carrierId: string) =>
    ctx.db
      .select()
      .from(approvalDecisions)
      .where(eq(approvalDecisions.carrierId, carrierId))
      .orderBy(asc(approvalDecisions.seq));

  /** `previous->>'status'` of every version row of one carrier, oldest first. */
  const versionStatuses = async (carrierId: string) =>
    (
      await ctx.db
        .select({ previous: carrierVersions.previous })
        .from(carrierVersions)
        .where(eq(carrierVersions.carrierId, carrierId))
        .orderBy(asc(carrierVersions.seq))
    ).map((r) => (r.previous as { status: string }).status);

  /** The database's own clock, so `decided_at` is compared on one clock. */
  const dbNow = async () =>
    new Date(
      (
        await ctx.db.execute<{ now: string }>(
          sql`SELECT clock_timestamp()::text AS now`,
        )
      ).rows[0]!.now,
    );

  const APPROVE = { decision: 'approve', reasonCode: 'approve_checks_passed' };

  it('T6: an admin approves a pending carrier with a note — one decision, one version row, a log without the note (expected)', async () => {
    const carrier = await createCarrier();
    const note = 'Dokumenti pārbaudīti klātienē 319';
    const log = jest.spyOn(Logger.prototype, 'log');

    const before = await dbNow();
    const res = await decide(carrier.id, { ...APPROVE, reasonText: note });
    const after = await dbNow();

    expect(res.status).toBe(200);
    expect(carrierSchema.parse(res.body).status).toBe('active');
    expect(await statusOf(carrier.id)).toBe('active');

    const rows = await decisionsOf(carrier.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      carrierId: carrier.id,
      driverId: null,
      vehicleId: null,
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      reasonText: note,
      actorId: adminId,
    });
    expect(rows[0]!.decidedAt.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
    expect(rows[0]!.decidedAt.getTime()).toBeLessThanOrEqual(after.getTime());

    expect(await versionStatuses(carrier.id)).toEqual(['pending']);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'carrier.approval.status_changed',
        carrierId: carrier.id,
        actorId: adminId,
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        from: 'pending',
        to: 'active',
      }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(note);
  });

  it('T7: approve, suspend, reinstate — statuses, decisions and versions in order (expected)', async () => {
    const carrier = await createCarrier();

    const steps = [
      [APPROVE, 'active'],
      [
        { decision: 'suspend', reasonCode: 'suspend_safety_concern' },
        'suspended',
      ],
      [
        { decision: 'reinstate', reasonCode: 'reinstate_issue_resolved' },
        'active',
      ],
    ] as const;
    for (const [body, status] of steps) {
      const res = await decide(carrier.id, body);
      expect(res.status).toBe(200);
      expect(carrierSchema.parse(res.body).status).toBe(status);
      expect(await statusOf(carrier.id)).toBe(status);
    }

    expect((await decisionsOf(carrier.id)).map((r) => r.decision)).toEqual([
      'approve',
      'suspend',
      'reinstate',
    ]);
    expect(await versionStatuses(carrier.id)).toEqual([
      'pending',
      'active',
      'suspended',
    ]);
  });

  // Which bodies the schema refuses is proved in @taxi/shared's approval test;
  // this case proves the route runs the schema before anything is written.
  it('T8: an *_other code with no note is a 400 and records nothing (failure)', async () => {
    const carrier = await createCarrier();

    const res = await decide(carrier.id, {
      decision: 'reject',
      reasonCode: 'reject_other',
    });

    expect(res.status).toBe(400);
    expect(messageOf(res)).toBe('validation_failed');
    expect(await decisionsOf(carrier.id)).toHaveLength(0);
    expect(await statusOf(carrier.id)).toBe('pending');
  });

  it('T9: a dispatcher is refused 403 insufficient_role and nothing is recorded (failure)', async () => {
    const carrier = await createCarrier();

    const res = await decide(carrier.id, APPROVE, dispatcherAuth);

    expect(res.status).toBe(403);
    expect(messageOf(res)).toBe('insufficient_role');
    expect(await decisionsOf(carrier.id)).toHaveLength(0);
    expect(await statusOf(carrier.id)).toBe('pending');
  });

  it('T10: a move not allowed is 409, an unknown carrier 404 — counts unchanged (failure + edge)', async () => {
    const approved = await createCarrier();
    expect((await decide(approved.id, APPROVE)).status).toBe(200);
    const pending = await createCarrier();

    const repeat = await decide(approved.id, APPROVE);
    expect(repeat.status).toBe(409);
    expect(messageOf(repeat)).toBe('decision_not_allowed');

    const reinstate = await decide(pending.id, {
      decision: 'reinstate',
      reasonCode: 'reinstate_issue_resolved',
    });
    expect(reinstate.status).toBe(409);
    expect(messageOf(reinstate)).toBe('decision_not_allowed');

    const unknown = randomUUID();
    const missing = await decide(unknown, APPROVE);
    expect(missing.status).toBe(404);
    expect(messageOf(missing)).toBe('carrier_not_found');

    expect(await statusOf(approved.id)).toBe('active');
    expect(await decisionsOf(approved.id)).toHaveLength(1);
    expect(await versionStatuses(approved.id)).toEqual(['pending']);
    expect(await statusOf(pending.id)).toBe('pending');
    expect(await decisionsOf(pending.id)).toHaveLength(0);
    expect(await versionStatuses(pending.id)).toEqual([]);
    expect(await decisionsOf(unknown)).toHaveLength(0);
  });

  it('T11: two identical concurrent approvals give one 200 and one 409, one decision, one version (edge — the row lock)', async () => {
    const carrier = await createCarrier();
    let inFlight: Promise<request.Response>[] = [];

    await ctx.db.transaction(async (tx) => {
      // Hold the carrier's row lock so both requests are in flight together.
      await tx.execute(
        sql`SELECT id FROM carriers WHERE id = ${carrier.id} FOR UPDATE`,
      );
      // supertest sends on `.then`, so both are on the wire before we wait.
      inFlight = [
        decide(carrier.id, APPROVE).then((r) => r),
        decide(carrier.id, APPROVE).then((r) => r),
      ];

      // Wait until both backends wait on a lock in a statement on `carriers`
      // — whichever statement: with the lock it is the SELECT … FOR UPDATE,
      // without it the UPDATE.
      const deadline = Date.now() + 5_000;
      for (;;) {
        const { rows } = await ctx.db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database()
                AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND query ILIKE '%carriers%'`,
        );
        if (rows[0]!.n >= 2) break;
        if (Date.now() > deadline)
          throw new Error(
            `only ${rows[0]!.n} of 2 requests waited on the carrier lock within 5 s`,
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
    expect(await decisionsOf(carrier.id)).toHaveLength(1);
    expect(await versionStatuses(carrier.id)).toEqual(['pending']);
    expect(await statusOf(carrier.id)).toBe('active');
  });

  it('T12: an admin token for no user — the decision insert fails, 401, and the status does not change (failure)', async () => {
    const carrier = await createCarrier();
    const ghost = `Bearer ${(await tokens.issue({ id: randomUUID(), role: 'admin' })).accessToken}`;

    const res = await decide(carrier.id, APPROVE, ghost);

    expect(res.status).toBe(401);
    expect(messageOf(res)).toBe('invalid_token');
    expect(await statusOf(carrier.id)).toBe('pending');
    expect(await decisionsOf(carrier.id)).toHaveLength(0);
    expect(await versionStatuses(carrier.id)).toEqual([]);
  });

  it('T12b: when the decision insert fails, no log line carries the note (failure)', async () => {
    const carrier = await createCarrier();
    const ghost = `Bearer ${(await tokens.issue({ id: randomUUID(), role: 'admin' })).accessToken}`;
    const note = 'Privāta piezīme 319-b';
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    const res = await decide(
      carrier.id,
      { ...APPROVE, reasonText: note },
      ghost,
    );

    expect(res.status).toBe(401);
    // `inspect`, not `JSON.stringify`: an Error argument stringifies to `{}`.
    const logged = inspect(
      spies.map((s) => s.mock.calls),
      { depth: 10 },
    );
    expect(logged).not.toContain(note);
  });

  it('T13: an unmapped query failure answers a bare 500 and logs only the SQLSTATE, never the bound values (expected)', async () => {
    const carrier = await createCarrier();
    const note = 'Privāta piezīme 354';
    const failing = () => ctx.db.execute(sql`select ${note}::int`);
    // Premise: the raw failure is a DrizzleQueryError that carries the note.
    const raw: unknown = await failing().catch((e: unknown) => e);
    expect(raw).toBeInstanceOf(DrizzleQueryError);
    expect((raw as Error).message).toContain(note);
    jest
      .spyOn(ctx.app.get(CarriersRepository), 'decide')
      .mockImplementation(failing as never);
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    const res = await decide(carrier.id, { ...APPROVE, reasonText: note });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      statusCode: 500,
      message: 'Internal Server Error',
    });
    expect(res.text).not.toContain('piezīme');
    const logged = inspect(
      spies.map((s) => s.mock.calls),
      { depth: 10 },
    );
    expect(logged).not.toContain('piezīme');
    expect(logged).not.toContain('params:');
    expect(spies[2]).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'http.exception.query_failed',
        sqlState: '22P02',
        method: 'PUT',
        route: '/admin/carriers/:id/approval',
      }),
    );
  });

  it('T14: a non-Drizzle error still answers 500 and is logged whole by Nest, with no query_failed event (failure)', async () => {
    const carrier = await createCarrier();
    jest
      .spyOn(ctx.app.get(CarriersRepository), 'decide')
      .mockRejectedValue(new Error('unexpected fault 354'));
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );

    const res = await decide(carrier.id, APPROVE);

    expect(res.status).toBe(500);
    expect(inspect(spies[2]!.mock.calls, { depth: 10 })).toContain(
      'unexpected fault 354',
    );
    for (const spy of spies) {
      for (const call of spy.mock.calls) {
        expect(call).not.toContainEqual(
          expect.objectContaining({ event: 'http.exception.query_failed' }),
        );
      }
    }
  });
});
