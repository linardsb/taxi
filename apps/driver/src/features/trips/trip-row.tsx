import {
  colors,
  fontSize,
  formatEur,
  radius,
  REASON_LABEL_KEYS,
  spacing,
  TRIP_STATUS_LABEL_KEYS,
  type Trip,
} from '@taxi/shared';
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useT, type T } from '@/features/i18n';

/**
 * What both screens say about a trip, in reading order. The amount is always
 * the full ride fare, and is called quoted unless the trip was provided.
 */
export function tripLines(trip: Trip, t: T) {
  const amount = formatEur(trip.fareCents);
  return {
    // `2026-12-23` → `23.12.2026`. The api has already done the timezone.
    when: `${trip.day.split('-').reverse().join('.')} ${trip.time}`,
    area: trip.pickupArea ?? t('driver.trips.area_unknown'),
    status: t(TRIP_STATUS_LABEL_KEYS[trip.status]),
    reason: trip.reasonCode
      ? t('driver.trips.reason', {
          reason: t(REASON_LABEL_KEYS[trip.reasonCode]),
        })
      : null,
    amount: t(
      trip.status === 'provided' ? 'driver.trips.fare' : 'driver.trips.quoted',
      { amount },
    ),
  };
}

/** One trip in the list: one button, read as one sentence. */
export function TripRow({
  trip,
  onPress,
}: {
  trip: Trip;
  onPress: () => void;
}) {
  const t = useT();
  const { when, area, status, reason, amount } = tripLines(trip, t);
  // Tracked by hand, as in `Button`.
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      testID={`trip-${trip.id}`}
      accessibilityRole="button"
      accessibilityLabel={[when, area, status, reason, amount]
        .filter((line) => line !== null)
        .join('. ')}
      onPress={onPress}
      focusable
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.pressed,
        focused && styles.focused,
      ]}
    >
      <Text style={styles.meta}>{when}</Text>
      <Text style={styles.area}>{area}</Text>
      <Text style={styles.line}>{status}</Text>
      {reason ? <Text style={styles.line}>{reason}</Text> : null}
      <Text style={styles.line}>{amount}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgSurface,
  },
  meta: { fontSize: fontSize.sm, color: colors.fgMuted },
  area: { fontSize: fontSize.md, fontWeight: '600', color: colors.fg },
  line: { fontSize: fontSize.md, color: colors.fg },
  pressed: { opacity: 0.85 },
  // Inset, not offset: the list clips what a full-width row draws outside.
  focused: { outlineWidth: 2, outlineColor: colors.fg, outlineOffset: -2 },
});
