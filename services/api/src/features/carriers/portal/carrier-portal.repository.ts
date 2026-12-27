import { Inject, Injectable } from '@nestjs/common';
import {
  carriers,
  carrierUsers,
  drivers,
  users,
  vehicles,
  type Db,
} from '@taxi/db';
import {
  readDisplayName,
  type Carrier,
  type CarrierDriver,
  type CarrierDriverCreate,
  type CarrierLicenceList,
  type CarrierVehicle,
  type CarrierVehicleCreate,
  type LicenceState,
  type UserRole,
} from '@taxi/shared';
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { licenceInForce } from '../../../common/business-day';
import { DRIZZLE } from '../../../common/db/db.module';
import {
  driverApprovalNotice,
  vehicleCounts,
  vehicleRejectionReason,
  vehicleStanding,
} from '../../approval-decisions';
import { carrierLicence, toCarrier } from '../carriers.repository';
import type { CarrierScope } from './carrier-scope';

/**
 * The caller's ceiling for the driver and car lists, not a page, as
 * `AdminDriversRepository`'s. `expected`: a pilot carrier has a handful of
 * drivers and cars; no cursor, so a list over 500 loses its last rows.
 */
const LIST_LIMIT = 500;

/**
 * What the carrier is told of one expiry today, by `licenceInForce` only.
 * `inForce` is what it is told while the licence is in date.
 */
const licenceState = (
  expiresOn: SQLWrapper,
  inForce: SQL<LicenceState> = sql`'valid'`,
) =>
  sql<LicenceState>`case when ${expiresOn} is null then 'none' when ${licenceInForce(expiresOn)} then ${inForce} else 'expired' end`;

/** The cars that are the scope's: linked to its carrier and in service. */
const ownCars = (scope: CarrierScope) =>
  and(eq(vehicles.carrierId, scope.carrierId), isNull(vehicles.retiredAt));

/**
 * The carrier portal's reads and its two writes, adding a driver and adding a
 * car (#323, K4). Every method but `carrierIdFor` takes a `CarrierScope` first
 * and uses it: a carrier's drivers, cars and licences are read and added here,
 * never by a carrier id from the request. Its trips are read through
 * `TripsRepository` (`features/trips`), the one read of past trips.
 * `carrierIdFor` is the scope guard's lookup and nothing else's.
 */
