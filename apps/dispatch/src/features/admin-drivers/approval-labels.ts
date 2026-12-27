import type {
  ApprovalDecision,
  DriverApprovalStatus,
  Language,
  MessageKey,
  RideCategory,
  StatusDecision,
  VehicleDecision,
} from '@taxi/shared';

/**
 * Enum → catalog key maps. Each is a `Record` over the shared enum, so a new
 * approval status, category or language fails typecheck here until it has a
 * label — nothing falls through to a raw enum value on screen.
 */
export const APPROVAL_LABEL: Record<DriverApprovalStatus, MessageKey> = {
  pending: 'admin.approval.pending',
  approved: 'admin.approval.approved',
  suspended: 'admin.approval.suspended',
  rejected: 'admin.approval.rejected',
};

/**
 * The verb of each decision: the action button and the reason dialog's
 * confirm. Which ones a driver is offered is `driverDecisionsFrom` (#319).
 */
export const APPROVAL_ACTION: Record<StatusDecision, MessageKey> = {
  approve: 'admin.action.approve',
  reject: 'admin.action.reject',
  suspend: 'admin.action.suspend',
  reinstate: 'admin.action.reinstate',
};

/** The reason dialog's title per decision; each takes the driver's `{name}`. */
export const DECISION_TITLE: Record<StatusDecision, MessageKey> = {
  approve: 'admin.decision.title_approve',
  reject: 'admin.decision.title_reject',
  suspend: 'admin.decision.title_suspend',
  reinstate: 'admin.decision.title_reinstate',
};

/** A car's decision, on its button and as its dialog's title; each takes the `{plate}` (#323). */
export const VEHICLE_DECISION_TITLE: Record<VehicleDecision, MessageKey> = {
  approve: 'admin.vehicle.title_approve',
  reject: 'admin.vehicle.title_reject',
};

/**
 * A recorded decision in the history (#319): what was decided, beside
 * `APPROVAL_ACTION`'s verbs. All five, because the record can hold all five.
 */
export const DECISION_LABEL: Record<ApprovalDecision, MessageKey> = {
  approve: 'admin.history.decision_approve',
  reject: 'admin.history.decision_reject',
  suspend: 'admin.history.decision_suspend',
  reinstate: 'admin.history.decision_reinstate',
  review_requested: 'admin.history.decision_review_requested',
};

export const EMPTY_LIST: Record<DriverApprovalStatus, MessageKey> = {
  pending: 'admin.drivers.empty_pending',
  approved: 'admin.drivers.empty_approved',
  suspended: 'admin.drivers.empty_suspended',
  rejected: 'admin.drivers.empty_rejected',
};

export const CATEGORY_LABEL: Record<RideCategory, MessageKey> = {
  standard: 'admin.category.standard',
  fastest: 'admin.category.fastest',
  limo: 'admin.category.limo',
  vip: 'admin.category.vip',
};

/** The driver app's own language names — the same words the driver picked. */
export const LANGUAGE_LABEL: Record<Language, MessageKey> = {
  lv: 'driver.lang.lv',
  ru: 'driver.lang.ru',
  en: 'driver.lang.en',
};
