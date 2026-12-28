'use client';

import { formatMessage, type Language } from '@taxi/shared';
import Link from 'next/link';
import { useRef } from 'react';
import { dialogButtonStyle } from '@/features/override';
import { cellStyle, dayOf } from './driver-list';
import { alertStyle, statusStyle } from './form-styles';
import { usePendingVehicles } from './use-drivers';

const LANG: Language = 'lv';
const t = (key: Parameters<typeof formatMessage>[1]) => formatMessage(LANG, key);

const HEADING_ID = 'pending-vehicles-title';

/**
 * The cars waiting for an admin's decision (#391), longest wait first. The
 * decision itself is on the driver's page, beside the licence card the admin
 * checks, so each row only opens it, at that car's approval (`vehicle`);
 * `from=vehicles` brings Back here.
 */
export function PendingVehicles() {
  const { vehicles, retry } = usePendingVehicles();
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        ref={heading}
        id={HEADING_ID}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('admin.vehicles.title')}
      </h1>

      {vehicles === 'loading' && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      {typeof vehicles === 'object' && 'error' in vehicles && (
        <div style={{ display: 'flex', gap: 'var(--spacing-md)', alignItems: 'center' }}>
          <p role="alert" style={alertStyle}>
            {t(vehicles.error)}
          </p>
          <button
            type="button"
            onClick={() => {
              // The button leaves the page while the retry loads.
              heading.current?.focus();
              retry();
            }}
            style={dialogButtonStyle('secondary')}
          >
            {t('admin.action.retry')}
          </button>
        </div>
      )}

      {Array.isArray(vehicles) && vehicles.length === 0 && (
        <p style={statusStyle}>{t('admin.vehicles.empty')}</p>
      )}

      {Array.isArray(vehicles) && vehicles.length > 0 && (
        <table
          aria-labelledby={HEADING_ID}
          style={{ borderCollapse: 'collapse', width: '100%' }}
        >
          <thead>
            <tr>
              <th scope="col" style={cellStyle}>{t('admin.vehicle.plate')}</th>
              <th scope="col" style={cellStyle}>{t('carrier.vehicles.col_car')}</th>
              <th scope="col" style={cellStyle}>{t('admin.vehicle.carrier')}</th>
              <th scope="col" style={cellStyle}>{t('carrier.trips.driver')}</th>
              <th scope="col" style={cellStyle}>{t('admin.vehicles.col_added')}</th>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_actions')}</th>
            </tr>
          </thead>
          <tbody>
            {vehicles.map((vehicle) => {
              // Every row repeats the link's name; the plate describes it.
              const plateId = `vehicle-plate-${vehicle.vehicleId}`;
              return (
                <tr key={vehicle.vehicleId}>
                  <th scope="row" id={plateId} style={cellStyle}>
                    {vehicle.plate}
                  </th>
                  <td style={cellStyle}>
                    {`${vehicle.make} ${vehicle.model}, ${vehicle.year}`}
                  </td>
                  <td style={cellStyle}>
                    {vehicle.carrierName ?? t('admin.vehicle.no_carrier')}
                  </td>
                  <td style={cellStyle}>
                    {vehicle.driverName ?? t('admin.drivers.no_name')}
                  </td>
                  <td style={cellStyle}>
                    {vehicle.createdAt === null
                      ? t('admin.vehicles.added_unknown')
                      : dayOf(vehicle.createdAt)}
                  </td>
                  <td style={cellStyle}>
                    <Link
                      href={`/admin/drivers?id=${encodeURIComponent(vehicle.driverId)}&from=vehicles&vehicle=${encodeURIComponent(vehicle.vehicleId)}`}
                      aria-describedby={plateId}
                      style={{
                        ...dialogButtonStyle('secondary'),
                        display: 'inline-flex',
                        alignItems: 'center',
                        textDecoration: 'none',
                      }}
                    >
                      {t('admin.action.open')}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
