'use client';

import {
  formatMessage,
  reasonNeedsText,
  type ApprovalReasonCode,
  type Language,
  type MessageKey,
  type RideReasonCode,
} from '@taxi/shared';
import { useRef, useState } from 'react';
import { DialogShell, dialogButtonStyle } from './dialog-shell';

const LANG: Language = 'lv';

/** The vehicle-editor select's look (44px), copied rather than imported across slices. */
const controlStyle: React.CSSProperties = {
  minHeight: 44,
  padding: 'var(--spacing-xs) var(--spacing-sm)',
  borderRadius: 'var(--radius-md)',
  border: '1px solid var(--color-border)',
  background: 'var(--color-bg)',
  color: 'var(--color-fg)',
  fontSize: 'var(--font-size-sm)',
  fontFamily: 'inherit',
};

const fieldErrorStyle: React.CSSProperties = {
  margin: 0,
  color: 'var(--color-danger)',
  fontSize: 'var(--font-size-sm)',
};

/** The dialog's own words, each a catalog key: the cancel and the admin copy differ. */
export interface ReasonDialogText {
  reason: MessageKey;
  placeholder: MessageKey;
  reasonRequired: MessageKey;
  note: MessageKey;
  noteRequiredLabel: MessageKey;
  notePlaceholder: MessageKey;
  noteRequired: MessageKey;
  keep: MessageKey;
  confirm: MessageKey;
}

/**
 * A decision that needs a stated reason: cancelling a ride (#316, K2) and an
 * admin's approval decision about a driver (#319, K3). The rule is written
 * once, here.
 *
 * The reason is REQUIRED and stored on a protected record. Nothing is
 * preselected — a default would record a reason nobody gave. Confirm stays
 * enabled; pressing it without a reason explains why instead of greying out
 * silently. An `*_other` reason needs the note (D2).
 *
 * The confirm button is NOT the default focus (the shell focuses the reason
 * picker first), so a stray Enter on an accidentally-opened dialog cannot
 * decide anything.
 */
export function ReasonDialog<C extends RideReasonCode | ApprovalReasonCode>({
  title,
  reasons,
  labels,
  text,
  confirmTone,
  idPrefix,
  submitting,
  errorKey,
  disabledReasonKey,
  onConfirm,
  onClose,
}: Readonly<{
  title: string;
  reasons: readonly C[];
  labels: Readonly<Record<C, MessageKey>>;
  text: ReasonDialogText;
  confirmTone: 'primary' | 'danger';
  /** Prefixes the field ids, so two dialogs' ids never collide. */
  idPrefix: string;
  submitting: boolean;
  errorKey: MessageKey | null;
  disabledReasonKey: MessageKey | null;
  onConfirm: (body: { reasonCode: C; reasonText: string | null }) => void;
  onClose: () => void;
}>) {
  const [reasonCode, setReasonCode] = useState<C | ''>('');
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState<'code' | 'note' | null>(null);
  const codeRef = useRef<HTMLSelectElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const blocked = submitting || disabledReasonKey !== null;
  // A `*_other` code makes the note required; the label and `aria-required`
  // must say so, or VoiceOver reads "optional" on a field that blocks submit.
  const noteRequired = reasonCode !== '' && reasonNeedsText(reasonCode);
  const ids = {
    code: `${idPrefix}-reason-code`,
    codeError: `${idPrefix}-reason-error`,
    note: `${idPrefix}-reason-note`,
    noteError: `${idPrefix}-note-error`,
  };

  const confirm = () => {
    if (reasonCode === '') {
      setMissing('code');
      codeRef.current?.focus();
      return;
    }
    const note = reason.trim() === '' ? null : reason.trim();
    if (reasonNeedsText(reasonCode) && note === null) {
      setMissing('note');
      noteRef.current?.focus();
      return;
    }
    setMissing(null);
    onConfirm({ reasonCode, reasonText: note });
  };

  return (
    <DialogShell title={title} onClose={onClose}>
      {errorKey !== null && (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: 'var(--spacing-sm) var(--spacing-md)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-danger)',
            color: 'var(--color-accent-fg)',
            fontSize: 'var(--font-size-sm)',
          }}
        >
          {formatMessage(LANG, errorKey)}
        </p>
      )}

      {disabledReasonKey !== null && (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: 'var(--spacing-sm) var(--spacing-md)',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-warning)',
            color: 'var(--color-accent-fg)',
            fontSize: 'var(--font-size-sm)',
          }}
        >
          {formatMessage(LANG, disabledReasonKey)}
        </p>
      )}

      <div style={{ display: 'grid', gap: 'var(--spacing-xs)' }}>
        <label htmlFor={ids.code} style={{ fontSize: 'var(--font-size-sm)' }}>
          {formatMessage(LANG, text.reason)}
        </label>
        <select
          id={ids.code}
          ref={codeRef}
          required
          aria-required="true"
          aria-invalid={missing === 'code'}
          aria-describedby={missing === 'code' ? ids.codeError : undefined}
          value={reasonCode}
          onChange={(event) => {
            setReasonCode(event.target.value as C);
            if (missing === 'code') setMissing(null);
          }}
          style={controlStyle}
        >
          <option value="" disabled>
            {formatMessage(LANG, text.placeholder)}
          </option>
          {reasons.map((code) => (
            <option key={code} value={code}>
              {formatMessage(LANG, labels[code])}
            </option>
          ))}
        </select>
        {missing === 'code' && (
          <p id={ids.codeError} role="alert" style={fieldErrorStyle}>
            {formatMessage(LANG, text.reasonRequired)}
          </p>
        )}
      </div>

      <div style={{ display: 'grid', gap: 'var(--spacing-xs)' }}>
        <label htmlFor={ids.note} style={{ fontSize: 'var(--font-size-sm)' }}>
          {formatMessage(LANG, noteRequired ? text.noteRequiredLabel : text.note)}
        </label>
        <textarea
          id={ids.note}
          ref={noteRef}
          aria-required={noteRequired || undefined}
          value={reason}
          maxLength={280}
          rows={2}
          placeholder={formatMessage(LANG, text.notePlaceholder)}
          aria-invalid={missing === 'note'}
          aria-describedby={missing === 'note' ? ids.noteError : undefined}
          onChange={(event) => {
            setReason(event.target.value);
            if (missing === 'note') setMissing(null);
          }}
          style={{ ...controlStyle, minHeight: undefined }}
        />
        {missing === 'note' && (
          <p id={ids.noteError} role="alert" style={fieldErrorStyle}>
            {formatMessage(LANG, text.noteRequired)}
          </p>
        )}
      </div>

      <div style={{ display: 'flex', gap: 'var(--spacing-sm)' }}>
        <button
          type="button"
          onClick={onClose}
          style={dialogButtonStyle('secondary')}
        >
          {formatMessage(LANG, text.keep)}
        </button>
        <button
          type="button"
          disabled={blocked}
          aria-busy={submitting}
          onClick={confirm}
          style={{
            ...dialogButtonStyle(confirmTone),
            marginLeft: 'auto',
            opacity: blocked ? 0.6 : 1,
          }}
        >
          {formatMessage(LANG, text.confirm)}
        </button>
      </div>
    </DialogShell>
  );
}
