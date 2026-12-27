'use client';

import {
  carrierDriverSchema,
  formatMessage,
  type MessageKey,
} from '@taxi/shared';
import { useRef } from 'react';
import { z } from 'zod';
import { APPROVAL_LABEL, statusStyle } from '@/features/admin-drivers';
import { AddDriverForm } from './add-driver-form';
import { reasonText } from './approval-text';
import { LoadFailure, useCarrierLoad } from './carrier-load';
import { buttonStyle, cellStyle } from './styles';
import { useAddPanel } from './use-add-panel';

const t = (key: MessageKey) => formatMessage('lv', key);

/** `GET /carrier/drivers`; the Add vehicle form reads it too. */
export const driverListSchema = z.array(carrierDriverSchema);

/**
 * The carrier's drivers (#323): `GET /carrier/drivers` with each one's status
 * and the admin's reason, and the Add driver form, loaded through
 * `useCarrierLoad`. Where the focus goes after the form is `useAddPanel`'s.
 */
export function CarrierDrivers({
  onSignOut,
}: Readonly<{ onSignOut: () => void }>) {
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const {
    data: drivers,
    error,
    pending,
    reload,
  } = useCarrierLoad(
    '/carrier/drivers',
    driverListSchema,
    'carrier.drivers.load_failed',
    onSignOut,
    heading,
  );

  const panel = useAddPanel(heading, addButton, reload);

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
        {panel.saved ? t('carrier.drivers.saved') : ''}
      </p>

      {panel.adding ? (
        <AddDriverForm
          onSaved={panel.onSaved}
          onCancel={panel.cancel}
          onSignOut={onSignOut}
        />
      ) : (
        <div>
          <button
            ref={addButton}
            type="button"
            onClick={panel.open}
            style={buttonStyle}
          >
            {t('carrier.drivers.add')}
          </button>
        </div>
      )}

      {pending && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      <LoadFailure error={error} pending={pending} onRetry={reload} />

      {drivers !== null && drivers.length === 0 && (
        <p style={statusStyle}>{t('carrier.drivers.empty')}</p>
      )}

      {drivers !== null && drivers.length > 0 && (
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
            {drivers.map((d) => (
              <tr key={d.userId}>
                <th scope="row" style={cellStyle}>
                  {d.displayName ?? t('carrier.drivers.no_name')}
                </th>
                <td style={cellStyle}>{d.phone}</td>
                <td style={cellStyle}>{d.registerNumber ?? '—'}</td>
                <td style={cellStyle}>{t(APPROVAL_LABEL[d.approvalStatus])}</td>
                <td style={cellStyle}>{reasonText(d.notice?.reason ?? null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
