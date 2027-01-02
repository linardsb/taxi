import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  rideRequestSchema,
  type BookingChannel,
  type RideCreated,
  type RideRequest,
  type RideRequestBody,
} from '@taxi/shared';
import { randomUUID } from 'node:crypto';
import { KV_STORE, type KeyValueStore } from '../../common/kv/kv.store';
import { mintTrackingToken, RideNotificationsService } from '../notifications';
import { PricingService } from '../pricing';
import { RealtimeService } from '../realtime';
import { mintPickupPin } from './pickup-pin';
import {
  inLegOrder,
  joinRideRooms,
  notifyRider,
  toRideCreated,
} from './ride-booking';
import { entryStatusFor } from './ride-entry';
import type { RideEventActor } from './ride-events.repository';
import { rideFailureReason, rideFailureToThrow } from './ride-failure-reason';
import {
  assertWithinRideRateLimit,
  recordIdempotency,
} from './ride-request-guards';
import { toRiderLeg, type RiderVisibleRide } from './rider-visible-ride';
import {
  RIDE_IDEMPOTENCY_PENDING,
  RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS,
  callerIdempotencyKey,
  rideIdempotencyKey,
} from './rides.policy';
import { RidesRepository } from './rides.repository';

/**
 * A request with no rider yet (#123): the phone path resolves its rider only
 * after the reservation, the cap and the quote. The `.omit()` parse is also
 * what strips a body-supplied `riderId` — the server's identity is added back
 * once, when it is known.
 */
const rideDraftSchema = rideRequestSchema.omit({ riderId: true });
type RideDraft = Omit<RideRequest, 'riderId'>;
/** The app path knows its rider; the phone path resolves one late (#123). */
/** `createdBy`: the dispatcher or admin booking a phone ride — the `created` event's actor (#316). */
type RideRider =
  | { id: string }
  | { resolve: () => Promise<string>; createdBy: RideEventActor };

/**
 * Orchestrates a ride request: validate → quote → persist → notify.
 *
 * This slice performs NO state transition. Creation is the machine's entry (see
 * `ride-entry.ts`), and every status change after it belongs to #11.
 *
 * It emits `ride:status`, not a `ride:requested` event: the catalog has no such
 * event by design — `ride:status` is emitted on every transition, which is
 * exactly why a separate creation event would be a duplicate.
 */
@Injectable()
export class RidesService {
  private readonly logger = new Logger(RidesService.name);

  constructor(
    private readonly pricing: PricingService,
    private readonly rides: RidesRepository,
    private readonly realtime: RealtimeService,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
    private readonly notifications: RideNotificationsService,
  ) {}

  /**
   * `bookingChannel` is a SERVER-SIDE argument, never wire input:
   * `rideRequestBodySchema` carries no such field, the rider-facing
   * controller always books `'app'`, and #19's dispatcher controller is the
   * one caller that will pass `'phone'`.
   */
  async request(
    riderId: string,
    idempotencyKey: string,
    body: RideRequestBody,
    bookingChannel: BookingChannel = 'app',
    /**
     * WHO the rate limit counts against, defaulting to the rider (#19 Q7).
     *
     * The cap bounds paid Routes calls, and on the rider path the rider is the
     * only actor. On the dispatcher path they are the wrong one: a venue
     * booking 25 cars in ten minutes creates 25 rides for 25 DIFFERENT riders,
     * so a rider key never trips and the cap does nothing — while one caller
     * rebooking would trip it and block a legitimate order mid-call. The
     * dispatcher is the actor whose keyboard produces the spend, and one human
     * is a natural rate limit; `BookingsService` passes their id.
     *
     * The MAGNITUDE moves with the subject, and must: the rider cap of 20 is
     * sized for someone who "re-quotes a handful of times at most", and leaving
     * it in place would 429 the 25-car venue this argument is built on.
     * `bookingChannel` selects `DISPATCHER_BOOKING_MAX_PER_WINDOW` instead.
     *
     * Note what does NOT move: the idempotency key stays scoped to the RIDER,
     * because the thing being deduplicated is a RIDE, and two dispatchers
     * booking the same caller must not be able to collide on a key. The phone
     * path scopes it by the caller's phone instead (`requestForCaller`), which
     * is the same person — `users.phone` is unique.
     */
    rateLimitSubject: string = riderId,
    /** Dina's note (#303), server-side like `bookingChannel`: the rider body has
     * no such field. Stored on the ride, read only by its driver. */
    dispatcherNote: string | null = null,
  ): Promise<RideCreated> {
    return this.book(
      rideIdempotencyKey(riderId, idempotencyKey),
      { id: riderId },
      body,
      bookingChannel,
      rateLimitSubject,
      dispatcherNote,
    );
  }

