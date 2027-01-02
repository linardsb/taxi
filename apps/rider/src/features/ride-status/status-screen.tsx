import {
  canTransition,
  colors,
  fontSize,
  orderProgressFor,
  spaced,
  type MessageKey,
  type RideCancel,
} from '@taxi/shared';
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Share, StyleSheet, Text } from 'react-native';
import { Banner, Button, Screen, useScreenFocus } from '@/components';
import { ApiError, useSession } from '@/features/auth';
import { errorMessageKey, useLanguage, useT } from '@/features/i18n';
import { CancelSheet } from './cancel-sheet';
import { OrderCars } from './order-cars';
import { RulesSheet } from './rules-sheet';
import { isOver, statusText } from './status-copy';
import { TripCardView } from './trip-card';
import { useAnnounceRequest } from './use-announce-request';
import { useLiveTracking } from './use-live-tracking';
import { useOtherOrder } from './use-other-order';
import { useRideStatus } from './use-ride-status';
import { useTripCard } from './use-trip-card';

/**
 * The screen's header, in its own component so that focus returns to it when
 * the cancel or the rules sheet closes: closing one remounts this, and
 * `useScreenFocus` runs on mount (#326). It also returns when the rider comes
 * back from a screen opened over this one (#22).
 */
function StatusTitle({ text }: { text: string }) {
  const heading = useRef<Text>(null);
  useScreenFocus(heading, { onReturn: true });
  return (
    <Text ref={heading} style={styles.title} accessibilityRole="header">
      {text}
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
 *
 * SEVERAL CARS ARE ONE SCREEN (#22). The route's `rideId` says which car the
 * lines and controls below the list are about; a row, or a tapped push, changes
 * that param and nothing remounts. Each line about a car then names it («Auto
 * 2: …»). `orderProgressFor` is the only source of the order's status. A
 * one-car ride shows none of this.
 *
 * SILENT WHILE ANOTHER SCREEN IS IN FRONT: «Pasūtīt citu auto» opens `/book`
 * over this one, and the pushes speak for it there.
 *
 * ANOTHER ORDER IS ONE TAP AWAY (#22): «Rādīt citu pasūtījumu» replaces this
 * screen with the rider's next order that has a car still coming, so a car
 * booked separately keeps its PIN and cancel reachable. A fresh screen, not new
 * params: its title takes focus and its status is spoken even when both orders
 * read the same.
 */
export function StatusScreen() {
  const t = useT();
  const lang = useLanguage();
  const router = useRouter();
  const { api } = useSession();
  const focused = useIsFocused();
  const params = useLocalSearchParams<{ rideId?: string; orderId?: string }>();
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
    trackingUrl,
    revision,
    unassignedAt,
    driverId,
    driverReadAt,
    orderRead,
    legs,
  } = useRideStatus(rideId, params.orderId ?? null);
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
  const otherOrder = useOtherOrder(
    rideId,
    params.orderId ?? null,
    focused,
    connected,
  );
  const [busy, setBusy] = useState(false);
  // [Cancel ride] opens the reason sheet; only its [Confirm] sends (#326).
  // [Rules and complaints] opens the texts. Both belong to the car they were
  // opened for (#22): a push tap can show another car under an open sheet, and
  // its [Confirm] must never cancel that one.
  const [sheet, setSheet] = useState<{
    kind: 'cancel' | 'rules';
    rideId: string | null;
    error: MessageKey | null;
  } | null>(null);
  if (sheet !== null && sheet.rideId !== rideId) setSheet(null);

  // 1-based, as the rows are numbered; null for a one-car ride.
  const at = legs.findIndex((leg) => leg.rideId === rideId);
  const carNumber = at === -1 ? null : at + 1;
  const ofCar = (text: string) =>
    carNumber === null
      ? text
      : t('rider.order.car', { number: String(carNumber), status: text });
  const line = ofCar(
    statusText(t, { status, stillSearching, pickupPin, cancelReasonCode }),
  );

  // A ride that has ended, one way or the other.
  const over =
    status !== null && (status.startsWith('cancelled') || isOver(status));
  // The api's own rule. Once the ride has started, or ended, «Atcelt braucienu»
  // is a button whose only possible outcome is a 409.
  const canCancel =
    status === null || canTransition(status, 'cancelled_by_rider');
  const progress =
    status === null
      ? null
      : orderProgressFor(
          legs.length > 0 ? legs : [{ status, cancelReasonCode }],
        );
  // `/book/status` is reached by `router.replace`, so there is no back entry to
  // `/book`: an ended order needs a button for it. It waits for the ORDER to
  // end: with other cars still coming, it would take the rider away from them.
  const orderOver =
    progress?.status === 'completed' || progress?.status === 'cancelled';
  // A ride that starts or ends while the cancel sheet is open closes it. The
  // rules sheet stays: a rider may complain about an ended ride.
  const cancelOpen = sheet?.kind === 'cancel' && canCancel;
  const sheetOpen = cancelOpen || sheet?.kind === 'rules';
  // Shown from booking until the driver starts the ride — the one moment it is
  // for. No announcement of its own: the arrival line above already speaks it.
  const pinText =
    pickupPin !== null && status !== null && !over && status !== 'in_progress'
      ? ofCar(t('rider.status.pin', { pin: spaced(pickupPin) }))
      : null;
  // Two plain lines, read when the rider moves to them and never announced.
  // Same locale map as the tracking page.
  const etaKey =
    live?.leg === 'destination'
      ? 'rider.status.eta_destination'
      : 'rider.status.eta_pickup';
  const liveEta =
    live === null
      ? null
      : live.etaMinutes === 0
        ? t(`${etaKey}_under_minute`)
        : t(etaKey, { eta: String(live.etaMinutes) });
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
  // leaves `arrived`, or another car is shown, it is gone — derived here, never
  // reset by an effect.
  const announceShown =
    announce.result !== null &&
    announce.result.forRideId === rideId &&
    announce.result.forStatus === status
      ? announce.result.value
      : null;

  async function cancel(reason: RideCancel) {
    if (rideId === null) return;
    // The answer goes to the sheet that asked, if it is still open: the rider
    // may be looking at another car by then.
    const settle = (error: MessageKey | null) =>
      setSheet((s) =>
        s?.kind !== 'cancel' || s.rideId !== rideId
          ? s
          : error === null
            ? null
            : { ...s, error },
      );
    setBusy(true);
    setSheet((s) => (s === null ? s : { ...s, error: null }));
    try {
      // The body carries only the reason; the ACTOR comes from the JWT role.
      await api.request('POST', `/rides/${rideId}/cancel`, { body: reason });
      // One car of several (#22): the rider stays with the others. Before the
      // order is read there may be others, so the rider stays then too. So
      // does a rider with another order under way, or the switch to it is lost.
      if (orderRead && legs.length === 0 && otherOrder === null) {
        router.replace('/book');
      } else settle(null);
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      settle(errorMessageKey(err?.code ?? 'generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {sheetOpen ? null : (
        <StatusTitle
          text={t(
            carNumber === null ? 'rider.status.title' : 'rider.order.title',
          )}
        />
      )}
      {progress !== null && legs.length > 0 ? (
        <OrderCars
          legs={legs}
          progress={progress}
          shownRideId={rideId}
          sheetOpen={sheetOpen}
          announce={focused}
          onShow={(shown) => router.setParams({ rideId: shown })}
          onBookAnother={() => router.push('/book')}
        />
      ) : null}
      {/* Silent on the first frame: `status` is null until the first read,
          and the line would say «Meklējam auto…» whatever the ride is doing.
          The text and `announce` change together, so the first real status
          speaks once — `requested` included, whose text is the same. An event
          can come before that read: it waits for it, or the line would be
          spoken twice, the second time with the car's number (#22). */}
      <Banner
        tone="info"
        text={line}
        announce={focused && orderRead && status !== null}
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
          announce={focused && linkAttempted}
        />
      ) : null}
      {cancelOpen ? (
        <CancelSheet
          carNumber={carNumber}
          busy={busy}
          errorKey={sheet.error}
          onSubmit={(reason) => void cancel(reason)}
          onClose={() => setSheet(null)}
        />
      ) : sheet?.kind === 'rules' ? (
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
              announce={focused}
              testID="announce-sent"
            />
          ) : announceShown !== null ? (
            <Banner
              tone="danger"
              text={t(announceShown)}
              announce={focused}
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
          {/* The shown car's page (#17). A dismissed or failed share sheet
              leaves the screen as it was. */}
          {trackingUrl !== null && !over ? (
            <Button
              label={t('rider.status.share')}
              accessibilityHint={t('rider.status.share_hint')}
              onPress={() =>
                void Share.share({
                  message: t('rider.status.share_message', {
                    link: trackingUrl,
                  }),
                }).catch(() => undefined)
              }
              variant="secondary"
              testID="share-trip"
            />
          ) : null}
          {otherOrder === null ? null : (
            <Button
              label={t('rider.order.switch')}
              onPress={() =>
                router.replace({
                  pathname: '/book/status',
                  params: otherOrder,
                })
              }
              variant="secondary"
            />
          )}
          <Button
            label={t('rider.rules.title')}
            onPress={() => setSheet({ kind: 'rules', rideId, error: null })}
            variant="secondary"
            testID="open-rules"
          />
          {orderOver ? (
            <Button
              label={t('rider.status.book_again')}
              onPress={() => router.replace('/book')}
            />
          ) : canCancel ? (
            <Button
              label={
                carNumber === null
                  ? t('rider.status.cancel')
                  : t('rider.order.cancel_car', { number: String(carNumber) })
              }
              onPress={() => setSheet({ kind: 'cancel', rideId, error: null })}
              variant="danger"
              disabled={rideId === null}
            />
          ) : null}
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
