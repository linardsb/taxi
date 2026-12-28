import {
  CANCELLED_STATUSES,
  RIDE_CATEGORIES,
  RIDE_STATUSES,
  type RideStatus,
} from '@taxi/shared';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approvalDecisions,
  carriers,
  carrierVersions,
  cities,
  drivers,
  ledgerAccounts,
  platformConfig,
  rideFareLines,
  rides,
  rideSnapshots,
  rideTariffs,
  users,
  vehicles,
  vehicleVersions,
  vidDeliveries,
} from '../src/schema';
import { MIGRATIONS_DIR } from '../src/migrate';
import { RIGA_CARRIER_ID, RIGA_CITY_ID, seedRiga } from '../src/seed/riga';
import { closeTestDb, getTestDb } from './helpers';

afterAll(closeTestDb);

describe('schema constraints', () => {
  it('valid user → driver → ride with fare lines roundtrips, totals intact (expected)', async () => {
    const db = getTestDb();
    const [rider] = await db
      .insert(users)
      .values({ phone: '+37120000001', role: 'rider' })
      .returning();
    const [driverUser] = await db
      .insert(users)
      .values({ phone: '+37120000002', role: 'driver' })
      .returning();
    await db.insert(drivers).values({ userId: driverUser!.id });

    const [ride] = await db
      .insert(rides)
      .values({
        orderId: '10000000-0000-4000-8000-000000000001',
        status: 'completed',
        riderId: rider!.id,
        driverId: driverUser!.id,
        request: { note: 'wire snapshot — zod-validated at the boundary' },
        paymentMethod: 'card',
        category: 'standard',
        totalCents: 1250,
      })
      .returning();

    await db.insert(rideFareLines).values([
      { rideId: ride!.id, lineType: 'base', amountCents: 500, sort: 0 },
      { rideId: ride!.id, lineType: 'distance', amountCents: 600, sort: 1 },
      { rideId: ride!.id, lineType: 'time', amountCents: 250, sort: 2 },
      { rideId: ride!.id, lineType: 'discount', amountCents: -100, sort: 3 },
    ]);

    const lines = await db
      .select()
      .from(rideFareLines)
      .where(eq(rideFareLines.rideId, ride!.id));
    const sum = lines.reduce((acc, l) => acc + l.amountCents, 0);
    expect(lines).toHaveLength(4);
    expect(sum).toBe(ride!.totalCents);
  });

  it('every *_cents column across the schema is integer — the money rule as a self-extending guard (edge)', async () => {
    // A future float money column fails this without anyone editing the test.
    const db = getTestDb();
    const result = await db.execute<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      sql`SELECT table_name, column_name, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name LIKE '%\\_cents'`,
    );
    expect(result.rows.length).toBeGreaterThan(0);
    for (const row of result.rows) {
      expect(`${row.table_name}.${row.column_name}: ${row.data_type}`).toBe(
        `${row.table_name}.${row.column_name}: integer`,
      );
    }
  });

  it('a second platform ledger account (owner_id NULL) is rejected — NULLS NOT DISTINCT (failure)', async () => {
    const db = getTestDb();
    await db.insert(ledgerAccounts).values({ ownerType: 'platform' });
    const err: unknown = await db
      .insert(ledgerAccounts)
      .values({ ownerType: 'platform' })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(/ledger_accounts_owner_uix/);
  });

  it('platform_config rejects a row with no driver_debt_limit_cents — config, not constant (failure)', async () => {
    // The column is NOT NULL with NO default (the migration drops the backfill
    // default immediately), so a new city row cannot be created without someone
    // deciding a limit. If this test starts passing a row through, a
    // `.default()` has crept back onto the column and dispatch would block — or
    // fail to block — drivers on a number nobody set.
    const db = getTestDb();
    const [city] = await db
      .insert(cities)
      .values({ name: 'Liepāja (debt-limit constraint probe)' })
      .returning();

    const err: unknown = await db
      .execute(
        sql`INSERT INTO platform_config (city_id, commission_pct)
            VALUES (${city!.id}, 15)`,
      )
      .then(() => null)
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /null value in column "driver_debt_limit_cents"/,
    );
  });

  it('updated_at moves on UPDATE instead of staying frozen at insert (edge)', async () => {
    const db = getTestDb();
    const [rider] = await db
      .insert(users)
      .values({ phone: '+37120000003', role: 'rider' })
      .returning();
    const [ride] = await db
      .insert(rides)
      .values({
        orderId: '10000000-0000-4000-8000-000000000002',
        status: 'requested',
        riderId: rider!.id,
        request: {},
        paymentMethod: 'card',
        category: 'standard',
      })
      .returning();

    await new Promise((r) => setTimeout(r, 5)); // outlast ms timestamp granularity
    const [after] = await db
      .update(rides)
      .set({ status: 'cancelled_by_rider' })
      .where(eq(rides.id, ride!.id))
      .returning();
    expect(after!.updatedAt.getTime()).toBeGreaterThan(
      ride!.updatedAt.getTime(),
    );
  });

  it('ride_offers has the driver-side composite index the dispatch loop reads by (edge)', async () => {
    const db = getTestDb();
    const result = await db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes
          WHERE tablename = 'ride_offers' AND indexname = 'ride_offers_driver_idx'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.indexdef).toMatch(/\(driver_id, status\)/);
  });

  it('ride_offers has the composite index a driver trip history reads by (edge)', async () => {
    const db = getTestDb();
    const result = await db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes
          WHERE tablename = 'ride_offers' AND indexname = 'ride_offers_driver_sent_idx'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.indexdef).toMatch(/\(driver_id, sent_at\)/);
  });

  it('ride_offers has the composite index a carrier trip history reads by (#323, edge)', async () => {
    const db = getTestDb();
    const result = await db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes
          WHERE tablename = 'ride_offers' AND indexname = 'ride_offers_carrier_sent_idx'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.indexdef).toMatch(/\(carrier_id, sent_at\)/);
  });

  it('the seed produced exactly one Rīga tariff per ride category (expected)', async () => {
    const db = getTestDb();
    const rows = await db
      .select()
      .from(rideTariffs)
      .where(eq(rideTariffs.cityId, RIGA_CITY_ID));
    expect(rows).toHaveLength(RIDE_CATEGORIES.length);
    expect(rows.map((r) => r.category).sort()).toEqual(
      [...RIDE_CATEGORIES].sort(),
    );
    // Rates are config rows, never constants — the standard card is the one
    // fitted to S5-1's real €13 centre→RIX fare.
    const standard = rows.find((r) => r.category === 'standard');
    expect(standard).toMatchObject({
      baseCents: 200,
      perKmCents: 80,
      perMinuteCents: 15,
      minimumFareCents: 350,
    });
  });

  it('a second tariff for the same city and category is rejected (failure)', async () => {
    const db = getTestDb();
    const err: unknown = await db
      .insert(rideTariffs)
      .values({
        cityId: RIGA_CITY_ID,
        category: 'standard',
        baseCents: 999,
        perKmCents: 999,
        perMinuteCents: 999,
        minimumFareCents: 999,
      })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /ride_tariffs_city_category_uix/,
    );
  });

  it('rejects a ride status outside the shared state machine (failure)', async () => {
    // NOTE: Postgres silently ROUNDS numeric→integer on insert, so the
    // integer-cents rule is proven by the column-type sweep above, never by
    // expecting an error on a fractional insert. The enum is what rejects.
    const db = getTestDb();
    const err: unknown = await db
      .execute(
        sql`INSERT INTO rides (order_id, status, rider_id, request, payment_method, category)
            VALUES (gen_random_uuid(), 'flying', gen_random_uuid(), '{}', 'card', 'standard')`,
      )
      .then(() => null)
      .catch((e: unknown) => e);
    // Drizzle wraps the pg error; the enum rejection is on `cause`.
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /invalid input value for enum ride_status/,
    );
  });

  it('rejects a new cash ride — rides_payment_method_not_cash_ck (failure)', async () => {
    const db = getTestDb();
    const err: unknown = await db
      .execute(
        sql`INSERT INTO rides (order_id, status, rider_id, request, payment_method, category)
            VALUES (gen_random_uuid(), 'requested', gen_random_uuid(), '{}', 'cash', 'standard')`,
      )
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /rides_payment_method_not_cash_ck/,
    );
  });

  it('refuses switching an existing ride to cash (failure)', async () => {
    const db = getTestDb();
    const [rider] = await db
      .insert(users)
      .values({ phone: '+37120000011', role: 'rider' })
      .returning();
    const [ride] = await db
      .insert(rides)
      .values({
        orderId: '10000000-0000-4000-8000-000000000011',
        status: 'requested',
        riderId: rider!.id,
        request: {},
        paymentMethod: 'card',
        category: 'standard',
      })
      .returning();
    const err: unknown = await db
      .execute(
        sql`UPDATE rides SET payment_method = 'cash' WHERE id = ${ride!.id}`,
      )
      .then(() => null)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).cause)).toMatch(
      /rides_payment_method_not_cash_ck/,
    );
  });

  it('the cash CHECK is NOT VALID, so old rows are neither scanned nor rewritten (edge)', async () => {
    const db = getTestDb();
    const result = await db.execute<{ convalidated: boolean }>(
      sql`SELECT convalidated FROM pg_constraint
          WHERE conname = 'rides_payment_method_not_cash_ck'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.convalidated).toBe(false);
  });

  it("T4: a re-seed leaves an admin's platform_config row untouched (#20, edge)", async () => {
    const db = getTestDb();
    const readRow = async () => {
      const rows = await db
        .select()
        .from(platformConfig)
        .where(eq(platformConfig.cityId, RIGA_CITY_ID));
      expect(rows).toHaveLength(1);
      return rows[0]!;
    };
    const original = await readRow();

    try {
      await db
        .update(platformConfig)
        .set({ commissionPct: 18, driverDebtLimitCents: 7500 })
        .where(eq(platformConfig.cityId, RIGA_CITY_ID));
      const before = await readRow();

      await seedRiga(db);

      const after = await readRow();
      expect(after.commissionPct).toBe(18);
      expect(after.driverDebtLimitCents).toBe(7500);
      // Whole row, `updatedAt` included: the seed did not write it at all.
      expect(after).toEqual(before);
    } finally {
      await db
        .update(platformConfig)
        .set({
          commissionPct: original.commissionPct,
          driverDebtLimitCents: original.driverDebtLimitCents,
        })
        .where(eq(platformConfig.cityId, RIGA_CITY_ID));
    }
  });

  describe('carriers and vehicle licence cards (#319)', () => {
    /** A carrier row with every NOT NULL column; each test passes its own register number. */
    const carrierValues = (registerNumber: string, legalName: string) => ({
      legalName,
      registerNumber,
      vatStatus: 'registered' as const,
      licenceNumber: 'ATD-1',
      licenceExpiresOn: '2027-03-31',
      licenceVerifiedBy: 'admin_document_check' as const,
      licenceDocumentRef: 'scan-1.pdf',
    });

    const versionsOf = async (carrierId: string) =>
      (
        await getTestDb().execute<{ legal_name: string }>(
          sql`SELECT previous->>'legal_name' AS legal_name FROM carrier_versions
              WHERE carrier_id = ${carrierId} ORDER BY seq`,
        )
      ).rows;

    it('refuses a car whose licence card has only its number — vehicles_licence_card_ck (failure)', async () => {
      const db = getTestDb();
      const [driverUser] = await db
        .insert(users)
        .values({ phone: '+37120319001', role: 'driver' })
        .returning();
      await db.insert(drivers).values({ userId: driverUser!.id });
      const [car] = await db
        .insert(vehicles)
        .values({
          driverId: driverUser!.id,
          plate: 'SC3191',
          make: 'Toyota',
          model: 'Prius',
          year: 2020,
          passengerSeats: 4,
        })
        .returning();
      const err: unknown = await db
        .update(vehicles)
        .set({ licenceCardNumber: 'KK-1' })
        .where(eq(vehicles.id, car!.id))
        .then(() => null)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(String((err as Error).cause)).toMatch(/vehicles_licence_card_ck/);
    });

    it('a raw-SQL rename writes one version row with the old name; the same save again writes none (expected + edge)', async () => {
      const db = getTestDb();
      const [carrier] = await db
        .insert(carriers)
        .values(carrierValues('31900000101', 'A'))
        .returning();

      await db.execute(
        sql`UPDATE carriers SET legal_name = 'B' WHERE id = ${carrier!.id}`,
      );
      // No-op: the row does not change, so the trigger's WHEN keeps it silent.
      await db.execute(
        sql`UPDATE carriers SET legal_name = 'B' WHERE id = ${carrier!.id}`,
      );

      expect(await versionsOf(carrier!.id)).toEqual([{ legal_name: 'A' }]);
      const [now] = await db
        .select()
        .from(carriers)
        .where(eq(carriers.id, carrier!.id));
      expect(now!.legalName).toBe('B');
    });

    it('a re-seed keeps a corrected seed carrier as corrected (edge — onConflictDoNothing)', async () => {
      const db = getTestDb();
      const [seeded] = await db
        .select()
        .from(carriers)
        .where(eq(carriers.id, RIGA_CARRIER_ID));
      expect(seeded).toBeDefined();
      const seedName = seeded!.legalName;

      await db
        .update(carriers)
        .set({ legalName: 'Corrected by an admin' })
        .where(eq(carriers.id, RIGA_CARRIER_ID));
      await seedRiga(db);

      const rows = await db
        .select()
        .from(carriers)
        .where(eq(carriers.registerNumber, '00000000000'));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: RIGA_CARRIER_ID,
        status: 'pending',
        legalName: 'Corrected by an admin',
      });
      // One version row, from the rename; the re-seed wrote none.
      const versions = await db
        .select()
        .from(carrierVersions)
        .where(eq(carrierVersions.carrierId, RIGA_CARRIER_ID));
      expect(versions).toHaveLength(1);
      expect((versions[0]!.previous as { legal_name: string }).legal_name).toBe(
        seedName,
      );
    });
  });

  describe('driver licence data (#319)', () => {
    it('refuses a person code with no register number — drivers_licence_ck (failure)', async () => {
      const db = getTestDb();
      const [driverUser] = await db
        .insert(users)
        .values({ phone: '+37120319002', role: 'driver' })
        .returning();
      await db.insert(drivers).values({ userId: driverUser!.id });
      const err: unknown = await db
        .execute(
          sql`UPDATE drivers SET person_code_encrypted = 'v1.a.b.c.d'
              WHERE user_id = ${driverUser!.id}`,
        )
        .then(() => null)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(String((err as Error).cause)).toMatch(/drivers_licence_ck/);
    });
  });

  describe('approval_decisions (#319)', () => {
    /** One carrier, one car and one deciding admin, shared by every case. */
    let s: { adminId: string; carrierId: string; carId: string };

    beforeAll(async () => {
      const db = getTestDb();
      const [admin] = await db
        .insert(users)
        .values({ phone: '+37120319011', role: 'admin' })
        .returning();
      const [carrier] = await db
        .insert(carriers)
        .values({
          legalName: 'SIA Decisions 319',
          registerNumber: '31900000201',
          vatStatus: 'registered',
          licenceNumber: 'ATD-1',
          licenceExpiresOn: '2027-03-31',
          licenceVerifiedBy: 'admin_document_check',
          licenceDocumentRef: 'scan-1.pdf',
        })
        .returning();
      const [driverUser] = await db
        .insert(users)
        .values({ phone: '+37120319012', role: 'driver' })
        .returning();
      await db.insert(drivers).values({ userId: driverUser!.id });
      const [car] = await db
        .insert(vehicles)
        .values({
          driverId: driverUser!.id,
          plate: 'AD3191',
          make: 'Toyota',
          model: 'Prius',
          year: 2020,
          passengerSeats: 4,
        })
        .returning();
      s = { adminId: admin!.id, carrierId: carrier!.id, carId: car!.id };
    });

    /** The insert's error (drizzle wraps pg's; the constraint is on `cause`), or null. */
    async function insertError(
      values: Partial<typeof approvalDecisions.$inferInsert>,
    ): Promise<unknown> {
      return getTestDb()
        .insert(approvalDecisions)
        .values({
          carrierId: s.carrierId,
          decision: 'approve',
          reasonCode: 'approve_checks_passed',
          actorId: s.adminId,
          ...values,
        })
        .then(() => null)
        .catch((e: unknown) => e);
    }

    const expectViolation = (err: unknown, constraint: string) => {
      expect(err, 'insert was not refused').toBeInstanceOf(Error);
      expect(String((err as Error).cause)).toMatch(new RegExp(constraint));
    };

    it('a well-formed decision is stored (expected)', async () => {
      expect(await insertError({ reasonText: 'x'.repeat(280) })).toBeNull();
    });

    it('refuses a decision about nobody — approval_decisions_one_subject_ck (failure)', async () => {
      expectViolation(
        await insertError({ carrierId: null }),
        'approval_decisions_one_subject_ck',
      );
    });

    it('refuses a decision about two subjects — approval_decisions_one_subject_ck (failure)', async () => {
      expectViolation(
        await insertError({ vehicleId: s.carId }),
        'approval_decisions_one_subject_ck',
      );
    });

    it('refuses a code from another decision — approval_decisions_reason_matches_ck (failure)', async () => {
      expectViolation(
        await insertError({
          decision: 'reject',
          reasonCode: 'approve_other',
          reasonText: 'note',
        }),
        'approval_decisions_reason_matches_ck',
      );
    });

    it('refuses a 281-character note — approval_decisions_reason_text_ck (edge)', async () => {
      expectViolation(
        await insertError({ reasonText: 'x'.repeat(281) }),
        'approval_decisions_reason_text_ck',
      );
    });

    it('refuses an actor who is not a user — approval_decisions_actor_id_users_id_fk (failure)', async () => {
      expectViolation(
        await insertError({ actorId: '31900000-0000-4000-8000-0000000000ff' }),
        'approval_decisions_actor_id_users_id_fk',
      );
    });

    it('H2: has the driver-side composite index the decision history reads by (edge)', async () => {
      const result = await getTestDb().execute<{ indexdef: string }>(
        sql`SELECT indexdef FROM pg_indexes
            WHERE tablename = 'approval_decisions' AND indexname = 'approval_decisions_driver_seq_idx'`,
      );
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]!.indexdef).toMatch(/\(driver_id, seq\)/);
    });
  });

  describe('VID record (#327)', () => {
    /** Rides of one rider: `first` holds revision 1, `second` none, `third` is the delivery case's own. */
    let s: { first: string; second: string; third: string; snapshotId: string };

    const snapshot = (
      values: Pick<typeof rideSnapshots.$inferInsert, 'rideId' | 'revision'> &
        Partial<typeof rideSnapshots.$inferInsert>,
    ) => ({
      carrierRegisterNumber: '40000000327',
      plate: 'AB-1234',
      startedAt: new Date('2026-12-25T10:00:00Z'),
      endedAt: new Date('2026-12-25T10:20:30Z'),
      distanceMeters: 12345,
      distanceSource: 'routed' as const,
      fareCents: 1999,
      commissionCents: 300,
      paymentType: 'mobileApplication',
      bodyEncrypted: 'v1.test.ciphertext',
      ...values,
    });

    beforeAll(async () => {
      const db = getTestDb();
      const [rider] = await db
        .insert(users)
        .values({ phone: '+37120327001', role: 'rider' })
        .returning();
      const [first, second, third] = await db
        .insert(rides)
        .values(
          [
            '32700000-0000-4000-8000-000000000001',
            '32700000-0000-4000-8000-000000000002',
            '32700000-0000-4000-8000-000000000003',
          ].map((orderId) => ({
            orderId,
            status: 'completed' as const,
            riderId: rider!.id,
            request: {},
            paymentMethod: 'card' as const,
            category: 'standard' as const,
          })),
        )
        .returning();
      const [snap] = await db
        .insert(rideSnapshots)
        .values(snapshot({ rideId: first!.id, revision: 1 }))
        .returning();
      s = {
        first: first!.id,
        second: second!.id,
        third: third!.id,
        snapshotId: snap!.id,
      };
    });

    /** The statement's error (drizzle wraps pg's; the constraint is on `cause`), or null. */
    const errorOf = (run: Promise<unknown>): Promise<unknown> =>
      run.then(() => null).catch((e: unknown) => e);

    const expectViolation = (err: unknown, constraint: string) => {
      expect(err, 'statement was not refused').toBeInstanceOf(Error);
      expect(String((err as Error).cause)).toMatch(new RegExp(constraint));
    };

    const insertSnapshot = (
      values: Parameters<typeof snapshot>[0],
    ): Promise<unknown> =>
      errorOf(getTestDb().insert(rideSnapshots).values(snapshot(values)));

    it('refuses a second revision 1 of one ride — ride_snapshots_ride_revision_uix (failure)', async () => {
      expectViolation(
        await insertSnapshot({ rideId: s.first, revision: 1 }),
        'ride_snapshots_ride_revision_uix',
      );
    });

    it('refuses a revision 2 that supersedes nothing — ride_snapshots_supersedes_ck (failure)', async () => {
      expectViolation(
        await insertSnapshot({ rideId: s.first, revision: 2 }),
        'ride_snapshots_supersedes_ck',
      );
    });

    it('refuses a revision 1 that supersedes a row — ride_snapshots_supersedes_ck (edge)', async () => {
      expectViolation(
        await insertSnapshot({
          rideId: s.second,
          revision: 1,
          supersedes: s.snapshotId,
        }),
        'ride_snapshots_supersedes_ck',
      );
    });

    it('refuses revision 0 — ride_snapshots_revision_ck (edge)', async () => {
      // `supersedes` set, so only the revision rule is broken.
      expectViolation(
        await insertSnapshot({
          rideId: s.first,
          revision: 0,
          supersedes: s.snapshotId,
        }),
        'ride_snapshots_revision_ck',
      );
    });

    it('refuses a second delivery of one snapshot — vid_deliveries_snapshot_id_unique (failure)', async () => {
      const db = getTestDb();
      await db.insert(vidDeliveries).values({ snapshotId: s.snapshotId });
      expectViolation(
        await errorOf(
          db.insert(vidDeliveries).values({ snapshotId: s.snapshotId }),
        ),
        'vid_deliveries_snapshot_id_unique',
      );
    });

    it("moves a delivery's updated_at on UPDATE (expected)", async () => {
      const db = getTestDb();
      const [snap] = await db
        .insert(rideSnapshots)
        .values(snapshot({ rideId: s.third, revision: 1 }))
        .returning();
      const [before] = await db
        .insert(vidDeliveries)
        .values({ snapshotId: snap!.id })
        .returning();
      expect(before!.status).toBe('pending');

      await new Promise((r) => setTimeout(r, 5)); // outlast ms timestamp granularity
      const [after] = await db
        .update(vidDeliveries)
        .set({ status: 'delivered' })
        .where(eq(vidDeliveries.id, before!.id))
        .returning();
      expect(after!.updatedAt.getTime()).toBeGreaterThan(
        before!.updatedAt.getTime(),
      );
    });
  });

  describe('migration 0019 in-flight guard', () => {
    // Replays every statement of 0019 in file order, as the migrator does, in a
    // transaction that always rolls back — the dropped constraint never commits.
    const file = readdirSync(MIGRATIONS_DIR).find((f) => f.startsWith('0019_'));
    const statements = readFileSync(
      path.join(MIGRATIONS_DIR, file ?? ''),
      'utf8',
    )
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    async function replay(
      phone: string,
      orderId: string,
      status: RideStatus,
      stmts: readonly string[] = statements,
    ): Promise<{ err: unknown; rideId: string; sentinel: Error }> {
      const db = getTestDb();
      const sentinel = new Error('rolled back on purpose');
      let rideId = '';
      const err = await db
        .transaction(async (tx) => {
          const [rider] = await tx
            .insert(users)
            .values({ phone, role: 'rider' })
            .returning();
          await tx.execute(
            sql`ALTER TABLE rides DROP CONSTRAINT rides_payment_method_not_cash_ck`,
          );
          const [ride] = await tx
            .insert(rides)
            .values({
              orderId,
              status,
              riderId: rider!.id,
              request: {},
              paymentMethod: 'cash',
              category: 'standard',
            })
            .returning({ id: rides.id });
          rideId = ride!.id;
          for (const stmt of stmts) await tx.execute(sql.raw(stmt));
          throw sentinel; // never commit the dropped constraint
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      return { err, rideId, sentinel };
    }

    it('0019 refuses to migrate with a cash ride in flight (failure)', async () => {
      expect(file).toBeDefined();
      expect(statements).toHaveLength(2);
      const { err, rideId, sentinel } = await replay(
        '+37120000012',
        '10000000-0000-4000-8000-000000000012',
        'requested',
      );
      expect(err).not.toBe(sentinel);
      expect(String((err as Error).cause)).toMatch(
        new RegExp(`cash_rides_in_flight: ${rideId}`),
      );
    });

    it('0019 passes with only a completed cash ride, which NOT VALID accepts (edge)', async () => {
      const { err, sentinel } = await replay(
        '+37120000013',
        '10000000-0000-4000-8000-000000000013',
        'completed',
      );
      expect(err).toBe(sentinel);
    });

    // Derived, never listed: a status added to the state machine lands in one of
    // the two sets below and the length assertion forces a review of the guard.
    const settledOrCancelled: readonly RideStatus[] = [
      'completed',
      'settled',
      ...CANCELLED_STATUSES,
    ];
    const inFlight = RIDE_STATUSES.filter(
      (st) => !settledOrCancelled.includes(st),
    );
    const notInFlight = RIDE_STATUSES.filter((st) =>
      settledOrCancelled.includes(st),
    );

    // Header comment lines sit inside statements[0] after the split; drop them.
    const stripLeadingComments = (stmt: string): string =>
      stmt
        .split('\n')
        .filter((line, i, all) => {
          const leading = all.slice(0, i).every((l) => /^\s*(--.*)?$/.test(l));
          return !(leading && /^\s*(--.*)?$/.test(line));
        })
        .join('\n');

    it('0019 runs the ALTER first and the DO guard second (edge)', () => {
      expect(
        stripLeadingComments(statements[0]!).startsWith('ALTER TABLE'),
      ).toBe(true);
      expect(stripLeadingComments(statements[1]!).startsWith('DO $$')).toBe(
        true,
      );
    });

    it('the derived status sets are 8 in flight and 6 passing — a new status needs a review (edge)', () => {
      expect(inFlight).toHaveLength(8);
      expect(notInFlight).toHaveLength(6);
    });

    it.each(inFlight.map((st, i) => [st, i] as const))(
      '0019 refuses to migrate with a cash ride in status %s (failure)',
      async (status, i) => {
        const { err, rideId, sentinel } = await replay(
          `+3712000010${i}`,
          `10000000-0000-4000-8000-0000000001${i}0`,
          status,
        );
        expect(err).not.toBe(sentinel);
        expect(String((err as Error).cause)).toMatch(
          new RegExp(`cash_rides_in_flight: ${rideId}`),
        );
      },
    );

    it.each(notInFlight.map((st, i) => [st, i] as const))(
      '0019 passes with a cash ride in status %s (edge)',
      async (status, i) => {
        const { err, sentinel } = await replay(
          `+3712000020${i}`,
          `10000000-0000-4000-8000-0000000002${i}0`,
          status,
        );
        expect(err).toBe(sentinel);
      },
    );

    it('leaves the constraint in place after the replays (edge)', async () => {
      const db = getTestDb();
      const result = await db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM pg_constraint
            WHERE conname = 'rides_payment_method_not_cash_ck'`,
      );
      expect(result.rows[0]!.n).toBe(1);
    });
  });

  describe('migration 0038 vehicles.created_at (#391)', () => {
    it('0038 leaves a car already there undated, dates the next one and writes no version row (edge)', async () => {
      const file = readdirSync(MIGRATIONS_DIR).find((f) =>
        f.startsWith('0038_'),
      );
      expect(file).toBeDefined();
      const statements = readFileSync(path.join(MIGRATIONS_DIR, file!), 'utf8')
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const sentinel = new Error('rolled back on purpose');
      let createdAt: Record<string, Date | null> = {};
      let versions: unknown[] | undefined;

      // Always rolls back, so the dropped column never commits.
      const err: unknown = await getTestDb()
        .transaction(async (tx) => {
          await tx.execute(sql`ALTER TABLE vehicles DROP COLUMN created_at`);
          const [driverUser] = await tx
            .insert(users)
            .values({ phone: '+37120391001', role: 'driver' })
            .returning();
          await tx.insert(drivers).values({ userId: driverUser!.id });
          // Raw SQL: drizzle's insert names every column, the dropped one too.
          const insertCar = (plate: string) =>
            tx.execute(sql`INSERT INTO vehicles
              (driver_id, plate, make, model, year, passenger_seats)
              VALUES (${driverUser!.id}, ${plate}, 'Toyota', 'Prius', 2020, 4)`);

          await insertCar('OLD391');
          for (const stmt of statements) await tx.execute(sql.raw(stmt));
          await insertCar('NEW391');

          const cars = await tx
            .select()
            .from(vehicles)
            .where(eq(vehicles.driverId, driverUser!.id));
          createdAt = Object.fromEntries(
            cars.map((c) => [c.plate, c.createdAt]),
          );
          versions = await tx
            .select()
            .from(vehicleVersions)
            .where(
              eq(
                vehicleVersions.vehicleId,
                cars.find((c) => c.plate === 'OLD391')!.id,
              ),
            );
          throw sentinel;
        })
        .then(
          () => null,
          (e: unknown) => e,
        );

      expect(err).toBe(sentinel);
      expect(createdAt).toEqual({
        OLD391: null,
        NEW391: expect.any(Date) as Date,
      });
      expect(versions).toEqual([]);
    });
  });
});
