'use client';

import {
  CANCEL_REASONS,
  REASON_LABEL_KEYS,
  formatMessage,
  type CancelReasonCode,
  type Language,
  type MessageKey,
} from '@taxi/shared';
import { dialogTitle } from './dialog-shell';
import { ReasonDialog, type ReasonDialogText } from './reason-dialog';

const LANG: Language = 'lv';

/** Admin cancels use the dispatcher list too — the api maps admin onto it. */
const CONSOLE_REASONS: readonly CancelReasonCode[] = CANCEL_REASONS.dispatcher;

const TEXT: ReasonDialogText = {
  reason: 'console.cancel_reason_code',
  placeholder: 'console.cancel_reason_placeholder',
  reasonRequired: 'console.cancel_reason_required',
  note: 'console.cancel_reason',
  noteRequiredLabel: 'console.cancel_note_required_label',
  notePlaceholder: 'console.cancel_note_placeholder',
  noteRequired: 'console.cancel_note_required',
  keep: 'console.cancel_keep',
  confirm: 'console.cancel_confirm',
};

/**
 * Cancel-as-dispatcher. UI-only work: `POST /rides/:rideId/cancel` already
 * accepts `dispatcher` and `admin`, and the api maps an admin actor onto
 * `cancelled_by_dispatcher` because the machine has no fifth cancel status.
 *
 * One step, not two — unlike the assign dialog there is no car to choose, and
 * the confirm IS the dialog. The destructive button is styled as such. The
 * required reason (#316, K2) and its rules are `ReasonDialog`'s.
 */
export function CancelDialog({
  carNumber,
  submitting,
  errorKey,
  disabledReasonKey,
  onConfirm,
  onClose,
}: Readonly<{
  /** The car's number in a multi-car order (#22); null for a ride on its own. */
  carNumber: number | null;
  submitting: boolean;
  errorKey: MessageKey | null;
  disabledReasonKey: MessageKey | null;
  onConfirm: (body: {
    reasonCode: CancelReasonCode;
    reasonText: string | null;
  }) => void;
  onClose: () => void;
}>) {
  return (
    <ReasonDialog
      title={dialogTitle(
        formatMessage(LANG, 'console.cancel_title'),
        carNumber,
      )}
      reasons={CONSOLE_REASONS}
      labels={REASON_LABEL_KEYS}
      text={TEXT}
      confirmTone="danger"
      idPrefix="cancel"
      submitting={submitting}
      errorKey={errorKey}
      disabledReasonKey={disabledReasonKey}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
