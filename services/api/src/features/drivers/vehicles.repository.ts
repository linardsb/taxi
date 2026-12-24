import { Inject, Injectable } from '@nestjs/common';
import { vehicles, type Db } from '@taxi/db';
import type { Vehicle, VehicleCreate, VehicleUpdate } from '@taxi/shared';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { DRIZZLE } from '../../common/db/db.module';
import { violatesConstraint } from '../../common/db/pg-error';

type VehicleRow = typeof vehicles.$inferSelect;

/** The index from migration 0004, on `upper(plate)`; partial (active cars only) since 0017. */
const PLATE_INDEX = 'vehicles_plate_uix';

/**
 * A plate collision surfaces as a driver error (409), not a 500. Matched on the
 * constraint name: a second unique index reported as `plate_taken` would send
 * a driver chasing the wrong field.
 */
export function isPlateConflict(err: unknown): boolean {
  return violatesConstraint(err, PLATE_INDEX);
}

export function toVehicle(row: VehicleRow): Vehicle {
  return {
    id: row.id,
    driverId: row.driverId,
    plate: row.plate,
    make: row.make,
    model: row.model,
    year: row.year,
    category: row.category,
    passengerSeats: row.passengerSeats,
    hasChildSeat: row.hasChildSeat,
    wheelchairAccessible: row.wheelchairAccessible,
    carrierId: row.carrierId,
    // `vehicles_licence_card_ck` keeps the four card columns all set or all
    // null, so the number alone decides.
    licenceCard:
      row.licenceCardNumber === null
        ? null
        : {
            number: row.licenceCardNumber,
            expiresOn: row.licenceCardExpiresOn!,
            verifiedBy: row.licenceCardVerifiedBy!,
            documentRef: row.licenceCardDocumentRef!,
          },
  };
}

/**
 * The four licence-card columns after a driver writes `plate` (#319): kept when
 * it is the plate already stored, NULL when it is another. The admin checked
 * the card for one plate, so a new plate has no card, and the car does not
 * count (`licensedVehicle`) until an admin records one. Compared inside the
 * UPDATE, on `upper(plate)` as `vehicles_plate_uix` does, because the driver
 * app sends the plate on every edit.
 */
function cardForPlate(plate: string) {
  const keep = (column: AnyPgColumn) =>
    sql`case when upper(${vehicles.plate}) = upper(${plate}) then ${column} end`;
  return {
    licenceCardNumber: keep(vehicles.licenceCardNumber),
    licenceCardExpiresOn: keep(vehicles.licenceCardExpiresOn),
    licenceCardVerifiedBy: keep(vehicles.licenceCardVerifiedBy),
    licenceCardDocumentRef: keep(vehicles.licenceCardDocumentRef),
  };
}

/**
 * THE OWNERSHIP BOUNDARY: every mutating query is scoped by `driverId` in the
 * SQL, never fetched and then compared in JS. That is what makes another
 * driver's vehicle simply not exist — a fetch-then-403 leaks existence, telling
 * a driver which plates are registered on the platform.
 */
@Injectable()
export class VehiclesRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async listForDriver(driverId: string): Promise<Vehicle[]> {
    const rows = await this.db
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.driverId, driverId), isNull(vehicles.retiredAt)));
    return rows.map(toVehicle);
  }

  async create(driverId: string, input: VehicleCreate): Promise<Vehicle> {
    const [row] = await this.db
      .insert(vehicles)
      .values({ ...input, driverId })
      .returning();
    return toVehicle(row!);
  }

  /**
   * `undefined` means "not yours, or not there" — the caller must not distinguish.
   *
   * The `set` object is an explicit ALLOWLIST, exactly as
   * `DriversRepository.updateProfile` is — `id` and `driverId` are never in it,
   * so no request shape can re-parent a car onto another driver, and neither
   * are the admin-only carrier link, licence card and wheelchair flag (#319):
   * a driver can only lose a card, by changing the plate it was checked for.
   * Today `vehicleUpdateSchema` also leaves them out, but that is one schema
   * edit away in a different package; do not replace this with a spread of
   * the patch.
   */
  async update(
    driverId: string,
    vehicleId: string,
    patch: VehicleUpdate,
  ): Promise<Vehicle | undefined> {
    const [row] = await this.db
      .update(vehicles)
      .set({
        ...(patch.plate === undefined
          ? {}
          : { plate: patch.plate, ...cardForPlate(patch.plate) }),
        ...(patch.make === undefined ? {} : { make: patch.make }),
        ...(patch.model === undefined ? {} : { model: patch.model }),
        ...(patch.year === undefined ? {} : { year: patch.year }),
        ...(patch.passengerSeats === undefined
          ? {}
          : { passengerSeats: patch.passengerSeats }),
        ...(patch.hasChildSeat === undefined
          ? {}
          : { hasChildSeat: patch.hasChildSeat }),
      })
      .where(
        and(
          eq(vehicles.id, vehicleId),
          eq(vehicles.driverId, driverId),
          isNull(vehicles.retiredAt), // a retired car is a record, not editable
        ),
      )
      .returning();
    return row ? toVehicle(row) : undefined;
  }

  /**
   * Takes a car out of service. Never a DELETE: 35.² (5) protects vehicle
   * records, and a past ride must keep pointing at its car (#316). `false`
   * means not yours, not there, or already retired.
   */
  async retire(driverId: string, vehicleId: string): Promise<boolean> {
    const rows = await this.db
      .update(vehicles)
      .set({ retiredAt: sql`now()` })
      .where(
        and(
          eq(vehicles.id, vehicleId),
          eq(vehicles.driverId, driverId),
          isNull(vehicles.retiredAt),
        ),
      )
      .returning({ id: vehicles.id });
    return rows.length > 0;
  }

  async countForDriver(driverId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(vehicles)
      .where(and(eq(vehicles.driverId, driverId), isNull(vehicles.retiredAt)));
    return row?.n ?? 0;
  }
}
