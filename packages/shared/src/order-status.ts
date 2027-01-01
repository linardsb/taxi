import { z } from 'zod';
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
   * Legs that will not come and that the rider did not cancel: no driver was
   * found, or a driver or dispatcher cancelled (Q1, Q2). The rider may book
   * these cars again; nothing re-dispatches them.
   */
  missingCars: z.number().int().nonnegative(),
});
export type OrderProgress = z.infer<typeof orderProgressSchema>;

type LegPhase = 'waiting' | 'driving' | 'done' | 'withdrawn' | 'missing';

/** What each ride status means for its order. A new status is a compile error here. */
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
  cancelled_by_dispatcher: 'missing',
  cancelled_by_system: 'missing',
};

/** The order's status and missing-car count, from its legs' statuses. */
export function orderProgressFor(
  legStatuses: readonly RideStatus[],
): OrderProgress {
  const phases = legStatuses.map((s) => LEG_PHASE[s]);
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
