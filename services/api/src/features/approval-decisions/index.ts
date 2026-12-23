/**
 * The approval-decisions slice's public API (#319, K3): the one writer of
 * `approval_decisions`, and the test for its unknown-actor failure. Plain
 * functions, no Nest module; it imports neither carriers nor drivers, because
 * both call it.
 */
export {
  insertApprovalDecision,
  isUnknownActor,
  type ApprovalDecisionInput,
  type ApprovalSubject,
} from './approval-decisions.repository';
