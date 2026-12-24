import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  DRIVER_STEPS,
  isCancelled,
  pickupPinSchema,
  type DriverRide,
  type DriverStep,
  type MessageKey,
  type PaymentMethodType,
  type RideAssignedEvent,
  type RideStatus,
  type RideStatusEvent,
} from '@taxi/shared';
import { announceNotice, clearStaleAnnounce } from './arrival-announce';
import {
  afterRead,
  cancelled,
  closeStaleCancel,
  decideCancel,
  type CancelEffect,
  type CancelEvent,
  type CancelPhase,
} from './ride-cancel';

export type Ended =
  | { kind: 'released' | 'cancelled'; reason: string | null }
  | { kind: 'completed'; ride: DriverRide };

export interface ActiveRideState {
  rideId: string | null;
  /**
   * The card's payment-method snapshot, carried in from the offer. Compared
   * ONCE with the first loaded ride (the lock at `accepted` makes that value
   * final) and then cleared, so a change between the card and acceptance is
   * announced exactly once (R2/Q8).
   */
  expectedPaymentMethod: PaymentMethodType | null;
  ride: DriverRide | null;
  loading: boolean;
  /** A step is in flight — the primary button spins and ignores taps. */
  busy: boolean;
  /** The driver's own cancel (#322). Never set while a step is `busy`. */
  cancel: CancelPhase | null;
  /** The server is not answering this phone (`onUnreachable`): no cancel. */
  unreachable: boolean;
  notice: 'payment_changed' | 'announce_requested' | null;
  /**
   * The newest rider request heard (#259), from any of its three legs. Kept
   * across a same-ride re-open so a push tap cannot fire the notice twice;
   * reset only by opening another ride.
   */
  lastAnnounceAt: string | null;
  ended: Ended | null;
  errorCode: string | null;
  /** The socket said `completed` before the REST answer; a re-read owes the receipt. */
  awaitingReceipt: boolean;
  /**
   * The pickup PIN on the start in flight, and the one the api last refused
   * (#258). Every entry costs one of the ride's 5 attempts, so the exact
   * digits it refused are never sent again, and after `pickup_pin_locked`
   * nothing is (PR #277 M1).
   */
  sentPin: string | null;
  rejectedPin: string | null;
  pinLocked: boolean;
}

export const initialActiveRide: ActiveRideState = {
  rideId: null,
  expectedPaymentMethod: null,
  ride: null,
  loading: false,
  busy: false,
  cancel: null,
  unreachable: false,
  notice: null,
  lastAnnounceAt: null,
  ended: null,
  errorCode: null,
  awaitingReceipt: false,
  sentPin: null,
  rejectedPin: null,
  pinLocked: false,
};

export type ActiveRideEvent =
  | {
      type: 'open';
      rideId: string;
      expectedPaymentMethod?: PaymentMethodType;
    }
  | { type: 'loaded'; ride: DriverRide }
  | { type: 'load_failed'; code: string }
  /** `pin` matters only on a pinned ride's start (#258); every other step ignores it. */
  | { type: 'step_pressed'; pin?: string }
  | { type: 'step_done'; step: DriverStep }
  | { type: 'step_failed'; code: string }
  | { type: 'completed'; ride: DriverRide }
  | { type: 'status'; event: RideStatusEvent }
  | { type: 'assigned'; event: RideAssignedEvent; myDriverId: string }
  | { type: 'socket_connected' }
  | { type: 'foreground' }
  | { type: 'reload_pressed' }
  | { type: 'notice_dismissed' }
  /** The rider asked the driver to call out (#259): socket or push. */
  | { type: 'announce_requested'; rideId: string; at: string }
  | { type: 'reachability'; unreachable: boolean }
  | CancelEvent
  | { type: 'dismissed' };

