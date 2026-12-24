import { Logger } from '@nestjs/common';
import { approvalDecisions, drivers, users } from '@taxi/db';
import {
  adminDriverDetailSchema,
  authSessionSchema,
  type DriverApprovalStatus,
  type StatusDecision,
} from '@taxi/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { inspect } from 'node:util';
import request from 'supertest';
import {
  createTestApp,
  insertUser,
  licenceDriver,
  phoneFor,
  type TestApp,
} from '../../../../test/harness';
import { AuthTokenService } from '../../auth';

/** `+371400` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371400', n);

const ADMIN_NAME = 'Dina Ozola';

const messageOf = (res: request.Response) =>
  (res.body as { message: string }).message;

/**
 * `approval` as it is on the wire. Never through `driverMeSchema`: its default
 * would supply a missing field, and it strips a key that leaked.
 */
const approvalIn = (res: request.Response) =>
  (res.body as { approval?: unknown }).approval;

describe('driver review request (#322, integration)', () => {
  let ctx: TestApp;
  let http: ReturnType<typeof request>;
  let tokens: AuthTokenService;
  let adminAuth: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    http = request(ctx.app.getHttpServer());
    tokens = ctx.app.get(AuthTokenService);
    const admin = await insertUser(ctx.db, { phone: p(1), role: 'admin' });
    await ctx.db
      .update(users)
      .set({ displayName: ADMIN_NAME })
      .where(eq(users.id, admin.id));
    adminAuth = `Bearer ${(await tokens.issue({ id: admin.id, role: 'admin' })).accessToken}`;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await ctx.app.close();
  });

  const getMe = (auth: string) =>
    http.get('/drivers/me').set('authorization', auth).expect(200);

  const askReview = (auth: string) =>
    http.post('/drivers/me/review-request').set('authorization', auth);

  const getDetail = (id: string) =>
    http
      .get(`/admin/drivers/${id}`)
      .set('authorization', adminAuth)
      .expect(200);

  const decide = (
    id: string,
    decision: StatusDecision,
    reasonCode: string,
    reasonText?: string,
  ) =>
    http
      .put(`/admin/drivers/${id}/approval`)
      .set('authorization', adminAuth)
      .send({
        decision,
        reasonCode,
        ...(reasonText === undefined ? {} : { reasonText }),
      })
      .expect(200);

  /** A self-registered driver: `pending`, no vehicle, their row created by the first read. */
  async function newDriver(n: number) {
    const phone = p(n);
    await http
      .post('/auth/otp/request')
      .send({ phone, role: 'driver' })
      .expect(200);
    const res = await http
      .post('/auth/otp/verify')
      .send({ phone, code: ctx.sms.lastCodeFor(phone)! })
      .expect(200);
    const session = authSessionSchema.parse(res.body);
    const auth = `Bearer ${session.accessToken}`;
    await getMe(auth);
    return { id: session.user.id, auth };
  }

  let plateSeq = 0;

  /** A driver an admin approved, so the next decision may be a suspension. */
  async function approvedDriver(n: number) {
    const d = await newDriver(n);
    await http
      .post('/drivers/me/vehicles')
      .set('authorization', d.auth)
      .send({
        plate: `RV${String(++plateSeq).padStart(4, '0')}`,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
      })
      .expect(201);
    await licenceDriver(ctx.db, d.id);
    await decide(d.id, 'approve', 'approve_checks_passed');
    return d;
  }

  const statusOf = async (id: string) =>
    (await ctx.db.select().from(drivers).where(eq(drivers.userId, id)))[0]
      ?.approvalStatus;

  /** A status with no decision behind it: what predates the record. */
  async function setStatusInSql(id: string, status: DriverApprovalStatus) {
    await ctx.db
      .update(drivers)
      .set({ approvalStatus: status })
      .where(eq(drivers.userId, id));
    expect(await statusOf(id)).toBe(status);
  }

  /** A driver's `review_requested` rows, oldest first. */
  const requestsOf = async (driverId: string) =>
    (
      await ctx.db
        .select()
        .from(approvalDecisions)
        .where(eq(approvalDecisions.driverId, driverId))
        .orderBy(asc(approvalDecisions.seq))
    ).filter((r) => r.decision === 'review_requested');

  /** Every argument of every Nest log, warn and error line written during `work`. */
  async function loggedDuring(work: () => Promise<void>): Promise<unknown[]> {
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );
    try {
      await work();
      return spies.flatMap((s) => s.mock.calls as unknown[][]).flat();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  }

  const reviewLines = (logged: unknown[]) =>
    logged.filter(
      (line) =>
        (line as { event?: string } | null)?.event ===
        'driver.approval.review_requested',
    );

  it('T3 (#322): a suspended driver reads the reason’s code and nothing of the note, the admin or another driver (expected)', async () => {
    const note = 'OCTA polise beigusies 322-a';
    const d = await approvedDriver(10);
    await decide(d.id, 'suspend', 'suspend_documents_expired', note);
    const other = await approvedDriver(11);
    await decide(other.id, 'suspend', 'suspend_complaint_under_review');

    // Positive control: the record holds both, and an admin does read them.
    const admins = (await getDetail(d.id)).text;
    expect(admins).toContain(note);
    expect(admins).toContain(ADMIN_NAME);

    const mine = await getMe(d.auth);
    expect(approvalIn(mine)).toEqual({
      reason: { code: 'suspend_documents_expired', text: null },
      reviewRequested: false,
    });
    expect(mine.text).not.toContain(note);
    expect(mine.text).not.toContain(ADMIN_NAME);
    expect(mine.text).not.toContain('suspend_complaint_under_review');

    const theirs = await getMe(other.auth);
    expect(approvalIn(theirs)).toEqual({
      reason: { code: 'suspend_complaint_under_review', text: null },
      reviewRequested: false,
    });
  });

  it('T4 (#322): a suspended driver’s request is recorded as theirs, keeps the reason and changes no status (expected)', async () => {
    const d = await approvedDriver(12);
    await decide(d.id, 'suspend', 'suspend_documents_expired');

    const logged = await loggedDuring(async () => {
      await askReview(d.auth).expect(204);
    });
    expect(reviewLines(logged)).toHaveLength(1);

    expect(approvalIn(await getMe(d.auth))).toEqual({
      reason: { code: 'suspend_documents_expired', text: null },
      reviewRequested: true,
    });
    expect(await statusOf(d.id)).toBe('suspended');

    const detail = adminDriverDetailSchema.parse((await getDetail(d.id)).body);
    expect(detail.approvalStatus).toBe('suspended');
    expect(detail.decisions[0]).toMatchObject({
      decision: 'review_requested',
      reasonCode: 'review_requested_by_subject',
      reasonText: null,
    });
    const rows = await requestsOf(d.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorId).toBe(d.id);
  });

  it('T5 (#322): a reject_other note reaches the driver as the reason, and no log line (edge)', async () => {
    const note = 'Apdrošināšana beigusies 322-b';
    const d = await newDriver(13);
    await decide(d.id, 'reject', 'reject_other', note);

    const logged = await loggedDuring(async () => {
      expect(approvalIn(await getMe(d.auth))).toEqual({
        reason: { code: 'reject_other', text: note },
        reviewRequested: false,
      });
      await askReview(d.auth).expect(204);
    });

    // The request's own line was caught, so the spies were listening.
    expect(reviewLines(logged)).toHaveLength(1);
    // `inspect`, not `JSON.stringify`: an Error argument stringifies to `{}`.
    expect(inspect(logged, { depth: 10 })).not.toContain(note);
  });

  it('T6 (#322): two requests in flight together and a third after them all succeed and record one (edge — the row lock)', async () => {
    const d = await newDriver(14);
    await decide(d.id, 'reject', 'reject_documents_missing');
    let inFlight: Promise<request.Response>[] = [];

    await ctx.db.transaction(async (tx) => {
      // Hold the driver's row lock so both requests are in flight together.
      await tx.execute(
        sql`SELECT user_id FROM drivers WHERE user_id = ${d.id} FOR UPDATE`,
      );
      // supertest sends on `.then`, so both are on the wire before we wait.
      inFlight = [
        askReview(d.auth).then((r) => r),
        askReview(d.auth).then((r) => r),
      ];

      const deadline = Date.now() + 5_000;
      for (;;) {
        // `approval_decisions` too: a request that skipped the row lock waits
        // at its insert's foreign key instead, and must fail on the row count
        // below, not on this deadline.
        const { rows } = await ctx.db.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database()
                AND pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND (query ILIKE '%drivers%'
                  OR query ILIKE '%approval_decisions%')`,
        );
        if (rows[0]!.n >= 2) break;
        if (Date.now() > deadline)
          throw new Error(
            `only ${rows[0]!.n} of 2 requests waited on the driver lock within 5 s`,
          );
        await new Promise((r) => setTimeout(r, 25));
      }
      // Returning commits and releases the lock.
    });
    const responses = await Promise.all(inFlight);

    expect(responses.map((r) => r.status)).toEqual([204, 204]);
    expect(await requestsOf(d.id)).toHaveLength(1);

    await askReview(d.auth).expect(204);
    expect(await requestsOf(d.id)).toHaveLength(1);
  });

  it('T7 (#322): a rejection older than the record has no reason, needs no vehicle, and one request stands (edge)', async () => {
    const d = await newDriver(15);
    await setStatusInSql(d.id, 'rejected');

    const before = await getMe(d.auth);
    expect((before.body as { vehicles: unknown[] }).vehicles).toEqual([]);
    expect(approvalIn(before)).toEqual({
      reason: null,
      reviewRequested: false,
    });

    await askReview(d.auth).expect(204);
    await askReview(d.auth).expect(204);

    expect(await requestsOf(d.id)).toHaveLength(1);
    expect(approvalIn(await getMe(d.auth))).toEqual({
      reason: null,
      reviewRequested: true,
    });
  });

  it('T7 (#322): a suspension that no recorded decision led to is not explained by the approval before it (edge)', async () => {
    const d = await approvedDriver(16);
    await setStatusInSql(d.id, 'suspended');

    expect(approvalIn(await getMe(d.auth))).toEqual({
      reason: null,
      reviewRequested: false,
    });
  });

  it('T8 (#322): a new decision replaces the reason, closes the request, and can be reviewed again (expected)', async () => {
    const d = await approvedDriver(17);
    await decide(d.id, 'suspend', 'suspend_safety_concern');
    await askReview(d.auth).expect(204);
    expect(await requestsOf(d.id)).toHaveLength(1);

    await decide(d.id, 'reject', 'reject_requirements_not_met');
    expect(approvalIn(await getMe(d.auth))).toEqual({
      reason: { code: 'reject_requirements_not_met', text: null },
      reviewRequested: false,
    });

    await askReview(d.auth).expect(204);
    expect(await requestsOf(d.id)).toHaveLength(2);
    expect(approvalIn(await getMe(d.auth))).toEqual({
      reason: { code: 'reject_requirements_not_met', text: null },
      reviewRequested: true,
    });
  });

  it('T9 (#322): a pending or approved driver has no notice, and their request is a 409 that records nothing (failure)', async () => {
    const pending = await newDriver(18);
    const approved = await approvedDriver(19);

    for (const [d, status] of [
      [pending, 'pending'],
      [approved, 'approved'],
    ] as const) {
      expect(await statusOf(d.id)).toBe(status);
      expect(approvalIn(await getMe(d.auth))).toBeNull();
      expect(messageOf(await askReview(d.auth).expect(409))).toBe(
        'review_not_available',
      );
      expect(await requestsOf(d.id)).toHaveLength(0);
      expect(await statusOf(d.id)).toBe(status);
    }
  });

  it('T9 (#322): a driver user with no drivers row gets the same 409, and no row is made for them (failure)', async () => {
    const user = await insertUser(ctx.db, { phone: p(20), role: 'driver' });
    const auth = `Bearer ${(await tokens.issue({ id: user.id, role: 'driver' })).accessToken}`;
    expect(await statusOf(user.id)).toBeUndefined();

    expect(messageOf(await askReview(auth).expect(409))).toBe(
      'review_not_available',
    );
    expect(await requestsOf(user.id)).toHaveLength(0);
    expect(await statusOf(user.id)).toBeUndefined();
  });
});
