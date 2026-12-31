'use client';

import {
  DISPATCH_MODES,
  formatMessage,
  PLATFORM_CONFIG_INT_MAX,
  platformConfigSchema,
  type DispatchMode,
  type MessageKey,
  type PlatformConfig,
  type PlatformConfigUpdate,
} from '@taxi/shared';
import { useEffect, useRef, useState } from 'react';
import {
  alertStyle,
  checkRowStyle,
  fieldStyle,
  inputStyle,
  statusStyle,
} from '@/features/admin-drivers';
import {
  AdminAuthExpiredError,
  adminErrorKey,
  adminFetch,
} from '@/features/admin-shell';
import { dialogButtonStyle } from '@/features/override';
import {
  centsToText,
  readDraft,
  toDraft,
  type ConfigDraft,
} from './config-draft';

const t = (key: MessageKey, params?: Record<string, string | number>) =>
  formatMessage('lv', key, params);

type Field = keyof PlatformConfigUpdate;

/** What the form says under a field the schema refused. */
const ERROR: Record<Field, MessageKey> = {
  commissionPct: 'admin.config.error_commission',
  hourlyGuaranteeCents: 'admin.config.error_guarantee',
  weeklyGuaranteeCents: 'admin.config.error_guarantee',
  driverDebtLimitCents: 'admin.config.error_amount',
  // A select offers only valid modes, so this is never expected to show.
  defaultDispatchMode: 'admin.error.invalid_input',
  offerTimeoutSeconds: 'admin.config.error_seconds',
  unclaimedAlertSeconds: 'admin.config.error_seconds',
  noDriverFoundSeconds: 'admin.config.error_seconds',
  dispatchPhone: 'admin.config.error_phone',
};

const MODE_LABEL: Record<DispatchMode, MessageKey> = {
  auto_match: 'admin.config.mode_auto_match',
  geozone_queue: 'console.zone_queue_mode',
};

const MAX_EUROS = centsToText(PLATFORM_CONFIG_INT_MAX);

const FIELDS: ReadonlyArray<{
  name: Field;
  label: MessageKey;
  hint?: MessageKey;
  inputMode?: 'decimal' | 'numeric' | 'tel';
  /** The `{max}` of the field's error. */
  max?: string | number;
  /** The box that means «no guarantee», and its label. */
  none?: { name: 'noHourly' | 'noWeekly'; label: MessageKey };
}> = [
  {
    name: 'commissionPct',
    label: 'admin.config.commission',
    hint: 'admin.config.commission_hint',
    inputMode: 'decimal',
  },
  {
    name: 'hourlyGuaranteeCents',
    label: 'admin.config.hourly_guarantee',
    hint: 'admin.config.guarantee_hint',
    inputMode: 'decimal',
    max: MAX_EUROS,
    none: { name: 'noHourly', label: 'admin.config.no_hourly_guarantee' },
  },
  {
    name: 'weeklyGuaranteeCents',
    label: 'admin.config.weekly_guarantee',
    hint: 'admin.config.guarantee_hint',
    inputMode: 'decimal',
    max: MAX_EUROS,
    none: { name: 'noWeekly', label: 'admin.config.no_weekly_guarantee' },
  },
  {
    name: 'driverDebtLimitCents',
    label: 'admin.config.debt_limit',
    hint: 'admin.config.debt_limit_hint',
    inputMode: 'decimal',
    max: MAX_EUROS,
  },
  {
    name: 'defaultDispatchMode',
    label: 'admin.config.dispatch_mode',
    hint: 'admin.config.dispatch_mode_hint',
  },
  {
    name: 'offerTimeoutSeconds',
    label: 'admin.config.offer_timeout',
    inputMode: 'numeric',
    max: PLATFORM_CONFIG_INT_MAX,
  },
  {
    name: 'unclaimedAlertSeconds',
    label: 'admin.config.unclaimed_alert',
    hint: 'admin.config.unclaimed_alert_hint',
    inputMode: 'numeric',
    max: PLATFORM_CONFIG_INT_MAX,
  },
  {
    name: 'noDriverFoundSeconds',
    label: 'admin.config.no_driver_found',
    hint: 'admin.config.no_driver_found_hint',
    inputMode: 'numeric',
    max: PLATFORM_CONFIG_INT_MAX,
  },
  {
    name: 'dispatchPhone',
    label: 'admin.config.dispatch_phone',
    hint: 'admin.config.dispatch_phone_hint',
    inputMode: 'tel',
  },
];

const hintStyle: React.CSSProperties = {
  ...statusStyle,
  color: 'var(--color-fg-muted)',
};

