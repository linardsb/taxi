'use client';

import {
  carrierLicenceListSchema,
  formatMessage,
  type LicenceState,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import { statusStyle } from '@/features/admin-drivers';
import { clearSession } from '@/features/auth';
import { LoadFailure, useCarrierLoad } from './carrier-load';

const t = (key: MessageKey) => formatMessage('lv', key);

const STATE_LABEL: Record<LicenceState, MessageKey> = {
  valid: 'carrier.licences.state_valid',
  expired: 'carrier.licences.state_expired',
  none: 'carrier.licences.state_none',
};

const cellStyle: React.CSSProperties = {
  padding: 'var(--spacing-sm)',
  borderBottom: '1px solid var(--color-border)',
  textAlign: 'left',
  verticalAlign: 'middle',
};

/**
 * The carrier's licence expiry list (#323): its own ATD licence, then the
 * licence card of each car linked to it, in the api's order (most urgent
 * first). The state is the api's, decided by the same day rule dispatch
 * uses; this screen never compares dates.
 */
export function CarrierLicences() {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  const {
    data: list,
    error,
    pending,
    reload,
  } = useCarrierLoad(
    '/carrier/licences',
    carrierLicenceListSchema,
    'carrier.licences.load_failed',
    signOut,
    heading,
  );

  const rows =
    list === null
      ? []
      : [
          {
            key: 'carrier',
            item: t('carrier.licences.carrier_row'),
            ...list.carrier,
          },
          ...list.vehicles.map((v) => ({
            key: v.vehicleId,
            item: v.plate,
            ...v,
          })),
        ];

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        id="carrier-licences-title"
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('carrier.licences.title')}
      </h1>

      {pending && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      <LoadFailure error={error} pending={pending} onRetry={reload} />

      {list !== null && (
        // Named by the heading above, not a caption that would repeat it.
        <table
          aria-labelledby="carrier-licences-title"
          style={{ borderCollapse: 'collapse', width: '100%' }}
        >
          <thead>
            <tr>
              <th scope="col" style={cellStyle}>
                {t('carrier.licences.col_item')}
              </th>
              <th scope="col" style={cellStyle}>
                {t('carrier.licences.col_number')}
              </th>
              <th scope="col" style={cellStyle}>
                {t('carrier.licences.col_expires')}
              </th>
              <th scope="col" style={cellStyle}>
                {t('carrier.licences.col_state')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" style={cellStyle}>
                  {r.item}
                </th>
                <td style={cellStyle}>{r.number ?? '—'}</td>
                <td style={cellStyle}>{r.expiresOn ?? '—'}</td>
                <td style={cellStyle}>{t(STATE_LABEL[r.state])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {list !== null && list.vehicles.length === 0 && (
        <p style={statusStyle}>{t('carrier.licences.no_cars')}</p>
      )}
    </section>
  );
}
