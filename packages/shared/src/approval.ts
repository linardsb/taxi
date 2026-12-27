import type {
  CarrierStatus,
  DriverApprovalStatus,
  LicenceVerification,
} from './enums';
import type { MessageKey } from './i18n/lv';

/**
 * Approval decisions (#319, architecture K3): who decided what about a
 * carrier, driver or vehicle, why, and when. People decide; nothing in the
 * system approves or suspends on its own.
 *
 * Every tuple here is a written-out literal, never a `.filter()` of another:
 * `@taxi/db` builds pg enums from them, and a code stored in an
 * `approval_decisions` row (a protected record) can never be renamed or
 * removed — only added to (an `ALTER TYPE`).
 */

/** Every decision the record holds — the `approval_decision` pg enum. */
export const APPROVAL_DECISIONS = [
  'approve',
  'reject',
  'suspend',
  'reinstate',
  'review_requested',
] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** The decisions that move a status. `review_requested` changes nobody's. */
export const STATUS_DECISIONS = [
  'approve',
  'reject',
  'suspend',
  'reinstate',
] as const satisfies readonly ApprovalDecision[];
export type StatusDecision = (typeof STATUS_DECISIONS)[number];

/** Every reason code — the `approval_reason_code` pg enum. Kept apart from `RIDE_REASON_CODES`. */
export const APPROVAL_REASON_CODES = [
  'approve_checks_passed',
  'approve_decision_reviewed',
  'approve_other',
  'reject_documents_missing',
  'reject_documents_invalid',
  'reject_requirements_not_met',
  'reject_safety_concern',
  'reject_other',
  'suspend_documents_expired',
  'suspend_requirements_not_met',
  'suspend_safety_concern',
  'suspend_complaint_under_review',
  'suspend_own_request',
  'suspend_other',
  'reinstate_issue_resolved',
  'reinstate_decision_reviewed',
  'reinstate_own_request',
  'reinstate_other',
  'review_requested_by_subject',
] as const;
export type ApprovalReasonCode = (typeof APPROVAL_REASON_CODES)[number];

/**
 * The codes each decision may carry. A code belongs to exactly one decision
 * and starts with its name: the database's `approval_decisions_reason_matches_ck`
 * checks that prefix, and `tests/approval.test.ts` pins it.
 */
export const APPROVAL_REASONS = {
  approve: [
    'approve_checks_passed',
    'approve_decision_reviewed',
    'approve_other',
  ],
  reject: [
    'reject_documents_missing',
    'reject_documents_invalid',
    'reject_requirements_not_met',
    'reject_safety_concern',
    'reject_other',
  ],
  suspend: [
    'suspend_documents_expired',
    'suspend_requirements_not_met',
    'suspend_safety_concern',
    'suspend_complaint_under_review',
    'suspend_own_request',
    'suspend_other',
  ],
  reinstate: [
    'reinstate_issue_resolved',
    'reinstate_decision_reviewed',
    'reinstate_own_request',
    'reinstate_other',
  ],
  review_requested: ['review_requested_by_subject'],
} as const satisfies Record<ApprovalDecision, readonly ApprovalReasonCode[]>;

export function isApprovalReasonFor(
  decision: ApprovalDecision,
  code: ApprovalReasonCode,
): boolean {
  return (APPROVAL_REASONS[decision] as readonly ApprovalReasonCode[]).includes(
    code,
  );
}

/**
 * THE allowed moves, keyed by the subject's current status. Any decision not
 * listed, a repeat of the current one included, is refused. Read only through
 * `approvalMove()`, or for drivers `driverApprovalMove()`/`driverDecisionsFrom()`,
 * or for vehicles `vehicleDecisionsFrom()`; no caller keeps a transition check
 * of its own.
 */
export const ALLOWED_DECISIONS: Record<
  CarrierStatus,
  readonly StatusDecision[]
> = {
  pending: ['approve', 'reject'],
  active: ['suspend', 'reject'],
  suspended: ['reinstate', 'reject'],
  rejected: ['approve'],
};

/** The status each decision leads to. */
export const STATUS_AFTER_DECISION: Record<StatusDecision, CarrierStatus> = {
  approve: 'active',
  reinstate: 'active',
  suspend: 'suspended',
  reject: 'rejected',
};

/** The status `decision` moves `from` to, or `null` when the move is not allowed. */
export function approvalMove(
  from: CarrierStatus,
  decision: StatusDecision,
): CarrierStatus | null {
  return ALLOWED_DECISIONS[from].includes(decision)
    ? STATUS_AFTER_DECISION[decision]
    : null;
}

/**
 * A driver's approval status in the carrier's names: drivers say `approved`
 * where carriers say `active` (#20 predates K3). The one table above serves
 * both through this map; there is no driver copy of it.
 */
