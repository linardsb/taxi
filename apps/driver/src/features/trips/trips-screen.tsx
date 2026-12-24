import { colors, fontSize, spacing } from '@taxi/shared';
import { Redirect, useRouter } from 'expo-router';
import { ActivityIndicator, FlatList, StyleSheet, Text } from 'react-native';
import { Banner, Button, Screen } from '@/components';
import { useSession } from '@/features/auth';
import { errorMessageKey, useT } from '@/features/i18n';
import { TripRow } from './trip-row';
import { useTrips } from './use-trips';

/**
 * The driver's last 3 months of trips (#322, MK 541 p. 7.4), newest first;
 * also what a driver shows an inspector. Keyed by driver, so a change of
 * driver remounts it and never shows the previous one's rows.
 */
export function TripsScreen() {
  const { state } = useSession();
  if (state.status !== 'signedIn') return <Redirect href="/" />;
  const driverId = state.session.user.id;
  return <Trips key={driverId} driverId={driverId} />;
}

function Trips({ driverId }: { driverId: string }) {
  const t = useT();
  const router = useRouter();
  const { view, busy, retry, more, loadMore } = useTrips(driverId);
  const ready = view.kind === 'ready' ? view : null;
  const nextBefore = ready && !ready.offline ? ready.data.nextBefore : null;
  const retryAction = {
    label: t('driver.action.retry'),
    onPress: retry,
    loading: busy,
  };

  return (
    <Screen scroll={false}>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={ready?.data.trips ?? []}
        keyExtractor={(trip) => trip.id}
        renderItem={({ item }) => (
          <TripRow
            trip={item}
            onPress={() => router.push(`/trips/${item.id}`)}
          />
        )}
        ListHeaderComponentStyle={styles.header}
        ListHeaderComponent={
          <>
            <Text style={styles.title} accessibilityRole="header">
              {t('driver.trips.title')}
            </Text>
            <Text style={styles.note}>{t('driver.trips.fare_note')}</Text>
            {ready?.offline ? (
              <Banner
                tone="warning"
                text={t('driver.trips.offline')}
                action={retryAction}
                testID="trips-offline"
              />
            ) : null}
            {view.kind === 'error' ? (
              <Banner
                tone="danger"
                text={t(errorMessageKey(view.code))}
                action={retryAction}
                testID="trips-error"
              />
            ) : null}
            {view.kind === 'loading' ? (
              <ActivityIndicator
                color={colors.accent}
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={t('driver.trips.loading')}
                testID="trips-loading"
              />
            ) : null}
            {ready && ready.data.trips.length === 0 && nextBefore === null ? (
              <Text style={styles.empty} testID="trips-empty">
                {t('driver.trips.empty')}
              </Text>
            ) : null}
          </>
        }
        ListFooterComponent={
          nextBefore === null ? null : more.error !== null ? (
            <Banner
              tone="danger"
              text={t(errorMessageKey(more.error))}
              action={{
                label: t('driver.action.retry'),
                onPress: () => loadMore(nextBefore),
              }}
              testID="trips-more-error"
            />
          ) : (
            <Button
              variant="secondary"
              label={t('driver.trips.more')}
              onPress={() => loadMore(nextBefore)}
              loading={more.busy}
              testID="trips-more"
            />
          )
        }
      />
      <Button
        variant="secondary"
        label={t('driver.action.done')}
        onPress={() => router.back()}
        testID="trips-back"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  // The padding is room for the footer button's focus ring, which the list
  // would clip: 2 px wide, 2 px outside the button.
  content: { gap: spacing.sm, padding: spacing.xs },
  header: { gap: spacing.md },
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  note: { fontSize: fontSize.sm, color: colors.fgMuted },
  empty: { fontSize: fontSize.md, color: colors.fgMuted },
});
