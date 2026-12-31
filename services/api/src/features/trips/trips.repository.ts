import { Inject, Injectable } from '@nestjs/common';
import {
  carriers,
  geozones,
  rideEvents,
  rideOffers,
  rides,
  users,
  type Db,
} from '@taxi/db';
import {
  acceptedTripStatusFor,
  addressPointSchema,
  fareSplitSchema,
  readDisplayName,
  tripStatusFor,
  type AdminTrip,
  type AdminTripPage,
  type AssignmentSource,
  type CarrierTrip,
  type CarrierTripPage,
  type OfferStatus,
  type RideReasonCode,
  type RideStatus,
  type RiderTrip,
  type RiderTripPage,
  type Trip,
  type TripDetail,
  type TripPage,
} from '@taxi/shared';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BUSINESS_DAY_TIMEZONE } from '../../common/business-day';
import { DRIZZLE } from '../../common/db/db.module';
import {
  TRIP_EXPORT_MAX_ROWS,
  TRIP_EXPORT_PAGE_SIZE,
  TRIP_PAGE_SIZE,
} from './trips.policy';

/** A driver's own trips, and how far back. Built from the token, never from a request. */
export interface DriverTripScope {
  kind: 'driver';
  driverId: string;
  days: number;
}

/**
 * A carrier's trips (#323): offers stamped with its id (`ride_offers.carrier_id`,
 * migration 0035), never its drivers' current link, so a driver who moves
 * leaves their history behind. No time floor (MK 541 p. 7.5). `carrierId`
 * comes only from the guard's `CarrierScope`; `from` and `to` are inclusive
 * days in the business timezone.
 */
export interface CarrierTripScope {
  kind: 'carrier';
  carrierId: string;
  driverId?: string;
  from?: string;
  to?: string;
}

/**
 * A rider's own past rides (#17): the offer a driver accepted on each of them.
 * Built from the token, never from a request. No time floor: the 92 days are
 * the driver's rule.
 */
export interface RiderTripScope {
  kind: 'rider';
  riderId: string;
}

/**
 * The admin's trips (#20): the offer a driver accepted on each ride, any
 * carrier's or none. No time floor; the filters are the carrier's.
 */
export interface AdminTripScope {
  kind: 'admin';
  driverId?: string;
  from?: string;
  to?: string;
}

/** `kind` is set only by each route's scope builder; every reader switches on it. */
type TripScope =
  DriverTripScope | CarrierTripScope | RiderTripScope | AdminTripScope;

type TripFilter = Pick<AdminTripScope, 'driverId' | 'from' | 'to'>;

interface TripRow {
  id: string;
  driverId: string;
  driverName: string | null;
  day: string;
  time: string;
  offerStatus: OfferStatus;
  source: AssignmentSource;
  respondedAt: Date | null;
  rideStatus: RideStatus;
  declineReason: RideReasonCode | null;
  /** The RIDE's `cancelled_by_driver` reason; this driver's only if they held it. */
  cancelReason: RideReasonCode | null;
  pickupArea: string | null;
  /** `null` on an offer from before migration 0035. */
  carrierName: string | null;
  pickup: unknown;
  destination: unknown;
  split: unknown;
}

/** `null` when the row is not a past trip (`tripStatusFor`). */
function toTrip(row: TripRow): Trip | null {
  const status = tripStatusFor(row);
  if (status === null) return null;
  // A refusal is either a declined offer or this driver's own cancel. A
  // declined offer never takes the cancel reason: a later driver wrote it.
  const refusal =
    row.offerStatus === 'declined' ? row.declineReason : row.cancelReason;
  return {
    id: row.id,
    day: row.day,
    time: row.time,
    status,
    reasonCode: status === 'refused' ? refusal : null,
    pickupArea: row.pickupArea,
    fareCents: fareSplitSchema.parse(row.split).totalCents,
  };
}

