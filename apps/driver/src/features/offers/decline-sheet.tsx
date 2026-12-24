import {
  colors,
  DECLINE_REASONS,
  fontSize,
  offerDeclineSchema,
  REASON_LABEL_KEYS,
  REASON_TEXT_MAX_CHARS,
  reasonNeedsText,
  type DeclineReasonCode,
  type OfferDecline,
} from '@taxi/shared';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, BackHandler, StyleSheet, Text } from 'react-native';
import { Banner, Button, Screen, TextField } from '@/components';
import { useT } from '@/features/i18n';

/**
 * Why the driver declines (#322, MK 541 p. 7.3). It replaces the card while
 * open, so the whole-card accept target is gone with it. A plain reason sends
 * on tap; «cits» asks for text first. Nothing is preselected, and
 * `offerDeclineSchema` alone decides what may be sent.
 *
 * The text field brings up the keyboard, which covers the lower part of the
 * screen. So while it is open the other reasons are hidden, which moves the
 * field and [send] up, and the keyboard's own key sends too. Tapping «cits»
 * again brings the reasons back.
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
  const [chosen, setChosen] = useState<DeclineReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [noteMissing, setNoteMissing] = useState(false);

  const title = t('driver.decline.title');
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(title);
  }, [title]);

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

  const submit = (reasonCode: DeclineReasonCode, reasonText: string | null) => {
    const parsed = offerDeclineSchema.safeParse({ reasonCode, reasonText });
    if (parsed.success) onSubmit(parsed.data);
    else setNoteMissing(true);
  };
  const noteOpen = chosen !== null && reasonNeedsText(chosen);
  const choose = (code: DeclineReasonCode) => {
    setChosen(noteOpen ? null : code);
    if (!reasonNeedsText(code)) submit(code, null);
  };

  const disabled = busy || unreachable;
  const offlineHint = unreachable ? t('driver.decline.offline') : undefined;

  return (
    <Screen>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text
        style={styles.countdown}
        testID="decline-countdown"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {countdown}
      </Text>
      {failed ? (
        <Banner
          tone="danger"
          text={t('driver.decline.failed')}
          testID="decline-failed"
        />
      ) : null}
      {unreachable ? (
        <Text style={styles.offline} testID="decline-offline">
          {t('driver.decline.offline')}
        </Text>
      ) : null}
      {(noteOpen ? [chosen] : DECLINE_REASONS).map((code) => (
        <Button
          key={code}
          variant="secondary"
          label={t(REASON_LABEL_KEYS[code])}
          onPress={() => choose(code)}
          disabled={disabled}
          loading={busy && chosen === code && !noteOpen}
          accessibilityHint={offlineHint}
          accessibilityState={{ selected: chosen === code }}
          testID={`decline-${code}`}
        />
      ))}
      {noteOpen ? (
        <>
          <TextField
            label={t('driver.decline.note_label')}
            value={note}
            onChangeText={(text) => {
              setNote(text);
              setNoteMissing(false);
            }}
            error={noteMissing ? t('driver.decline.note_required') : null}
            maxLength={REASON_TEXT_MAX_CHARS}
            editable={!busy}
            autoFocus
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={() => submit(chosen, note)}
            testID="decline-note"
          />
          <Button
            label={t('driver.decline.send')}
            onPress={() => submit(chosen, note)}
            disabled={disabled}
            loading={busy}
            accessibilityHint={offlineHint}
            testID="decline-send"
          />
        </>
      ) : null}
      <Button
        variant="secondary"
        label={t('driver.decline.back')}
        onPress={onClose}
        disabled={busy}
        testID="decline-back"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  countdown: { fontSize: fontSize.lg, fontWeight: '600', color: colors.fg },
  offline: { fontSize: fontSize.sm, color: colors.fgMuted },
});
