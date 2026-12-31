import {
  colors,
  fontSize,
  REASON_LABEL_KEYS,
  spaced,
  type CancelReasonCode,
  type MessageKey,
  type RideCancel,
  type RideStatus,
} from '@taxi/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Banner, Button, Screen, useScreenFocus } from '@/components';
import { ApiError, useSession } from '@/features/auth';
import { errorMessageKey, useLanguage, useT } from '@/features/i18n';
import { CancelSheet } from './cancel-sheet';
import { RulesSheet } from './rules-sheet';
import { TripCardView } from './trip-card';
import { useAnnounceRequest } from './use-announce-request';
import { useLiveTracking } from './use-live-tracking';
import { useRideStatus } from './use-ride-status';
import { useTripCard } from './use-trip-card';

/**
 * Status → catalog copy. `requested` is "finding a car"; `arriving` is "the
 * driver is on the way"; `arrived` is "the car is here"; `in_progress` is "the
 * ride has started"; any other status past requested that has no line of its own
 * is "a car has been found".
 *
 * `arrived` is called out on its own because #135 stopped sending the
 * `driver_arrived` SMS to app bookings — while this screen is in front this line
 * is the rider's only arrival signal, and `Banner` speaks it; everywhere else
 * they get #17's push.
 *
 * `arriving` says only what the driver's own tap made true (#17). The minutes
 * have their own line below (`useLiveTracking`), which is shown and never
 * spoken: an ETA that changes every few seconds would talk over this one.
 *
 * A cancel says why when the api sent a reason (#326): it sends one only when
 * the rider may read it, so this picks the wording and decides nothing.
 */
function statusKey(
  status: RideStatus | null,
  stillSearching: boolean,
  hasPin: boolean,
  cancelReasonCode: CancelReasonCode | null,
): MessageKey {
  if (status === null || status === 'requested' || status === 'scheduled') {
    return stillSearching
      ? 'rider.status.still_searching'
      : 'rider.status.searching';
  }
  if (status.startsWith('cancelled') && cancelReasonCode !== null) {
    return status === 'cancelled_by_driver'
      ? 'rider.status.cancelled_by_driver'
      : 'rider.status.cancelled_with_reason';
  }
  if (status.startsWith('cancelled')) return 'rider.status.cancelled';
  if (isOver(status)) return 'rider.status.completed';
  if (status === 'arrived') {
    return hasPin ? 'rider.status.arrived_pin' : 'rider.status.arrived';
  }
  if (status === 'arriving') return 'rider.status.arriving';
  if (status === 'in_progress') return 'rider.status.in_progress';
  return 'rider.status.matched';
}

/**
 * The ride is finished — nothing more will happen to it, so the only sensible
 * control is a way back to booking.
 *
 * `completed` and `settled` used to fall through to `rider.status.matched`,
 * which told a rider whose ride had ended «Auto ir atrasts».
 */
function isOver(status: RideStatus): boolean {
  return status === 'completed' || status === 'settled';
}

/**
 * The screen's header, in its own component so that focus returns to it when
 * the cancel or the rules sheet closes: `useScreenFocus` runs once per mount,
 * and a sheet's closing remounts this (#326).
 */
function StatusTitle() {
  const t = useT();
  const heading = useRef<Text>(null);
  useScreenFocus(heading);
  return (
    <Text ref={heading} style={styles.title} accessibilityRole="header">
      {t('rider.status.title')}
    </Text>
  );
}

