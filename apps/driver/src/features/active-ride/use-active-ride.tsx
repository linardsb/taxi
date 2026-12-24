import {
  driverRideSchema,
  RT,
  RT_EVENT_SCHEMAS,
  type DriverRide,
  type PaymentMethodType,
  type RideCancel,
} from '@taxi/shared';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { ApiError, useSession } from '@/features/auth';
import { useT } from '@/features/i18n';
import { getLocationRuntime, type DriverSocket } from '@/features/location';
import { runEffects } from '@/lib/run-effects';
import {
  decide,
  initialActiveRide,
  type ActiveRideEffect,
  type ActiveRideEvent,
  type ActiveRideState,
} from './active-ride-state';
import { paymentMethodLabel } from './receipt';

export interface ActiveRideContextValue {
  state: ActiveRideState;
  /** Start showing `rideId`; the offer card passes its payment-method snapshot. */
  open(rideId: string, expectedPaymentMethod?: PaymentMethodType): void;
  /**
   * The one primary button: whichever step `ride.status` allows. `pin` is the
   * rider's pickup PIN, sent only on a pinned ride's start (#258).
   */
  step(pin?: string): void;
  reload(): void;
  /** Open the reason sheet for the driver's own cancel (#322). Sends nothing. */
  openCancel(): void;
  /** Back to the ride without cancelling. */
  closeCancel(): void;
  confirmCancel(reason: RideCancel): void;
  dismissNotice(): void;
  /**
   * The rider asked the driver to call out (#259) — the push leg's way in.
   * Stable across renders: the push registrar's handler effect depends on it.
   */
  announceRequested(rideId: string, at: string): void;
  /** The done / back-to-home button on an ended ride. */
  dismiss(): void;
}

const ActiveRideContext = createContext<ActiveRideContextValue | null>(null);

/** `POST /rides/:id/complete` → `{ ride }`; the api-client keeps zod out, so a hand parser. */
const completeResponse = {
  parse: (input: unknown): { ride: DriverRide } => ({
    ride: driverRideSchema.parse((input as { ride?: unknown } | null)?.ride),
  }),
};

const codeOf = (error: unknown) =>
  error instanceof ApiError ? error.code : 'generic';

/**
 * Runs the reducer and executes its effects against the api, the router and
 * the socket the location runtime hands over. Every socket payload is parsed
 * through `RT_EVENT_SCHEMAS` before it reaches the reducer; a parse failure
 * is logged and dropped, never thrown into React.
 */
