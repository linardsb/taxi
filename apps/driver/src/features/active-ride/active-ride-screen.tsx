import {
  colors,
  DISPATCHER_NOTE_VISIBLE_STATUSES,
  fontSize,
  formatEur,
  isInStatusSet,
  radius,
  RIDER_NAME_VISIBLE_STATUSES,
  RIDER_PHONE_VISIBLE_STATUSES,
  spacing,
  type DriverRide,
  type MessageKey,
  type Ride,
} from '@taxi/shared';
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen, TextField } from '@/components';
import { errorMessageKey, useT } from '@/features/i18n';
import { needsPin, pinSendable, stepFor, TITLE_KEY } from './active-ride-state';
import { announcePrompt } from './arrival-announce';
import { CancelSheet } from './cancel-sheet';
import {
  callRider,
  canOpenWaze,
  googleMapsLink,
  openNavigation,
  wazeLink,
} from './nav-links';
import { paymentMethodLabel, Receipt } from './receipt';
import { canDriverCancel, cancelledNotice } from './ride-cancel';
import { useActiveRide } from './use-active-ride';

const STEP_KEY = {
  arriving: 'driver.ride.step_arriving',
  arrived: 'driver.ride.step_arrived',
  start: 'driver.ride.step_start',
  complete: 'driver.ride.step_complete',
} as const satisfies Record<
  NonNullable<ReturnType<typeof stepFor>>,
  MessageKey
>;

/** Pickup until the driver has arrived; the destination from `arrived` on. */
function navTarget(ride: Pick<Ride, 'status' | 'request'>) {
  return ride.status === 'accepted' || ride.status === 'arriving'
    ? ride.request.pickup.location
    : ride.request.destination.location;
}

/**
 * The ride from acceptance to the receipt (#15): loading, the ride itself
 * (`RideView`), the driver's cancel sheet in its place (#322), and the ended
 * views: released / cancelled → banner + home; completed → the receipt + done.
 */
export function ActiveRideScreen() {
  const t = useT();
  const { state, reload, closeCancel, confirmCancel, dismiss } =
    useActiveRide();
  const ride = state.ride;

  if (!state.rideId) return <Redirect href="/home" />;

  if (state.ended) {
    const ended = state.ended;
    return (
      <Screen>
        {ended.kind === 'completed' ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {t('driver.ride.completed_title')}
            </Text>
            {ended.ride.split ? (
              <Receipt split={ended.ride.split} />
            ) : (
              // Completed but the split has not been read yet (Q5): offer the re-read.
              // Silent: the reducer's `completed_title` effect speaks it,
              // on the Receipt path too (#259 T0 P4).
              <Banner
                announce={false}
                tone="info"
                text={t('driver.ride.completed_title')}
                action={{ label: t('driver.ride.reload'), onPress: reload }}
              />
            )}
          </>
        ) : (
          // Silent: the reducer's `released`/`cancelled` effect is the one
          // speaker — it runs app-wide, so it is also heard after hardware
          // back has unmounted this screen (#259 T0 P2/P3).
          <Banner
            announce={false}
            tone={ended.kind === 'released' ? 'info' : 'warning'}
            text={
              ended.kind === 'cancelled' && ride
                ? t(cancelledNotice(ride.status, ended.reason).key, {
                    reason: ended.reason ?? '',
                  }).trim()
                : t('driver.ride.released')
            }
            testID="ended-banner"
          />
        )}
        <Button
          size="lg"
          label={t('driver.action.done')}
          onPress={dismiss}
          testID="ride-done"
        />
      </Screen>
    );
  }

  if (!ride) {
    return (
      <Screen>
        {state.errorCode ? (
          <Banner
            tone="danger"
            text={t(errorMessageKey(state.errorCode))}
            action={{ label: t('driver.ride.reload'), onPress: reload }}
            testID="ride-error"
          />
        ) : (
          <View style={styles.centre}>
            <ActivityIndicator color={colors.accent} testID="ride-loading" />
          </View>
        )}
      </Screen>
    );
  }

  if (state.cancel) {
    return (
      <CancelSheet
        busy={state.cancel === 'sending' || state.cancel === 'checking'}
        unreachable={state.unreachable}
        failed={state.cancel === 'failed'}
        onSubmit={confirmCancel}
        onClose={closeCancel}
      />
    );
  }

  return <RideView key={ride.id} ride={ride} />;
}