export type ActiveRideEffect =
  | { type: 'fetch_ride'; rideId: string }
  | {
      type: 'post_step';
      step: Exclude<DriverStep, 'complete'>;
      rideId: string;
      /** The rider's pickup PIN, on a pinned ride's start only (#258). */
      pin?: string;
    }
  | { type: 'post_complete'; rideId: string }
  | CancelEffect
  | { type: 'route_ride' }
  | { type: 'route_home' }
  | { type: 'haptic' }
  /**
   * The one speaker for its event (#259 T0): the screen's Banner showing the
   * same text is silent, because this runs app-wide and the Banner only while
   * `/active-ride` is mounted. `method` and `reason` make it say the Banner's
   * exact text.
   */
  | {
      type: 'announce';
      key: MessageKey;
      method?: PaymentMethodType;
      reason?: string | null;
    };

export interface ActiveRideDecision {
  state: ActiveRideState;
  effects: ActiveRideEffect[];
}

const noop = (state: ActiveRideState): ActiveRideDecision => ({
  state,
  effects: [],
});

/**
 * Whether the driver must type the rider's pickup PIN before Start (#258):
 * the ride was booked with the option and the car is at the pickup.
 */
export function needsPin(ride: DriverRide): boolean {
  return ride.status === 'arrived' && ride.request.options.pickupPin;
}

/**
 * Whether `pin` may be sent as the pickup PIN: 4 digits, not the entry the api
 * just refused, and the ride not locked. The screen disables Start on it and
 * the reducer drops a press that fails it — one rule for both.
 */
export function pinSendable(state: ActiveRideState, pin: string | undefined) {
  return (
    pickupPinSchema.safeParse(pin).success &&
    !state.pinLocked &&
    pin !== state.rejectedPin
  );
}

/** The one step legal from `status` — the api's table, by import. */
export function stepFor(status: RideStatus): DriverStep | null {
  for (const [step, edge] of Object.entries(DRIVER_STEPS) as [
    DriverStep,
    { from: RideStatus; to: RideStatus },
  ][]) {
    if (edge.from === status) return step;
  }
  return null;
}

/**
 * The heading for an active status. Exported for the screen, which renders it
 * as the title while the reducer announces it after a step — one table, so a
 * new status cannot get a heading on one of the two and not the other. Stays
 * off `index.ts`: nothing outside the slice reads it.
 */
export const TITLE_KEY: Partial<Record<RideStatus, MessageKey>> = {
  accepted: 'driver.ride.title_accepted',
  arriving: 'driver.ride.title_arriving',
  arrived: 'driver.ride.title_arrived',
  in_progress: 'driver.ride.title_in_progress',
};

const isActive = (status: RideStatus) =>
  (ACTIVE_DRIVER_RIDE_STATUSES as readonly RideStatus[]).includes(status);

/** Back in the pool: the dispatcher release (`accepted|arriving → requested`) and its cascade successors. */
const isPooled = (status: RideStatus) =>
  status === 'requested' || status === 'offered' || status === 'queued';

/** Nothing of the last ride, but still offline: that is told only on a change. */
const reset = ({ unreachable }: ActiveRideState): ActiveRideState => ({
  ...initialActiveRide,
  unreachable,
});

const opened = (
  state: ActiveRideState,
  rideId: string,
  expectedPaymentMethod: PaymentMethodType | null,
): ActiveRideState => ({
  ...reset(state),
  rideId,
  expectedPaymentMethod,
  loading: true,
});

/** The ride is no longer this driver's: the dispatcher took it back. */
const released = (
  state: ActiveRideState,
  reason: string | null = null,
): ActiveRideDecision => ({
  state: { ...state, ended: { kind: 'released', reason } },
  effects: [{ type: 'announce', key: 'driver.ride.released' }],
});

/**
 * The active-ride policy as a pure reducer. INTENT vs FACT: the app never
 * assumes a transition. The REST answer is authoritative for the step just
 * taken; `ride:status` reconciles everything else, backward edges included
 * (the dispatcher release), and every socket connect re-reads the ride —
 * which is also what puts the socket back in the ride room.
 */
export function decide(
  state: ActiveRideState,
  event: ActiveRideEvent,
): ActiveRideDecision {
  const next = decideEvent(state, event);
  return { ...next, state: closeStaleCancel(clearStaleAnnounce(next.state)) };
}

