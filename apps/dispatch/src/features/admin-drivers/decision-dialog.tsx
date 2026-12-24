'use client';

import {
  APPROVAL_REASONS,
  APPROVAL_REASON_LABEL_KEYS,
  canRequestReview,
  driverStatusAfter,
  formatMessage,
  type ApprovalDecisionBody,
  type Language,
  type MessageKey,
  type StatusDecision,
} from '@taxi/shared';
import { useState } from 'react';
import { ReasonDialog, type ReasonDialogText } from '@/features/override';
import { APPROVAL_ACTION, DECISION_TITLE } from './approval-labels';
import type { Outcome } from './use-drivers';

const LANG: Language = 'lv';

const TEXT: Omit<ReasonDialogText, 'confirm' | 'noteRequiredLabel'> = {
  reason: 'admin.decision.reason',
  placeholder: 'admin.decision.reason_placeholder',
  reasonRequired: 'admin.decision.reason_required',
  note: 'admin.decision.note',
  notePlaceholder: 'admin.decision.note_placeholder',
  noteRequired: 'admin.decision.note_required',
  keep: 'admin.decision.keep',
};

/**
 * Every approval decision about a driver goes through here (#319, K3): no
 * path records one without a reason. The title names the decision and the
 * driver; the confirm repeats the verb, because «Apstiprināt» means both
 * "approve" and "confirm". A refusal or a lost connection shows inside the
 * dialog, which stays open with what the admin typed.
 *
 * A required note is the reason itself, and a driver the decision goes against
 * is shown it (#322), so its label says the driver will read it.
 */
export function DecisionDialog({
  decision,
  driverName,
  busy,
  onDecide,
  onDecided,
  onClose,
}: Readonly<{
  decision: StatusDecision;
  driverName: string;
  busy: boolean;
  onDecide: (body: ApprovalDecisionBody) => Promise<Outcome>;
  onDecided: () => void;
  onClose: () => void;
}>) {
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);

  async function confirm(reason: Omit<ApprovalDecisionBody, 'decision'>) {
    setErrorKey(null);
    const outcome = await onDecide({ decision, ...reason });
    if (outcome.ok) onDecided();
    else setErrorKey(outcome.key);
  }

  return (
    <ReasonDialog
      title={formatMessage(LANG, DECISION_TITLE[decision], { name: driverName })}
      reasons={APPROVAL_REASONS[decision]}
      labels={APPROVAL_REASON_LABEL_KEYS}
      text={{
        ...TEXT,
        noteRequiredLabel: canRequestReview(driverStatusAfter(decision))
          ? 'admin.decision.note_driver_reads_label'
          : 'admin.decision.note_required_label',
        confirm: APPROVAL_ACTION[decision],
      }}
      confirmTone={decision === 'reject' || decision === 'suspend' ? 'danger' : 'primary'}
      idPrefix="decision"
      submitting={busy}
      errorKey={errorKey}
      disabledReasonKey={null}
      onConfirm={(reason) => void confirm(reason)}
      onClose={onClose}
    />
  );
}