/** The driver's trip plus whose it was. `toTrip` stays field by field, so only this adds them. */
function toCarrierTrip(row: TripRow): CarrierTrip | null {
  const trip = toTrip(row);
  if (trip === null) return null;
  return {
    ...trip,
    driverId: row.driverId,
    driverName: readDisplayName(row.driverName),
  };
}

/** The carrier's trip plus its carrier and, on a `provided` one only, fare and commission. */
function toAdminTrip(row: TripRow): AdminTrip | null {
  const trip = toCarrierTrip(row);
  if (trip === null) return null;
  const split =
    trip.status === 'provided' ? fareSplitSchema.parse(row.split) : null;
  return {
    ...trip,
    carrierName: row.carrierName,
    fareCents: split?.totalCents ?? null,
    commissionCents: split?.commissionCents ?? null,
  };
}

/** `null` while the ride runs. Field by field: the row also holds the driver and the commission. */
function toRiderTrip(row: TripRow): RiderTrip | null {
  const status = acceptedTripStatusFor(row.rideStatus);
  if (status === null) return null;
  return {
    id: row.id,
    day: row.day,
    time: row.time,
    status,
    pickup: addressPointSchema.parse(row.pickup).address,
    destination: addressPointSchema.parse(row.destination).address,
    fareCents:
      status === 'provided'
        ? fareSplitSchema.parse(row.split).totalCents
        : null,
  };
}

/** A cursor's offer, matched by the scope's owner. Module level: the builder needs no `db`. */
const edge = alias(rideOffers, 'edge');

/**
 * The carrier's and the admin's filters: one driver, and inclusive days in the
 * business timezone. Postgres does the calendar, as `driverEarningsToday` does:
 * a day opens at local midnight. Bounds compare `sent_at` itself, never a cast
 * of it, so the carrier's `(carrier_id, sent_at)` index applies. No index
 * leads the admin's read (`status = 'accepted'`, by `sent_at`), so its pages
 * scan `ride_offers`: `derived`, assuming 20 drivers at 40 offers a day
 * (`expected`), 292,000 rows after a year (20 × 40 × 365). Add a partial index
 * on `(sent_at, id) WHERE status = 'accepted'` when a page takes over a second.
 */
function filterWhere({ driverId, from, to }: TripFilter): SQL | undefined {
  const tz = sql`${BUSINESS_DAY_TIMEZONE}::text`;
  return and(
    driverId === undefined ? undefined : eq(rideOffers.driverId, driverId),
    from === undefined
      ? undefined
      : sql`${rideOffers.sentAt} >= (${from}::date::timestamp AT TIME ZONE ${tz})`,
    to === undefined
      ? undefined
      : sql`${rideOffers.sentAt} < ((${to}::date + 1)::timestamp AT TIME ZONE ${tz})`,
  );
}

/**
 * The one read of past trips, with four readers: the driver's own (#322), the
 * carrier's (#323), the rider's own (#17) and the admin's (#20). One
 * `ride_offers` row is one trip, and amounts and addresses are that row's own
 * snapshot: what this driver was shown, and what the settled split was copied
 * from. So a later driver's data cannot appear here.
 *
 * NO STATUS FILTER IN SQL. `tripStatusFor` decides what a row counts as; a
 * filter here would be a second classifier. A page is therefore short by
 * every offer in it that is still pending or whose ride still runs, which is
 * why a caller follows `nextBefore` and never the row count. The one
 * exception is the rider's and the admin's scopes, which keep `accepted`
 * offers only: that says WHICH of a ride's offers is the ride's row (at most
 * one is accepted), not how the ride ended. Without it a ride repeats once per
 * declined or expired offer.
 *
 * `rides.request`, `dispatcher_note`, `rider_id` and the reason's free text
 * are deliberately not selected: each can identify the rider. The rider's
 * scope filters on `rider_id` and still does not select it.
 */