/**
 * The ride under way. One primary 56 px button — whichever step `ride.status`
 * allows — the payment method as a pill (a constant card label from
 * `paymentMethodLabel`, card being the only method since #317), a one-time
 * warning when it changed between the card and acceptance, nav hand-off to
 * Google Maps / Waze, and last, away from the step, the driver's own cancel
 * (#322).
 */
function RideView({ ride }: { ride: DriverRide }) {
  const t = useT();
  const { state, step, reload, openCancel, dismissNotice } = useActiveRide();
  const target = navTarget(ride);
  const targetKey = `${target.lat},${target.lng}`;
  const [wazeAvailable, setWazeAvailable] = useState(false);
  // The rider's pickup PIN as typed (#258). Kept after a 422 so the driver
  // corrects rather than retypes (Start stays off until it differs). The field
  // is uncontrolled: a changing `value` makes RN re-set the native text on
  // every keystroke, which TalkBack speaks as "replaced" (#280). Non-digits
  // stay visible and `pinSendable` refuses them. A remounted uncontrolled field
  // comes back empty, so the text lives here, in the component that unmounts
  // with it: the cancel sheet takes this view's place, and the `key` starts a
  // new one when a force-assign swaps the ride under a mounted screen.
  const [typedPin, setTypedPin] = useState('');
  useEffect(() => {
    let live = true;
    void canOpenWaze(target).then((ok) => {
      if (live) setWazeAvailable(ok);
    });
    return () => {
      live = false;
    };
    // `targetKey` is the coordinates; `target` is a fresh object per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  const currentStep = stepFor(ride.status);
  const title = TITLE_KEY[ride.status] ?? 'driver.ride.title_accepted';
  const method = paymentMethodLabel(t);
  // The client half of #261's windows: `step_done` moves `ride.status` without
  // a re-read, so the phone read at `arrived` is still in memory after
  // «Sākt braucienu». This gate on the SAME shared sets is what hides it.
  const riderName = isInStatusSet(RIDER_NAME_VISIBLE_STATUSES, ride.status)
    ? ride.rider.displayName
    : null;
  const riderPhone = isInStatusSet(RIDER_PHONE_VISIBLE_STATUSES, ride.status)
    ? ride.rider.phone
    : null;
  const note = isInStatusSet(DISPATCHER_NOTE_VISIBLE_STATUSES, ride.status)
    ? ride.dispatcherNote
    : null;
  const prompt = announcePrompt(ride);
  return (
    <Screen>
      <Text style={styles.title} accessibilityRole="header">
        {t(title)}
      </Text>
      <View style={styles.pill} testID="ride-payment">
        <Text style={styles.pillText}>
          {t('driver.ride.payment', { method })}
        </Text>
      </View>
      {state.notice === 'payment_changed' ? (
        // Silent: the reducer's effect speaks this text (#259 T0 P1).
        <Banner
          announce={false}
          tone="warning"
          text={t('driver.ride.payment_changed', { method })}
          secondary={{ label: t('driver.action.done'), onPress: dismissNotice }}
          testID="payment-changed"
        />
      ) : null}
      {state.notice === 'announce_requested' ? (
        // Silent: the reducer's effect is the one speaker, heard on whichever
        // screen is up (#259 T0's rule).
        <Banner
          announce={false}
          tone="warning"
          text={t('driver.ride.announce_requested')}
          secondary={{ label: t('driver.action.done'), onPress: dismissNotice }}
          testID="announce-requested"
        />
      ) : null}
      {state.errorCode ? (
        <Banner
          tone="danger"
          text={t(errorMessageKey(state.errorCode))}
          // No Retry on a PIN verdict: resending the refused digits would
          // spend another of the ride's 5 attempts (PR #277 M1). Nor after a
          // refused cancel: Retry posts the step, not the cancel.
          action={
            state.errorCode.startsWith('pickup_pin_') ||
            state.errorCode === 'ride_not_cancellable'
              ? undefined
              : {
                  label: t('driver.action.retry'),
                  onPress: () => step(typedPin),
                }
          }
          secondary={{ label: t('driver.ride.reload'), onPress: reload }}
          testID="ride-error"
        />
      ) : null}
      <View style={styles.details}>
        {riderName ? (
          <Text style={styles.detail} testID="rider-name">
            {t('driver.ride.rider_name', { name: riderName })}
          </Text>
        ) : null}
        {/* The arrival-announce protocol (#259). Plain text, not a Banner:
            a Banner speaks at mount and would talk over «Esat klāt». */}
        {prompt ? (
          <View style={styles.prompt} testID="announce-prompt">
            <Text style={styles.promptText}>
              {t(prompt.key, prompt.params)}
            </Text>
          </View>
        ) : null}
        {note ? (
          // One screen-reader stop. The label is composed: an explicit label
          // REPLACES child text, so a static one would drop the note from the
          // audio channel (the bug `home-screen.tsx` records as F4).
          <View
            style={styles.note}
            accessible
            accessibilityLabel={[t('driver.ride.dispatcher_note'), note].join(
              '. ',
            )}
            testID="dispatcher-note"
          >
            <Text style={styles.noteLabel}>
              {t('driver.ride.dispatcher_note')}
            </Text>
            <Text style={styles.detail}>{note}</Text>
          </View>
        ) : null}
        <Text style={styles.detail}>
          {t('driver.offer.pickup', { address: ride.request.pickup.address })}
        </Text>
        <Text style={styles.detail}>
          {t('driver.offer.destination', {
            address: ride.request.destination.address,
          })}
        </Text>
        {ride.quote ? (
          <Text style={styles.fare} testID="ride-fare">
            {t('driver.offer.fare', {
              amount: formatEur(ride.quote.totalCents),
            })}
          </Text>
        ) : null}
      </View>
      {/* No autoFocus: a field grabbing focus the moment the status flips
          would cut TalkBack off mid-announcement. */}
      {needsPin(ride) ? (
        <TextField
          label={t('driver.ride.pin_label')}
          onChangeText={setTypedPin}
          keyboardType="number-pad"
          maxLength={4}
          testID="pickup-pin-input"
        />
      ) : null}
      {currentStep ? (
        <Button
          size="lg"
          label={t(STEP_KEY[currentStep])}
          onPress={() => step(typedPin)}
          disabled={needsPin(ride) && !pinSendable(state, typedPin)}
          loading={state.busy}
          testID="ride-step"
        />
      ) : null}
      {riderPhone ? (
        <Button
          variant="secondary"
          label={t('driver.ride.call_rider')}
          accessibilityHint={
            riderName
              ? t('driver.ride.call_rider_hint', { name: riderName })
              : undefined
          }
          onPress={() => void callRider(riderPhone)}
          testID="call-rider"
        />
      ) : null}
      <View style={styles.nav}>
        <Button
          variant="secondary"
          label={t('driver.ride.navigate_maps')}
          onPress={() => void openNavigation(googleMapsLink(target))}
          testID="nav-maps"
        />
        {wazeAvailable ? (
          <Button
            variant="secondary"
            label={t('driver.ride.navigate_waze')}
            onPress={() => void openNavigation(wazeLink(target))}
            testID="nav-waze"
          />
        ) : null}
      </View>
      {canDriverCancel(ride.status) ? (
        <Button
          variant="secondary"
          label={t('driver.cancel.open')}
          onPress={openCancel}
          disabled={state.busy || state.unreachable}
          accessibilityHint={
            state.unreachable ? t('driver.cancel.offline') : undefined
          }
          testID="ride-cancel"
        />
      ) : null}
      {canDriverCancel(ride.status) && state.unreachable ? (
        <Text style={styles.offline} testID="ride-cancel-offline">
          {t('driver.cancel.offline')}
        </Text>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.fg,
  },
  pillText: { color: colors.bg, fontSize: fontSize.lg, fontWeight: '700' },
  details: { gap: spacing.xs },
  detail: { fontSize: fontSize.md, color: colors.fg },
  fare: { fontSize: fontSize.lg, fontWeight: '600', color: colors.fg },
  prompt: {
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.md,
  },
  promptText: { fontSize: fontSize.lg, fontWeight: '600', color: colors.fg },
  note: {
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    gap: spacing.xs,
  },
  noteLabel: { fontSize: fontSize.sm, color: colors.fgMuted },
  nav: { gap: spacing.sm, marginTop: 'auto' },
  offline: { fontSize: fontSize.sm, color: colors.fgMuted },
});
