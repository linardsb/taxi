/**
 * The approval-decisions slice's public API (#319, K3): the one writer and
 * the one reader of `approval_decisions`, what a driver and its carrier are
 * told of it (#322, #323), and the test for the writer's unknown-actor failure. Plain functions, no Nest module; it imports neither
 * carriers nor drivers, because both call it.
 */
export {
  driverApprovalNotice,
  driverNotice,
  insertApprovalDecision,
  isUnknownActor,
  listDriverDecisions,
  type ApprovalDecisionInput,
  type ApprovalSubject,
} from './approval-decisions.repository';
