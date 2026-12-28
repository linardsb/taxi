'use client';

import {
  APPROVAL_GATED_VERIFICATION,
  formatMessage,
  vehicleApprovalStatus,
  vehicleDecisionsFrom,
  type AdminVehicle,
  type ApprovalDecisionBody,
  type Language,
  type MessageKey,
  type VehicleDecision,
} from '@taxi/shared';
import { useEffect, useRef, useState } from 'react';
import { dialogButtonStyle } from '@/features/override';
import { APPROVAL_LABEL, VEHICLE_DECISION_TITLE } from './approval-labels';
import { SubjectDecisionDialog } from './decision-dialog';
import { DecisionHistory } from './decision-history';
import { statusStyle } from './form-styles';
import type { Outcome } from './use-drivers';

const LANG: Language = 'lv';

/** What the decision does to rides: only a card the carrier entered waits for an approval. */
function cardNoteOf(card: AdminVehicle['licenceCard']): MessageKey {
  if (card === null) return 'admin.vehicle.card_none';
  return card.verifiedBy === APPROVAL_GATED_VERIFICATION
    ? 'admin.vehicle.card_by_carrier'
    : 'admin.vehicle.card_not_by_carrier';
}

/** The heading a car's approval is reached by: `DriverDetail` opens at it (#391). */
export const vehicleApprovalHeadingId = (vehicleId: string) =>
  `vehicle-${vehicleId}-approval`;

/**
 * One car's approval (#323): its status, what that status does, the decisions
 * an admin may take now and the ones already taken. Every text names the
 * plate, because the page also carries the driver's own approval and a driver
 * can have several cars.
 */
export function VehicleApproval({
  vehicle,
  busy,
  onDecide,
}: Readonly<{
  vehicle: AdminVehicle;
  busy: boolean;
  onDecide: (body: ApprovalDecisionBody) => Promise<Outcome>;
}>) {
  const [decision, setDecision] = useState<VehicleDecision | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Set by a successful decision: the button that opened the dialog is no
  // longer offered, so focus goes to the new status. This runs after the
  // dialog's own focus restore, because React runs unmount cleanups before
  // effects.
  const focusHeading = useRef(false);

  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    heading.current?.focus();
  }, [decision]);

  const withPlate = (key: MessageKey) =>
    formatMessage(LANG, key, { plate: vehicle.plate });
  const latest = vehicle.decisions[0]?.decision ?? null;
  const headingId = vehicleApprovalHeadingId(vehicle.id);

  return (
    <section
      aria-labelledby={headingId}
      style={{ display: 'grid', gap: 'var(--spacing-sm)' }}
    >
      <h3
        id={headingId}
        ref={heading}
        tabIndex={-1}
        style={{ margin: 0, fontSize: 'var(--font-size-md)' }}
      >
        {withPlate('admin.vehicle.approval')}:{' '}
        {formatMessage(LANG, APPROVAL_LABEL[vehicleApprovalStatus(latest)])}
      </h3>
      <p style={statusStyle}>{formatMessage(LANG, cardNoteOf(vehicle.licenceCard))}</p>
      <div style={{ display: 'flex', gap: 'var(--spacing-sm)', flexWrap: 'wrap' }}>
        {vehicleDecisionsFrom(latest).map((d) => (
          <button
            key={d}
            type="button"
            disabled={busy}
            onClick={() => setDecision(d)}
            style={dialogButtonStyle(d === 'approve' ? 'primary' : 'secondary')}
          >
            {withPlate(VEHICLE_DECISION_TITLE[d])}
          </button>
        ))}
      </div>
      {decision !== null && (
        <SubjectDecisionDialog
          decision={decision}
          title={withPlate(VEHICLE_DECISION_TITLE[decision])}
          noteRequiredLabel={
            // Only a car's carrier is shown the note, and only a reject's.
            decision === 'reject' && vehicle.carrierId !== null
              ? 'admin.decision.note_carrier_reads_label'
              : 'admin.decision.note_required_label'
          }
          busy={busy}
          onDecide={onDecide}
          onDecided={() => {
            focusHeading.current = true;
            setDecision(null);
          }}
          onClose={() => setDecision(null)}
        />
      )}
      {vehicle.decisions.length > 0 && (
        <DecisionHistory
          decisions={vehicle.decisions}
          title={withPlate('admin.vehicle.history')}
          headingId={`vehicle-${vehicle.id}-decisions`}
        />
      )}
    </section>
  );
}