/**
 * `/book/status` — what is happening, spoken.
 *
 * The status line is a `Banner`, which announces its text outright on both
 * platforms (#259 T0: an Android live region never reached TalkBack). A rider
 * whose phone is in their pocket is the whole point — nothing here requires
 * looking at the screen.
 *
 * ONE announcement per change, and `Banner` is it. A second effect here
 * announcing the same line under `rider.a11y.status_changed` made every iOS
 * transition speak twice: «Auto ir atrasts», then «Brauciena statuss: Auto ir
 * atrasts». Banner is kept over the effect because it renders the line too, so
 * the text seen and the text heard cannot drift apart.
 *
 * NOTHING IS SPOKEN BEFORE THERE IS SOMETHING TRUE TO SAY (PR #293 F1). The
 * first frame has no status and no link yet, and speaking it told a rider
 * standing at the kerb «Meklējam auto…», then «Atjaunojam savienojumu…», then
 * «Auto ir klāt» (T24, `observed` on Android). The status line speaks from the
 * first real status; the reconnecting line once the link has been tried.
 *
 * THE CANCEL AND RULES SHEETS OPEN INSIDE THIS SCREEN, below the two live
 * lines (#326). Those stay mounted while a sheet opens and closes, so `Banner`
 * speaks each change and repeats nothing. A second `return` for a sheet, or a
 * changing `key`, would remount them and speak the same line again.
 */
