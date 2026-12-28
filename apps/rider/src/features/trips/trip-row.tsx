import {
  colors,
  fontSize,
  formatEur,
  radius,
  RIDER_TRIP_STATUS_LABEL_KEYS,
  spacing,
  type RiderTrip,
} from '@taxi/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useT } from '@/features/i18n';

/** One past ride, read as one sentence. Not a button: it opens nothing. */
export function TripRow({ trip }: { trip: RiderTrip }) {
  const t = useT();
  // `2026-12-23` → `23.12.2026`. The api has already done the timezone.
  const when = `${trip.day.split('-').reverse().join('.')} ${trip.time}`;
  const lines = [
    t('rider.trips.from', { address: trip.pickup }),
    t('rider.trips.to', { address: trip.destination }),
    t(RIDER_TRIP_STATUS_LABEL_KEYS[trip.status]),
  ];
  if (trip.fareCents !== null) {
    lines.push(t('rider.trips.fare', { amount: formatEur(trip.fareCents) }));
  }
  return (
    <View
      testID={`trip-${trip.id}`}
      accessible
      accessibilityLabel={[when, ...lines].join('. ')}
      style={styles.row}
    >
      <Text style={styles.when}>{when}</Text>
      {lines.map((line) => (
        <Text key={line} style={styles.line}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgSurface,
  },
  when: { fontSize: fontSize.sm, color: colors.fgMuted },
  line: { fontSize: fontSize.md, color: colors.fg },
});