function decideEvent(
  state: ActiveRideState,
  event: ActiveRideEvent,
): ActiveRideDecision {
  switch (event.type) {
    case 'open': {
      const expected = event.expectedPaymentMethod ?? null;
      if (state.rideId === event.rideId && state.ride && !state.ended) {
        // Re-opened from a duplicate signal: keep what is shown, reconcile.
        return {
          state: { ...state, expectedPaymentMethod: expected },
          effects: [{ type: 'fetch_ride', rideId: event.rideId }],
        };
      }
      return {
        state: opened(state, event.rideId, expected),
        effects: [{ type: 'fetch_ride', rideId: event.rideId }],
      };
    }

    case 'loaded': {
      const ride = event.ride;
      if (ride.id !== state.rideId) return noop(state); // a stale answer
      // Over is over: this read may be older than the end. Only a completed
      // ride is read again, for its `split`.
      if (state.ended && state.ended.kind !== 'completed') return noop(state);
      const base: ActiveRideState = {
        ...state,
        ride,
        loading: false,
        // A load that was failing has now succeeded; a STEP's 409 stays on
        // screen through the reconcile read, or the driver never sees why the
        // button did nothing. `step_pressed`/`reload_pressed` clear it.
        errorCode: state.loading ? null : state.errorCode,
        awaitingReceipt: false,
        cancel: afterRead(state.cancel),
      };
      if (ride.status === 'completed' || ride.status === 'settled') {
        return {
          state: { ...base, ended: { kind: 'completed', ride } },
          effects:
            state.ended?.kind === 'completed'
              ? []
              : [{ type: 'announce', key: 'driver.ride.completed_title' }],
        };
      }
      // A ride re-accepted by ANOTHER driver never reaches here: the api's
      // ownership check answers it with `ride_not_found` (→ `load_failed`).
      if (isPooled(ride.status)) return released(base);
      if (isCancelled(ride.status)) return cancelled(base, ride.status, null);
      // Active. The one-time payment-method comparison (R2).
      const active: ActiveRideDecision =
        state.expectedPaymentMethod !== null &&
        ride.paymentMethod !== state.expectedPaymentMethod
          ? {
              state: {
                ...base,
                expectedPaymentMethod: null,
                notice: 'payment_changed',
              },
              effects: [
                {
                  type: 'announce',
                  key: 'driver.ride.payment_changed',
                  method: ride.paymentMethod,
                },
              ],
            }
          : noop({ ...base, expectedPaymentMethod: null });
      // The replay leg (#259): a request missed while backgrounded.
      const at = ride.announceRequestedAt;
      return (
        (at && announceNotice(active.state, ride.id, at, active.effects)) ||
        active
      );
    }

    case 'load_failed':
      if (state.ended) return noop({ ...state, loading: false });
      // The api answers a ride that is no longer this driver's with the same
      // 404 as a missing one — for the driver mid-ride that IS the release.
      if (event.code === 'ride_not_found' || event.code === 'ride_not_yours') {
        return released({ ...state, loading: false });
      }
      return noop({
        ...state,
        loading: false,
        cancel: afterRead(state.cancel),
        // Not under the cancel sheet: the banner's Retry would post a step.
        errorCode: state.cancel ? state.errorCode : event.code,
      });

    case 'step_pressed': {
      if (state.busy || state.cancel || !state.ride || state.ended) {
        return noop(state);
      }
      const step = stepFor(state.ride.status);
      if (!step) return noop(state);
      // A pinned start without 4 digits never leaves the phone — the button is
      // disabled anyway, and a bodiless start would only earn a 422. Nor does
      // a refused PIN resent, or any PIN once locked: each costs an attempt.
      const pinned = step === 'start' && needsPin(state.ride);
      if (pinned && !pinSendable(state, event.pin)) return noop(state);
      const busy = {
        ...state,
        busy: true,
        errorCode: null,
        sentPin: pinned ? (event.pin ?? null) : null,
      };
      const rideId = state.ride.id;
      return {
        state: busy,
        effects: [
          step === 'complete'
            ? { type: 'post_complete', rideId }
            : pinned
              ? { type: 'post_step', step, rideId, pin: event.pin }
              : { type: 'post_step', step, rideId },
        ],
      };
    }

    case 'step_done': {
      // REST is authoritative for the step just taken; `ride:status` will
      // say the same thing a moment later and be a no-op.
      const to = DRIVER_STEPS[event.step].to;
      const ride = state.ride ? { ...state.ride, status: to } : null;
      const key = TITLE_KEY[to];
      return {
        state: { ...state, busy: false, ride },
        effects: key ? [{ type: 'announce', key }] : [],
      };
    }

    case 'step_failed': {
      const failed = {
        ...state,
        busy: false,
        errorCode: event.code,
        rejectedPin:
          event.code === 'pickup_pin_incorrect'
            ? state.sentPin
            : state.rejectedPin,
        pinLocked: state.pinLocked || event.code === 'pickup_pin_locked',
      };
      if (event.code === 'ride_not_yours' || event.code === 'ride_not_found') {
        return released(failed);
      }
      // A 409 means the server's status is not the one on screen — or, after
      // a socket `completed`, that the complete landed and only the answer
      // was lost (Q5). Either way the truth is one read away.
      const reconcile =
        state.awaitingReceipt ||
        event.code === 'ride_transition_conflict' ||
        event.code.startsWith('ride_not_');
      return {
        state: failed,
        effects:
          reconcile && state.rideId
            ? [{ type: 'fetch_ride', rideId: state.rideId }]
            : [],
      };
    }

    case 'completed':
      if (event.ride.id !== state.rideId) return noop(state);
      return {
        state: {
          ...state,
          busy: false,
          loading: false,
          errorCode: null,
          awaitingReceipt: false,
          ride: event.ride,
          ended: { kind: 'completed', ride: event.ride },
        },
        effects: [{ type: 'announce', key: 'driver.ride.completed_title' }],
      };

    case 'status': {
      const e = event.event;
      if (e.rideId !== state.rideId || !state.ride) return noop(state);
      if (state.ended) return noop(state); // over is over; a late event changes nothing
      const s = e.status;
      const moved = { ...state, ride: { ...state.ride, status: s } };
      // Never ratcheted: `previousStatus` may be "higher" than `status`.
      if (isActive(s)) return noop(moved);
      if (isPooled(s)) return released(moved, e.reason);
      if (isCancelled(s)) return cancelled(state, s, e.reason);
      if (s === 'completed' || s === 'settled') {
        // The receipt comes from the REST answer to `complete`, or — if that
        // answer was lost — from a re-read whose `split` is set at completion.
        return {
          state: { ...moved, awaitingReceipt: true },
          effects: state.busy
            ? [] // the in-flight complete will answer
            : [{ type: 'fetch_ride', rideId: e.rideId }],
        };
      }
      return noop(state); // `scheduled` cannot follow an active status
    }

    case 'assigned': {
      const e = event.event;
      if (e.driverId !== event.myDriverId) return noop(state);
      if (e.rideId === state.rideId && !state.ended) return noop(state);
      // Dina's force-assign arrives with no offer at all: open the ride.
      return {
        state: opened(state, e.rideId, null),
        effects: [
          { type: 'fetch_ride', rideId: e.rideId },
          { type: 'route_ride' },
        ],
      };
    }

    case 'socket_connected':
    case 'foreground':
      // Re-join the ride room (server-side, via the read) and reconcile what
      // was missed while disconnected or backgrounded.
      if (!state.rideId || state.ended) return noop(state);
      return {
        state,
        effects: [{ type: 'fetch_ride', rideId: state.rideId }],
      };

    case 'reload_pressed':
      if (!state.rideId) return noop(state);
      return {
        state: { ...state, loading: state.ride === null, errorCode: null },
        effects: [{ type: 'fetch_ride', rideId: state.rideId }],
      };

    case 'notice_dismissed':
      return noop({ ...state, notice: null });

    case 'announce_requested':
      return announceNotice(state, event.rideId, event.at) ?? noop(state);

    case 'reachability':
      return noop({ ...state, unreachable: event.unreachable });

    case 'cancel_pressed':
    case 'cancel_closed':
    case 'cancel_confirmed':
    case 'cancel_done':
    case 'cancel_failed':
      return decideCancel(state, event);

    case 'dismissed':
      return { state: reset(state), effects: [{ type: 'route_home' }] };
  }
}
