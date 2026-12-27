'use client';

import {
  carrierVehicleSchema,
  formatMessage,
  type MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useRef } from 'react';
import { z } from 'zod';
import { statusStyle } from '@/features/admin-drivers';
import { clearSession } from '@/features/auth';
import { AddVehicleForm } from './add-vehicle-form';
import { reasonText, VEHICLE_STATUS_LABEL } from './approval-text';
import { LoadFailure, useCarrierLoad } from './carrier-load';
import { buttonStyle, cellStyle } from './styles';
import { useAddPanel } from './use-add-panel';

const t = (key: MessageKey) => formatMessage('lv', key);

const vehicleListSchema = z.array(carrierVehicleSchema);

const COLUMNS: readonly MessageKey[] = [
  'admin.vehicle.plate',
  'carrier.vehicles.col_car',
  'carrier.trips.driver',
  'carrier.drivers.col_status',
  'carrier.drivers.col_reason',
];

/**
 * The carrier's cars (#323): `GET /carrier/vehicles` with where each stands
 * and the admin's reason for a rejected one, and the Add vehicle form. The
 * status is the api's, decided by the rule dispatch uses. A car is added and
 * viewed here, never changed.
 */
export function CarrierVehicles() {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const signOut = useCallback(() => {
    clearSession();
    router.replace('/login');
  }, [router]);

  const {
    data: vehicles,
    error,
    pending,
    reload,
  } = useCarrierLoad(
    '/carrier/vehicles',
    vehicleListSchema,
    'carrier.vehicles.load_failed',
    signOut,
    heading,
  );
  const panel = useAddPanel(heading, addButton, reload);

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        id="carrier-vehicles-title"
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('carrier.vehicles.title')}
      </h1>

      <p role="status" style={statusStyle}>
        {panel.saved ? t('carrier.vehicles.saved') : ''}
      </p>

      {panel.adding ? (
        <AddVehicleForm
          onSaved={panel.onSaved}
          onCancel={panel.cancel}
          onSignOut={signOut}
        />
      ) : (
        <div>
          <button
            ref={addButton}
            type="button"
            onClick={panel.open}
            style={buttonStyle}
          >
            {t('carrier.vehicles.add')}
          </button>
        </div>
      )}

      {pending && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      <LoadFailure error={error} pending={pending} onRetry={reload} />

      {vehicles !== null && vehicles.length === 0 && (
        <p style={statusStyle}>{t('carrier.vehicles.empty')}</p>
      )}

      {vehicles !== null && vehicles.length > 0 && (
        // Named by the heading above, not a caption that would repeat it.
        <table
          aria-labelledby="carrier-vehicles-title"
          style={{ borderCollapse: 'collapse', width: '100%' }}
        >
          <thead>
            <tr>
              {COLUMNS.map((key) => (
                <th key={key} scope="col" style={cellStyle}>
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {vehicles.map((v) => (
              <tr key={v.vehicleId}>
                <th scope="row" style={cellStyle}>
                  {v.plate}
                </th>
                <td style={cellStyle}>{`${v.make} ${v.model}, ${v.year}`}</td>
                <td style={cellStyle}>{v.driverName ?? '—'}</td>
                <td style={cellStyle}>{t(VEHICLE_STATUS_LABEL[v.status])}</td>
                <td style={cellStyle}>{reasonText(v.reason)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
