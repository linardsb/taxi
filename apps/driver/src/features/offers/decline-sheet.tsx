import {
  colors,
  DECLINE_REASONS,
  fontSize,
  offerDeclineSchema,
  REASON_LABEL_KEYS,
  type OfferDecline,
} from '@taxi/shared';
import { StyleSheet, Text } from 'react-native';
import { ReasonSheet } from '@/components';
import { useT } from '@/features/i18n';

/**
 * Why the driver declines (#322, MK 541 p. 7.3). It replaces the card while
 * open, so the whole-card accept target is gone with it. A plain reason sends
 * on tap (`ReasonSheet` without a consequence), and `offerDeclineSchema` alone
 * decides what may be sent.
 *
 * The seconds stay out of the accessibility tree, as on the card (#279): time
 * left is announced once, when the offer arrives.
 */
export function DeclineSheet({
  countdown,
  busy,
  unreachable,
  failed,
  onSubmit,
  onClose,
}: {
  countdown: string;
  /** The decline is being sent. */
  busy: boolean;
  unreachable: boolean;
  /** The last attempt was refused or never answered. */
  failed: boolean;
  onSubmit: (reason: OfferDecline) => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <ReasonSheet
      title={t('driver.decline.title')}
      reasons={DECLINE_REASONS}
      reasonLabel={(code) => t(REASON_LABEL_KEYS[code])}
      busy={busy}
      unreachable={unreachable}
      failed={failed}
      offlineText={t('driver.decline.offline')}
      failedText={t('driver.decline.failed')}
      noteLabel={t('driver.decline.note_label')}
      noteRequired={t('driver.decline.note_required')}
      sendLabel={t('driver.decline.send')}
      backLabel={t('driver.decline.back')}
      testID="decline"
      onSubmit={(reasonCode, reasonText) => {
        const parsed = offerDeclineSchema.safeParse({ reasonCode, reasonText });
        if (parsed.success) onSubmit(parsed.data);
        return parsed.success;
      }}
      onClose={onClose}
    >
      <Text
        style={styles.countdown}
        testID="decline-countdown"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {countdown}
      </Text>
    </ReasonSheet>
  );
}

const styles = StyleSheet.create({
  countdown: { fontSize: fontSize.lg, fontWeight: '600', color: colors.fg },
});