export function StatusScreen() {
  const t = useT();
  const lang = useLanguage();
  const router = useRouter();
  const { api } = useSession();
  const params = useLocalSearchParams<{ rideId?: string }>();
  const rideId = params.rideId ?? null;
  const {
    status,
    cancelReasonCode,
    stillSearching,
    connected,
    joined,
    linkAttempted,
    pickupPin,
    announceArrival,
    trackingToken,
    revision,
    unassignedAt,
    driverId,
    driverReadAt,
  } = useRideStatus(rideId);
  const { card, failed } = useTripCard(rideId, {
    revision,
    unassignedAt,
    driverId,
    driverReadAt,
  });
  const live = useLiveTracking(
    trackingToken,
    status,
    revision,
    card?.assigned?.plate ?? null,
  );
  const announce = useAnnounceRequest(rideId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  // [Cancel ride] opens the reason sheet; only its [Confirm] sends (#326).
  // [Rules and complaints] opens the texts.
  const [sheet, setSheet] = useState<'cancel' | 'rules' | null>(null);

  const key = statusKey(
    status,
    stillSearching,
    pickupPin !== null,
    cancelReasonCode,
  );
  // No elapsed-minutes placeholder: a counter rendered once at 60 s and never
  // updated would say "1 min" to a rider who has waited five, and keeping it
  // honest costs a ticking timer plus an announcement every minute. The message
  // only has to mean "we are still looking".
  // The PIN rides in the arrival line, so the one announcement speaks it (#258).
  const line = t(key, {
    pin: spaced(pickupPin ?? ''),
    reason: cancelReasonCode ? t(REASON_LABEL_KEYS[cancelReasonCode]) : '',
  });

  // A ride that has ended, one way or the other. The only control that makes
  // sense is a way back: `/book/status` is reached by `router.replace`, so there
  // is no back entry, and «Atcelt braucienu» on a cancelled or completed ride
  // is a button whose only possible outcome is a 409.
  const over =
    status !== null && (status.startsWith('cancelled') || isOver(status));
  // A ride that ends while the cancel sheet is open closes it: [Book again]
  // shows. The rules sheet stays: a rider may complain about an ended ride.
  const cancelOpen = sheet === 'cancel' && !over;
  const sheetOpen = cancelOpen || sheet === 'rules';
  // Shown from booking until the driver starts the ride — the one moment it is
  // for. No announcement of its own: the arrival line above already speaks it.
  const pinText =
    pickupPin !== null && status !== null && !over && status !== 'in_progress'
      ? t('rider.status.pin', { pin: spaced(pickupPin) })
      : null;
  // Two plain lines, read when the rider moves to them and never announced.
  // Same locale map as the tracking page.
  const liveEta =
    live === null
      ? null
      : t(
          live.leg === 'destination'
            ? 'rider.status.eta_destination'
            : 'rider.status.eta_pickup',
          { eta: String(live.etaMinutes) },
        );
  const livePositionAt =
    live === null
      ? null
      : t('rider.status.position_at', {
          time: new Date(live.positionAt).toLocaleTimeString(
            lang === 'lv' ? 'lv-LV' : lang === 'ru' ? 'ru-RU' : 'en-GB',
            { hour: '2-digit', minute: '2-digit' },
          ),
        });

  // The request's result belongs to the status it was sent at: once the ride
  // leaves `arrived`, it is gone — derived here, never reset by an effect.
  const announceShown =
    announce.result !== null && announce.result.forStatus === status
      ? announce.result.value
      : null;

  async function cancel(reason: RideCancel) {
    if (rideId === null) return;
    setBusy(true);
    setError(null);
    try {
      // The body carries only the reason; the ACTOR comes from the JWT role.
      await api.request('POST', `/rides/${rideId}/cancel`, { body: reason });
      router.replace('/book');
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      setError(errorMessageKey(err?.code ?? 'generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {sheetOpen ? null : <StatusTitle />}
      {/* Silent on the first frame: `status` is null until the first read,
          and the line would say «Meklējam auto…» whatever the ride is doing.
          The text and `announce` change together, so the first real status
          speaks once — `requested` included, whose text is the same. */}
      <Banner
        tone="info"
        text={line}
        announce={status !== null}
        testID="status-line"
      />
      {pinText !== null && !sheetOpen ? (
        <Text
          style={styles.pin}
          testID="pickup-pin"
          accessibilityLabel={pinText}
        >
          {pinText}
        </Text>
      ) : null}
      {liveEta !== null && livePositionAt !== null && !sheetOpen ? (
        <>
          <Text style={styles.live} testID="live-eta">
            {liveEta}
          </Text>
          <Text style={styles.live} testID="live-position">
            {livePositionAt}
          </Text>
        </>
      ) : null}
      {/* `!joined` as well as `!connected`: the socket and the ride-room join
          are two different requests (`useRideStatus`), and a connected socket
          whose join read failed hears nothing. Showing the live state on the
          transport alone is what let the screen reassure a rider it was live
          while no event could reach it. Same copy — to the rider both mean "the
          live link is not up yet", and the retry behind it is the same wait.
          Shown from the first frame, SPOKEN only once the link has been tried
          (`linkAttempted`): before that there is no link to have lost. */}
      {!connected || !joined ? (
        <Banner
          tone="warning"
          text={t('rider.status.reconnecting')}
          announce={linkAttempted}
        />
      ) : null}
      {cancelOpen ? (
        <CancelSheet
          busy={busy}
          errorKey={error}
          onSubmit={(reason) => void cancel(reason)}
          onClose={() => {
            setSheet(null);
            setError(null);
          }}
        />
      ) : sheet === 'rules' ? (
        <RulesSheet
          email={card?.complaintsEmail ?? null}
          onClose={() => setSheet(null)}
        />
      ) : (
        <>
          {/* The request (#259) answers the rider's own tap, so its Banner is not
              a second status announcement. Only a flagged ride at the kerb has
              the button; the status line above stays the one arrival signal. */}
          {announceShown === 'sent' ? (
            <Banner
              tone="info"
              text={t('rider.status.announce_sent')}
              testID="announce-sent"
            />
          ) : announceShown !== null ? (
            <Banner
              tone="danger"
              text={t(announceShown)}
              testID="announce-error"
            />
          ) : null}
          {announceArrival && status === 'arrived' ? (
            <Button
              label={t('rider.status.request_announce')}
              accessibilityHint={t('rider.status.request_announce_hint')}
              onPress={() => void announce.send(status)}
              loading={announce.busy}
              testID="request-announce"
            />
          ) : null}
          {/* A cancelled ride is nobody's trip any more. A completed one keeps
              its card, and the rules stay reachable after both. */}
          {status?.startsWith('cancelled') ? null : (
            <TripCardView card={card} failed={failed} />
          )}
          <Button
            label={t('rider.rules.title')}
            onPress={() => setSheet('rules')}
            variant="secondary"
            testID="open-rules"
          />
          {over ? (
            <Button
              label={t('rider.status.book_again')}
              onPress={() => router.replace('/book')}
            />
          ) : (
            <Button
              label={t('rider.status.cancel')}
              onPress={() => setSheet('cancel')}
              variant="danger"
              disabled={rideId === null}
            />
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  pin: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  live: { fontSize: fontSize.md, color: colors.fg },
});