@Injectable()
export class TripsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /** Newest first. `before` is a trip id of the same scope; any other id finds nothing. */
  async list(scope: DriverTripScope, before?: string): Promise<TripPage> {
    const { rows, nextBefore } = await this.page(scope, before, TRIP_PAGE_SIZE);
    return {
      trips: rows.map(toTrip).filter((trip) => trip !== null),
      nextBefore,
    };
  }

  /** As `list`. A cursor or driver of another carrier finds nothing, never a 404. */
  async listForCarrier(
    scope: CarrierTripScope,
    before?: string,
  ): Promise<CarrierTripPage> {
    const { rows, nextBefore } = await this.page(scope, before, TRIP_PAGE_SIZE);
    return {
      trips: rows.map(toCarrierTrip).filter((trip) => trip !== null),
      nextBefore,
    };
  }

  /** As `list`, one trip per ride. Another rider's cursor finds nothing. */
  async listForRider(
    scope: RiderTripScope,
    before?: string,
  ): Promise<RiderTripPage> {
    const { rows, nextBefore } = await this.page(scope, before, TRIP_PAGE_SIZE);
    return {
      trips: rows.map(toRiderTrip).filter((trip) => trip !== null),
      nextBefore,
    };
  }

  /** As `list`, one trip per ride, every carrier's. */
  async listForAdmin(
    scope: AdminTripScope,
    before?: string,
  ): Promise<AdminTripPage> {
    const { rows, nextBefore } = await this.page(scope, before, TRIP_PAGE_SIZE);
    return {
      trips: rows.map(toAdminTrip).filter((trip) => trip !== null),
      nextBefore,
    };
  }

  /** Every trip in the scope, for the carrier's CSV (`exportAll`). */
  exportForCarrier(
    scope: CarrierTripScope,
    maxRows = TRIP_EXPORT_MAX_ROWS,
    pageSize = TRIP_EXPORT_PAGE_SIZE,
  ): Promise<CarrierTrip[] | 'too_large'> {
    return this.exportAll(scope, toCarrierTrip, maxRows, pageSize);
  }

  /** Every trip in the scope, for the admin's CSV (`exportAll`). */
  exportForAdmin(
    scope: AdminTripScope,
    maxRows = TRIP_EXPORT_MAX_ROWS,
    pageSize = TRIP_EXPORT_PAGE_SIZE,
  ): Promise<AdminTrip[] | 'too_large'> {
    return this.exportAll(scope, toAdminTrip, maxRows, pageSize);
  }

  /** `undefined` for a missing trip, another driver's, a too old one and a running one alike. */
  async find(
    scope: DriverTripScope,
    tripId: string,
  ): Promise<TripDetail | undefined> {
    const [row] = await this.select(scope, eq(rideOffers.id, tripId));
    const trip = row ? toTrip(row) : null;
    if (!row || !trip) return undefined;
    return {
      ...trip,
      pickup: addressPointSchema.parse(row.pickup).address,
      destination: addressPointSchema.parse(row.destination).address,
      split:
        trip.status === 'provided' ? fareSplitSchema.parse(row.split) : null,
    };
  }

  /**
   * Pages through `nextBefore` and refuses once more than `maxRows` offers were
   * READ (`TRIP_EXPORT_MAX_ROWS`), so a file is whole or not served.
   */
  private async exportAll<T>(
    scope: TripScope,
    toRow: (row: TripRow) => T | null,
    maxRows: number,
    pageSize: number,
  ): Promise<T[] | 'too_large'> {
    const trips: T[] = [];
    let read = 0;
    let before: string | undefined;
    do {
      const page = await this.page(scope, before, pageSize);
      read += page.rows.length;
      if (read > maxRows) return 'too_large';
      for (const row of page.rows) {
        const trip = toRow(row);
        if (trip !== null) trips.push(trip);
      }
      before = page.nextBefore ?? undefined;
    } while (before !== undefined);
    return trips;
  }

  /**
   * Which offers may be a cursor: the scope owner's, whatever their status
   * now. The rider's and the admin's are not limited to `accepted`: a running
   * ride's offer can be the cursor and be revoked by a reassign before the
   * next page is read. The admin owns every offer.
   */
  private cursorOwner(scope: TripScope): SQL | undefined {
    switch (scope.kind) {
      case 'driver':
        return eq(edge.driverId, scope.driverId);
      case 'carrier':
        return eq(edge.carrierId, scope.carrierId);
      case 'rider':
        return inArray(
          edge.rideId,
          this.db
            .select({ id: rides.id })
            .from(rides)
            .where(eq(rides.riderId, scope.riderId)),
        );
      case 'admin':
        return undefined;
    }
  }

  /**
   * `size` offers at most, newest first. The one extra row read only tells
   * whether a next page exists; it is not returned.
   */
  private async page(
    scope: TripScope,
    before: string | undefined,
    size: number,
  ): Promise<{ rows: TripRow[]; nextBefore: string | null }> {
    // The builder goes into the template unwrapped: drizzle adds the brackets.
    const older = before
      ? sql`(${rideOffers.sentAt}, ${rideOffers.id}) < ${this.db
          .select({ sentAt: edge.sentAt, id: edge.id })
          .from(edge)
          .where(and(eq(edge.id, before), this.cursorOwner(scope)))}`
      : undefined;
    const rows = await this.select(scope, older)
      .orderBy(desc(rideOffers.sentAt), desc(rideOffers.id))
      .limit(size + 1);
    const kept = rows.slice(0, size);
    return {
      rows: kept,
      nextBefore: rows.length > size ? kept[kept.length - 1]!.id : null,
    };
  }

  /** The calendar is Postgres's, as in `filterWhere`. */
  private scopeWhere(scope: TripScope): SQL | undefined {
    switch (scope.kind) {
      case 'driver': {
        const tz = sql`${BUSINESS_DAY_TIMEZONE}::text`;
        const windowStart = sql`(((now() AT TIME ZONE ${tz})::date - ${scope.days}::int)::timestamp AT TIME ZONE ${tz})`;
        return and(
          eq(rideOffers.driverId, scope.driverId),
          sql`${rideOffers.sentAt} >= ${windowStart}`,
        );
      }
      case 'carrier':
        return and(
          eq(rideOffers.carrierId, scope.carrierId),
          filterWhere(scope),
        );
      case 'rider':
        return and(
          eq(rides.riderId, scope.riderId),
          eq(rideOffers.status, 'accepted'),
        );
      case 'admin':
        return and(eq(rideOffers.status, 'accepted'), filterWhere(scope));
    }
  }

  private select(scope: TripScope, extra: SQL | undefined) {
    const tz = sql`${BUSINESS_DAY_TIMEZONE}::text`;
    const sentLocal = sql`(${rideOffers.sentAt} AT TIME ZONE ${tz})`;
    return this.db
      .select({
        id: rideOffers.id,
        driverId: rideOffers.driverId,
        driverName: users.displayName,
        day: sql<string>`to_char(${sentLocal}, 'YYYY-MM-DD')`,
        time: sql<string>`to_char(${sentLocal}, 'HH24:MI')`,
        offerStatus: rideOffers.status,
        source: rideOffers.source,
        respondedAt: rideOffers.respondedAt,
        rideStatus: rides.status,
        declineReason: rideOffers.declineReason,
        cancelReason: rideEvents.reasonCode,
        pickupArea: geozones.name,
        carrierName: carriers.legalName,
        pickup: rideOffers.pickup,
        destination: rideOffers.destination,
        split: rideOffers.split,
      })
      .from(rideOffers)
      .innerJoin(rides, eq(rides.id, rideOffers.rideId))
      .innerJoin(users, eq(users.id, rideOffers.driverId))
      .leftJoin(geozones, eq(geozones.id, rides.geozoneId))
      .leftJoin(carriers, eq(carriers.id, rideOffers.carrierId))
      .leftJoin(
        // At most one row: the status is terminal.
        rideEvents,
        and(
          eq(rideEvents.rideId, rideOffers.rideId),
          eq(rideEvents.kind, 'status'),
          eq(rideEvents.toStatus, 'cancelled_by_driver'),
        ),
      )
      .where(and(this.scopeWhere(scope), extra));
  }
}