  /**
   * The phone path (#19, #123): the rider is a caller's PHONE, and their
   * `users` row is resolved — found or minted — by `resolveRiderId` only
   * AFTER the reservation, the dispatcher's cap and the quote. A booking the
   * idempotency guard, the cap or a maps outage refuses therefore mints
   * nothing. The reservation is keyed on the phone because no rider id exists
   * yet when it is taken, and must be taken before the cap (a replay must not
   * burn quota).
   */
  async requestForCaller(
    caller: {
      phone: string;
      resolveRiderId: () => Promise<string>;
      createdBy: RideEventActor;
    },
    idempotencyKey: string,
    body: RideRequestBody,
    dispatcherId: string,
    dispatcherNote: string | null,
  ): Promise<RideCreated> {
    return this.book(
      callerIdempotencyKey(caller.phone, idempotencyKey),
      { resolve: caller.resolveRiderId, createdBy: caller.createdBy },
      body,
      'phone',
      dispatcherId,
      dispatcherNote,
    );
  }

  private async book(
    key: string,
    rider: RideRider,
    body: RideRequestBody,
    bookingChannel: BookingChannel,
    rateLimitSubject: string,
    dispatcherNote: string | null,
  ): Promise<RideCreated> {
    const draft = rideDraftSchema.parse(body);

    // A past pickup would enter at `scheduled` and sit there forever, because
    // the promoting timer is #21's. Rejecting it is cheaper than a support
    // ticket.
    if (draft.scheduledFor && draft.scheduledFor.getTime() <= Date.now()) {
      throw new BadRequestException('scheduled_in_past');
    }

    // BEFORE the rate limit, for the reason the rate limit is itself placed
    // after the rejections: the cap bounds paid Routes calls, and a replay
    // reaches none. Charging quota for it would throttle exactly the rider this
    // feature protects — the one whose app retried.
    //
    // `setIfAbsent`, never get-then-set: two taps racing would both read null,
    // both "win", and both book a car — the bug this exists to close.
    //
    // The SHORT window, not the settled one: a marker nobody promotes is a key
    // no rider can clear, so it gets the shortest life that still covers a slow
    // first request. `recordIdempotency` promotes it on the way out.
    const reserved = await this.kv.setIfAbsent(
      key,
      RIDE_IDEMPOTENCY_PENDING,
      RIDE_IDEMPOTENCY_PENDING_TTL_SECONDS,
    );
    if (!reserved) {
      const replayed = await this.replay(key, rateLimitSubject);
      if (replayed) return replayed;
      // The mapping pointed at a ride that no longer exists — defensive only,
      // rides are never deleted. Falling through creates one, because if the
      // original is gone there is no duplicate to make. NOT hardened against
      // two callers reaching this branch at once: the key holds a stale ride id
      // rather than `pending`, so both would create. Unreachable today, and
      // guarding it would cost a second reservation round trip on every request.
    }

    try {
      await assertWithinRideRateLimit(
        this.kv,
        this.logger,
        rateLimitSubject,
        bookingChannel,
      );
      return await this.createRide(
        key,
        draft,
        rider,
        bookingChannel,
        dispatcherNote,
      );
    } catch (error) {
      // Release, best-effort. Without it a maps outage — or a single 429 —
      // burns the rider's key for 24 h and every honest retry replays a ride
      // that was never created. Only PRE-commit failures reach here: everything
      // after `rides.create` swallows its own errors by design, which is what
      // keeps this from ever deleting a key whose ride actually exists.
      //
      // `.catch()` because if Redis is the thing that is down, a throw here
      // would REPLACE the real error with a Redis one and hide the cause.
      await this.kv.del(key).catch(() => undefined);
      throw error;
    }
  }

