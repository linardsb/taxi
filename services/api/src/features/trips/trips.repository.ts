import { Inject, Injectable } from '@nestjs/common';
import { geozones, rideEvents, rideOffers, rides, type Db } from '@taxi/db';
import {
  addressPointSchema,
  fareSplitSchema,
  tripStatusFor,
  type AssignmentSource,
  type OfferStatus,
  type RideReasonCode,
  type RideStatus,
  type Trip,
  type TripDetail,
  type TripPage,
} from '@taxi/shared';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { BUSINESS_DAY_TIMEZONE } from '../../common/business-day';
import { DRIZZLE } from '../../common/db/db.module';
import { TRIP_PAGE_SIZE } from './trips.policy';

/** Whose trips, and how far back. Built from the token, never from a request. */
export interface TripScope {
  driverId: string;
  days: number;
}

interface TripRow {
  id: string;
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

/**
 * The one read of a driver's past trips (#322). One `ride_offers` row is one trip, and
 * amounts and addresses are that row's own snapshot: what this driver was
 * shown, and what the settled split was copied from. So a later driver's
 * data cannot appear here.
 *
 * NO STATUS FILTER IN SQL. `tripStatusFor` decides what a row counts as; a
 * filter here would be a second classifier. A page is therefore a row or two
 * short when an offer is pending or its ride still runs, which is why a caller
 * follows `nextBefore` and never the row count.
 *
 * `rides.request`, `dispatcher_note`, `rider_id` and the reason's free text
 * are deliberately not selected: each can identify the rider.
 */
@Injectable()
export class TripsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /** Newest first. `before` is a trip id of the same scope; any other id finds nothing. */
  async list(scope: TripScope, before?: string): Promise<TripPage> {
    // The builder goes into the template unwrapped: drizzle adds the brackets.
    const edge = alias(rideOffers, 'edge');
    const older = before
      ? sql`(${rideOffers.sentAt}, ${rideOffers.id}) < ${this.db
          .select({ sentAt: edge.sentAt, id: edge.id })
          .from(edge)
          .where(and(eq(edge.id, before), eq(edge.driverId, scope.driverId)))}`
      : undefined;
    const rows = await this.select(scope, older)
      .orderBy(desc(rideOffers.sentAt), desc(rideOffers.id))
      .limit(TRIP_PAGE_SIZE + 1);
    const page = rows.slice(0, TRIP_PAGE_SIZE);
    return {
      trips: page.map(toTrip).filter((trip) => trip !== null),
      nextBefore:
        rows.length > TRIP_PAGE_SIZE ? page[page.length - 1]!.id : null,
    };
  }

  /** `undefined` for a missing trip, another driver's, a too old one and a running one alike. */
  async find(
    scope: TripScope,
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

  /** Postgres does the calendar, as `driverEarningsToday` does: the window opens at local midnight. */
  private select(scope: TripScope, extra: SQL | undefined) {
    const tz = sql`${BUSINESS_DAY_TIMEZONE}::text`;
    const sentLocal = sql`(${rideOffers.sentAt} AT TIME ZONE ${tz})`;
    const windowStart = sql`(((now() AT TIME ZONE ${tz})::date - ${scope.days}::int)::timestamp AT TIME ZONE ${tz})`;
    return this.db
      .select({
        id: rideOffers.id,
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
      .where(
        and(
          eq(rideOffers.driverId, scope.driverId),
          sql`${rideOffers.sentAt} >= ${windowStart}`,
          extra,
        ),
      );
  }
}
