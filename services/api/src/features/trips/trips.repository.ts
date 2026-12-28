import { Inject, Injectable } from '@nestjs/common';
import {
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
  riderId: string;
}

type TripScope = DriverTripScope | CarrierTripScope | RiderTripScope;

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

/**
 * The one read of past trips, with three readers: the driver's own (#322), the
 * carrier's (#323) and the rider's own (#17). One `ride_offers` row is one
 * trip, and amounts and addresses are that row's own snapshot: what this
 * driver was shown, and what the settled split was copied from. So a later
 * driver's data cannot appear here.
 *
 * NO STATUS FILTER IN SQL. `tripStatusFor` decides what a row counts as; a
 * filter here would be a second classifier. A page is therefore a row or two
 * short when an offer is pending or its ride still runs, which is why a caller
 * follows `nextBefore` and never the row count. The one exception is the
 * rider's scope, which keeps `accepted` offers only: that says WHICH of a
 * ride's offers is the rider's row (at most one is accepted), not how the ride
 * ended. Without it a ride repeats once per declined or expired offer.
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

  /**
   * Every trip in the scope, for the CSV. Pages through `nextBefore` and
   * refuses once more than `maxRows` offers were READ (`TRIP_EXPORT_MAX_ROWS`),
   * so a file is whole or not served.
   */
  async exportForCarrier(
    scope: CarrierTripScope,
    maxRows = TRIP_EXPORT_MAX_ROWS,
    pageSize = TRIP_EXPORT_PAGE_SIZE,
  ): Promise<CarrierTrip[] | 'too_large'> {
    const trips: CarrierTrip[] = [];
    let read = 0;
    let before: string | undefined;
    do {
      const page = await this.page(scope, before, pageSize);
      read += page.rows.length;
      if (read > maxRows) return 'too_large';
      trips.push(...page.rows.map(toCarrierTrip).filter((t) => t !== null));
      before = page.nextBefore ?? undefined;
    } while (before !== undefined);
    return trips;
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
   * `size` offers at most, newest first. The one extra row read only tells
   * whether a next page exists; it is not returned.
   */
  private async page(
    scope: TripScope,
    before: string | undefined,
    size: number,
  ): Promise<{ rows: TripRow[]; nextBefore: string | null }> {
    // The builder goes into the template unwrapped: drizzle adds the brackets.
    const edge = alias(rideOffers, 'edge');
    // The rider's is not limited to `accepted`: a running ride's offer can be
    // the cursor and be revoked by a reassign before the next page is read.
    const owner =
      'riderId' in scope
        ? inArray(
            edge.rideId,
            this.db
              .select({ id: rides.id })
              .from(rides)
              .where(eq(rides.riderId, scope.riderId)),
          )
        : 'carrierId' in scope
          ? eq(edge.carrierId, scope.carrierId)
          : eq(edge.driverId, scope.driverId);
    const older = before
      ? sql`(${rideOffers.sentAt}, ${rideOffers.id}) < ${this.db
          .select({ sentAt: edge.sentAt, id: edge.id })
          .from(edge)
          .where(and(eq(edge.id, before), owner))}`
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

  /**
   * Postgres does the calendar, as `driverEarningsToday` does: a day opens at
   * local midnight. Bounds compare `sent_at` itself, never a cast of it, so
   * the `(…, sent_at)` indexes apply.
   */
  private scopeWhere(scope: TripScope): SQL | undefined {
    if ('riderId' in scope) {
      return and(
        eq(rides.riderId, scope.riderId),
        eq(rideOffers.status, 'accepted'),
      );
    }
    const tz = sql`${BUSINESS_DAY_TIMEZONE}::text`;
    if (!('carrierId' in scope)) {
      const windowStart = sql`(((now() AT TIME ZONE ${tz})::date - ${scope.days}::int)::timestamp AT TIME ZONE ${tz})`;
      return and(
        eq(rideOffers.driverId, scope.driverId),
        sql`${rideOffers.sentAt} >= ${windowStart}`,
      );
    }
    return and(
      eq(rideOffers.carrierId, scope.carrierId),
      scope.driverId === undefined
        ? undefined
        : eq(rideOffers.driverId, scope.driverId),
      scope.from === undefined
        ? undefined
        : sql`${rideOffers.sentAt} >= (${scope.from}::date::timestamp AT TIME ZONE ${tz})`,
      scope.to === undefined
        ? undefined
        : sql`${rideOffers.sentAt} < ((${scope.to}::date + 1)::timestamp AT TIME ZONE ${tz})`,
    );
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
        pickup: rideOffers.pickup,
        destination: rideOffers.destination,
        split: rideOffers.split,
      })
      .from(rideOffers)
      .innerJoin(rides, eq(rides.id, rideOffers.rideId))
      .innerJoin(users, eq(users.id, rideOffers.driverId))
      .leftJoin(geozones, eq(geozones.id, rides.geozoneId))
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
