import {
  ACTIVE_DRIVER_RIDE_STATUSES,
  isInStatusSet,
  trackingViewSchema,
  type RideStatus,
  type TrackingView,
} from '@taxi/shared';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ApiError, useSession } from '@/features/auth';

/** How often the view is read while it is shown: the tracking page's rate. */
export const TRACKING_POLL_MS = 5_000;
/**
 * The api's tracking window (`TRACKING_VIEW_WINDOW_SECONDS`): the longest a
 * 429 can ask for, and the wait when it names none. Same rule as the tracking
 * page's `retryAfterSecondsFrom`.
 */
const THROTTLE_WINDOW_S = 60;
/** The view's states with a target to drive to: not `arrived`, not over. */
const DRIVING_STATES: readonly TrackingView['state'][] = [
  'assigned',
  'arriving',
  'in_progress',
];

function subscribeToAppState(onChange: () => void): () => void {
  const sub = AppState.addEventListener('change', onChange);
  return () => sub.remove();
}

export interface LiveTracking {
  etaMinutes: number;
  /** When the driver's position was recorded (ISO). */
  positionAt: string;
  /** What the ETA is to: the pickup, or the destination once the ride started. */
  leg: 'pickup' | 'destination';
}

/**
 * The driver's ETA and the age of their position (#17), read from the same
 * `GET /track/:token` the public tracking page reads (`TrackingService.view`):
 * the rider app has no position source of its own.
 *
 * Polled every 5 s at `accepted`, `arriving` and `in_progress`. Never at
 * `arrived`: the car is there, and a minute count beside «the car is here»
 * says the opposite. Never before a driver or after the ride.
 *
 * THE SERVER CAN BE AHEAD OF THIS SCREEN: with the socket down and REST up, no
 * event moves `status` or `revision` while the poll keeps answering. So a
 * view is also shown only while its own `state` still drives to a target, and
 * only for the car the trip card shows (`plate`, the one driver field both
 * reads carry): never the minutes at the kerb, nor a new driver's minutes
 * beside the old driver's card.
 *
 * A VIEW BELONGS TO THE REVISION IT WAS ASKED FOR AT. Every event and ride read
 * moves `revision`, so a swapped driver's position is dropped at once and the
 * view is read again. Between those, a failed read keeps the view held (the
 * phone is offline, or the api blinked); a 404 or 410 means the link is gone
 * for good, so this stops for that token and shows nothing; a 429 waits as
 * long as it asks, at most the 60 s window.
 *
 * NOT READ IN THE BACKGROUND, where nobody sees it. Coming back reads at once,
 * or on the first tick after a read still out or a 429's wait ends. The view
 * held before is dropped: its age has no limit, and a rider who returns offline
 * would keep old minutes on screen. Only `background` stops it: iOS says
 * `inactive` under a call banner, with the screen still in view.
 *
 * It never speaks: the status line does, and an ETA that changes every few
 * seconds would talk over it.
 */
export function useLiveTracking(
  token: string | null,
  status: RideStatus | null,
  revision: number,
  /** The plate on the trip card shown beside it; null shows nothing. */
  plate: string | null,
): LiveTracking | null {
  const { api } = useSession();
  const [held, setHeld] = useState<{
    token: string;
    /** The ride's revision when this view was ASKED for. */
    revision: number;
    view: TrackingView;
  } | null>(null);
  const [goneToken, setGoneToken] = useState<string | null>(null);
  // Refs, not effect locals: a revision change re-runs the effect, and neither
  // a read already in flight nor a 429's wait ends because of it.
  const inFlight = useRef(false);
  const notBefore = useRef(0);
  const foreground = useSyncExternalStore(
    subscribeToAppState,
    () => AppState.currentState !== 'background',
  );

  const polling =
    foreground &&
    token !== null &&
    token !== goneToken &&
    status !== null &&
    status !== 'arrived' &&
    isInStatusSet(ACTIVE_DRIVER_RIDE_STATUSES, status);

  useEffect(() => {
    if (!polling || token === null) return;
    let disposed = false;

    const read = () => {
      if (inFlight.current || Date.now() < notBefore.current) return;
      inFlight.current = true;
      void api
        .request('GET', `/track/${token}`, { schema: trackingViewSchema })
        .then((view) => {
          if (!disposed) setHeld({ token, revision, view });
        })
        // Not gated on `disposed`: a gone link and a 429's wait belong to the
        // token, not to the revision the read was sent at.
        .catch((e: unknown) => {
          if (!(e instanceof ApiError)) return;
          if (e.status === 404 || e.status === 410) setGoneToken(token);
          if (e.status === 429) {
            const s = e.retryAfterSeconds ?? 0;
            const waitS =
              s > 0 ? Math.min(s, THROTTLE_WINDOW_S) : THROTTLE_WINDOW_S;
            notBefore.current = Date.now() + waitS * 1_000;
          }
        })
        .finally(() => {
          inFlight.current = false;
        });
    };
    read();
    const timer = setInterval(read, TRACKING_POLL_MS);

    return () => {
      disposed = true;
      clearInterval(timer);
      setHeld(null);
    };
  }, [api, token, polling, revision]);

  if (
    !polling ||
    held === null ||
    held.token !== token ||
    held.revision !== revision
  ) {
    return null;
  }
  const { position, etaMinutes, state, card } = held.view;
  if (
    position === null ||
    etaMinutes === null ||
    !DRIVING_STATES.includes(state) ||
    plate === null ||
    card.assigned?.plate !== plate
  ) {
    return null;
  }
  return {
    etaMinutes,
    positionAt: position.at,
    leg: state === 'in_progress' ? 'destination' : 'pickup',
  };
}
