import { Inject, Injectable } from '@nestjs/common';
import { staffAccessLog, type Db } from '@taxi/db';
import { lt } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';

/** How long a staff access row is kept (FPDAL 37, "at most 1 year"; P30): 365 days. */
export const STAFF_ACCESS_RETENTION_MS = 365 * 86_400_000;

/** The one reader and writer of `staff_access_log` (#320). */
@Injectable()
export class StaffAccessLogRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  async record(row: {
    actorId: string;
    subjectId: string | null;
    route: string;
  }): Promise<void> {
    await this.db.insert(staffAccessLog).values(row);
  }

  /** Strictly older than `cutoff`: a row exactly at the cutoff stays. Returns the count deleted. */
  async purgeOlderThan(cutoff: Date): Promise<number> {
    const deleted = await this.db
      .delete(staffAccessLog)
      .where(lt(staffAccessLog.accessedAt, cutoff))
      .returning({ id: staffAccessLog.id });
    return deleted.length;
  }
}
