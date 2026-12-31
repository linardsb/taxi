import { rideFareLines, rides } from '@taxi/db';
import type {
  BookingChannel,
  FareQuote,
  Ride,
  RideRequest,
  TripEstimate,
} from '@taxi/shared';
import type { DbTx } from '../../common/db/db.module';
import { insertBookingAudit } from './booking-audit.repository';
import { assertEntryStatus, type RideEntryStatus } from './ride-entry';
import { insertRideEvent, type RideEventActor } from './ride-events.repository';
import { toRide } from './ride-row';

/*
 * The body of `RidesRepository.create`'s transaction, moved out of that class
 * unchanged (#22) to keep it under the 500-line cap. `create` now calls it once
 * per leg of an order, all inside one transaction.
 */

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
export async function insertRide(
  tx: DbTx,
  input: CreateRideInput,
): Promise<Ride> {
  assertEntryStatus(input.status);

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
}
