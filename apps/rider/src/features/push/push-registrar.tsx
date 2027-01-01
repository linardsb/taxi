import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useSession } from '@/features/auth';
import { useT } from '@/features/i18n';
import {
  installNotificationHandling,
  registerPushToken,
} from './register-push-token';

/**
 * Renders nothing. Registers the token once per sign-in, forgets it
 * server-side before sign-out, and routes a tapped ride push (the arrival, or
 * a cancel with its reason) to that ride's status screen (#17, #326). It also knows
 * which screen is in front, so a push is hidden only where it repeats that
 * screen.
 *
 * **Clearing on sign-out is not housekeeping.** A phone handed on, or a rider
 * signing out of a shared device, would otherwise keep receiving a stranger's
 * ride pushes — with their plate in the body.
 *
 * `navigate`, not `push`: the rider is usually already on `/book/status` for
 * this order when the push arrives, and `push` would stack a second copy of
 * the same screen behind the first. A push about another car of it changes the
 * car shown in place (#22). With ANOTHER order in front it is `push`: in place
 * would take that order's PIN and cancel away, and "back" is the only way to
 * them.
 */
export function PushRegistrar() {
  const { state, api, onBeforeSignOut } = useSession();
  const router = useRouter();
  const t = useT();
  // The channel name is read once, inside an async call that outlives the
  // render that started it — a ref keeps it current without re-running
  // registration every time the language changes.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const pathname = usePathname();
  const { orderId } = useGlobalSearchParams<{ orderId?: string }>();
  const orderOnScreen = pathname === '/book/status' ? (orderId ?? null) : null;
  // A ref for the same reason: the handler outlives every navigation.
  const orderOnScreenRef = useRef(orderOnScreen);
  useEffect(() => {
    orderOnScreenRef.current = orderOnScreen;
  }, [orderOnScreen]);

  useEffect(
    () =>
      installNotificationHandling(
        ({ rideId, orderId }) => {
          const status = {
            pathname: '/book/status',
            params: { rideId, orderId },
          } as const;
          const inFront = orderOnScreenRef.current;
          if (inFront === null || inFront === orderId) router.navigate(status);
          else router.push(status);
        },
        () => orderOnScreenRef.current,
      ),
    [router],
  );

  useEffect(() => {
    if (state.status !== 'signedIn') return;
    void registerPushToken(api, tRef.current);
  }, [state.status, api]);

  useEffect(
    () =>
      onBeforeSignOut(async () => {
        // Best-effort: a failed clear must never block a sign-out, and the
        // api NULLs a dead token on its own when Expo reports one.
        await api
          .request('DELETE', '/riders/me/push-token')
          .catch(() => undefined);
      }),
    [api, onBeforeSignOut],
  );

  return null;
}
