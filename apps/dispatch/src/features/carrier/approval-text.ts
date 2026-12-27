import {
  APPROVAL_REASON_LABEL_KEYS,
  formatMessage,
  type CarrierVehicle,
  type CarrierVehicleStatus,
  type MessageKey,
} from '@taxi/shared';
import { APPROVAL_LABEL } from '@/features/admin-drivers';

const t = (key: MessageKey) => formatMessage('lv', key);

/** Where a car stands, in words. A new status fails typecheck until it has a label. */
export const VEHICLE_STATUS_LABEL: Record<CarrierVehicleStatus, MessageKey> = {
  pending: APPROVAL_LABEL.pending,
  approved: APPROVAL_LABEL.approved,
  checked: 'carrier.vehicles.status_checked',
  rejected: APPROVAL_LABEL.rejected,
  no_card: 'carrier.licences.state_none',
};

/** The admin's reason as a carrier is told it; «—» when there is none. */
export function reasonText(reason: CarrierVehicle['reason']): string {
  if (reason === null) return '—';
  const label = t(APPROVAL_REASON_LABEL_KEYS[reason.code]);
  return reason.text === null ? label : `${label}: ${reason.text}`;
}
