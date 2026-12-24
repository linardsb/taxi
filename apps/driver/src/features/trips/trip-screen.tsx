import { colors, fontSize, radius, spacing } from '@taxi/shared';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Screen } from '@/components';
import { Receipt } from '@/features/active-ride';
import { useSession } from '@/features/auth';
import { errorMessageKey, useT } from '@/features/i18n';
import { tripLines } from './trip-row';
import { useTrip } from './use-trips';

/**
 * One trip's record (#322). A provided trip shows the receipt, any other the
 * quoted fare. Offline it is the saved list row, so no addresses and no
 * receipt.
 */
export function TripScreen() {
  const { state } = useSession();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  if (state.status !== 'signedIn') return <Redirect href="/" />;
  const driverId = state.session.user.id;
  return <TripRecord key={driverId} driverId={driverId} tripId={tripId} />;
}

function TripRecord({
  driverId,
  tripId,
}: {
  driverId: string;
  tripId: string;
}) {
  const t = useT();
  const router = useRouter();
  const { view, busy, retry } = useTrip(driverId, tripId);
  const ready = view.kind === 'ready' ? view : null;
  const detail = ready?.data.detail;
  const lines = ready ? tripLines(ready.data.trip, t) : null;
  const retryAction = {
    label: t('driver.action.retry'),
    onPress: retry,
    loading: busy,
  };

  return (
    <Screen>
      <Text style={styles.title} accessibilityRole="header">
        {t('driver.trips.detail_title')}
      </Text>
      {view.kind === 'loading' ? (
        <ActivityIndicator
          color={colors.accent}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('driver.trips.loading')}
          testID="trip-loading"
        />
      ) : null}
      {view.kind === 'error' ? (
        <Banner
          tone="danger"
          text={t(errorMessageKey(view.code))}
          // Asking again cannot find a trip the api says is not there.
          action={view.code === 'trip_not_found' ? undefined : retryAction}
          testID="trip-error"
        />
      ) : null}
      {ready?.offline ? (
        <Banner
          tone="warning"
          text={t('driver.trips.offline')}
          action={retryAction}
          testID="trip-offline"
        />
      ) : null}
      {lines ? (
        <View style={styles.card} testID="trip-record">
          <Text style={styles.line}>{lines.when}</Text>
          <Text style={styles.line}>{lines.area}</Text>
          <Text style={styles.status}>{lines.status}</Text>
          {lines.reason ? (
            <Text style={styles.line}>{lines.reason}</Text>
          ) : null}
          {detail ? (
            <>
              <Text style={styles.line}>
                {t('driver.offer.pickup', { address: detail.pickup })}
              </Text>
              <Text style={styles.line}>
                {t('driver.offer.destination', { address: detail.destination })}
              </Text>
            </>
          ) : null}
          {detail?.split ? null : (
            <Text style={styles.line} testID="trip-amount">
              {lines.amount}
            </Text>
          )}
        </View>
      ) : null}
      {detail?.split ? <Receipt split={detail.split} /> : null}
      <View style={styles.footer}>
        <Button
          variant="secondary"
          label={t('driver.action.done')}
          onPress={() => router.back()}
          testID="trip-back"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  card: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgSurface,
  },
  line: { fontSize: fontSize.md, color: colors.fg },
  status: { fontSize: fontSize.lg, fontWeight: '600', color: colors.fg },
  footer: { marginTop: 'auto' },
});
