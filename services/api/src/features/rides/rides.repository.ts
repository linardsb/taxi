import { Inject, Injectable, Logger } from '@nestjs/common';
import { rideFareLines, rides, users, vehicles, type Db } from '@taxi/db';
import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  BOARD_LIVE_RIDE_STATUSES,
  assertFareQuoteConsistent,
  fareQuoteSchema,
  type BookingChannel,
  type CancelReasonCode,
  type FareQuote,
  type Ride,
  type RideRequest,
  type RideStatus,
  type TripEstimate,
} from '@taxi/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';
import { licensedVehicle } from '../drivers';
import { assertRequestNotErased } from '../privacy';
import {
  boardFlagsOf,
  boardPickupSchema,
  isBoardStatus,
  type BoardRide,
} from './board-ride';
import { insertBookingAudit } from './booking-audit.repository';
import { assertEntryStatus, type RideEntryStatus } from './ride-entry';
import {
  findRiderCancelReason,
  insertRideEvent,
  type RideEventActor,
} from './ride-events.repository';
import { toAwaiting, toRide, toTrip, type AwaitingRide } from './ride-row';
import type { DbTx } from './ride-transition.service';

/**
 * The statuses `unassignDriver` will take a car off — see its docblock for why
 * `requested` is in the set and `arrived`/`in_progress` are not.
 */
const UNASSIGNABLE_RIDE_STATUSES = [
  'requested',
  'accepted',
  'arriving',
] as const satisfies readonly RideStatus[];

/** The ride id is added once the insert returns it. */
type FareLineDraft = Omit<typeof rideFareLines.$inferInsert, 'rideId'>;

export interface CreateRideInput {
  orderId: string;
  /**
   * Narrower than `RideStatus` on purpose: `entryStatusFor` already returns
   * this, so a mid-lifecycle status is rejected by the COMPILER at the call
   * site. `assertEntryStatus` still guards at runtime, for callers TypeScript
   * does not see.
   */
  status: RideEntryStatus;
  request: RideRequest;
  quote: FareQuote;
  /** How the booking arrived (#63) — the rider app's path always says 'app'. */
  bookingChannel: BookingChannel;
  /** Minted by the caller (notifications' `mintTrackingToken`) — every ride gets one. */
  trackingToken: string;
  /** Minted by the caller (`mintPickupPin`, #258); null when not opted in. */
  pickupPin: string | null;
  /** From `PricingService.quote` (#260) — the route the price came from. */
  trip: TripEstimate;
  /** Dina's note (#303); null off the phone path and when blank. */
  dispatcherNote: string | null;
  /** The `created` event's actor (#316): the rider, or the dispatcher/admin on the phone path. */
  createdBy: RideEventActor;
}

