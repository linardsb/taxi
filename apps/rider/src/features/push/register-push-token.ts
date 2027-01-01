import {
  PUSH_CHANNEL_ID,
  riderPushDataSchema,
  type RiderPushData,
} from '@taxi/shared';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import type { ApiClient } from '@/features/auth';
import type { T } from '@/features/i18n';

export type PushRegistration = 'registered' | 'no_project' | 'unavailable';

/**
 * The Android channel every rider push lands on — `channelId` in the api's
 * Expo request (`expo-push.provider.ts`). The api sends one channel id for
 * every push it makes, so this name is a CONTRACT with it, not a local
 * choice: drift here and Android silently drops the notification into the
 * default channel with default importance. It therefore re-exports the seam's
 * `PUSH_CHANNEL_ID` rather than repeating the literal — which is what the api
 * and the driver app each used to do too.
 */
export const RIDE_CHANNEL = PUSH_CHANNEL_ID;

/**
 * Mints the phone's Expo push token and registers it (#17). Runs on every
 * signed-in app start, like the driver app's equivalent.
 *
 * This is the rider's ONLY signal when the app is backgrounded, for the
 * arrival and for a cancel with its reason (#326): #135 stopped their
 * `driver_arrived` SMS, and `/book/status` is a foreground screen. A rider who
 * declines the permission gets neither — an accepted cost, and the reason
 * `unavailable` is returned rather than thrown.
 *
 * Never throws. A rider who cannot receive push must still be able to book.
 */
export async function registerPushToken(
  api: ApiClient,
  t: T,
): Promise<PushRegistration> {
  const projectId = (
    Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined
  )?.eas?.projectId;
  // No logging on any branch: this app's eslint bans `console` (the driver
  // app's does not, which is why its twin logs). The return value IS the
  // diagnostic — `no_project` and `unavailable` are distinct precisely so a
  // caller can tell a build-config problem from a rider's own choice.
  if (!projectId) return 'no_project';
  try {
    if (Platform.OS === 'android') {
      // Before the token on Android 13+, or the permission prompt never shows.
      await Notifications.setNotificationChannelAsync(RIDE_CHANNEL, {
        name: t('rider.push.channel_name'),
        importance: Notifications.AndroidImportance.MAX,
      });
    }
    const permission = await Notifications.requestPermissionsAsync();
    if (permission.status !== 'granted') return 'unavailable';
    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId,
    });
    await api.request('PUT', '/riders/me/push-token', { body: { token } });
    return 'registered';
  } catch {
    return 'unavailable';
  }
}

/**
 * `getLastNotificationResponseAsync` answers with the SAME response on every
 * call after a cold-start tap; without this a re-mount of the registrar would
 * route that tap again, on top of wherever the rider navigated since. Keyed by
 * the notification id, so each tap routes exactly once per process. Same
 * mechanism as the driver app's (#14).
 */
const routedColdStartTaps = new Set<string>();

/**
 * Foreground presentation, taps, and the cold-start tap (#17).
 *
 * A push about a ride (`riderPushDataSchema`: the arrival, or the driver's
 * cancel) is suppressed only while the app is ACTIVE with that ride's ORDER on
 * `/book/status` in front: the screen shows every car of the order (#22) and
 * has spoken the change itself. Showing a banner on top of the screen that just
 * said the same thing is the double-announcement the status screen was
 * explicitly fixed to avoid. On any other screen the push is the
 * rider's only signal, so it shows (#326): a relaunched app opens on `/book`,
 * which says nothing about a ride under way.
 *
 * `onScreen` answers which status screen is in front, or null.
 */
export function installNotificationHandling(
  onTap: (push: RiderPushData) => void,
  onScreen: () => StatusOnScreen | null,
): () => void {
  Notifications.setNotificationHandler({
    handleNotification: (notification) => {
      // An unrecognised payload still shows: it has no order id, so no screen
      // can be saying the same thing.
      const push = riderPushOf(notification.request.content.data);
      const quiet =
        push !== null &&
        isAbout(push, onScreen()) &&
        AppState.currentState === 'active';
      return Promise.resolve({
        shouldShowBanner: !quiet,
        shouldShowList: !quiet,
        shouldPlaySound: !quiet,
        shouldSetBadge: false,
      });
    },
  });
  const tapped = Notifications.addNotificationResponseReceivedListener(
    (response) => {
      const push = riderPushOf(response.notification.request.content.data);
      if (push) onTap(push);
    },
  );
  // The tap that LAUNCHED the app does not reach the listener above — it is
  // waiting here instead, which is the only reason the driver app reads it
  // too. Backgrounded is the case #17 exists for, and a rider whose phone was
  // asleep in their pocket is on the killed-app side of that as often as not:
  // without this, tapping «Auto ir klāt» from a cold start opens the app on
  // `/book` and the rider has to find their own ride.
  //
  // This routes the response; it does not prove a device does. The whole path
  // is unverified on hardware — no Android phone (#4) — so the claim here is
  // "the response is read and handed to `onTap`", nothing further.
  void Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (!response) return;
      const push = riderPushOf(response.notification.request.content.data);
      if (!push) return;
      const id = response.notification.request.identifier;
      if (routedColdStartTaps.has(id)) return;
      routedColdStartTaps.add(id);
      onTap(push);
    })
    .catch(() => undefined);
  return () => tapped.remove();
}

/** The ride and order of the `/book/status` in front. */
export interface StatusOnScreen {
  rideId: string | undefined;
  orderId: string | undefined;
}

/**
 * Whether a push is about the status screen in front: its ride, or its order
 * (#22), which shows every car. Either id alone may be missing: a push without
 * an order id, or a screen opened from one.
 */
export function isAbout(
  push: RiderPushData,
  screen: StatusOnScreen | null,
): boolean {
  if (screen === null) return false;
  return (
    push.rideId === screen.rideId ||
    (push.orderId !== undefined && push.orderId === screen.orderId)
  );
}

/**
 * The api puts a `RiderPushData` in `data` and Expo forwards it verbatim — so
 * this is REMOTE input, parsed rather than cast. An unknown `kind` routes
 * nowhere instead of opening a wrong screen.
 */
export function riderPushOf(data: unknown): RiderPushData | null {
  const parsed = riderPushDataSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
