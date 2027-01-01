import {
  CANCEL_REASONS,
  colors,
  fontSize,
  REASON_LABEL_KEYS,
  REASON_TEXT_MAX_CHARS,
  reasonNeedsText,
  rideCancelSchema,
  type MessageKey,
  type RideCancel,
} from '@taxi/shared';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text } from 'react-native';
import { Banner, Button, TextField, useScreenFocus } from '@/components';
import { useT } from '@/features/i18n';

type RiderCancelCode = (typeof CANCEL_REASONS.rider)[number];

/**
 * Why the rider cancels (#326, MK 541 p. 7.3, architecture K2). While open it
 * takes the place of the status screen's header and controls; the screen owns
 * the frame and the live lines above it. A tap on a reason only chooses it, and
 * [Confirm] is the one sender, because a cancel ends the booking and cannot
 * be undone. Nothing is preselected, so no reason the rider did not pick is
 * recorded. The list, labels and validation come from `@taxi/shared`; the api
 * decides whether a reason is required.
 *
 * A reason that needs text («Cits iemesls») hides the others while its field
 * is open: the keyboard covers the lower half, and this moves the field and
 * [Confirm] up. Tapping it again clears the text and brings the reasons back.
 * Same behaviour as the driver app's `ReasonSheet` (#322).
 *
 * While the cancel is being sent, neither [Back] nor hardware back closes the
 * sheet: its outcome, and any refusal, is shown here.
 */
export function CancelSheet({
  carNumber = null,
  busy,
  errorKey,
  onSubmit,
  onClose,
}: {
  /** Which car of a multi-car order this cancels (#22); null for a single ride. */
  carNumber?: number | null;
  /** The cancel is being sent. */
  busy: boolean;
  /** The last attempt's refusal, already mapped to `rider.error.*`. */
  errorKey: MessageKey | null;
  onSubmit: (reason: RideCancel) => void;
  onClose: () => void;
}) {
  const t = useT();
  const heading = useRef<Text>(null);
  useScreenFocus(heading);
  const [chosen, setChosen] = useState<RiderCancelCode | null>(null);
  const [note, setNote] = useState('');
  const [noteMissing, setNoteMissing] = useState(false);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (!busy) onClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [busy, onClose]);

  const noteOpen = chosen !== null && reasonNeedsText(chosen);
  const choose = (code: RiderCancelCode) => {
    setChosen(noteOpen ? null : code);
    setNote('');
    setNoteMissing(false);
  };
  const confirm = () => {
    const parsed = rideCancelSchema.safeParse({
      reasonCode: chosen,
      reasonText: noteOpen ? note : null,
    });
    if (parsed.success) onSubmit(parsed.data);
    else setNoteMissing(true);
  };

  return (
    <>
      <Text ref={heading} style={styles.title} accessibilityRole="header">
        {t('rider.cancel.title')}
      </Text>
      <Text style={styles.consequence}>
        {carNumber === null
          ? t('rider.cancel.consequence')
          : t('rider.order.cancel_consequence', { number: String(carNumber) })}
      </Text>
      {errorKey ? (
        <Banner tone="danger" text={t(errorKey)} testID="cancel-error" />
      ) : null}
      {(noteOpen ? [chosen] : CANCEL_REASONS.rider).map((code) => (
        <Button
          key={code}
          variant={chosen === code ? 'primary' : 'secondary'}
          label={t(REASON_LABEL_KEYS[code])}
          onPress={() => choose(code)}
          disabled={busy}
          accessibilityState={{ selected: chosen === code }}
          testID={`cancel-${code}`}
        />
      ))}
      {noteOpen ? (
        <TextField
          label={t('rider.cancel.note_label')}
          value={note}
          onChangeText={(text) => {
            setNote(text);
            setNoteMissing(false);
          }}
          error={noteMissing ? t('rider.cancel.note_required') : null}
          maxLength={REASON_TEXT_MAX_CHARS}
          editable={!busy}
          autoFocus
          returnKeyType="done"
          testID="cancel-note"
        />
      ) : null}
      {chosen !== null ? (
        <Button
          variant="danger"
          label={t('rider.cancel.confirm')}
          onPress={confirm}
          loading={busy}
          testID="cancel-send"
        />
      ) : null}
      <Button
        variant="secondary"
        label={t('rider.cancel.back')}
        onPress={onClose}
        disabled={busy}
        testID="cancel-back"
      />
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  consequence: { fontSize: fontSize.md, color: colors.fg },
});