const DRIVER_STANDING: Record<DriverApprovalStatus, CarrierStatus> = {
  pending: 'pending',
  approved: 'active',
  suspended: 'suspended',
  rejected: 'rejected',
};

/** The decisions `ALLOWED_DECISIONS` permits from a driver's status. */
export function driverDecisionsFrom(
  from: DriverApprovalStatus,
): readonly StatusDecision[] {
  return ALLOWED_DECISIONS[DRIVER_STANDING[from]];
}

/**
 * THE driver status a decision leads to, in the driver's names. Read by the
 * move below, the api's `driverNotice` and the admin decision dialog.
 */
export function driverStatusAfter(
  decision: StatusDecision,
): DriverApprovalStatus {
  const to = STATUS_AFTER_DECISION[decision];
  return to === 'active' ? 'approved' : to;
}

/** `approvalMove` for a driver: the status `decision` moves `from` to, or `null`. */
export function driverApprovalMove(
  from: DriverApprovalStatus,
  decision: StatusDecision,
): DriverApprovalStatus | null {
  return approvalMove(DRIVER_STANDING[from], decision)
    ? driverStatusAfter(decision)
    : null;
}

/** The decisions an admin takes about a vehicle (#323): no suspend, no reinstate. */
export const VEHICLE_DECISIONS = [
  'approve',
  'reject',
] as const satisfies readonly StatusDecision[];
export type VehicleDecision = (typeof VEHICLE_DECISIONS)[number];

/**
 * The status of a vehicle from its decisions alone, in the driver's names, as
 * the admin's form shows it (`null` = none recorded). No column stores it. A
 * decision that is not a vehicle's leaves it pending. What its carrier is told
 * and what dispatch counts also depend on who entered the licence card: that
 * is the api's `vehicleStanding`.
 */
export function vehicleApprovalStatus(
  latest: ApprovalDecision | null,
): DriverApprovalStatus {
  const decision = VEHICLE_DECISIONS.find((d) => d === latest);
  return decision ? driverStatusAfter(decision) : 'pending';
}

/**
 * The decisions a vehicle may get next: `ALLOWED_DECISIONS` from its status,
 * less the two it never takes. The api's check and the admin's buttons.
 */
export function vehicleDecisionsFrom(
  latest: ApprovalDecision | null,
): readonly VehicleDecision[] {
  const allowed = driverDecisionsFrom(vehicleApprovalStatus(latest));
  return VEHICLE_DECISIONS.filter((d) => allowed.includes(d));
}

/**
 * THE licence card that counts only on an approved vehicle (#323): one the
 * carrier entered. Any other card counts unless the vehicle is rejected. Read
 * by the api's `vehicleStanding` and the admin vehicle editor.
 */
export const APPROVAL_GATED_VERIFICATION =
  'carrier_attestation' as const satisfies LicenceVerification;

/**
 * THE drivers a decision went against, who see it with its reason and may ask
 * for a review of it (#322). The api, the driver app's gate and notice, and
 * the admin decision dialog all call this; none restates the two statuses.
 */
export function canRequestReview(status: DriverApprovalStatus): boolean {
  return status === 'rejected' || status === 'suspended';
}

/** Label key per code. A code without a string is a compile error here. */
export const APPROVAL_REASON_LABEL_KEYS: Record<
  ApprovalReasonCode,
  MessageKey
> = {
  approve_checks_passed: 'approval_reason.approve_checks_passed',
  approve_decision_reviewed: 'approval_reason.approve_decision_reviewed',
  approve_other: 'approval_reason.approve_other',
  reject_documents_missing: 'approval_reason.reject_documents_missing',
  reject_documents_invalid: 'approval_reason.reject_documents_invalid',
  reject_requirements_not_met: 'approval_reason.reject_requirements_not_met',
  reject_safety_concern: 'approval_reason.reject_safety_concern',
  reject_other: 'approval_reason.reject_other',
  suspend_documents_expired: 'approval_reason.suspend_documents_expired',
  suspend_requirements_not_met: 'approval_reason.suspend_requirements_not_met',
  suspend_safety_concern: 'approval_reason.suspend_safety_concern',
  suspend_complaint_under_review:
    'approval_reason.suspend_complaint_under_review',
  suspend_own_request: 'approval_reason.suspend_own_request',
  suspend_other: 'approval_reason.suspend_other',
  reinstate_issue_resolved: 'approval_reason.reinstate_issue_resolved',
  reinstate_decision_reviewed: 'approval_reason.reinstate_decision_reviewed',
  reinstate_own_request: 'approval_reason.reinstate_own_request',
  reinstate_other: 'approval_reason.reinstate_other',
  review_requested_by_subject: 'approval_reason.review_requested_by_subject',
};
