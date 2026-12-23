/**
 * The approval-decisions slice's public API (#319, K3): the one writer of
 * `approval_decisions`. A plain function, no Nest module; it imports neither
 * carriers nor drivers, because both call it.
 */
export {
  insertApprovalDecision,
  type ApprovalDecisionInput,
  type ApprovalSubject,
} from './approval-decisions.repository';