@Injectable()
export class CarrierPortalRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async carrierIdFor(userId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ carrierId: carrierUsers.carrierId })
      .from(carrierUsers)
      .where(eq(carrierUsers.userId, userId))
      .limit(1);
    return row?.carrierId;
  }

  /** Always found: `carrier_users` FKs `carriers`, and a carrier cannot be deleted. */
  async own(scope: CarrierScope): Promise<Carrier> {
    const [row] = await this.db
      .select()
      .from(carriers)
      .where(eq(carriers.id, scope.carrierId))
      .limit(1);
    return toCarrier(row!);
  }

  /**
   * Mints the driver's login and a pending `drivers` row for the scope's
   * carrier, in one transaction. A phone that already has a user, of any role,
   * is refused, never linked (Linards, 26 Dec): `ON CONFLICT DO NOTHING` on
   * `users_phone_unique` decides it in the same statement, so a concurrent
   * sign-up cannot slip between a read and the insert. The driver takes the
   * row over at first OTP sign-in, where the stored role wins
   * (`AuthRepository.findOrCreate`).
   */
  async addDriver(
    scope: CarrierScope,
    input: CarrierDriverCreate,
  ): Promise<CarrierDriver | 'phone_taken'> {
    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          phone: input.phone,
          role: 'driver',
          displayName: input.displayName,
        })
        .onConflictDoNothing({ target: users.phone })
        .returning({ id: users.id });
      if (!user) return 'phone_taken' as const;

      const licence = carrierLicence(input);
      const [row] = await tx
        .insert(drivers)
        .values({
          userId: user.id,
          carrierId: scope.carrierId,
          taxiRegisterNumber: licence.registerNumber,
          licenceVerifiedBy: licence.verifiedBy,
          licenceDocumentRef: licence.documentRef,
        })
        .returning({ approvalStatus: drivers.approvalStatus });
      return {
        userId: user.id,
        displayName: input.displayName,
        phone: input.phone,
        approvalStatus: row!.approvalStatus,
        registerNumber: licence.registerNumber,
        notice: null,
      };
    });
  }

  /**
   * The scope's drivers, newest login first, with what each is told of the
   * admin's decision. A named column list: a whole `drivers` row carries the
   * person code's ciphertext.
   */
  async drivers(scope: CarrierScope): Promise<CarrierDriver[]> {
    const rows = await this.db
      .select({
        userId: drivers.userId,
        displayName: users.displayName,
        phone: users.phone,
        approvalStatus: drivers.approvalStatus,
        registerNumber: drivers.taxiRegisterNumber,
      })
      .from(drivers)
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(eq(drivers.carrierId, scope.carrierId))
      .orderBy(desc(users.createdAt))
      .limit(LIST_LIMIT);
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        displayName: readDisplayName(r.displayName),
        notice: await driverApprovalNotice(this.db, r.userId, r.approvalStatus),
      })),
    );
  }

  /**
   * The scope's cars, by plate, with where each stands and, for a rejected
   * one, the admin's reason. A driver's name is shown only while that driver
   * is the scope's too: an admin can link a car whose driver is another
   * carrier's.
   */
  async vehicles(scope: CarrierScope): Promise<CarrierVehicle[]> {
    const rows = await this.db
      .select({
        vehicleId: vehicles.id,
        plate: vehicles.plate,
        make: vehicles.make,
        model: vehicles.model,
        year: vehicles.year,
        driverName: sql<
          string | null
        >`case when ${eq(drivers.carrierId, scope.carrierId)} then ${users.displayName} end`,
        status: vehicleStanding(),
      })
      .from(vehicles)
      .innerJoin(drivers, eq(drivers.userId, vehicles.driverId))
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(ownCars(scope))
      .orderBy(asc(vehicles.plate))
      .limit(LIST_LIMIT);
    return Promise.all(
      rows.map(async (r) => ({
        ...r,
        driverName: readDisplayName(r.driverName),
        reason:
          r.status === 'rejected'
            ? await vehicleRejectionReason(this.db, r.vehicleId)
            : null,
      })),
    );
  }

  /**
   * Adds a car of one of the scope's drivers, linked to the scope's carrier,
   * with the licence card the carrier attests to, so it waits for an admin's
   * approval. Another carrier's driver is not found. A plate in service is
   * refused, whoever holds it, and that car is left alone (Linards, 27 Dec):
   * `ON CONFLICT DO NOTHING` decides it in the insert. It names no target,
   * because `vehicles_plate_uix` is a partial index on `upper(plate)`, which
   * drizzle's `target` cannot name.
   */
  async addVehicle(
    scope: CarrierScope,
    input: CarrierVehicleCreate,
  ): Promise<CarrierVehicle | 'driver_not_found' | 'plate_taken'> {
    const [driver] = await this.db
      .select({ displayName: users.displayName })
      .from(drivers)
      .innerJoin(users, eq(users.id, drivers.userId))
      .where(
        and(
          eq(drivers.userId, input.driverId),
          eq(drivers.carrierId, scope.carrierId),
        ),
      )
      .limit(1);
    if (!driver) return 'driver_not_found';

    const card = carrierLicence(input.licenceCard);
    const [row] = await this.db
      .insert(vehicles)
      .values({
        driverId: input.driverId,
        carrierId: scope.carrierId,
        plate: input.plate,
        make: input.make,
        model: input.model,
        year: input.year,
        passengerSeats: input.passengerSeats,
        hasChildSeat: input.hasChildSeat,
        licenceCardNumber: card.number,
        licenceCardExpiresOn: card.expiresOn,
        licenceCardVerifiedBy: card.verifiedBy,
        licenceCardDocumentRef: card.documentRef,
      })
      .onConflictDoNothing()
      .returning({ vehicleId: vehicles.id, status: vehicleStanding() });
    if (!row) return 'plate_taken';
    return {
      ...row,
      plate: input.plate,
      make: input.make,
      model: input.model,
      year: input.year,
      driverName: readDisplayName(driver.displayName),
      reason: null,
    };
  }

  /**
   * The carrier's ATD licence and the licence card of each of its cars
   * (`ownCars`), no card first, then the earliest expiry. A card in date is
   * `valid` only on a car that counts for rides (`vehicleCounts`). A car of
   * one of its drivers that is not linked to it is not listed.
   */
  async licences(scope: CarrierScope): Promise<CarrierLicenceList> {
    const [carrier] = await this.db
      .select({
        number: carriers.licenceNumber,
        expiresOn: carriers.licenceExpiresOn,
        state: licenceState(carriers.licenceExpiresOn),
      })
      .from(carriers)
      .where(eq(carriers.id, scope.carrierId))
      .limit(1);
    const cars = await this.db
      .select({
        vehicleId: vehicles.id,
        plate: vehicles.plate,
        number: vehicles.licenceCardNumber,
        expiresOn: vehicles.licenceCardExpiresOn,
        state: licenceState(
          vehicles.licenceCardExpiresOn,
          sql`case when ${vehicleCounts()} then 'valid' else 'unapproved' end`,
        ),
        status: vehicleStanding(),
      })
      .from(vehicles)
      .where(ownCars(scope))
      .orderBy(
        sql`${vehicles.licenceCardExpiresOn} asc nulls first`,
        asc(vehicles.plate),
      )
      .limit(LIST_LIMIT);
    return { carrier: carrier!, vehicles: cars };
  }
}

