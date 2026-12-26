'use client';

import {
  APPROVAL_REASON_LABEL_KEYS,
  carrierDriverSchema,
  formatMessage,
  type CarrierDriver,
  type MessageKey,
} from '@taxi/shared';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  APPROVAL_LABEL,
  alertStyle,
  statusStyle,
} from '@/features/admin-drivers';
import {
  AdminApiError,
  AdminAuthExpiredError,
  adminFetch,
} from '@/features/admin-shell';
import { AddDriverForm } from './add-driver-form';
import { buttonStyle } from './styles';

const t = (key: MessageKey) => formatMessage('lv', key);

const driverListSchema = z.array(carrierDriverSchema);

type Result =
  | { nonce: number; drivers: CarrierDriver[] }
  | { nonce: number; error: MessageKey };

const cellStyle: React.CSSProperties = {
  padding: 'var(--spacing-sm)',
  borderBottom: '1px solid var(--color-border)',
  textAlign: 'left',
  verticalAlign: 'middle',
};

/** The admin's reason as the driver is told it; «—» when there is none. */
function reasonOf({ notice }: CarrierDriver): string {
  if (notice?.reason == null) return '—';
  const label = t(APPROVAL_REASON_LABEL_KEYS[notice.reason.code]);
  return notice.reason.text === null
    ? label
    : `${label}: ${notice.reason.text}`;
}

/**
 * The carrier's drivers (#323): `GET /carrier/drivers` with each one's status
 * and the admin's reason, and the Add driver form. State is written only in
 * the promise callback, as in `CarrierHome`, so loading is derived. After a
 * save, focus goes to the heading above the refreshed list; after a cancel,
 * back to [Add driver].
 */
export function CarrierDrivers({
  onSignOut,
}: Readonly<{ onSignOut: () => void }>) {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  // Set when the form closes; an effect, so it runs once the closed form's
  // place is rendered again and [Add driver] exists to take focus.
  const focusAfterClose = useRef<'heading' | 'add' | null>(null);

  useEffect(() => {
    let live = true;
    adminFetch('/carrier/drivers', driverListSchema).then(
      (drivers) => {
        if (live) setResult({ nonce, drivers });
      },
      (error: unknown) => {
        if (!live) return;
        if (error instanceof AdminAuthExpiredError) {
          onSignOut();
          return;
        }
        const offline =
          error instanceof AdminApiError && error.code === 'offline';
        setResult({
          nonce,
          error: offline
            ? 'admin.error.offline'
            : 'carrier.drivers.load_failed',
        });
      },
    );
    return () => {
      live = false;
    };
  }, [nonce, onSignOut]);

  useEffect(() => {
    if (adding || focusAfterClose.current === null) return;
    const target = focusAfterClose.current === 'heading' ? heading : addButton;
    focusAfterClose.current = null;
    target.current?.focus();
  }, [adding]);

  const close = (after: 'heading' | 'add') => {
    focusAfterClose.current = after;
    setAdding(false);
  };

  const current = result?.nonce === nonce ? result : null;

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h2
        id="carrier-drivers-title"
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-lg)' }}
      >
        {t('carrier.drivers.title')}
      </h2>

      <p role="status" style={statusStyle}>
        {saved ? t('carrier.drivers.saved') : ''}
      </p>

      {adding ? (
        <AddDriverForm
          onSaved={() => {
            setSaved(true);
            setNonce((n) => n + 1);
            close('heading');
          }}
          onCancel={() => close('add')}
          onSignOut={onSignOut}
        />
      ) : (
        <div>
          <button
            ref={addButton}
            type="button"
            onClick={() => {
              setSaved(false);
              setAdding(true);
            }}
            style={buttonStyle}
          >
            {t('carrier.drivers.add')}
          </button>
        </div>
      )}

      {current === null && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      {current !== null && 'error' in current && (
        <div
          style={{
            display: 'flex',
            gap: 'var(--spacing-md)',
            alignItems: 'center',
          }}
        >
          <p role="alert" style={alertStyle}>
            {t(current.error)}
          </p>
          <button
            type="button"
            onClick={() => setNonce((n) => n + 1)}
            style={buttonStyle}
          >
            {t('admin.action.retry')}
          </button>
        </div>
      )}

      {current !== null &&
        'drivers' in current &&
        current.drivers.length === 0 && (
          <p style={statusStyle}>{t('carrier.drivers.empty')}</p>
        )}

      {current !== null &&
        'drivers' in current &&
        current.drivers.length > 0 && (
          // Named by the heading above, not a caption that would repeat it.
          <table
            aria-labelledby="carrier-drivers-title"
            style={{ borderCollapse: 'collapse', width: '100%' }}
          >
            <thead>
              <tr>
                <th scope="col" style={cellStyle}>
                  {t('carrier.drivers.col_name')}
                </th>
                <th scope="col" style={cellStyle}>
                  {t('carrier.drivers.col_phone')}
                </th>
                <th scope="col" style={cellStyle}>
                  {t('carrier.drivers.col_register')}
                </th>
                <th scope="col" style={cellStyle}>
                  {t('carrier.drivers.col_status')}
                </th>
                <th scope="col" style={cellStyle}>
                  {t('carrier.drivers.col_reason')}
                </th>
              </tr>
            </thead>
            <tbody>
              {current.drivers.map((d) => (
                <tr key={d.userId}>
                  <th scope="row" style={cellStyle}>
                    {d.displayName ?? t('carrier.drivers.no_name')}
                  </th>
                  <td style={cellStyle}>{d.phone}</td>
                  <td style={cellStyle}>{d.registerNumber ?? '—'}</td>
                  <td style={cellStyle}>
                    {t(APPROVAL_LABEL[d.approvalStatus])}
                  </td>
                  <td style={cellStyle}>{reasonOf(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </section>
  );
}
