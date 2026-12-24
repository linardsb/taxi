import {
  canTransition,
  type MessageKey,
  type RideCancel,
  type RideStatus,
} from '@taxi/shared';
import type { ActiveRideDecision, ActiveRideState } from './active-ride-state';

/**
 * The driver's own cancel (#322, architecture K2), kept out of
 * `active-ride-state.ts` for its 500-line cap, and the one place that ends a
 * ride as cancelled, whoever cancelled it.
 */

/**
 * Where the driver's cancel stands; null = none.
 * - `choosing`: the reason sheet is open, nothing is sent.
 * - `sending`: the POST is in flight.
 * - `checking`: the POST failed or its answer was lost, and the ride is being
 *   re-read to find out which. Nothing is said yet.
 * - `failed`: the re-read did not show the ride cancelled, or got no answer.
 *   The sheet says so and the driver can try again.
 */
export type CancelPhase = 'choosing' | 'sending' | 'checking' | 'failed';

export type CancelEvent =
  | { type: 'cancel_pressed' }
  | { type: 'cancel_closed' }
  | { type: 'cancel_confirmed'; reason: RideCancel }
  /**
   * Both answers name their ride: the api frees the driver when it commits,
   * so the next ride can be assigned before this answer arrives.
   */
  | { type: 'cancel_done'; rideId: string }
  | { type: 'cancel_failed'; rideId: string };

/** `reason` holds the driver's free text: never log this effect. */
export type CancelEffect = {
  type: 'post_cancel';
  rideId: string;
  reason: RideCancel;
};

/** The api's own rule, by import: every status before the passenger is aboard. */
export function canDriverCancel(status: RideStatus): boolean {
  return canTransition(status, 'cancelled_by_driver');
}

/**
 * What a cancelled ride says, for the announcement and the banner alike. The
 * driver's own cancel says so and leaves the reason out: they just gave it.
 */
export function cancelledNotice(
  status: RideStatus,
  reason: string | null,
): { key: MessageKey; reason?: string | null } {
  return status === 'cancelled_by_driver'
    ? { key: 'driver.ride.cancelled_by_driver' }
    : { key: 'driver.ride.cancelled', reason };
}

/** The ride ends as cancelled: from the POST's answer, the socket or a read. */
export function cancelled(
  state: ActiveRideState,
  status: RideStatus,
  reason: string | null,
): ActiveRideDecision {
  const notice = cancelledNotice(status, reason);
  return {
    state: {
      ...state,
      ride: state.ride && { ...state.ride, status },
      ended: { kind: 'cancelled', reason: notice.reason ?? null },
    },
    effects: [{ type: 'announce', ...notice }],
  };
}

/** A read has answered, or failed: a cancel waiting on it did not go through. */
export function afterRead(phase: CancelPhase | null): CancelPhase | null {
  return phase === 'checking' ? 'failed' : phase;
}

/**
 * Closes the sheet when the ride has moved on under it: it ended, or reached a
 * status a driver cannot cancel. A cancel in flight waits for its own answer.
 * Same object back when nothing changes.
 */
export function closeStaleCancel(state: ActiveRideState): ActiveRideState {
  if (state.cancel === null) return state;
  if (state.ended) return { ...state, cancel: null };
  const waiting = state.cancel === 'sending' || state.cancel === 'checking';
  if (waiting || (state.ride && canDriverCancel(state.ride.status))) {
    return state;
  }
  return { ...state, cancel: null, errorCode: 'ride_not_cancellable' };
}

export function decideCancel(
  state: ActiveRideState,
  event: CancelEvent,
): ActiveRideDecision {
  const { ride, cancel } = state;
  const noop: ActiveRideDecision = { state, effects: [] };
  const open = cancel === 'choosing' || cancel === 'failed';
  switch (event.type) {
    case 'cancel_pressed':
      if (!ride || !canDriverCancel(ride.status) || state.ended) return noop;
      // Never beside a step in flight; `step_pressed` refuses the reverse.
      if (cancel || state.busy || state.unreachable) return noop;
      return { state: { ...state, cancel: 'choosing' }, effects: [] };

    case 'cancel_closed':
      return open ? { state: { ...state, cancel: null }, effects: [] } : noop;

    case 'cancel_confirmed':
      if (!open || !ride || state.unreachable) return noop;
      return {
        state: { ...state, cancel: 'sending' },
        effects: [
          { type: 'post_cancel', rideId: ride.id, reason: event.reason },
        ],
      };

    case 'cancel_done':
      if (event.rideId !== state.rideId || cancel !== 'sending') return noop;
      return cancelled(state, 'cancelled_by_driver', null);

    case 'cancel_failed':
      // Whatever the code: the cancel may be recorded and only its answer
      // lost, so the ride is read before anything is said.
      if (event.rideId !== state.rideId || cancel !== 'sending') return noop;
      return {
        state: { ...state, cancel: 'checking' },
        effects: [{ type: 'fetch_ride', rideId: event.rideId }],
      };
  }
}
