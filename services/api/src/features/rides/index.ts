/**
 * The rides slice's public API — nothing outside imports past this file.
 *
 * KNOWN GAPS — seen and accepted for the pilot, not overlooked:
 *
 * - THE RIDE ENDS AT `completed` *IN THIS SLICE*. `completed → settled` now
 *   exists, but it belongs to `features/payments` (#12) — it charges, posts the
 *   ledger entries that give `settled` its meaning, and moves the driver's
 *   balance. This slice still performs no payment capture, no commission netting and
 *   no balance movement, and must NOT import payments: the dependency runs
 *   `PaymentsModule → RidesModule` only, which is why the transition writer and
 *   the repository are exported below.
 * - `GET /rides/:rideId` IS A RIDER'S AND A DRIVER'S READ (#16, #15), AND IT
 *   JOINS. No socket is ever auto-joined to its ride room on a reconnect —
 *   `notifyRider`'s join runs inside `POST /rides` and `emitAssigned`'s inside
 *   the accept, and both reach only the sockets alive at that instant. So this
 *   route joins the caller's sockets as it reads — ownership first, then the
 *   join, then the snapshot, so a transition in the read's own round trip is
 *   not lost to both the room and the body — and both apps call it on every
 *   socket `connect`; without it the phone is deaf to every `ride:status`.
 *   The route stayed on `RidesController` with a per-route
 *   `@Roles('rider', 'driver')` (the guard's `getAllAndOverride` lets the
 *   method list replace the class list), so the rider path's registration
 *   never moved. The RIDER branch (`RidesService.findForRider`) returns the
 *   `rides` row as `toRide` projects it with `split` FORCED NULL: `driverId`
 *   and `trackingToken` ARE on it, `assignment` is null because `toRide`
 *   hardcodes it, and there is no driver identity — no name, no plate, no
 *   phone — no position and no ETA, which are #17's; `RiderVisibleRide` puts
 *   the stripped split in the type. For a multi-car order it joins every car's
 *   room and returns each car the same way in `legs` (#22). The DRIVER branch
 *   (`RideLifecycleService.findForDriver`) returns the same row WITH the split
 *   once settled and WITHOUT `trackingToken` (#17) — it is their own commission line — and 404s a ride that is
 *   not theirs with the same shape as a missing one. Since #261 it also
 *   carries a `rider` block (name, phone), each field null outside its status
 *   window — `readDriverRide` / `toDriverRide` in `lifecycle/driver-ride.ts`.
 *   A dispatcher read stays unassigned; the board carries what Dina needs.
 * - `cancelled_by_system` has one production trigger: the dispatch sweeper's
 *   no-driver deadline (#326), which ends an app ride nobody took. #12 was
 *   expected to add a payment pre-authorization failure, and did not: it
 *   charges at settlement. Whether to pre-authorize at request time is an open
 *   product question — it costs a provider call per booking and would let the
 *   platform refuse a ride the rider cannot pay for.
 * - NO CANCELLATION FEE, no no-show flow, no free-cancellation window. Still
 *   open after #12, which deliberately scoped itself to settling a completed
 *   ride: every one of these is a money movement with no evidenced policy, and
 *   they need one before they need code.
 * - THE CANCELLATION REASON IS STORED (#316), on the cancel's `ride_events`
 *   row: a closed `reason_code` plus optional free text. A rider, driver,
 *   dispatcher or admin cancel must carry a code (#326 ended the rider's
 *   exemption). The log records `reasonCode` and
 *   only `hasReason` for the text, because the text is author-written and
 *   `.claude/references/logging-standard.md` forbids the address and phone
 *   number a rider will put in it.
 * - A DRIVER STRANDED ON `in_progress` HAS NO SELF-SERVICE EXIT.
 *   `ALLOWED_TRANSITIONS.in_progress` is `['completed', 'cancelled_by_dispatcher']`,
 *   so they cannot cancel; and `setPresence` refuses `offline` while
 *   `on_ride`, so they cannot end their shift either. Their
 *   only exits are tapping Complete — settling a fare for a ride that may not
 *   have happened — or phoning a dispatcher. Deliberate: at
 *   `accepted`/`arriving`/`arrived` the driver CAN self-cancel and be released,
 *   and no sweeper timeout was invented here. The escalation is a driver-side
 *   `in_progress` cancellation with a reason — a money question that #12 did
 *   NOT answer: it settles completed rides and rules cancellation policy out of
 *   scope, so this one is still unassigned.
 * - A `scheduled` ride is INERT. Nothing promotes it to `requested`; the timer
 *   is #21's. A past `scheduledFor` is rejected at the boundary precisely
 *   because nothing would ever pick it up.
 * - A booking with `vehicleCount` N creates N rides sharing an `orderId` (#22),
 *   in one transaction from one quote. The order's status is `orderProgressFor`
 *   in `@taxi/shared`, never stored.
 * - A REPLAY IS UNTHROTTLED. The idempotency reservation sits ABOVE the rate
 *   limit deliberately — the cap bounds paid Routes calls and a replay reaches
 *   none, so charging it would throttle exactly the rider this protects. The
 *   consequence, and there is no global throttler to catch it: a repeated key
 *   costs unbounded Postgres reads (`rides`, `ride_fare_lines`, `ride_events`,
 *   and an uncached `platform_config` via `previewSplit`). Accepted for the
 *   pilot — it needs a valid rider JWT and buys an attacker nothing a fresh key
 *   would not. If that stops holding under load the escalation is a separate,
 *   much larger replay cap, NOT a reordering.
 * - Pickup and destination are UNBOUNDED. `latLngSchema` only checks the
 *   coordinates are valid on Earth, so a Rīga rider can book Sydney →
 *   Reykjavík and the stub will happily quote it. A service-area rejection is
 *   cheaper than, and separate from, #10's zone resolution — it just isn't
 *   this slice's.
 */
export { RidesModule } from './rides.module';
export { RidesService } from './rides.service';
export type { RiderVisibleRide } from './rider-visible-ride';
/**
 * Exported ACROSS a slice boundary as a deliberate, documented exception.
 *
 * #10's dispatch engine needs two things this slice owns: reading a ride with
 * its quote, and the one guarded writer of `rides.status`. Duplicating either
 * inside `dispatch` would give the codebase two places that know how to read a
 * ride and two callers of `assertTransition` — the exact fork the state machine
 * exists to prevent. The narrower evil is this export.
 */
export { RidesRepository } from './rides.repository';
export type { BoardRide } from './board-ride';
export type { AwaitingRide } from './ride-row';
export { RideTransitionService } from './ride-transition.service';
export type { DbTx, TransitionedRide } from './ride-transition.service';
export {
  actorKindFromRole,
  driverActor,
  SYSTEM_ACTOR,
  type RideEventActor,
} from './ride-events.repository';
/**
 * Same exception, one more consumer: `drivers.status = 'on_ride'` is written
 * only by the ride lifecycle, so dispatch composes `claimDriver` into its
 * accept and force-assign transactions rather than reaching into the drivers
 * slice itself. One owner for the status, one place to read how it is claimed.
 */
export { RideLifecycleService } from './lifecycle/ride-lifecycle.service';
/**
 * Same exception again, for a decorator rather than a service: #19's dispatcher
 * booking takes the SAME required `Idempotency-Key` header as `POST /rides`,
 * and a second copy of the decorator would be a second place that decides what
 * a missing header means. One reader of the header, one 400.
 */
export { IdempotencyKeyHeader } from './idempotency-key.decorator';
