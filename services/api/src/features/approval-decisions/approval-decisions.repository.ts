import { approvalDecisions, users, type Db } from '@taxi/db';
import {
  readDisplayName,
  type AdminDriverDecision,
  type ApprovalDecision,
  type ApprovalReasonCode,
} from '@taxi/shared';
import { desc, eq } from 'drizzle-orm';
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
  /** The deciding user, a `users.id`. */
  actorId: string;
}

/**
 * Appends one `approval_decisions` row (#319, K3). `tx` is REQUIRED: the
 * caller writes the subject's status in the same transaction, so a status
 * never exists without its decision, nor a decision without its status.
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

/**
 * A driver's decisions, newest first by `seq`, never by `decided_at`. No
 * limit: a cut list would hide a decision the record exists to explain, and
 * rows grow with admins' decisions, not with traffic. The note goes to admins
 * and is never logged.
 */
export async function listDriverDecisions(
  db: Db,
  driverId: string,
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
    .where(eq(approvalDecisions.driverId, driverId))
    .orderBy(desc(approvalDecisions.seq));
  return rows.map((r) => ({ ...r, actorName: readDisplayName(r.actorName) }));
}

/**
 * The deciding user is not in `users` (`approval_decisions_actor_id_users_id_fk`):
 * a signed token naming no user. Callers map it to a 401, because an unmapped
 * error reaches Nest's error log with the insert's parameters, the note among them.
 */
export function isUnknownActor(err: unknown): boolean {
  return violatesConstraint(err, 'approval_decisions_actor_id_users_id_fk');
}
