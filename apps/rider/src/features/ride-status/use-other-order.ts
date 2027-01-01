import { riderLiveRidesSchema, type RiderLiveRides } from '@taxi/shared';
import { useEffect, useState } from 'react';
import { useSession } from '@/features/auth';

type LiveRide = RiderLiveRides['rides'][number];

/**
 * The next of the rider's other orders with a car still coming, for the status
 * screen's switch (#22): a car booked separately, with its PIN and cancel,
 * stays one tap away. Null when there is none.
 *
 * `GET /rides` is read on mount, whenever the screen comes back into focus, and
 * when the socket connects again: the order booked from «Pasūtīt citu auto» is
 * made on `/book`, after this screen mounted, and a read that failed on a weak
 * signal is tried again once the link is back. A failed read keeps the last
 * answer; the order on screen does not depend on it.
 */
export function useOtherOrder(
  rideId: string | null,
  orderId: string | null,
  focused: boolean,
  connected: boolean,
): LiveRide | null {
  const { api } = useSession();
  const [rides, setRides] = useState<LiveRide[]>([]);

  useEffect(() => {
    if (!focused) return;
    let cancelled = false;
    void api
      .request('GET', '/rides', { schema: riderLiveRidesSchema })
      .then((answer) => {
        if (!cancelled) setRides(answer.rides);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, connected, focused, orderId, rideId]);

  // The route may carry no order id (a push without one): find it by the ride.
  const shown = orderId ?? rides.find((r) => r.rideId === rideId)?.orderId;
  // One ride per order, oldest order first, then the one after the shown
  // order, round to the first. The shown order may have ended and be absent.
  const orders = rides.filter(
    (r, i) => rides.findIndex((o) => o.orderId === r.orderId) === i,
  );
  const at = orders.findIndex((r) => r.orderId === shown);
  const next = orders[(at + 1) % Math.max(orders.length, 1)];
  return next === undefined || next.orderId === shown ? null : next;
}
