import { Inject, Injectable } from '@nestjs/common';
import { carriers, drivers, rides, users, vehicles, type Db } from '@taxi/db';
import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  driverApprovalMove,
  readDisplayName,
  vehicleApprovalStatus,
  vehicleDecisionsFrom,
  type AdminDriverDecision,
  type AdminDriverLicence,
  type AdminDriverSummary,
  type AdminDriverUpdate,
  type AdminPendingVehicle,
  type AdminVehicleUpdate,
  type ApprovalDecisionBody,
  type CarrierVehicleStatus,
  type DriverApprovalStatus,
  type DriverStatus,
  type LicenceEntry,
  type Vehicle,
} from '@taxi/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '../../../common/db/db.module';
import { violatesConstraint } from '../../../common/db/pg-error';
import {
  insertApprovalDecision,
  listDecisions,
  vehicleStanding,
  type ApprovalSubject,
} from '../../approval-decisions';
import { adminLicence } from '../../carriers';
import { lockEligibility, type EligibilityItem } from '../driver-eligibility';
import { DriverLicenceRepository } from '../licence/driver-licence.repository';
import { toVehicle } from '../vehicles.repository';

/**
 * The caller's ceiling, not a page — the `findRosterContacts` shape. `derived`:
 * 10× the PRD's ≥10-driver pilot target ×5 headroom = 500. No cursor, so a list
 * over it silently loses its oldest rows; ordered newest-first so the review
 * queue is what survives.
 */
const LIST_LIMIT = 500;

/** A carrier link naming a carrier that does not exist (#319). */
export function isUnknownCarrier(err: unknown): boolean {
  return (
    violatesConstraint(err, 'drivers_carrier_id_carriers_id_fk') ||
    violatesConstraint(err, 'vehicles_carrier_id_carriers_id_fk')
  );
}

/** A car's four licence-card columns from an admin entry; `null` clears all four. */
function licenceCardColumns(entry: LicenceEntry | null) {
  const card = entry && adminLicence(entry);
  return {
    licenceCardNumber: card?.number ?? null,
    licenceCardExpiresOn: card?.expiresOn ?? null,
    licenceCardVerifiedBy: card?.verifiedBy ?? null,
    licenceCardDocumentRef: card?.documentRef ?? null,
  };
}

export type SetApprovalResult =
  | { outcome: 'not_found' }
  | { outcome: 'not_allowed' }
  | { outcome: 'on_ride' }
  | { outcome: 'not_eligible'; item: Exclude<EligibilityItem, 'approved'> }
  | {
      outcome: 'ok';
      previousStatus: DriverStatus;
      previousApproval: DriverApprovalStatus;
      approval: DriverApprovalStatus;
    };

export type SetVehicleApprovalResult =
  | { outcome: 'not_found' }
  | { outcome: 'not_allowed' }
  | { outcome: 'ok'; vehicle: Vehicle; from: DriverApprovalStatus };

/** What the admin detail adds to the drivers slice's profile: the `users` half and the licence data. */
export interface DriverDetailFields {
  displayName: string | null;
  phone: string;
  createdAt: Date;
  licence: AdminDriverLicence | null;
}

/**
 * Admin-only reads and writes over the drivers slice's tables (#20). Kept out
 * of `drivers.repository.ts`, which serves the driver app and dispatch and has
 * no room under the 500-line cap.
 */
