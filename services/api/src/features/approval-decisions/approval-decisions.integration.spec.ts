import {
  approvalDecisions,
  drivers,
  vehicles,
  vehicleVersions,
} from '@taxi/db';
import { asc, eq, or } from 'drizzle-orm';
import {
  createTestApp,
  insertUser,
  phoneFor,
  type TestApp,
} from '../../../test/harness';
import { insertApprovalDecision } from './index';

/** `+371390` is this spec file's E.164 range — see phoneFor(). */
const p = (n: number) => phoneFor('+371390', n);

describe('insertApprovalDecision (#319, integration)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('records a vehicle and a driver decision in one transaction, touching neither subject (expected)', async () => {
    const admin = await insertUser(ctx.db, { phone: p(1), role: 'admin' });
    const driver = await insertUser(ctx.db, { phone: p(2), role: 'driver' });
    await ctx.db.insert(drivers).values({ userId: driver.id });
    const [car] = await ctx.db
      .insert(vehicles)
      .values({
        driverId: driver.id,
        plate: 'AQ0001',
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        passengerSeats: 4,
      })
      .returning();
    const [before] = await ctx.db
      .select({ approvalStatus: drivers.approvalStatus })
      .from(drivers)
      .where(eq(drivers.userId, driver.id));

    await ctx.db.transaction(async (tx) => {
      await insertApprovalDecision(tx, {
        subject: { kind: 'vehicle', id: car!.id },
        decision: 'approve',
        reasonCode: 'approve_checks_passed',
        reasonText: null,
        actorId: admin.id,
      });
      await insertApprovalDecision(tx, {
        subject: { kind: 'driver', id: driver.id },
        decision: 'review_requested',
        reasonCode: 'review_requested_by_subject',
        reasonText: null,
        actorId: admin.id,
      });
    });

    const rows = await ctx.db
      .select()
      .from(approvalDecisions)
      .where(
        or(
          eq(approvalDecisions.vehicleId, car!.id),
          eq(approvalDecisions.driverId, driver.id),
        ),
      )
      .orderBy(asc(approvalDecisions.seq));
    expect(rows).toHaveLength(2);
    expect(rows[1]!.seq).toBeGreaterThan(rows[0]!.seq);
    expect(rows[0]).toMatchObject({
      vehicleId: car!.id,
      driverId: null,
      carrierId: null,
      decision: 'approve',
      reasonCode: 'approve_checks_passed',
      actorId: admin.id,
    });
    expect(rows[1]).toMatchObject({
      vehicleId: null,
      driverId: driver.id,
      carrierId: null,
      decision: 'review_requested',
      reasonCode: 'review_requested_by_subject',
      actorId: admin.id,
    });

    // The writer changes no subject: no car version row, the driver's status as it was.
    expect(
      await ctx.db
        .select()
        .from(vehicleVersions)
        .where(eq(vehicleVersions.vehicleId, car!.id)),
    ).toHaveLength(0);
    const [after] = await ctx.db
      .select({ approvalStatus: drivers.approvalStatus })
      .from(drivers)
      .where(eq(drivers.userId, driver.id));
    expect(after!.approvalStatus).toBe(before!.approvalStatus);
  });
});