export function ActiveRideProvider({ children }: { children: ReactNode }) {
  const { state: session, api } = useSession();
  const router = useRouter();
  const t = useT();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const [state, setState] = useState<ActiveRideState>(initialActiveRide);
  const stateRef = useRef(state);
  const runRef = useRef<(effect: ActiveRideEffect) => Promise<void | 'stop'>>(
    () => Promise.resolve(),
  );
  /**
   * Monotonic read token. `loaded` guards ride IDENTITY but not RECENCY, and
   * `fetch_ride` is issued from three independent triggers (`open`, socket
   * `connect`, `foreground`) with no abort, so reads overlap — the ApiClient
   * timeout is 8 s, which is how stale an answer can be. Bumped when a read is
   * ISSUED so the newest read wins, and bumped again on `post_step` /
   * `post_complete` so a read issued before a step cannot revert it: without
   * that second bump the step's own answer is overtaken by the older read and
   * the driver's button reverts to a step the ride has already passed.
   * `post_cancel` bumps it too, so an older read cannot close the sheet with a
   * status from before it. A read issued DURING that POST can still answer
   * after it; the reducer drops that one, because the ride has ended.
   */
  const seqRef = useRef(0);
  const myDriverId = session.session?.user.id ?? null;
  const myDriverIdRef = useRef(myDriverId);
  useEffect(() => {
    myDriverIdRef.current = myDriverId;
  }, [myDriverId]);

  const dispatch = useCallback(function dispatch(event: ActiveRideEvent) {
    const { state: next, effects } = decide(stateRef.current, event);
    stateRef.current = next;
    setState(next);
    if (effects.length === 0) return;
    void runEffects(
      effects,
      (effect) => runRef.current(effect),
      (error) => dispatch({ type: 'step_failed', code: codeOf(error) }),
    );
  }, []);

  const run = async (effect: ActiveRideEffect): Promise<void | 'stop'> => {
    switch (effect.type) {
      case 'fetch_ride': {
        const seq = (seqRef.current += 1);
        try {
          const ride = await api.request('GET', `/rides/${effect.rideId}`, {
            schema: driverRideSchema,
          });
          // A newer read, or a step, has happened since this one was issued.
          if (seq !== seqRef.current) return;
          dispatch({ type: 'loaded', ride });
        } catch (error) {
          if (seq !== seqRef.current) return;
          dispatch({ type: 'load_failed', code: codeOf(error) });
        }
        return;
      }
      case 'post_step':
        seqRef.current += 1;
        try {
          // No body unless there is a PIN: the api-client sets no
          // content-type for an absent body, the bodiless start #258 keeps.
          await api.request(
            'POST',
            `/rides/${effect.rideId}/${effect.step}`,
            effect.pin === undefined
              ? undefined
              : { body: { pin: effect.pin } },
          );
          dispatch({ type: 'step_done', step: effect.step });
        } catch (error) {
          dispatch({ type: 'step_failed', code: codeOf(error) });
        }
        return;
      case 'post_complete':
        seqRef.current += 1;
        try {
          const { ride } = await api.request(
            'POST',
            `/rides/${effect.rideId}/complete`,
            { schema: completeResponse },
          );
          dispatch({ type: 'completed', ride });
        } catch (error) {
          dispatch({ type: 'step_failed', code: codeOf(error) });
        }
        return;
      case 'post_cancel':
        // Neither the body nor the error is logged: the text is personal data.
        seqRef.current += 1;
        try {
          await api.request('POST', `/rides/${effect.rideId}/cancel`, {
            body: effect.reason,
          });
          dispatch({ type: 'cancel_done', rideId: effect.rideId });
        } catch {
          dispatch({ type: 'cancel_failed', rideId: effect.rideId });
        }
        return;
      case 'route_ride':
        router.replace('/active-ride');
        return;
      case 'route_home':
        router.replace('/home');
        return;
      case 'haptic':
        // Best-effort, as the offer card's: a haptics failure never reaches React.
        void Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Warning,
        ).catch(() => undefined);
        return;
      case 'announce': {
        // The Banner's own expressions, so the one speaker says what it shows.
        const t = tRef.current;
        AccessibilityInfo.announceForAccessibility(
          effect.method
            ? t(effect.key, { method: paymentMethodLabel(t) })
            : effect.reason !== undefined
              ? t(effect.key, { reason: effect.reason ?? '' }).trim()
              : t(effect.key),
        );
        return;
      }
    }
  };
  useEffect(() => {
    runRef.current = run;
  });

  // The socket, whenever presence hands one over: `ride:status`,
  // `ride:assigned`, and every `connect` — which triggers the read that
  // re-joins the ride room server-side.
  useEffect(() => {
    let detach: (() => void) | null = null;
    const attach = (socket: DriverSocket | null) => {
      detach?.();
      detach = null;
      if (!socket) return;
      const onStatus = (payload: unknown) => {
        const parsed = RT_EVENT_SCHEMAS[RT.rideStatus].safeParse(payload);
        if (!parsed.success) {
          console.warn('ride:status dropped', parsed.error.issues[0]?.message);
          return;
        }
        dispatch({ type: 'status', event: parsed.data });
      };
      const onAssigned = (payload: unknown) => {
        const parsed = RT_EVENT_SCHEMAS[RT.rideAssigned].safeParse(payload);
        if (!parsed.success) {
          console.warn(
            'ride:assigned dropped',
            parsed.error.issues[0]?.message,
          );
          return;
        }
        const me = myDriverIdRef.current;
        if (me)
          dispatch({ type: 'assigned', event: parsed.data, myDriverId: me });
      };
      const onAnnounce = (payload: unknown) => {
        const parsed =
          RT_EVENT_SCHEMAS[RT.rideAnnounceRequested].safeParse(payload);
        if (!parsed.success) {
          console.warn(
            'ride:announce_requested dropped',
            parsed.error.issues[0]?.message,
          );
          return;
        }
        dispatch({ type: 'announce_requested', ...parsed.data });
      };
      const onConnect = () => dispatch({ type: 'socket_connected' });
      socket.on(RT.rideStatus, onStatus);
      socket.on(RT.rideAssigned, onAssigned);
      socket.on(RT.rideAnnounceRequested, onAnnounce);
      socket.on('connect', onConnect);
      detach = () => {
        socket.off(RT.rideStatus, onStatus);
        socket.off(RT.rideAssigned, onAssigned);
        socket.off(RT.rideAnnounceRequested, onAnnounce);
        socket.off('connect', onConnect);
      };
    };
    const unsubscribe = getLocationRuntime().subscribe({
      onSocket: attach,
      onUnreachable: (unreachable) =>
        dispatch({ type: 'reachability', unreachable }),
    });
    return () => {
      unsubscribe();
      detach?.();
    };
  }, [dispatch]);

  // Foreground = the return path from Google Maps / Waze: reconcile.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') dispatch({ type: 'foreground' });
    });
    return () => sub.remove();
  }, [dispatch]);

  const open = useCallback(
    (rideId: string, expectedPaymentMethod?: PaymentMethodType) =>
      dispatch(
        expectedPaymentMethod
          ? { type: 'open', rideId, expectedPaymentMethod }
          : { type: 'open', rideId },
      ),
    [dispatch],
  );
  const step = useCallback(
    (pin?: string) => dispatch({ type: 'step_pressed', pin }),
    [dispatch],
  );
  const reload = useCallback(
    () => dispatch({ type: 'reload_pressed' }),
    [dispatch],
  );
  const openCancel = useCallback(
    () => dispatch({ type: 'cancel_pressed' }),
    [dispatch],
  );
  const closeCancel = useCallback(
    () => dispatch({ type: 'cancel_closed' }),
    [dispatch],
  );
  const confirmCancel = useCallback(
    (reason: RideCancel) => dispatch({ type: 'cancel_confirmed', reason }),
    [dispatch],
  );
  const dismissNotice = useCallback(
    () => dispatch({ type: 'notice_dismissed' }),
    [dispatch],
  );
  const dismiss = useCallback(
    () => dispatch({ type: 'dismissed' }),
    [dispatch],
  );
  const announceRequested = useCallback(
    (rideId: string, at: string) =>
      dispatch({ type: 'announce_requested', rideId, at }),
    [dispatch],
  );

  const value = useMemo<ActiveRideContextValue>(
    () => ({
      state,
      open,
      step,
      reload,
      openCancel,
      closeCancel,
      confirmCancel,
      dismissNotice,
      announceRequested,
      dismiss,
    }),
    [
      state,
      open,
      step,
      reload,
      openCancel,
      closeCancel,
      confirmCancel,
      dismissNotice,
      announceRequested,
      dismiss,
    ],
  );
  return (
    <ActiveRideContext.Provider value={value}>
      {children}
    </ActiveRideContext.Provider>
  );
}

export function useActiveRide(): ActiveRideContextValue {
  const value = useContext(ActiveRideContext);
  if (value === null) {
    throw new Error('useActiveRide must be used inside <ActiveRideProvider>');
  }
  return value;
}
