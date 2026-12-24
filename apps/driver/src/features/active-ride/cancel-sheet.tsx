import {
  CANCEL_REASONS,
  REASON_LABEL_KEYS,
  rideCancelSchema,
  type RideCancel,
} from '@taxi/shared';
import { ReasonSheet } from '@/components';
import { useT } from '@/features/i18n';

/**
 * Why the driver cancels an accepted ride (#322, MK 541 p. 7.3, architecture
 * K2). `ReasonSheet` with a consequence: a reason only chooses, and the
 * confirm button is the one sender, because this ends another person's booking
 * and cannot be undone. `rideCancelSchema` decides what may be sent.
 */
export function CancelSheet({
  busy,
  unreachable,
  failed,
  onSubmit,
  onClose,
}: {
  /** The cancel is being sent, or its outcome is being read. */
  busy: boolean;
  unreachable: boolean;
  /** The last attempt could not be confirmed. */
  failed: boolean;
  onSubmit: (reason: RideCancel) => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <ReasonSheet
      title={t('driver.cancel.title')}
      consequence={t('driver.cancel.consequence')}
      reasons={CANCEL_REASONS.driver}
      reasonLabel={(code) => t(REASON_LABEL_KEYS[code])}
      busy={busy}
      unreachable={unreachable}
      failed={failed}
      offlineText={t('driver.cancel.offline')}
      failedText={t('driver.cancel.failed')}
      noteLabel={t('driver.decline.note_label')}
      noteRequired={t('driver.decline.note_required')}
      sendLabel={t('driver.cancel.confirm')}
      backLabel={t('driver.cancel.back')}
      testID="cancel"
      onSubmit={(reasonCode, reasonText) => {
        const parsed = rideCancelSchema.safeParse({ reasonCode, reasonText });
        if (parsed.success) onSubmit(parsed.data);
        return parsed.success;
      }}
      onClose={onClose}
    />
  );
}