@Injectable()
export class RidesRepository {
  private readonly logger = new Logger(RidesRepository.name);

  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * Writes the ride and its fare lines in ONE transaction: a ride without its
   * breakdown is a ride #11 cannot settle and #20 cannot report off. A phone
   * booking's audit row is part of the same transaction (#320, G10).
   *
   * `request` is stored as the wire snapshot — the audit record of "what was
   * asked" — per the jsonb-vs-columns rule on the table.
   *
   * Deliberately unset: `driverId` and `geozoneId` (no dispatch yet — zone
   * precedence is #10's), and all four `commission_*` columns, which carry the
   * SETTLED split and belong to #11. Writing a preview split into them would
   * make an estimate look like a settlement.
   */
  async create(input: CreateRideInput): Promise<Ride> {
    assertEntryStatus(input.status);

    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(rides)
        .values({
          orderId: input.orderId,
          status: input.status,
          riderId: input.request.riderId,
          request: input.request,
          scheduledFor: input.request.scheduledFor ?? null,
          paymentMethod: input.request.paymentMethod,
          category: input.request.category,
          pricingModel: input.quote.model,
          totalCents: input.quote.totalCents,
          bookingChannel: input.bookingChannel,
          trackingToken: input.trackingToken,
          pickupPin: input.pickupPin,
          tripDistanceMeters: input.trip.distanceMeters,
          tripDurationSeconds: input.trip.durationSeconds,
          dispatcherNote: input.dispatcherNote,
        })
        .returning();

      if (!row) {
        throw new Error('rides insert returned no row');
      }
      await insertRideEvent(tx, {
        rideId: row.id,
        kind: 'created',
        fromStatus: null,
        toStatus: input.status,
        actor: input.createdBy,
      });
      // A phone booking's "who booked on whose behalf" row (S9-2) commits with
      // the ride or not at all (#320, G10). `id` is non-null for these kinds —
      // `ride_events_actor_id_ck` has just accepted the same actor.
      const creator = input.createdBy;
      if (
        (creator.kind === 'dispatcher' || creator.kind === 'admin') &&
        creator.id !== null
      ) {
        await insertBookingAudit(tx, {
          rideId: row.id,
          dispatcherId: creator.id,
        });
      }

      const breakdown = input.quote.breakdown;
      const lines: FareLineDraft[] = [
        { lineType: 'base', amountCents: breakdown.baseCents, sort: 0 },
        { lineType: 'distance', amountCents: breakdown.distanceCents, sort: 1 },
        { lineType: 'time', amountCents: breakdown.timeCents, sort: 2 },
      ];
      // A zero discount line is noise in #11's settlement read.
      if (breakdown.discountCents !== 0) {
        lines.push({
          lineType: 'discount',
          amountCents: breakdown.discountCents,
          sort: 3,
        });
      }

      await tx
        .insert(rideFareLines)
        .values(lines.map((line) => ({ rideId: row.id, ...line })));

      return toRide(row, input.quote);
    });
  }

  /**
   * The sweeper's work queue: rides waiting for a driver, oldest first.
   * Runs every tick; `rides_status_idx` already covers the predicate.
   */
  async findAwaitingDispatch(limit: number): Promise<AwaitingRide[]> {
    const rows = await this.db
      .select()
      .from(rides)
      .where(and(eq(rides.status, 'requested'), isNull(rides.driverId)))
      .orderBy(asc(rides.createdAt))
      .limit(limit);
    return rows.map(toAwaiting);
  }

  /**
   * Which drivers are pinned to a ride right now, for #19's override picker —
   * so Dina is warned before she takes a car off a job it is already on.
   *
   * Reads the RIDES table, not `drivers.status`: that column is a derived
   * cache and this is exactly the read that must not inherit its lie (the same
   * reason #61 gates going-online on this set rather than on the status).
   */
  async findActiveRideIdsByDriver(): Promise<
    Array<{ driverId: string; rideId: string }>
  > {
    const rows = await this.db
      .select({ driverId: rides.driverId, rideId: rides.id })
      .from(rides)
      .where(inArray(rides.status, [...ACTIVE_DRIVER_RIDE_STATUSES]));
    // `driver_id` is nullable on the table but never null in these statuses —
    // filtered rather than asserted, because a cast here would be the one
    // unverified step between the SQL guarantee and the type.
    return rows.flatMap((r) =>
      r.driverId === null ? [] : [{ driverId: r.driverId, rideId: r.rideId }],
    );
  }

  /**
   * Every LIVE ride for Dina's board (#18), oldest first — `findAwaitingDispatch`
   * widened to the whole pre-terminal lifecycle, plus the driver's display name
   * in the same read (the board would otherwise need a query per assigned ride
   * every 2 s frame). `rides_status_idx` covers the predicate here too.
   *
   * ONE UNREADABLE ROW COSTS ONE CARD, NEVER THE BOARD. `rides.request` is an
   * audit snapshot written at creation and never migrated, so a later required
   * field on `rideRequestSchema` makes older live rows unparseable. A whole-
   * schema `.parse()` here would then reject the read on both transports at
   * once — `GET /dispatch/board` 500s and every 2 s beat emits nothing — until
   * that row leaves the live window, which includes `accepted`/`in_progress`
   * and can be a long time. So: validate only the field the board renders, per
   * row, and drop the row that fails.
   *
   * `toAwaiting`'s full parse deliberately stays strict — the sweeper
   * dispatches off `category`/`options`/`paymentMethod`, so a degraded request
   * there would silently mis-dispatch rather than omit a card.
   */
  async findBoardRides(limit: number): Promise<BoardRide[]> {
    const rows = await this.db
      .select({ ride: rides, driverName: users.displayName })
      .from(rides)
      .leftJoin(users, eq(users.id, rides.driverId))
      .where(inArray(rides.status, [...BOARD_LIVE_RIDE_STATUSES]))
      .orderBy(asc(rides.createdAt))
      .limit(limit);
    return rows.flatMap(({ ride, driverName }) => {
      const parsed = boardPickupSchema.safeParse(ride.request);
      if (!parsed.success || !isBoardStatus(ride.status)) {
        this.logger.warn({
          event: 'dispatch.board.ride_unreadable',
          rideId: ride.id,
          status: ride.status,
          reason: parsed.success
            ? 'status outside the board window'
            : (parsed.error.issues[0]?.message ?? 'unknown'),
          at: new Date().toISOString(),
        });
        return [];
      }
      return [
        {
          id: ride.id,
          status: ride.status,
          pickup: parsed.data.pickup,
          driverId: ride.driverId,
          driverName,
          bookingChannel: ride.bookingChannel,
          ...boardFlagsOf(ride.request),
          createdAt: ride.createdAt,
          geozoneId: ride.geozoneId,
        },
      ];
    });
  }

  /**
   * Reads a ride back WITH its fare quote, reassembled from `total_cents` plus
   * the `ride_fare_lines` rows.
   *
   * This is the codebase's first reader of `ride_fare_lines` — `create()` writes
   * them and `toRide` takes the quote as an argument because the write path
   * already held it. The offer card cannot be built without it: the driver sees
   * the full fare the RIDER pays (S2-5), and re-quoting mid-cascade would spend
   * a paid Routes call per offer and could change the price after the rider
   * already agreed to it.
   *
   * `undefined` for a ride that was never quoted — not dispatchable, and a
   * half-built quote would land on a driver's card.
   *
   * The quote is returned alongside the `Ride` rather than read off `ride.quote`
   * because `rideSchema` types that field `FareQuote | null`; handing callers a
   * non-nullable quote is what keeps `buildOffer` free of a `!`.
   *
   * `pickupPin` (#258) is a SIBLING of `ride`, never inside it: `toRide` must
   * not project it, because every caller but the rider read hands `ride`
   * straight to a driver, a dispatcher or the settlement response. `trip`
   * (#260) is a sibling for the same reason; a half-written pair reads as null.
   * `tx` lets accept read inside its transaction rather than on a second
   * pooled connection while it holds one.
   */
  async findWithQuote(
    rideId: string,
    tx?: DbTx,
  ): Promise<
    | {
        ride: Ride;
        quote: FareQuote;
        pickupPin: string | null;
        trip: TripEstimate | null;
        dispatcherNote: string | null;
      }
    | undefined
  > {
    const [row] = await (tx ?? this.db)
      .select()
      .from(rides)
      .where(eq(rides.id, rideId))
      .limit(1);
    if (!row) return undefined;
    // An erased rider's past ride (#320): 410, before `toRide` parses it.
    assertRequestNotErased(row.request);
    if (row.pricingModel === null || row.totalCents === null) return undefined;

    const lines = await this.db
      .select()
      .from(rideFareLines)
      .where(eq(rideFareLines.rideId, rideId));

    // `create()` deliberately omits a zero discount line ("noise in #11's
    // settlement read"), so an absent line is 0 — expecting a row here would
    // make every ordinary ride fail to dispatch.
    const amountOf = (lineType: (typeof lines)[number]['lineType']): number =>
      lines.find((line) => line.lineType === lineType)?.amountCents ?? 0;

    const quote = fareQuoteSchema.parse({
      model: row.pricingModel,
      currency: 'EUR',
      totalCents: row.totalCents,
      breakdown: {
        baseCents: amountOf('base'),
        distanceCents: amountOf('distance'),
        timeCents: amountOf('time'),
        discountCents: amountOf('discount'),
      },
    });

    // Only where the model says it must hold: for `rider_bid` the total is the
    // rider's own offer and the breakdown is an estimate, so requiring them to
    // agree "would make an honest bid unrepresentable"
    // (`isFareQuoteConsistent`). For every other model a mismatch is a real
    // data bug and must fail here, not on a driver's offer card.
    if (quote.model !== 'rider_bid') assertFareQuoteConsistent(quote);

    return {
      ride: toRide(row, quote),
      quote,
      pickupPin: row.pickupPin,
      trip: toTrip(row),
      dispatcherNote: row.dispatcherNote,
    };
  }

  /** Why the ride was cancelled, as far as its rider may read it (#326). */
  riderCancelReason(
    ride: Pick<Ride, 'id' | 'status'>,
  ): Promise<CancelReasonCode | null> {
    return findRiderCancelReason(this.db, ride);
  }

  /**
   * Claims the ride for a driver, but ONLY while it has none — the race-safe
   * conditional UPDATE the whole cascade depends on. `false` means someone else
   * won, which is a 409 and never a 500.
   *
   * The sole writer of BOTH assignment columns: `driver_id` and, since #86,
   * `vehicle_id`. The vehicle-resolution rule lives here and nowhere else —
   * the driver's licensed car (`licensedVehicle`, #319) in the ride's
   * category, else their first licensed car by plate (deterministic). Callers
   * lock eligibility first (`lockEligibleForAssignment`), so one exists.
   *
   * `tx` composes this into the accept path's transaction, where the offer
   * accept, the status change, this write and the audit row must commit or roll
   * back together. Without it this would silently commit outside the caller's
   * transaction and defeat that atomicity. Required since #316: the
   * `assigned` event it writes must commit with the assignment.
   */
  async assignDriver(
    rideId: string,
    driverId: string,
    tx: DbTx,
    actor: RideEventActor,
  ): Promise<boolean> {
    const [row] = await tx
      .update(rides)
      .set({
        driverId,
        // The vehicle the rider will match at the kerb, frozen at assignment:
        // a licensed car in the ride's category, else the first licensed one
        // by plate — the fallback is force-assign's, which bypasses matching
        // (S9-2). A car with an expired card is never recorded (#319).
        vehicleId: sql`(
          select ${vehicles.id} from ${vehicles}
          where ${licensedVehicle(driverId)}
          order by (${vehicles.category} = ${rides.category}) desc, ${vehicles.plate} asc
          limit 1
        )`,
      })
      .where(and(eq(rides.id, rideId), isNull(rides.driverId)))
      .returning({ vehicleId: rides.vehicleId, status: rides.status });
    if (!row) return false;
    await insertRideEvent(tx, {
      rideId,
      kind: 'assigned',
      fromStatus: null,
      toStatus: row.status,
      actor,
      driverId,
      vehicleId: row.vehicleId,
    });
    return true;
  }

  /**
   * Takes the car back off a ride (#19's reassign) — the exact inverse of
   * `assignDriver`, including the vehicle stamp.
   *
   * Conditional on the ride STILL carrying the driver being released, so two
   * dispatchers reassigning the same ride cannot both proceed: the second
   * matches nothing and gets a 409 instead of clearing a driver the first one
   * already replaced. `assignDriver` guards on `isNull(driverId)` for the
   * mirror-image reason, and the pair is what lets a reassign be a release
   * followed by an ordinary force-assign.
   *
   * The STATUS predicate defends the method rather than the caller. Today the
   * only caller is behind `assertTransition`, so the "no car off a ride the
   * driver has reached" rule already holds — but this is exported through the
   * rides barrel, and the next caller inherits nothing from that guard. Its
   * sibling `setOnlineIfEligible` makes the same argument at length: the check
   * belongs in the WHERE (#120 review L2).
   *
   * IT IS NOT `['accepted','arriving']`, which is what the caller's own guard
   * checks. `ReassignService` moves the ride to `requested` FIRST and clears
   * the driver second, both inside one transaction, so by the time this runs
   * the row already reads `requested` — that set would match nothing and every
   * release would 409. What this refuses is the case the rule is about: a
   * driver standing at the pickup (`arrived`), carrying the passenger
   * (`in_progress`), or on a ride that has already ended.
   */
  async unassignDriver(
    rideId: string,
    driverId: string,
    tx: DbTx,
    actor: RideEventActor,
  ): Promise<boolean> {
    // The outgoing car for the `released` event (#316) — Postgres 16 has no
    // `RETURNING OLD`. No FOR UPDATE needed: the only caller runs this after
    // `transitionInTx` updated this row in the same transaction, which
    // already holds its lock.
    const [prev] = await tx
      .select({ vehicleId: rides.vehicleId })
      .from(rides)
      .where(eq(rides.id, rideId));
    const [row] = await tx
      .update(rides)
      .set({ driverId: null, vehicleId: null })
      .where(
        and(
          eq(rides.id, rideId),
          eq(rides.driverId, driverId),
          inArray(rides.status, [...UNASSIGNABLE_RIDE_STATUSES]),
        ),
      )
      .returning({ status: rides.status });
    if (!row) return false;
    await insertRideEvent(tx, {
      rideId,
      kind: 'released',
      fromStatus: null,
      toStatus: row.status,
      actor,
      driverId,
      vehicleId: prev?.vehicleId ?? null,
    });
    return true;
  }

  /**
   * The pickup zone alone.
   *
   * Deliberately NOT `findWithQuote`: the decline path needs one nullable uuid,
   * and reassembling a `FareQuote` for it would read `ride_fare_lines` and run
   * `assertFareQuoteConsistent` — which THROWS on an inconsistent quote. That
   * throw would land after the offer row was already flipped to `declined`,
   * leaving the ride at `offered` with no pending offer: invisible to
   * `dispatchAwaitingRides`, which filters on `requested`, so the cascade would
   * die silently.
   */
  async findGeozoneId(rideId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ geozoneId: rides.geozoneId })
      .from(rides)
      .where(eq(rides.id, rideId))
      .limit(1);
    return row?.geozoneId ?? null;
  }

  /** Persists the resolved pickup zone; only ever written once, from null. */
  async setGeozone(rideId: string, geozoneId: string): Promise<void> {
    await this.db
      .update(rides)
      .set({ geozoneId })
      .where(and(eq(rides.id, rideId), isNull(rides.geozoneId)));
  }
}