export type ProvisionCarrierResult =
  | {
      outcome: 'created' | 'unchanged';
      userId: string;
      carrierId: string;
      legalName: string;
    }
  | { outcome: 'carrier_not_found' }
  | { outcome: 'role_taken'; role: UserRole }
  | { outcome: 'linked_elsewhere' };

/**
 * The one writer of `carrier_users` (#323): gives a phone a `carrier` login
 * for the carrier with this register number. Used by `provision:carrier`.
 *
 * Never changes a role: a phone whose user has another role is refused (one
 * phone, one role; a sole trader who also drives uses a second phone), and a
 * phone already linked to another carrier is refused, not relinked.
 */
export async function provisionCarrierLogin(
  db: Db,
  input: { phone: string; registerNumber: string; displayName?: string },
): Promise<ProvisionCarrierResult> {
  return db.transaction(async (tx) => {
    const [carrier] = await tx
      .select({ id: carriers.id, legalName: carriers.legalName })
      .from(carriers)
      .where(eq(carriers.registerNumber, input.registerNumber))
      .limit(1);
    if (!carrier) return { outcome: 'carrier_not_found' } as const;

    const [existing] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(eq(users.phone, input.phone))
      .limit(1);
    if (existing && existing.role !== 'carrier')
      return { outcome: 'role_taken', role: existing.role } as const;

    const user =
      existing ??
      (
        await tx
          .insert(users)
          .values({
            phone: input.phone,
            role: 'carrier',
            displayName: input.displayName ?? null,
          })
          .returning({ id: users.id })
      )[0]!;

    const [link] = await tx
      .select({ carrierId: carrierUsers.carrierId })
      .from(carrierUsers)
      .where(eq(carrierUsers.userId, user.id))
      .limit(1);
    if (link && link.carrierId !== carrier.id)
      return { outcome: 'linked_elsewhere' } as const;
    if (!link)
      await tx
        .insert(carrierUsers)
        .values({ userId: user.id, carrierId: carrier.id });

    return {
      outcome: link ? 'unchanged' : 'created',
      userId: user.id,
      carrierId: carrier.id,
      legalName: carrier.legalName,
    } as const;
  });
}
