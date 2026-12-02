import { colors, fontSize, spacing } from '@taxi/shared';
import { StyleSheet, Text, View } from 'react-native';
import { useT } from '@/features/i18n';

/** How the rider pays, shown before the request (MK 541 p. 7.2). Card is the
 *  only method since #317, so this is a statement, not a control: one
 *  accessible node, nothing to tap, no 44 px target or focus state to give. */
export function PaymentLine() {
  const t = useT();
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={t('rider.book.payment_a11y')}
      style={styles.row}
    >
      <Text style={styles.title}>{t('rider.book.payment_label')}</Text>
      <Text style={styles.value}>{t('rider.book.payment_card')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  title: { fontSize: fontSize.sm, color: colors.fgMuted },
  value: { fontSize: fontSize.md, color: colors.fg },
});