  /**
   * ONE ride, for the rider who owns it (#16) — and THE READ IS ALSO THE JOIN.
   * For a car of a multi-car order, every car is joined and comes back in
   * `legs` (#22): the rider app reads one ride on each connect and must hear
   * them all. There is no order route; the ride's owner owns every car.
   * It ships now rather than with #17 because of a hole in the socket layer,
   * not as a feature request.
   *
   * `roomsOnConnect()` never returns a ride room and `joinRideRoom()` only moves
   * the sockets that exist at the moment it runs. `notifyRider` runs that join
   * once, inside `POST /rides`, so EVERY socket created after the booking — the
   * rider app's status screen, which mounts on the `router.replace` that follows
   * `book()`, and every socket a reconnect replaces — is outside the ride room
   * and hears no `ride:status` at all. A REST snapshot alone left the screen
   * frozen on its first frame while reporting itself connected.
   *
   * So this route joins the caller's sockets to the ride room, and the rider app
   * calls it on EVERY socket `connect`. One mechanism closes both the
   * first-connect hole and the reconnect one; nothing else in the app needs to
   * know the room exists. The client still never names a room — `joinRideRoom`
   * is server-orchestrated, which is the rule `features/realtime/index.ts` sets.
   *
   * AFTER the ownership check, never before: the join is the one thing here that
   * changes server state, and joining first would put a stranger's socket in the
   * room the 404 below is about to deny them. Best-effort, like `notifyRider`'s
   * — a realtime failure must not turn a rider's state read into a 500. The
   * ordering is pinned by a test, not only by this paragraph: `ride-lifecycle`'s
   * "does NOT join a socket whose owner the read refuses" asserts a second
   * rider's socket stays silent after a 404, which is the only assertion that
   * would fail if someone hoisted the join above the check.
   *
   * THE SNAPSHOT IS TAKEN AFTER THE JOIN, in a second read. Taking it before
   * would leave a window — the first read's DB round trip — in which an
   * `emitStatus` reaches a room this socket has not joined AND is absent from
   * the body, so the transition is lost to the rider entirely: the client's next
   * chance is the next `connect`, and a healthy socket has none. Small (order
   * milliseconds) and real; a completion landing in it leaves the app showing
   * Cancel on a finished ride. The extra read costs one round trip per socket
   * connect, which is what "closes both holes" has to mean to be true.
   *
   * Rejoining a TERMINAL ride's room is deliberate and harmless: nothing emits
   * to it again (`leaveRideRoom` is called only for a REASSIGNED driver, never
   * for the rider), and the alternative — a status filter here — would decide by
   * guesswork which statuses may still move, when E8 says they can move backward.
   *
   * WHAT ACTUALLY CROSSES THE WIRE: the `rides` row as `toRide` projects it,
   * `split` FORCED NULL, plus `pickupPin` (#258) from `findWithQuote`'s sibling
   * field — the rider's own PIN, on this read only, never on `Ride` — so `id`,
   * `orderId`, `status`, `riderId`, `driverId`, `geozoneId`, `paymentMethod`,
   * `request`, `quote`, `bookingChannel`, `trackingToken`, `pickupPin`, the
   * timestamps and `cancelReasonCode` (#326, `reasonShownToRider`).
   * `assignment` is `null` because `toRide` hardcodes it, so a dispatcher's
   * free-text override reason cannot reach a rider. `driverId` is
   * a bare uuid and NOT driver identity — no name, no plate, no phone, no
   * position, no ETA; those are #17's. `split` is stripped rather than merely
   * absent because `toRide` populates it the moment a ride settles: it is the
   * driver's transparency card (S2-5), and `rideQuotePreviewSchema` refuses to
   * carry it to a rider surface, so a settled ride read back by its own rider
   * must not be the door that does.
   *
   * ONE shape for both "no such ride" and "someone else's ride". A 403 on the
   * second would make this an existence oracle — a rider could walk uuids and
   * tell a real ride id from a fabricated one.
   */
  async findForRider(
    riderId: string,
    rideId: string,
  ): Promise<RiderVisibleRide> {
    // `findWithQuote` rather than a new rider-scoped read: the replay path
    // already reassembles exactly this, and the ownership check is one
    // comparison in the service. `undefined` also covers a ride with no quote,
    // which `create()` makes unreachable — every ride is written with one.
    const found = await this.rides.findWithQuote(rideId);
    if (!found || found.ride.riderId !== riderId) {
      throw new NotFoundException('ride_not_found');
    }

    const legIds =
      found.ride.request.vehicleCount > 1
        ? await this.rides.findOrderLegIds(found.ride.orderId, riderId)
        : [rideId];
    joinRideRooms(
      this.realtime,
      this.logger,
      'ride.read.join_failed',
      riderId,
      legIds,
    );

    // The snapshots the caller gets, taken after the joins — see the docblock.
    // `findOrderLegIds` returned only the caller's cars, and `riderId` cannot
    // change, so no second ownership check is owed.
    const snaps = await Promise.all(
      legIds.map((id) => this.rides.findWithQuote(id)),
    );
    const toLeg = async (snap: typeof found) =>
      toRiderLeg(snap, await this.rides.riderCancelReason(snap.ride));
    const legs = inLegOrder(
      await Promise.all(snaps.flatMap((snap) => (snap ? [toLeg(snap)] : []))),
    );
    // The fallback is unreachable (nothing deletes a ride): a missing row
    // degrades to the pre-join snapshot rather than to a 404.
    const asked = legs.find((leg) => leg.id === rideId) ?? (await toLeg(found));
    return { ...asked, legs: legs.length > 1 ? legs : [] };
  }

