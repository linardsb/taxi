import { z } from 'zod';
import type { RideReasonCode } from './reasons';
import type { RideStatus } from './ride-state-machine';

/**
 * Where a multi-car order stands (#22). An order is N rides ("legs") sharing an
 * `orderId`; its status is NEVER stored (Linards, Q3). `orderProgressFor` is the
 * only place it is decided, so the api's booking response, the rider app and the
 * dispatch board cannot disagree about it.
 */
export const ORDER_STATUSES = [
  /** Every unfinished leg is still waiting for a driver. */
  'pending',
  /** Some leg is unfinished and some leg has a driver or is done. */
  'active',
  /** Every leg is finished and at least one was carried. */
  'completed',
  /** Every leg was cancelled. */
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** The most cars one order can have (#22): the api refuses more, the picker offers no more. */
export const MAX_ORDER_CARS = 5;

export const orderProgressSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  /**
   * Legs the rider still wanted and will not get (`isMissingLeg`): no driver
   * was found, or a driver cancelled (Q1, Q2). The rider may book these cars
   * again; nothing re-dispatches them.
   */
  missingCars: z.number().int().nonnegative(),
});
export type OrderProgress = z.infer<typeof orderProgressSchema>;

type LegPhase = 'waiting' | 'driving' | 'done' | 'withdrawn' | 'missing';

/**
 * One car of an order: its status and, once cancelled, why. Null while it is
 * not, and where the reader may not see the reason (`reasonShownToRider`).
 */
export interface OrderLegState {
  status: RideStatus;
  cancelReasonCode: RideReasonCode | null;
}

/**
 * What each ride status means for its order. A new status is a compile error
 * here. A dispatcher's cancel is the one that depends on its reason: `phaseOf`.
 */
const LEG_PHASE: Record<RideStatus, LegPhase> = {
  scheduled: 'waiting',
  requested: 'waiting',
  offered: 'waiting',
  queued: 'waiting',
  accepted: 'driving',
  arriving: 'driving',
  arrived: 'driving',
  in_progress: 'driving',
  completed: 'done',
  settled: 'done',
  cancelled_by_rider: 'withdrawn',
  cancelled_by_driver: 'missing',
  cancelled_by_dispatcher: 'withdrawn',
  cancelled_by_system: 'missing',
};

/**
 * A dispatcher's cancel is a missing car only for «No driver available». With
 * the others the car was not wanted (the rider's request, a duplicate), or it
 * came (no-show), or nothing says no driver was found («Other»), so it is
 * withdrawn, as a rider's own cancel is. «No driver available» is also the one
 * dispatcher reason the rider app is sent, and it gets null for the rest, so
 * the app counts what the board and the texts count.
 */
function phaseOf({ status, cancelReasonCode }: OrderLegState): LegPhase {
  return status === 'cancelled_by_dispatcher' &&
    cancelReasonCode === 'dispatcher_no_driver_available'
    ? 'missing'
    : LEG_PHASE[status];
}

/** Whether `orderProgressFor` counts this car as missing. */
export function isMissingLeg(leg: OrderLegState): boolean {
  return phaseOf(leg) === 'missing';
}

/**
 * Whether no driver has accepted the ride yet, an offer on a driver's screen
 * included. The rider app's status words and its search minute read this.
 */
export function isWaitingForDriver(status: RideStatus): boolean {
  return LEG_PHASE[status] === 'waiting';
}

/** The order's status and missing-car count, from its legs. */
export function orderProgressFor(
  legs: readonly OrderLegState[],
): OrderProgress {
  const phases = legs.map(phaseOf);
  const count = (p: LegPhase): number => phases.filter((x) => x === p).length;
  const missingCars = count('missing');
  const waiting = count('waiting');

  let status: OrderStatus;
  if (waiting + count('driving') === 0) {
    status = count('done') > 0 ? 'completed' : 'cancelled';
  } else {
    status = count('driving') + count('done') > 0 ? 'active' : 'pending';
  }
  return { status, missingCars };
}
