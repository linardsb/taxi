import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { drivers, type Db } from '@taxi/db';
import { canRequestReview, type DriverApprovalStatus } from '@taxi/shared';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '../../../common/db/db.module';
import {
  driverNotice,
  insertApprovalDecision,
  listDecisions,
} from '../../approval-decisions';

/** A driver asks people to look again at a rejection or suspension (#322, K3). */
@Injectable()
export class DriverReviewService {
  private readonly logger = new Logger(DriverReviewService.name);

  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  /**
   * Records one `review_requested` row and changes no status. A repeat while
   * the last request is undecided writes nothing and succeeds: the record
   * cannot be deleted, and the driver's request does stand.
   *
   * `setApproval` takes the same `drivers` row lock, so a request and a
   * decision about one driver never interleave. The record is read in its own
   * statement AFTER the lock: under READ COMMITTED that is a fresh snapshot,
   * so the second of two concurrent requests sees the first one's row.
   */
  async requestReview(userId: string): Promise<void> {
    const recordedFor = await this.db.transaction(
      async (tx): Promise<DriverApprovalStatus | null> => {
        const [row] = await tx
          .select({ approvalStatus: drivers.approvalStatus })
          .from(drivers)
          .where(eq(drivers.userId, userId))
          .for('update');
        if (!row || !canRequestReview(row.approvalStatus))
          throw new ConflictException('review_not_available');

        const { reviewRequested } = driverNotice(
          row.approvalStatus,
          await listDecisions(tx, { kind: 'driver', id: userId }),
        );
        if (reviewRequested) return null;

        await insertApprovalDecision(tx, {
          subject: { kind: 'driver', id: userId },
          decision: 'review_requested',
          reasonCode: 'review_requested_by_subject',
          reasonText: null,
          actorId: userId,
        });
        return row.approvalStatus;
      },
    );
    if (recordedFor === null) return;

    this.logger.log({
      event: 'driver.approval.review_requested',
      driverId: userId,
      approvalStatus: recordedFor,
      at: new Date().toISOString(),
    });
  }
}
