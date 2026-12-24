import {
  colors,
  fontSize,
  REASON_TEXT_MAX_CHARS,
  reasonNeedsText,
  type RideReasonCode,
} from '@taxi/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, BackHandler, StyleSheet, Text } from 'react-native';
import { Banner } from './Banner';
import { Button } from './Button';
import { Screen } from './Screen';
import { TextField } from './TextField';

/** Every string arrives formatted: this folder reads no catalog. */
export interface ReasonSheetProps<C extends RideReasonCode> {
  title: string;
  reasons: readonly C[];
  reasonLabel: (code: C) => string;
  /**
   * What sending does, for an act that cannot be undone. Setting it adds the
   * confirmation: a reason alone no longer sends.
   */
  consequence?: string;
  /** Shown under the title. */
  children?: ReactNode;
  /** The answer is being sent. */
  busy: boolean;
  unreachable: boolean;
  /** The last attempt was refused or never answered. */
  failed: boolean;
  offlineText: string;
  failedText: string;
  noteLabel: string;
  noteRequired: string;
  sendLabel: string;
  backLabel: string;
  /** Prefix of every control's id. */
  testID: string;
  /** `text` is null for a reason that needs none. False = refused for want of text. */
  onSubmit: (code: C, text: string | null) => boolean;
  onClose: () => void;
}

/**
 * How the app asks a driver for a reason (#322, MK 541 p. 7.3): the offer's
 * decline and the ride's cancel. It replaces the screen that opened it.
 * Nothing is preselected, and the caller's schema decides what may be sent.
 *
 * Without `consequence` a plain reason sends on tap and «cits» asks for text
 * first. With it, a tap only chooses, and [send] is the one sender. [send] then
 * comes below the reasons, which stay where they are: were they to close up, it
 * would land under the finger and a double tap on a reason would send.
 *
 * The text field brings up the keyboard, which covers the lower part of the
 * screen. So while it is open the other reasons are hidden, which moves the
 * field and [send] up. Tapping «cits» again brings the reasons back.
 */
export function ReasonSheet<C extends RideReasonCode>({
  title,
  reasons,
  reasonLabel,
  consequence,
  children,
  busy,
  unreachable,
  failed,
  offlineText,
  failedText,
  noteLabel,
  noteRequired,
  sendLabel,
  backLabel,
  testID,
  onSubmit,
  onClose,
}: ReasonSheetProps<C>) {
  const [chosen, setChosen] = useState<C | null>(null);
  const [note, setNote] = useState('');
  const [noteMissing, setNoteMissing] = useState(false);

  const opening = consequence ? `${title} ${consequence}` : title;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(opening);
  }, [opening]);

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

  const confirms = consequence !== undefined;
  const noteOpen = chosen !== null && reasonNeedsText(chosen);
  const sendOpen = chosen !== null && (confirms || noteOpen);
  const submit = (code: C) => {
    if (!onSubmit(code, reasonNeedsText(code) ? note : null)) {
      setNoteMissing(true);
    }
  };
  const choose = (code: C) => {
    setChosen(noteOpen ? null : code);
    // Text kept from before could be sent by a double tap on «cits»: [send]
    // opens near it. An empty text is refused.
    if (confirms && noteOpen) setNote('');
    if (!confirms && !reasonNeedsText(code)) submit(code);
  };

  const disabled = busy || unreachable;
  const offlineHint = unreachable ? offlineText : undefined;

  return (
    <Screen>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {consequence ? (
        <Text style={styles.consequence} testID={`${testID}-consequence`}>
          {consequence}
        </Text>
      ) : null}
      {children}
      {failed ? (
        <Banner tone="danger" text={failedText} testID={`${testID}-failed`} />
      ) : null}
      {unreachable ? (
        <Text style={styles.offline} testID={`${testID}-offline`}>
          {offlineText}
        </Text>
      ) : null}
      {(noteOpen ? [chosen] : reasons).map((code) => (
        <Button
          key={code}
          variant={confirms && chosen === code ? 'primary' : 'secondary'}
          label={reasonLabel(code)}
          onPress={() => choose(code)}
          disabled={disabled}
          loading={busy && chosen === code && !sendOpen}
          accessibilityHint={offlineHint}
          accessibilityState={{ selected: chosen === code }}
          testID={`${testID}-${code}`}
        />
      ))}
      {noteOpen ? (
        <TextField
          label={noteLabel}
          value={note}
          onChangeText={(text) => {
            setNote(text);
            setNoteMissing(false);
          }}
          error={noteMissing ? noteRequired : null}
          maxLength={REASON_TEXT_MAX_CHARS}
          editable={!busy}
          autoFocus
          // The keyboard's own key sends only where no confirmation is asked;
          // otherwise it closes the keyboard, and [send] is in view.
          {...(confirms
            ? { returnKeyType: 'done' }
            : {
                returnKeyType: 'send',
                submitBehavior: 'submit',
                onSubmitEditing: () => submit(chosen),
              })}
          testID={`${testID}-note`}
        />
      ) : null}
      {sendOpen ? (
        <Button
          variant={confirms ? 'danger' : 'primary'}
          label={sendLabel}
          onPress={() => submit(chosen)}
          disabled={disabled}
          loading={busy}
          accessibilityHint={offlineHint}
          testID={`${testID}-send`}
        />
      ) : null}
      <Button
        variant="secondary"
        label={backLabel}
        onPress={onClose}
        disabled={busy}
        testID={`${testID}-back`}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: fontSize.xl, fontWeight: '700', color: colors.fg },
  consequence: { fontSize: fontSize.md, color: colors.fg },
  offline: { fontSize: fontSize.sm, color: colors.fgMuted },
});
