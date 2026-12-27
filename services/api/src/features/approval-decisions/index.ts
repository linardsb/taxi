/**
 * The approval-decisions slice's public API (#319, K3): the one writer of
 * `approval_decisions`, a subject's list of them, where a car stands and
 * whether that counts for rides (#323), what a driver and its carrier are told
 * of a decision (#322, #323), and the test for the writer's unknown-actor
 * failure.
 * Plain functions, no Nest module; it imports neither carriers nor drivers,
 * because both call it.
 */
export {
  driverApprovalNotice,
  driverNotice,
  insertApprovalDecision,
  isUnknownActor,
  listDecisions,
  vehicleCounts,
  vehicleRejectionReason,
  vehicleStanding,
  type ApprovalDecisionInput,
  type ApprovalSubject,
} from './approval-decisions.repository';
