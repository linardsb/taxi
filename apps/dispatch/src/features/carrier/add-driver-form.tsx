'use client';

import {
  carrierDriverCreateSchema,
  carrierDriverSchema,
  DISPLAY_NAME_MAX,
  formatMessage,
  type CarrierDriverCreate,
  type MessageKey,
} from '@taxi/shared';
import { useState } from 'react';
import { alertStyle, fieldStyle, inputStyle } from '@/features/admin-drivers';
import {
  AdminAuthExpiredError,
  adminErrorKey,
  adminFetch,
} from '@/features/admin-shell';
import { normalizePhone } from '@/features/phone-orders';
import { buttonStyle } from './styles';

const t = (key: MessageKey) => formatMessage('lv', key);

type Field = keyof CarrierDriverCreate;

const FIELDS: ReadonlyArray<{
  name: Field;
  label: MessageKey;
  type: 'text' | 'tel';
  maxLength: number;
}> = [
  {
    name: 'displayName',
    label: 'carrier.drivers.field_name',
    type: 'text',
    maxLength: DISPLAY_NAME_MAX,
  },
  {
    name: 'phone',
    label: 'carrier.drivers.field_phone',
    type: 'tel',
    // E.164 is at most 16 characters; room for spaces, dashes or a 00 prefix.
    maxLength: 20,
  },
  {
    name: 'registerNumber',
    label: 'carrier.drivers.field_register',
    type: 'text',
    maxLength: 50,
  },
  {
    name: 'documentRef',
    label: 'carrier.drivers.field_document',
    type: 'text',
    maxLength: 200,
  },
];

const EMPTY: Record<Field, string> = {
  displayName: '',
  phone: '',
  registerNumber: '',
  documentRef: '',
};

/**
 * Add driver (#323): the four fields `carrierDriverCreateSchema` requires,
 * checked before any request; a refused field is marked by its border and by
 * `aria-invalid`. A refusal (`phone_taken`, offline, anything else) keeps
 * what was typed. The first field takes focus on open; Enter submits.
 */
export function AddDriverForm({
  onSaved,
  onCancel,
  onSignOut,
}: Readonly<{
  onSaved: () => void;
  onCancel: () => void;
  onSignOut: () => void;
}>) {
  const [values, setValues] = useState(EMPTY);
  const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set());
  const [error, setError] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    // Read as the console reads a caller's phone: grouped, `00`-prefixed or a
    // bare Latvian mobile becomes E.164, which is all the schema takes.
    const parsed = carrierDriverCreateSchema.safeParse({
      ...values,
      phone: normalizePhone(values.phone),
    });
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => i.path[0] as Field)));
      setError('carrier.drivers.invalid');
      return;
    }
    setInvalid(new Set());
    setError(null);
    setSending(true);
    try {
      await adminFetch('/carrier/drivers', carrierDriverSchema, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      onSaved();
    } catch (e: unknown) {
      if (e instanceof AdminAuthExpiredError) {
        onSignOut();
        return;
      }
      setError(adminErrorKey(e));
      setSending(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label={t('carrier.drivers.add')}
      aria-busy={sending}
      noValidate
      style={{ display: 'grid', gap: 'var(--spacing-md)', maxWidth: 480 }}
    >
      {FIELDS.map((f, i) => (
        <label
          key={f.name}
          htmlFor={`carrier-driver-${f.name}`}
          style={fieldStyle}
        >
          {t(f.label)}
          <input
            id={`carrier-driver-${f.name}`}
            type={f.type}
            value={values[f.name]}
            maxLength={f.maxLength}
            aria-invalid={invalid.has(f.name)}
            autoFocus={i === 0}
            onChange={(e) =>
              setValues((v) => ({ ...v, [f.name]: e.target.value }))
            }
            style={
              invalid.has(f.name)
                ? { ...inputStyle, border: '1px solid var(--color-danger)' }
                : inputStyle
            }
          />
        </label>
      ))}

      {error !== null && (
        <p role="alert" style={alertStyle}>
          {t(error)}
        </p>
      )}

      <div style={{ display: 'flex', gap: 'var(--spacing-md)' }}>
        {/* Busy, not `disabled`: a disabled button loses the keyboard focus. */}
        <button type="submit" aria-busy={sending} style={buttonStyle}>
          {t(sending ? 'carrier.drivers.saving' : 'carrier.drivers.save')}
        </button>
        {/* Closing the form would not stop the save, only hide a refusal. */}
        <button
          type="button"
          disabled={sending}
          onClick={onCancel}
          style={buttonStyle}
        >
          {t('carrier.drivers.cancel')}
        </button>
      </div>
    </form>
  );
}
