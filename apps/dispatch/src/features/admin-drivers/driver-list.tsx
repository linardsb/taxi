'use client';

import {
  DRIVER_APPROVAL_STATUSES,
  driverDecisionsFrom,
  formatMessage,
  type AdminDriverSummary,
  type DriverApprovalStatus,
  type Language,
  type StatusDecision,
} from '@taxi/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { dialogButtonStyle } from '@/features/override';
import {
  APPROVAL_ACTION,
  APPROVAL_LABEL,
  CATEGORY_LABEL,
  EMPTY_LIST,
} from './approval-labels';
import { DecisionDialog } from './decision-dialog';
import {
  alertStyle,
  checkRowStyle,
  fieldsetStyle,
  statusStyle,
} from './form-styles';
import { useDriverList } from './use-drivers';

const LANG: Language = 'lv';
const t = (key: Parameters<typeof formatMessage>[1]) => formatMessage(LANG, key);

export const cellStyle: React.CSSProperties = {
  padding: 'var(--spacing-sm)',
  borderBottom: '1px solid var(--color-border)',
  textAlign: 'left',
  verticalAlign: 'middle',
};

/** A day as the admin lists print it, in Rīga. */
export const dayOf = (date: Date) =>
  date.toLocaleDateString('lv-LV', { timeZone: 'Europe/Riga' });

/**
 * The review queue (#20): the decisions `driverDecisionsFrom` allows on each
 * row, each through the reason dialog (#319), with the plate and category on
 * the row so the admin decides without opening the driver. The filter is the
 * caller's (it lives in the URL), so returning from a driver keeps it.
 */
export function DriverList({
  filter,
  onFilterChange,
}: Readonly<{
  filter: DriverApprovalStatus;
  onFilterChange: (next: DriverApprovalStatus) => void;
}>) {
  const { drivers, busy, retry, decide } = useDriverList(filter);
  const [open, setOpen] = useState<{
    driver: AdminDriverSummary;
    decision: StatusDecision;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // Set by a decision: the row left the list and took the button that opened
  // the dialog with it, so focus parks on the heading and the next Tab starts
  // from the top of the queue. An effect, so it runs after the dialog's own
  // focus restore (React runs unmount cleanups before mount effects).
  const focusHeading = useRef(false);

  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    heading.current?.focus();
  }, [open]);

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
      <h1
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
      >
        {t('admin.drivers.title')}
      </h1>

      <fieldset style={{ ...fieldsetStyle, display: 'flex', flexWrap: 'wrap' }}>
        <legend>{t('admin.drivers.filter')}</legend>
        {DRIVER_APPROVAL_STATUSES.map((status) => (
          <label key={status} style={checkRowStyle}>
            <input
              type="radio"
              name="approval"
              value={status}
              checked={filter === status}
              onChange={() => {
                setSaved(false);
                onFilterChange(status);
              }}
            />
            {t(APPROVAL_LABEL[status])}
          </label>
        ))}
      </fieldset>

      <p role="status" style={statusStyle}>
        {saved ? t('admin.saved') : ''}
      </p>

      {drivers === 'loading' && (
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      )}

      {drivers === 'error' && (
        <div style={{ display: 'flex', gap: 'var(--spacing-md)', alignItems: 'center' }}>
          <p role="alert" style={alertStyle}>
            {t('admin.drivers.load_failed')}
          </p>
          <button type="button" onClick={retry} style={dialogButtonStyle('secondary')}>
            {t('admin.action.retry')}
          </button>
        </div>
      )}

      {Array.isArray(drivers) && drivers.length === 0 && (
        <p style={statusStyle}>{t(EMPTY_LIST[filter])}</p>
      )}

      {Array.isArray(drivers) && drivers.length > 0 && (
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <caption style={{ textAlign: 'left', paddingBottom: 'var(--spacing-sm)' }}>
            {t(APPROVAL_LABEL[filter])}
          </caption>
          <thead>
            <tr>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_name')}</th>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_phone')}</th>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_vehicles')}</th>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_registered')}</th>
              <th scope="col" style={cellStyle}>{t('admin.drivers.col_actions')}</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map((driver) => {
              // Every row repeats the same button names; the name cell is
              // each button's description, so a screen reader hears whose.
              const nameId = `driver-name-${driver.userId}`;
              return (
                <tr key={driver.userId}>
                  <th scope="row" id={nameId} style={cellStyle}>
                    {driver.displayName ?? t('admin.drivers.no_name')}
                  </th>
                  <td style={cellStyle}>{driver.phone}</td>
                  <td style={cellStyle}>
                    {driver.vehicles.length === 0
                      ? t('admin.drivers.no_vehicles')
                      : driver.vehicles
                          .map((v) => `${v.plate} · ${t(CATEGORY_LABEL[v.category])}`)
                          .join(', ')}
                  </td>
                  <td style={cellStyle}>{dayOf(driver.createdAt)}</td>
                  <td style={cellStyle}>
                    <div style={{ display: 'flex', gap: 'var(--spacing-sm)', flexWrap: 'wrap' }}>
                      {driverDecisionsFrom(driver.approvalStatus).map((decision) => (
                        <button
                          key={decision}
                          type="button"
                          disabled={busy}
                          aria-describedby={nameId}
                          onClick={() => {
                            setSaved(false);
                            setOpen({ driver, decision });
                          }}
                          style={dialogButtonStyle(
                            decision === 'approve' || decision === 'reinstate'
                              ? 'primary'
                              : 'secondary',
                          )}
                        >
                          {t(APPROVAL_ACTION[decision])}
                        </button>
                      ))}
                      <Link
                        // The filter rides along, so the detail's Back returns to it.
                        href={`/admin/drivers?approval=${filter}&id=${encodeURIComponent(driver.userId)}`}
                        aria-describedby={nameId}
                        style={{
                          ...dialogButtonStyle('secondary'),
                          display: 'inline-flex',
                          alignItems: 'center',
                          textDecoration: 'none',
                        }}
                      >
                        {t('admin.action.open')}
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {open !== null && (
        <DecisionDialog
          decision={open.decision}
          driverName={open.driver.displayName ?? t('admin.drivers.no_name')}
          busy={busy}
          onDecide={(body) => decide(open.driver.userId, body)}
          onDecided={() => {
            focusHeading.current = true;
            setOpen(null);
            setSaved(true);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
