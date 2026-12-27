import { approvalDecisions, users, type Db } from '@taxi/db';
import {
  canRequestReview,
  driverStatusAfter,
  readDisplayName,
  reasonNeedsText,
  type AdminDriverDecision,
  type ApprovalDecision,
  type ApprovalReasonCode,
  type DriverApprovalNotice,
  type DriverApprovalStatus,
} from '@taxi/shared';
import { desc, eq, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { DbTx } from '../../common/db/db.module';
import { violatesConstraint } from '../../common/db/pg-error';

/** What a decision is about: exactly one carrier, driver or vehicle. */
export interface ApprovalSubject {
  kind: 'carrier' | 'driver' | 'vehicle';
  id: string;
}

export interface ApprovalDecisionInput {
  subject: ApprovalSubject;
  decision: ApprovalDecision;
  reasonCode: ApprovalReasonCode;
  /** The note — stored in an undeletable row, never logged. */
  reasonText: string | null;
  /** The deciding user, or the driver asking for a review: a `users.id`. */
  actorId: string;
}

/**
 * Appends one `approval_decisions` row (#319, K3). `tx` is REQUIRED: the
 * caller writes the subject's status in the same transaction, so a status
 * never exists without its decision, nor a decision without its status. A
 * `review_requested` changes no status (#322); its caller holds the `drivers`
 * row lock instead, which is what keeps one open request per decision. A
 * vehicle's decision writes no status either (#323): the latest one IS the
 * status, and its caller holds the `vehicles` row lock.
 * Writes no status and logs nothing: a failure fails the caller's transaction.
 * The database refuses a code that does not belong to its decision.
 */
export async function insertApprovalDecision(
  tx: DbTx,
  d: ApprovalDecisionInput,
): Promise<void> {
  await tx.insert(approvalDecisions).values({
    carrierId: d.subject.kind === 'carrier' ? d.subject.id : null,
    driverId: d.subject.kind === 'driver' ? d.subject.id : null,
    vehicleId: d.subject.kind === 'vehicle' ? d.subject.id : null,
    decision: d.decision,
    reasonCode: d.reasonCode,
    reasonText: d.reasonText,
    actorId: d.actorId,
  });
}

const SUBJECT_COLUMN = {
  carrier: approvalDecisions.carrierId,
  driver: approvalDecisions.driverId,
  vehicle: approvalDecisions.vehicleId,
} as const satisfies Record<ApprovalSubject['kind'], SQLWrapper>;

/**
 * A subject's decisions, newest first by `seq`, never by `decided_at`. No
 * limit: a cut list would hide a decision the record exists to explain, and
 * rows grow with admins' decisions, not with traffic. The note goes to admins
 * and is never logged; `driverNotice` is what a driver sees of this list.
 */
export async function listDecisions(
  db: Db | DbTx,
  subject: ApprovalSubject,
): Promise<AdminDriverDecision[]> {
  const rows = await db
    .select({
      id: approvalDecisions.id,
      decision: approvalDecisions.decision,
      reasonCode: approvalDecisions.reasonCode,
      reasonText: approvalDecisions.reasonText,
      actorName: users.displayName,
      decidedAt: approvalDecisions.decidedAt,
    })
    .from(approvalDecisions)
    .innerJoin(users, eq(users.id, approvalDecisions.actorId))
    .where(eq(SUBJECT_COLUMN[subject.kind], subject.id))
    .orderBy(desc(approvalDecisions.seq));
  return rows.map((r) => ({ ...r, actorName: readDisplayName(r.actorName) }));
}

/**
 * A car's latest decision inside a statement (#323): a scalar subquery, NULL
 * when none is recorded. Newest by `seq`, as `listDecisions` orders it.
 */
export function latestVehicleDecision(vehicleId: SQLWrapper): SQL {
  return sql`(select ${approvalDecisions.decision} from ${approvalDecisions} where ${approvalDecisions.vehicleId} = ${vehicleId} order by ${approvalDecisions.seq} desc limit 1)`;
}

/**
 * What the driver is told, out of `listDecisions`' newest-first rows
 * (#322). The record holds status decisions and review requests only, so a
 * request that is the newest row is one nobody has decided since.
 *
 * The reason is the latest status decision's, and only when that decision led
 * to the status the driver has now: a status older than the record gets none.
 * Built key by key, so neither the admin's name nor a note beside a named
 * reason can ride along.
 */
export function driverNotice(
  status: DriverApprovalStatus,
  decisions: AdminDriverDecision[],
): DriverApprovalNotice {
  const reviewRequested = decisions[0]?.decision === 'review_requested';
  for (const { decision, reasonCode, reasonText } of decisions) {
    if (decision === 'review_requested') continue;
    if (driverStatusAfter(decision) !== status) break;
    const text = reasonNeedsText(reasonCode) ? reasonText : null;
    return { reason: { code: reasonCode, text }, reviewRequested };
  }
  return { reason: null, reviewRequested };
}

/**
 * THE rule for what a non-admin is told of a driver's decision: the driver
 * (`GET /drivers/me`, #322) and its carrier (`GET /carrier/drivers`, #323)
 * both read it here. A pending or approved driver gets `null` and costs no
 * query; only a decision that went against the driver is shown.
 */
export async function driverApprovalNotice(
  db: Db | DbTx,
  driverId: string,
  status: DriverApprovalStatus,
): Promise<DriverApprovalNotice | null> {
  if (!canRequestReview(status)) return null;
  return driverNotice(
    status,
    await listDecisions(db, { kind: 'driver', id: driverId }),
  );
}

/**
 * The deciding user is not in `users` (`approval_decisions_actor_id_users_id_fk`):
 * a signed token naming no user. Callers map it to a 401: an authentication
 * failure, not a 500.
 */
export function isUnknownActor(err: unknown): boolean {
  return violatesConstraint(err, 'approval_decisions_actor_id_users_id_fk');
}