  /**
   * The spending path, with the commit as a hard boundary: everything above
   * `rides.create` may throw and lets the caller release the reservation;
   * nothing below it may throw at all.
   */
  private async createRide(
    key: string,
    draft: RideDraft,
    rider: RideRider,
    bookingChannel: BookingChannel,
    dispatcherNote: string | null,
  ): Promise<RideCreated> {
    let riderId: string | null = 'id' in rider ? rider.id : null;
    try {
      const { quote, split, trip } = await this.pricing.quote(draft);
      // AFTER the quote (#123): on the phone path this is what mints the
      // caller's `users` row, and a maps outage must not leave one behind.
      const resolved = 'id' in rider ? rider.id : await rider.resolve();
      riderId = resolved;
      const request: RideRequest = { ...draft, riderId: resolved };

      // One ride ("leg") per car under one `orderId` (#22), all from the one
      // quote: same route, tariff and time give the same fare, and each leg is
      // charged as its own ride. Each gets its own tracking link and PIN.
      const orderId = randomUUID();
      const legs = await this.rides.create(
        Array.from({ length: draft.vehicleCount }, () => ({
          orderId,
          status: entryStatusFor(request),
          request,
          quote,
          bookingChannel,
          trackingToken: mintTrackingToken(),
          pickupPin: request.options.pickupPin ? mintPickupPin() : null,
          trip,
          dispatcherNote,
          createdBy:
            'id' in rider
              ? { kind: 'rider' as const, id: resolved }
              : rider.createdBy,
        })),
      );

      // ---- POST-COMMIT: nothing below may throw out of this method ----
      const created = toRideCreated(legs, split);
      // One key per booking, holding the first leg's id; `replay` finds the
      // others by `orderId`.
      await recordIdempotency(this.kv, this.logger, key, created.ride.id);
      const cars = created.order?.legs ?? [created.ride];
      // Fire-and-forget: onRideCreated catches everything itself — an SMS
      // failure never fails a booking. Once per booking: one text for all its
      // cars (#22).
      void this.notifications.onRideCreated(cars);
      for (const ride of cars) {
        notifyRider(this.realtime, this.logger, resolved, ride);

        this.logger.log({
          event: 'ride.request.created',
          rideId: ride.id,
          orderId: ride.orderId,
          riderId: resolved,
          status: ride.status,
          totalCents: quote.totalCents,
          commissionPct: split.commissionPct,
          commissionSource: split.commissionSource,
          at: ride.createdAt.toISOString(),
        });
      }

      return created;
    } catch (error) {
      // Only the spending path is logged here — the rejections above are the
      // client's fault, not an incident. Without this a 500 on POST /rides
      // leaves nothing to tell "one rider, one corridor" from "maps is down".
      this.logger.error({
        event: 'ride.request.failed',
        riderId,
        category: draft.category,
        reason: rideFailureReason(error),
        at: new Date().toISOString(),
      });
      throw rideFailureToThrow(error);
    }
  }

