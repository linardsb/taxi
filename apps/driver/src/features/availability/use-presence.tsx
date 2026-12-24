import { driverProfileSchema } from '@taxi/shared';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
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
import {
  batteryPromptDue,
  createDriverSocket,
  ensureLocationPermissions,
  getLocationRuntime,
  isStreaming,
  MAX_REPLAY_AGE_MS,
  markBatteryPromptShown,
  openBatteryOptimisationSettings,
  startStreaming,
  stopStreaming,
  type DriverSocket,
} from '@/features/location';
import { useMe } from '@/features/onboarding';
import {
  readIntent,
  readMarkedOfflineAt,
  writeIntent,
  writeMarkedOfflineAt,
} from './intent-store';
import {
  decide,
  initialPresence,
  serverStatusEvent,
  type Effect,
  type PresenceEvent,
  type PresenceState,
} from './presence-state';
import { runEffects } from './run-effects';

const KEEP_AWAKE_TAG = 'sakta-driver-online';
/** The go-offline grace: how long the drain may take before the server is told. */
const DRAIN_GRACE_MS = 5_000;

export interface PresenceContextValue {
  state: PresenceState;
  /** A 1 s clock while online, for the pill and «pirms N s». */
  nowMs: number;
  toggle(): void;
  dismissBanner(): void;
  /** The battery explainer's two answers. */
  batteryPrompt(open: boolean): void;
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

/**
 * Runs the reducer and executes its effects against the real world: the
 * location runtime, the socket, the api, keep-awake. Effects run in order,
 * one at a time — `put_status` before `start_stream`, drain before the
 * offline put — and every answer comes back in as an event.
 */
export function PresenceProvider({ children }: { children: ReactNode }) {
  const { state: session, api, signOut, onBeforeSignOut } = useSession();
  const { me, refetch } = useMe();
  const t = useT();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const [state, setState] = useState<PresenceState>(initialPresence);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const stateRef = useRef(state);
  const socketRef = useRef<DriverSocket | null>(null);
  const runtime = getLocationRuntime();
  const runRef = useRef<(effect: Effect) => Promise<void | 'stop'>>(() =>
    Promise.resolve(),
  );

  // A named function expression so the throw handler can re-enter it
  // without a self-reference the hooks rule would want in the deps.
  const dispatch = useCallback(function dispatch(event: PresenceEvent) {
    const { state: next, effects } = decide(stateRef.current, event);
    stateRef.current = next;
    setState(next);
    if (effects.length === 0) return;
    void runEffects(
      effects,
      (effect) => runRef.current(effect),
      () => dispatch({ type: 'error', code: 'effect_failed' }),
    );
  }, []);

  const teardownSocket = useCallback(() => {
    socketRef.current?.removeAllListeners();
    socketRef.current?.disconnect();
    socketRef.current = null;
    runtime.setSocket(null);
  }, [runtime]);

  // Only ever invoked from `dispatch`, never in render; re-bound below,
  // after every render, so it sees the current session, api and callbacks.
  const run = async (effect: Effect): Promise<void | 'stop'> => {
    switch (effect.type) {
      case 'persist_intent':
        await writeIntent(effect.intent);
        return;
      case 'persist_marked_offline':
        await writeMarkedOfflineAt(effect.at);
        return;
      case 'request_permissions':
        dispatch({
          type: 'permission',
          result: await ensureLocationPermissions(),
        });
        return;
      case 'put_status':
        try {
          const profile = await api.request('PUT', '/drivers/me/status', {
            body: { status: effect.status },
            schema: driverProfileSchema,
          });
          dispatch(serverStatusEvent(profile.status, new Date().toISOString()));
          // An admin decided since `me` was read: without this, a driver just
          // let online would still read that they await approval (#322).
          if (me && me.profile.approvalStatus !== profile.approvalStatus)
            void refetch();
        } catch (e) {
          const code = e instanceof ApiError ? e.code : 'generic';
          dispatch({ type: 'error', code, status: effect.status });
          // The refusal is about the approval status, so the decision notice
          // beside it (#322) must show the one the server holds now.
          if (code === 'driver_not_approved') void refetch();
        }
        // The answer left intent disagreeing with what we asked for, so the
        // rest of this chain is about a world that no longer exists: a
        // refused ONLINE put whose `flipOffline` already tore down, whose
        // `start_stream`/`connect_socket` would rebuild it in a race the
        // last native call wins (review F32) — or a refused OFFLINE put the
        // server held us through, where carrying on would stop the uploader
        // and tear down the very stream the refusal exists to protect
        // (#141/F38). One rule, stated once.
        return stateRef.current.intent !== effect.status ? 'stop' : undefined;
      case 'start_stream':
        // No catch, deliberately: a rejection must reach `runEffects`, which
        // both folds (`effect_failed`) and ends the chain. Catching it here
        // left `intent: 'online'` with no location task while
        // `connect_socket` and `keep_awake` ran on — the ghost toggle F31 was
        // opened to kill (review F36).
        await startStreaming(tRef.current);
        return;
      case 'stop_stream':
        await stopStreaming().catch(() => undefined);
        return;
      case 'connect_socket': {
        const token = session.session?.accessToken;
        if (!token) return;
        if (socketRef.current) {
          if (!socketRef.current.connected) socketRef.current.connect();
          return;
        }
        const socket = createDriverSocket(token, {
          onUnauthorized: () => void signOut(),
        });
        socket.on('connect', () => dispatch({ type: 'socket_connect' }));
        socket.on('disconnect', () => dispatch({ type: 'socket_disconnect' }));
        socketRef.current = socket;
        runtime.setSocket(socket);
        socket.connect();
        return;
      }
      case 'disconnect_socket':
        // Best effort, like `stop_stream`. Both are teardown, and the
        // `effect_failed` fold now ends with `persist_intent offline` — a
        // throw here would skip it and leave the store saying «online», which
        // a later cold launch reads as a false «marked offline» (review
        // F37/F44).
        try {
          teardownSocket();
        } catch {
          /* nothing downstream depends on a clean socket teardown */
        }
        return;
      case 'keep_awake':
        if (effect.on) {
          await activateKeepAwakeAsync(KEEP_AWAKE_TAG);
          return;
        }
        try {
          // Android throws when the Activity that took the lock is gone.
          await deactivateKeepAwake(KEEP_AWAKE_TAG);
        } catch {
          /* the lock dies with the Activity anyway */
        }
        return;
      case 'kick_uploader':
        runtime.uploader.kick();
        return;
      case 'stop_uploader':
        runtime.uploader.stop();
        return;
      case 'purge_stale_fixes':
        // Best effort: a queue that cannot be purged is not a reason to
        // refuse going online — the ceiling still bounds it.
        await runtime.queue
          .dropOlderThan(new Date(Date.now() - MAX_REPLAY_AGE_MS).toISOString())
          .catch(() => undefined);
        dispatch({
          type: 'queued',
          count: await runtime.queue.count().catch(() => 0),
        });
        return;
      case 'show_battery_prompt':
        if (await batteryPromptDue()) dispatch({ type: 'battery_prompt_due' });
        return;
      case 'drain_then_clear':
        // The stop is NOT here: it is a `stop_uploader` effect behind the
        // offline put, so a refusal that holds us online never reaches it.
        // Stopping here and kicking back would hit `kick()`'s early return
        // on `running` BEFORE it clears `stopped` (`uploader.ts:49-50`) and
        // the drain would exit for good (#141).
        runtime.uploader.kick();
        await runtime.uploader.whenIdle(DRAIN_GRACE_MS);
        dispatch({ type: 'drained' });
        return;
      case 'announce':
        AccessibilityInfo.announceForAccessibility(
          tRef.current(
            effect.status === 'online'
              ? 'driver.home.status_online'
              : 'driver.home.status_offline',
          ),
        );
        return;
    }
  };

  useEffect(() => {
    runRef.current = run;
  });

  // The runtime's events: fixes, acks, the server's `not_online`.
  useEffect(
    () =>
      runtime.subscribe({
        onFix: (at) => dispatch({ type: 'fix', at }),
        onProgress: (stats) =>
          dispatch({ type: 'ack', at: stats.lastAckAt, queued: stats.queued }),
        onServerOffline: () =>
          dispatch({ type: 'ack_not_online', at: new Date().toISOString() }),
      }),
    [runtime, dispatch],
  );

  // Cold launch (D14), once per sign-in.
  useEffect(() => {
    if (session.status !== 'signedIn') return;
    let cancelled = false;
    void Promise.all([
      readIntent(),
      isStreaming().catch(() => false),
      readMarkedOfflineAt(),
      runtime.queue.count().catch(() => 0),
    ]).then(([intent, streaming, markedOfflineAt, queued]) => {
      if (cancelled) return;
      dispatch({
        type: 'cold_launch',
        intent,
        streaming,
        markedOfflineAt,
        queued,
        now: new Date().toISOString(),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session.status, runtime, dispatch]);

  // Foreground: the server's fact wins a disagreement (through the reducer).
  // Not while a transition is in flight: the permission dialog itself
  // backgrounds the app, and a refetch then re-asserted `online` for a
  // driver about to deny — server online, no stream, and the one re-assert
  // spent. While offline it is a read only, so a driver suspended meanwhile
  // is told (#322) and nothing about presence moves.
  const signedIn = session.status === 'signedIn';
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void runtime.queue
        .count()
        .then((count) => dispatch({ type: 'queued', count }))
        .catch(() => undefined);
      if (!signedIn || stateRef.current.busy) return;
      const wasOnline = stateRef.current.intent === 'online';
      void refetch().then((me) => {
        if (!me || !wasOnline) return;
        dispatch(
          serverStatusEvent(me.profile.status, new Date().toISOString()),
        );
      });
    });
    return () => sub.remove();
  }, [signedIn, runtime, refetch, dispatch]);

  // Sign-out: go quiet while the token is still valid, then forget everything
  // — the queue included, unconditionally: it carries no owner, and the next
  // driver on this phone must not replay this one's track under their token.
  useEffect(
    () =>
      onBeforeSignOut(async () => {
        const wasOnline = stateRef.current.intent === 'online';
        await stopStreaming().catch(() => undefined);
        teardownSocket();
        runtime.uploader.stop();
        await runtime.queue.clear().catch(() => undefined);
        // Guarded for the same reason as the `keep_awake` effect above:
        // Android throws when the Activity that took the lock is gone. Here the
        // throw would skip everything below it — the intent write, the offline
        // PUT and the state reset — leaving `drivers.status` online in Postgres
        // and the persisted intent online, which the next cold launch re-asserts.
        await deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
        await writeIntent('offline');
        if (wasOnline) {
          await api
            .request('PUT', '/drivers/me/status', {
              body: { status: 'offline' },
            })
            .catch(() => undefined);
        }
        stateRef.current = initialPresence;
        setState(initialPresence);
      }),
    [onBeforeSignOut, api, teardownSocket, runtime],
  );

  // The 1 s clock the pill reads, while online only.
  useEffect(() => {
    if (state.intent !== 'online') return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.intent]);

  const toggle = useCallback(
    () => dispatch({ type: 'toggle_pressed' }),
    [dispatch],
  );
  const dismissBanner = useCallback(
    () => dispatch({ type: 'banner_dismissed' }),
    [dispatch],
  );
  const batteryPrompt = useCallback(
    (open: boolean) => {
      void markBatteryPromptShown();
      if (open) void openBatteryOptimisationSettings();
      dispatch({ type: 'banner_dismissed' });
    },
    [dispatch],
  );

  const value = useMemo<PresenceContextValue>(
    () => ({ state, nowMs, toggle, dismissBanner, batteryPrompt }),
    [state, nowMs, toggle, dismissBanner, batteryPrompt],
  );
  return (
    <PresenceContext.Provider value={value}>
      {children}
    </PresenceContext.Provider>
  );
}

export function usePresence(): PresenceContextValue {
  const value = useContext(PresenceContext);
  if (value === null) {
    throw new Error('usePresence must be used inside <PresenceProvider>');
  }
  return value;
}
