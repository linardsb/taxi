import { colors, fontSize } from '@taxi/shared';
import { useEffect, useRef } from 'react';
import { BackHandler, StyleSheet, Text } from 'react-native';
import { Button, useScreenFocus } from '@/components';
import { useT } from '@/features/i18n';

/**
 * The passenger and luggage rules, where to complain, and how a dispute is
 * settled out of court (#326). Like `CancelSheet` it takes the place of the
 * status screen's header and controls while it is open. It has nothing to
 * send, so it can always be closed and it stays open when the ride ends.
 */
export function RulesSheet({
  email,
  onClose,
}: {
  /** The complaints address, or null while the trip card has not loaded. */
  email: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const heading = useRef<Text>(null);
  useScreenFocus(heading);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onClose]);

  return (
    <>
      <Text ref={heading} style={styles.title} accessibilityRole="header">
        {t('rider.rules.title')}
      </Text>
      <Text style={styles.section} accessibilityRole="header">
        {t('rider.rules.passengers_title')}
      </Text>
      <Text style={styles.text}>{t('rider.rules.luggage')}</Text>
      <Text style={styles.text}>{t('rider.rules.refusal')}</Text>
      <Text style={styles.text}>{t('rider.rules.liability')}</Text>
      <Text style={styles.section} accessibilityRole="header">
        {t('rider.rules.complaints_title')}
      </Text>
      <Text style={styles.text}>
        {email === null
          ? t('rider.rules.complaints_unavailable')
          : t('rider.rules.complaints', { email })}
      </Text>
      <Text style={styles.section} accessibilityRole="header">
        {t('rider.rules.disputes_title')}
      </Text>
      <Text style={styles.text}>{t('rider.rules.disputes_ptac')}</Text>
      <Text style={styles.text}>{t('rider.rules.disputes_commission')}</Text>
      <Button
        variant="secondary"
        label={t('rider.cancel.back')}
        onPress={onClose}
        testID="rules-back"
      />
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  section: { fontSize: fontSize.lg, fontWeight: '700', color: colors.fg },
  text: { fontSize: fontSize.md, color: colors.fg },
});