  /**
   * Resolves the reservation to the ride it already created, or `undefined`
   * when the mapping points at nothing and the caller should create one.
   *
   * Throws 409 while the first request is still in flight. Waiting instead
   * would hold a connection open for as long as a route call takes, and needs a
   * timeout and a poll interval; the client retries a 409 and gets the ride.
   */
  private async replay(
    key: string,
    subjectId: string,
  ): Promise<RideCreated | undefined> {
    const stored = await this.kv.get(key);

    // `null` is reachable: the key can expire between `setIfAbsent` returning
    // false and this read. Treating it as "no reservation, go create" would
    // reopen the very race the reservation closes.
    if (stored === null || stored === RIDE_IDEMPOTENCY_PENDING) {
      this.logger.warn({
        event: 'ride.request.replay_conflicted',
        // The rider on the app path, the dispatcher on the phone path: the
        // key's own scope may be a phone number, which never reaches a log.
        subjectId,
        at: new Date().toISOString(),
      });
      throw new HttpException(
        { message: 'idempotent_request_in_progress' },
        HttpStatus.CONFLICT,
      );
    }

    const found = await this.rides.findWithQuote(stored);
    if (!found) {
      this.logger.error({
        event: 'ride.request.replay_missing',
        rideId: stored,
        subjectId,
        at: new Date().toISOString(),
      });
      return undefined;
    }

    // A multi-car order (#22): the key holds one leg; the rest share its
    // `orderId`.
    const legs =
      found.ride.request.vehicleCount > 1
        ? await this.rides.findOrderLegs(found.ride.orderId, found.ride.riderId)
        : [found.ride];

    // Join, but do NOT re-emit. The case that produces a retry is a network
    // blip — exactly when the rider's socket is new and not in the room, so a
    // replay that skipped this would leave them deaf to every later
    // `ride:status`. Re-emitting is the other error: #10 may have moved the
    // ride on, and `previousStatus: null` would be a lie.
    joinRideRooms(
      this.realtime,
      this.logger,
      'ride.request.notify_failed',
      found.ride.riderId,
      legs.map((leg) => leg.id),
    );

    // Recomputed, never read back: the split is returned and persisted nowhere.
    const split = await this.pricing.previewSplit(found.quote.totalCents);

    this.logger.log({
      event: 'ride.request.replayed',
      rideId: found.ride.id,
      orderId: found.ride.orderId,
      riderId: found.ride.riderId,
      status: found.ride.status,
      at: new Date().toISOString(),
    });

    const [order] = await this.rides.findOrderCars([found.ride.orderId]);
    return toRideCreated(legs, split, order?.cars);
  }
}
