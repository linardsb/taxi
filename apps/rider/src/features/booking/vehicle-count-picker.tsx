import { colors, fontSize, MAX_ORDER_CARS, spacing } from '@taxi/shared';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components';
import { useT } from '@/features/i18n';

const COUNTS = Array.from({ length: MAX_ORDER_CARS }, (_, i) => i + 1);

/**
 * How many cars to order (#22). One radio button per count, not a stepper: any
 * count is one tap. Each button's spoken name repeats the group's label, so a
 * rider who lands on one hears what the number means. The group `View` is not
 * `accessible`: that would merge the buttons into one element.
 */
export function VehicleCountPicker({
  value,
  enabled,
  onChange,
}: {
  value: number;
  enabled: boolean;
  onChange: (count: number) => void;
}) {
  const t = useT();
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{t('rider.book.cars_label')}</Text>
      <View style={styles.row} accessibilityRole="radiogroup">
        {COUNTS.map((count) => (
          <View key={count} style={styles.option}>
            <Button
              label={String(count)}
              accessibilityLabel={t('rider.book.cars_option', {
                count: String(count),
              })}
              accessibilityRole="radio"
              accessibilityState={{ checked: count === value }}
              variant={count === value ? 'primary' : 'secondary'}
              disabled={!enabled}
              onPress={() => onChange(count)}
              testID={`cars-${count}`}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  label: { fontSize: fontSize.sm, color: colors.fgMuted },
  row: { flexDirection: 'row', gap: spacing.xs },
  option: { flex: 1 },
});
