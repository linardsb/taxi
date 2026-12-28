'use client';

import {
  driverDecisionsFrom,
  formatMessage,
  type Language,
  type StatusDecision,
} from '@taxi/shared';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { dialogButtonStyle } from '@/features/override';
import { APPROVAL_ACTION, APPROVAL_LABEL } from './approval-labels';
import { DecisionDialog } from './decision-dialog';
import { DecisionHistory } from './decision-history';
import { alertStyle, fieldsetStyle, statusStyle } from './form-styles';
import { ProfileForm } from './profile-form';
import { useDriverDetail } from './use-drivers';
import { vehicleApprovalHeadingId } from './vehicle-approval';
import { VehicleEditor } from './vehicle-editor';

const LANG: Language = 'lv';
const t = (key: Parameters<typeof formatMessage>[1]) => formatMessage(LANG, key);

const sectionHeading: React.CSSProperties = {
  margin: 0,
  fontSize: 'var(--font-size-lg)',
};

/** One driver (#20): approval, profile, and every car they registered. */
export function DriverDetail({
  id,
  backHref,
  vehicleId = null,
}: Readonly<{
  id: string;
  /** The list the admin came from. */
  backHref: string;
  /** The car the admin came to decide on: the page opens at its approval (#391). */
  vehicleId?: string | null;
}>) {
  const {
    detail,
    carriers,
    busy,
    retry,
    saveProfile,
    decide,
    saveVehicle,
    decideVehicle,
    retireVehicle,
  } = useDriverDetail(id);
  const [decision, setDecision] = useState<StatusDecision | null>(null);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const approvalHeading = useRef<HTMLHeadingElement>(null);
  // Set by a successful delete or decision: the button that had focus (the
  // deleted car's, or the decision just made, which is no longer offered) is
  // gone only once the new detail renders, so focus moves then. After a
  // decision this runs after the dialog's own focus restore, because React
  // runs unmount cleanups before mount effects.
  const focusOnRender = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    const target = focusOnRender.current;
    if (target === null) return;
    focusOnRender.current = null;
    target.focus();
  }, [detail, decision, saved]);

  // Cleared by the first load that succeeds, so a later refresh never moves the
  // admin. Centred: the licence card to check is above the heading and the
  // decision buttons are below it. A car no longer here leaves the page at the top.
  const openAt = useRef(vehicleId);
  useEffect(() => {
    if (openAt.current === null || detail === 'loading' || 'error' in detail) return;
    const target = document.getElementById(vehicleApprovalHeadingId(openAt.current));
    openAt.current = null;
    target?.scrollIntoView({ block: 'center' });
    target?.focus({ preventScroll: true });
  }, [detail]);

  const back = (
    <Link
      href={backHref}
      style={{
        ...dialogButtonStyle('secondary'),
        display: 'inline-flex',
        alignItems: 'center',
        justifySelf: 'start',
        textDecoration: 'none',
      }}
    >
      {t('admin.action.back')}
    </Link>
  );

  if (detail === 'loading') {
    return (
      <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
        {back}
        <p role="status" style={statusStyle}>
          {t('console.loading')}
        </p>
      </section>
    );
  }

  if ('error' in detail) {
    return (
      <section style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
        {back}
        <p role="alert" style={alertStyle}>
          {t(detail.error)}
        </p>
        <button
          type="button"
          onClick={retry}
          style={{ ...dialogButtonStyle('secondary'), justifySelf: 'start' }}
        >
          {t('admin.action.retry')}
        </button>
      </section>
    );
  }

  return (
    <section style={{ display: 'grid', gap: 'var(--spacing-lg)', maxWidth: 880 }}>
      {back}
      <div style={{ display: 'grid', gap: 'var(--spacing-xs)' }}>
        <h1
          ref={heading}
          tabIndex={-1}
          style={{ margin: 0, fontSize: 'var(--font-size-xl)' }}
        >
          {detail.displayName ?? t('admin.drivers.no_name')}
        </h1>
        <p style={statusStyle}>{detail.phone}</p>
      </div>

      <section aria-labelledby="approval-heading" style={fieldsetStyle}>
        <h2 id="approval-heading" ref={approvalHeading} tabIndex={-1} style={sectionHeading}>
          {t('admin.driver.approval')}: {t(APPROVAL_LABEL[detail.approvalStatus])}
        </h2>
        <div style={{ display: 'flex', gap: 'var(--spacing-sm)', flexWrap: 'wrap' }}>
          {driverDecisionsFrom(detail.approvalStatus).map((d) => (
            <button
              key={d}
              type="button"
              disabled={busy}
              onClick={() => {
                setSaved(false);
                setDecision(d);
              }}
              style={dialogButtonStyle(
                d === 'approve' || d === 'reinstate' ? 'primary' : 'secondary',
              )}
            >
              {t(APPROVAL_ACTION[d])}
            </button>
          ))}
        </div>
        <p role="status" style={statusStyle}>
          {saved ? t('admin.saved') : ''}
        </p>
        {decision !== null && (
          <DecisionDialog
            decision={decision}
            driverName={detail.displayName ?? t('admin.drivers.no_name')}
            busy={busy}
            onDecide={decide}
            onDecided={() => {
              focusOnRender.current = approvalHeading.current;
              setDecision(null);
              setSaved(true);
            }}
            onClose={() => setDecision(null)}
          />
        )}
        <DecisionHistory decisions={detail.decisions} />
      </section>

      <section aria-labelledby="profile-heading" style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
        <h2 id="profile-heading" style={sectionHeading}>
          {t('admin.driver.profile')}
        </h2>
        <ProfileForm detail={detail} busy={busy} onSave={saveProfile} />
      </section>

      <section aria-labelledby="vehicles-heading" style={{ display: 'grid', gap: 'var(--spacing-md)' }}>
        <h2 id="vehicles-heading" style={sectionHeading}>
          {t('admin.driver.vehicles')}
        </h2>
        {detail.vehicles.length === 0 && (
          <p style={statusStyle}>{t('admin.drivers.no_vehicles')}</p>
        )}
        {detail.vehicles.map((vehicle) => (
          <VehicleEditor
            key={vehicle.id}
            vehicle={vehicle}
            carriers={carriers}
            busy={busy}
            onSave={(patch) => saveVehicle(vehicle.id, patch)}
            onDecide={(body) => decideVehicle(vehicle.id, body)}
            onDelete={async () => {
              const outcome = await retireVehicle(vehicle.id);
              if (outcome.ok) focusOnRender.current = heading.current;
              return outcome;
            }}
          />
        ))}
      </section>
    </section>
  );
}