/**
 * The city's settings as one form (#20). A save sends all nine, checked first
 * by the api's own schema: every refused field shows its error and the first
 * takes the focus, with no request made. A refused or failed save keeps what
 * was typed. Errors are worked out again at the next save, not while typing.
 */
export function ConfigForm({
  initial,
  onSignOut,
}: Readonly<{ initial: PlatformConfig; onSignOut: () => void }>) {
  const [draft, setDraft] = useState<ConfigDraft>(() => toDraft(initial));
  // The draft the last save filled in. «Saved» is true only of that one, so
  // any edit since, even during the save, clears it.
  const [saved, setSaved] = useState<ConfigDraft | null>(null);
  const [invalid, setInvalid] = useState<ReadonlySet<Field>>(new Set());
  const [error, setError] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  // After the errors are on the page, so the field is announced with its own.
  useEffect(() => {
    const first = FIELDS.find((f) => invalid.has(f.name));
    if (first === undefined) return;
    form.current
      ?.querySelector<HTMLElement>(`#config-${first.name}`)
      ?.focus();
  }, [invalid]);

  const edit = (change: Partial<ConfigDraft>) =>
    setDraft((current) => ({ ...current, ...change }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSaved(null);
    const parsed = readDraft(draft);
    if (!parsed.success) {
      setInvalid(new Set(parsed.error.issues.map((i) => i.path[0] as Field)));
      setError('admin.error.invalid_input');
      return;
    }
    setInvalid(new Set());
    setError(null);
    setSending(true);
    try {
      const stored = toDraft(
        await adminFetch('/admin/platform-config', platformConfigSchema, {
          method: 'PUT',
          body: JSON.stringify(parsed.data),
        }),
      );
      setSaved(stored);
      setDraft((current) => (current === draft ? stored : current));
    } catch (e: unknown) {
      if (e instanceof AdminAuthExpiredError) {
        onSignOut();
        return;
      }
      setError(adminErrorKey(e));
    }
    setSending(false);
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      aria-label={t('admin.config.title')}
      aria-busy={sending}
      noValidate
      style={{ display: 'grid', gap: 'var(--spacing-lg)', maxWidth: 480 }}
    >
      {FIELDS.map(({ name, label, hint, inputMode, max, none }) => {
        const id = `config-${name}`;
        const off = none !== undefined && draft[none.name];
        // Ticking the box is what the error asks for, so it answers the error.
        const refused = invalid.has(name) && !off;
        const describedBy = [
          ...(refused ? [`${id}-error`] : []),
          ...(hint === undefined ? [] : [`${id}-hint`]),
        ].join(' ');
        const control = {
          id,
          value: draft[name],
          'aria-invalid': refused,
          'aria-describedby': describedBy === '' ? undefined : describedBy,
          onChange: (
            e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
          ) => edit({ [name]: e.target.value }),
          style: {
            ...inputStyle,
            ...(refused ? { border: '1px solid var(--color-danger)' } : {}),
            ...(off ? { background: 'var(--color-bg-surface)' } : {}),
          },
        };
        return (
          <div
            key={name}
            style={{ display: 'grid', gap: 'var(--spacing-xs)' }}
          >
            <label htmlFor={id} style={fieldStyle}>
              {t(label)}
              {name === 'defaultDispatchMode' ? (
                <select {...control}>
                  {DISPATCH_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {t(MODE_LABEL[mode])}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  {...control}
                  type={inputMode === 'tel' ? 'tel' : 'text'}
                  inputMode={inputMode}
                  autoComplete="off"
                  disabled={off}
                />
              )}
            </label>
            {refused && (
              <p id={`${id}-error`} style={alertStyle}>
                {t(ERROR[name], {
                  max: max ?? '',
                  box: none === undefined ? '' : t(none.label),
                })}
              </p>
            )}
            {hint !== undefined && (
              <p id={`${id}-hint`} style={hintStyle}>
                {t(hint)}
              </p>
            )}
            {none !== undefined && (
              <label style={checkRowStyle}>
                <input
                  type="checkbox"
                  checked={draft[none.name]}
                  onChange={(e) => edit({ [none.name]: e.target.checked })}
                />
                {t(none.label)}
              </label>
            )}
          </div>
        );
      })}

      <p role="status" style={statusStyle}>
        {draft === saved ? t('admin.config.saved') : ''}
      </p>
      {error !== null && (
        <p role="alert" style={alertStyle}>
          {t(error)}
        </p>
      )}

      <div>
        {/* Busy, not `disabled`: a disabled button loses the keyboard focus. */}
        <button
          type="submit"
          aria-busy={sending}
          style={dialogButtonStyle('primary')}
        >
          {t(sending ? 'carrier.drivers.saving' : 'admin.action.save')}
        </button>
      </div>
    </form>
  );
}