@Injectable()
export class AdminDriversRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: Db,
    private readonly licences: DriverLicenceRepository,
  ) {}

  async list(approval?: DriverApprovalStatus): Promise<AdminDriverSummary[]> {
    const rows = await this.db
      .select({
        userId: drivers.userId,
        displayName: users.displayName,
        phone: users.phone,
        approvalStatus: drivers.approvalStatus,
        status: drivers.status,
        createdAt: users.createdAt,
      })
      .from(drivers)
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(approval ? eq(drivers.approvalStatus, approval) : undefined)
      .orderBy(desc(users.createdAt))
      .limit(LIST_LIMIT);
    if (rows.length === 0) return [];

    // A second query rather than an aggregate: one row per vehicle, grouped here.
    const cars = await this.db
      .select({
        driverId: vehicles.driverId,
        plate: vehicles.plate,
        category: vehicles.category,
      })
      .from(vehicles)
      .where(
        and(
          inArray(
            vehicles.driverId,
            rows.map((r) => r.userId),
          ),
          isNull(vehicles.retiredAt),
        ),
      )
      .orderBy(vehicles.plate);
    return rows.map((r) => ({
      ...r,
      displayName: readDisplayName(r.displayName),
      vehicles: cars
        .filter((c) => c.driverId === r.userId)
        .map(({ plate, category }) => ({ plate, category })),
    }));
  }

  /**
   * The object is spread into the response, so it is built key by key. The
   * person code is selected only as "is one stored", never as its ciphertext:
   * an admin can write it but not read it back (#319).
   */
  async detailFields(userId: string): Promise<DriverDetailFields | undefined> {
    const [row] = await this.db
      .select({
        displayName: users.displayName,
        phone: users.phone,
        createdAt: users.createdAt,
        registerNumber: drivers.taxiRegisterNumber,
        documentRef: drivers.licenceDocumentRef,
        verifiedBy: drivers.licenceVerifiedBy,
        hasPersonCode: sql<boolean>`${drivers.personCodeEncrypted} IS NOT NULL`,
      })
      .from(drivers)
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(eq(drivers.userId, userId))
      .limit(1);
    if (!row) return undefined;
    const { registerNumber, documentRef, verifiedBy, hasPersonCode } = row;
    return {
      displayName: readDisplayName(row.displayName),
      phone: row.phone,
      createdAt: row.createdAt,
      // All three or none (`drivers_licence_ck`).
      licence:
        registerNumber !== null && documentRef !== null && verifiedBy !== null
          ? { registerNumber, documentRef, verifiedBy, hasPersonCode }
          : null,
    };
  }

  /** The recorded decisions about a driver (#319) or a car (#323), newest first. */
  decisions(subject: ApprovalSubject): Promise<AdminDriverDecision[]> {
    return listDecisions(this.db, subject);
  }

  /**
   * `false` when there is no drivers row. Each column is written only when its
   * key is present: `commissionPctOverride: null` clears the override,
   * `carrierId: null` unlinks the carrier and `licence: null` clears the
   * licence data; `undefined` leaves each. Carrier and licence go in ONE
   * UPDATE, so a correction of both leaves one history row (migration 0023).
   */
  async update(userId: string, patch: AdminDriverUpdate): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const licence =
        patch.licence === undefined
          ? {}
          : await this.licences.writeColumns(tx, userId, patch.licence);
      const [row] = await tx
        .update(drivers)
        // An explicit allowlist, like `DriversRepository.updateProfile`. The
        // `userId` no-op keeps `.set()` non-empty for a name-only patch.
        .set({
          userId,
          ...(patch.spokenLanguages === undefined
            ? {}
            : { spokenLanguages: patch.spokenLanguages }),
          ...(patch.isFemale === undefined ? {} : { isFemale: patch.isFemale }),
          ...(patch.commissionPctOverride === undefined
            ? {}
            : { commissionPctOverride: patch.commissionPctOverride }),
          ...(patch.carrierId === undefined
            ? {}
            : { carrierId: patch.carrierId }),
          ...licence,
        })
        .where(eq(drivers.userId, userId))
        .returning({ userId: drivers.userId });
      if (!row) return false;
      if (patch.displayName !== undefined)
        await tx
          .update(users)
          .set({ displayName: patch.displayName })
          .where(eq(users.id, userId));
      return true;
    });
  }

  /**
   * The one writer of `drivers.approval_status` in the app (#319, K3). One
   * transaction, row-locked, deciding everything from the locked read: check
   * the move against `ALLOWED_DECISIONS` (through `driverApprovalMove`), refuse
   * a driver on a ride, write the status, append the decision. The move check
   * runs under the lock and before the ride reads, so two identical requests
   * are one 200 and one 409 and a refused move reads no ride.
   *
   * The active-ride check is a SEPARATE statement after the lock: under READ
   * COMMITTED it takes a fresh snapshot, so it sees a ride an accept committed
   * while this waited on the lock. The `rides` reads are plain SELECTs and the
   * only writes are this `drivers` row and its decision — it never locks a
   * ride, which is what keeps it cycle-free against accept/force-assign
   * (rides → drivers → carriers → vehicles).
   *
   * A move to `approved` (approve, reinstate) is refused unless the driver is
   * licensed (#319): `lockEligibility` share-locks the carrier and the cars,
   * and the first failing item other than approval is the answer. Before any
   * write, so a refusal records nothing.
   */
  async setApproval(
    userId: string,
    actorId: string,
    body: ApprovalDecisionBody,
  ): Promise<SetApprovalResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          status: drivers.status,
          approvalStatus: drivers.approvalStatus,
        })
        .from(drivers)
        .where(eq(drivers.userId, userId))
        .for('update');
      if (!row) return { outcome: 'not_found' };
      const to = driverApprovalMove(row.approvalStatus, body.decision);
      if (!to) return { outcome: 'not_allowed' };

      if (to !== 'approved') {
        if (row.status === 'on_ride') return { outcome: 'on_ride' };
        const [active] = await tx
          .select({ one: sql`1` })
          .from(rides)
          .where(
            and(
              eq(rides.driverId, userId),
              inArray(rides.status, [...ACTIVE_DRIVER_RIDE_STATUSES]),
            ),
          )
          .limit(1);
        if (active) return { outcome: 'on_ride' };
      } else {
        const gaps = (await lockEligibility(tx, userId)) ?? [];
        const item = gaps.find((g) => g !== 'approved');
        if (item) return { outcome: 'not_eligible', item };
      }

      const status: DriverStatus =
        to !== 'approved' && row.status === 'online' ? 'offline' : row.status;
      await tx
        .update(drivers)
        .set({ approvalStatus: to, status })
        .where(eq(drivers.userId, userId));
      await insertApprovalDecision(tx, {
        subject: { kind: 'driver', id: userId },
        decision: body.decision,
        reasonCode: body.reasonCode,
        reasonText: body.reasonText,
        actorId,
      });
      return {
        outcome: 'ok',
        previousStatus: row.status,
        previousApproval: row.approvalStatus,
        approval: to,
      };
    });
  }

  /**
   * Every car in service that waits for an admin's decision (#391), longest
   * wait first; a car from before migration 0038 has no date and waited longer
   * than any dated one. Who waits is `vehicleStanding`'s to say. The driver's
   * own approval is not a filter: a pending driver cannot be approved without
   * a car that counts, so their car is listed too. No limit: a cut list would
   * hide the car it exists to show.
   */
  async pendingVehicles(): Promise<AdminPendingVehicle[]> {
    const rows = await this.db
      .select({
        vehicleId: vehicles.id,
        plate: vehicles.plate,
        make: vehicles.make,
        model: vehicles.model,
        year: vehicles.year,
        // The car's carrier, which can differ from its driver's.
        carrierName: carriers.legalName,
        driverId: vehicles.driverId,
        driverName: users.displayName,
        createdAt: vehicles.createdAt,
      })
      .from(vehicles)
      .innerJoin(drivers, eq(drivers.userId, vehicles.driverId))
      .innerJoin(users, eq(users.id, drivers.userId))
      .leftJoin(carriers, eq(carriers.id, vehicles.carrierId))
      .where(
        and(
          isNull(vehicles.retiredAt),
          eq(vehicleStanding(), 'pending' satisfies CarrierVehicleStatus),
        ),
      )
      .orderBy(sql`${vehicles.createdAt} asc nulls first`, asc(vehicles.plate));
    return rows.map((r) => ({
      ...r,
      driverName: readDisplayName(r.driverName),
    }));
  }

  /** Owner of an ACTIVE car — a retired one reads as not found (#316). */
  async vehicleOwner(vehicleId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ driverId: vehicles.driverId })
      .from(vehicles)
      .where(and(eq(vehicles.id, vehicleId), isNull(vehicles.retiredAt)))
      .limit(1);
    return row?.driverId;
  }

  /**
   * Unscoped by owner — the admin may edit any car, `category`, the carrier
   * link, the licence card and the wheelchair flag included (#319). The card's
   * provenance is stamped by `adminLicence`, never read from the body.
   *
   * The `set` object is an explicit ALLOWLIST, as `VehiclesRepository.update`
   * is: `id` and `driverId` are never in it, so no request shape can re-parent
   * a car. Do not replace this with a spread of the patch.
   *
   * A card that names the plate it was checked for (`expectedPlate`, #323) is
   * written only while the car still has that plate, compared as
   * `vehicles_plate_uix` does. The test is in the UPDATE, so a driver's plate
   * change that commits first is seen, and nothing in the patch is saved.
   */
  async updateVehicle(
    vehicleId: string,
    patch: AdminVehicleUpdate,
  ): Promise<Vehicle | undefined> {
    const expectedPlate = patch.licenceCard?.expectedPlate;
    const [row] = await this.db
      .update(vehicles)
      .set({
        ...(patch.plate === undefined ? {} : { plate: patch.plate }),
        ...(patch.make === undefined ? {} : { make: patch.make }),
        ...(patch.model === undefined ? {} : { model: patch.model }),
        ...(patch.year === undefined ? {} : { year: patch.year }),
        ...(patch.category === undefined ? {} : { category: patch.category }),
        ...(patch.passengerSeats === undefined
          ? {}
          : { passengerSeats: patch.passengerSeats }),
        ...(patch.hasChildSeat === undefined
          ? {}
          : { hasChildSeat: patch.hasChildSeat }),
        ...(patch.carrierId === undefined
          ? {}
          : { carrierId: patch.carrierId }),
        ...(patch.wheelchairAccessible === undefined
          ? {}
          : { wheelchairAccessible: patch.wheelchairAccessible }),
        ...(patch.licenceCard === undefined
          ? {}
          : licenceCardColumns(patch.licenceCard)),
      })
      .where(
        and(
          eq(vehicles.id, vehicleId),
          isNull(vehicles.retiredAt),
          expectedPlate === undefined
            ? undefined
            : sql`upper(${vehicles.plate}) = upper(${expectedPlate})`,
        ),
      )
      .returning();
    return row && toVehicle(row);
  }

  /**
   * Records a decision about a car in service (#323). It writes nothing to
   * `vehicles`: the latest decision is the car's status. The row lock makes
   * two identical requests one 200 and one 409, and a ride's acceptance, which
   * share-locks the car, either sees this decision or finishes first. The
   * record is read in its own statement AFTER the lock: under READ COMMITTED
   * that is a fresh snapshot, so it holds what the lock waited for.
   */
  async setVehicleApproval(
    vehicleId: string,
    actorId: string,
    body: ApprovalDecisionBody,
  ): Promise<SetVehicleApprovalResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), isNull(vehicles.retiredAt)))
        .for('update');
      if (!row) return { outcome: 'not_found' };
      const subject = { kind: 'vehicle', id: vehicleId } as const;
      const [newest] = await listDecisions(tx, subject);
      const latest = newest?.decision ?? null;
      if (!vehicleDecisionsFrom(latest).some((d) => d === body.decision))
        return { outcome: 'not_allowed' };
      await insertApprovalDecision(tx, {
        subject,
        decision: body.decision,
        reasonCode: body.reasonCode,
        reasonText: body.reasonText,
        actorId,
      });
      return {
        outcome: 'ok',
        vehicle: toVehicle(row),
        from: vehicleApprovalStatus(latest),
      };
    });
  }
}
