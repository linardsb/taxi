import { colors, fontSize, spacing } from '@taxi/shared';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { FlatList, StyleSheet, Text } from 'react-native';
import { Banner, Button, Screen, useScreenFocus } from '@/components';
import { useT } from '@/features/i18n';
import { TripRow } from './trip-row';
import { useTrips } from './use-trips';

/**
 * `/trips`: the rider's past rides that a driver took (#17), newest first.
 *
 * The list itself is silent, so the status `Banner` says what arrived. It
 * stays one mounted banner whose text changes, and is the only speaker here
 * beside the error's. The error leaves the screen when a retry starts, so the
 * same error is spoken again if the retry fails too.
 */
export function TripsScreen() {
  const t = useT();
  const router = useRouter();
  const heading = useRef<Text>(null);
  useScreenFocus(heading);
  const { trips, nextBefore, busy, error, load } = useTrips();

  const status =
    trips === null
      ? t('rider.loading')
      : trips.length === 0 && nextBefore === null
        ? t('rider.trips.empty')
        : t('rider.trips.count', { count: trips.length });

  return (
    <Screen scroll={false}>
      <Text ref={heading} style={styles.title} accessibilityRole="header">
        {t('rider.trips.title')}
      </Text>
      {trips === null && error !== null ? null : (
        <Banner tone="info" text={status} />
      )}
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={trips}
        keyExtractor={(trip) => trip.id}
        renderItem={({ item }) => <TripRow trip={item} />}
        ListFooterComponent={
          error !== null ? (
            <Banner
              tone="danger"
              text={t(error)}
              action={{ label: t('rider.book.retry'), onPress: load }}
            />
          ) : nextBefore !== null ? (
            <Button
              variant="secondary"
              label={t('rider.trips.more')}
              onPress={load}
              loading={busy}
            />
          ) : null
        }
      />
      {/* `dismissTo`, not `navigate`: `navigate` pushes a second `/book`. */}
      <Button
        variant="secondary"
        label={t('rider.status.book_again')}
        onPress={() => router.dismissTo('/book')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  list: { flex: 1 },
  // The padding is room for the footer button's focus ring, which the list
  // would clip: 2 px wide, 2 px outside the button.
  content: { gap: spacing.sm, padding: spacing.xs },
});
