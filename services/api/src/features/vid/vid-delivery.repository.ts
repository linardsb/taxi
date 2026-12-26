import { Inject, Injectable } from '@nestjs/common';
import { rideSnapshots, vidDeliveries, type Db } from '@taxi/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from '../../common/db/db.module';
import { VID_BACKOFF_BASE_MS, VID_BACKOFF_MAX_MS } from './vid.policy';

/** One outbox row with what sending it needs from its snapshot. */
const deliveryColumns = {
  id: vidDeliveries.id,
  status: vidDeliveries.status,
  attempts: vidDeliveries.attempts,
  rideId: rideSnapshots.rideId,
  revision: rideSnapshots.revision,
  bodyEncrypted: rideSnapshots.bodyEncrypted,
  credentialRef: rideSnapshots.carrierRegisterNumber,
};

export type VidDeliveryRow = {
  id: string;
  status: typeof vidDeliveries.$inferSelect.status;
  attempts: number;
  rideId: string;
  revision: number;
  bodyEncrypted: string;
  credentialRef: string;
};

/** The state a send leaves on its row; `updated_at` is the trigger's. */
export type VidDeliveryOutcome = Pick<
  typeof vidDeliveries.$inferInsert,
  'status' | 'attempts' | 'lastResponse' | 'receipt'
>;

/** Reads and updates of `vid_deliveries` for the sweeper (#327, part 2). */
@Injectable()
export class VidDeliveryRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Db) {}

  private deliveries() {
    return this.db
      .select(deliveryColumns)
      .from(vidDeliveries)
      .innerJoin(rideSnapshots, eq(rideSnapshots.id, vidDeliveries.snapshotId));
  }

  /** The row a paused queue probes with: the oldest `blocked`. */
  async oldestBlocked(): Promise<VidDeliveryRow | undefined> {
    const [row] = await this.deliveries()
      .where(eq(vidDeliveries.status, 'blocked'))
      .orderBy(asc(vidDeliveries.createdAt))
      .limit(1);
    return row;
  }

  /**
   * `pending` rows due at `now`, oldest first. A row never sent is due at
   * once; one sent `n` times is due `min(base × 2^(n−1), max)` after its last
   * attempt, from the trigger-kept `updated_at` (the exponent is capped so a
   * long-failing row cannot overflow `power`).
   */
  findDue(now: Date, limit: number): Promise<VidDeliveryRow[]> {
    const delayMs = sql`least(${VID_BACKOFF_BASE_MS} * power(2, least(${vidDeliveries.attempts} - 1, 16)), ${VID_BACKOFF_MAX_MS})`;
    return this.deliveries()
      .where(
        and(
          eq(vidDeliveries.status, 'pending'),
          sql`(${vidDeliveries.attempts} = 0 OR ${vidDeliveries.updatedAt} + ${delayMs} * interval '1 millisecond' <= ${now.toISOString()}::timestamptz)`,
        ),
      )
      .orderBy(asc(vidDeliveries.createdAt))
      .limit(limit);
  }

  async saveOutcome(id: string, outcome: VidDeliveryOutcome): Promise<void> {
    await this.db
      .update(vidDeliveries)
      .set(outcome)
      .where(eq(vidDeliveries.id, id));
  }

  /** The oldest row not yet answered for good, and how many there are. */
  async oldestUndelivered(): Promise<
    { id: string; createdAt: Date; count: number } | undefined
  > {
    const [row] = await this.db
      .select({
        id: vidDeliveries.id,
        createdAt: vidDeliveries.createdAt,
        count: sql`count(*) over ()`.mapWith(Number),
      })
      .from(vidDeliveries)
      .where(inArray(vidDeliveries.status, ['pending', 'blocked']))
      .orderBy(asc(vidDeliveries.createdAt))
      .limit(1);
    return row;
  }
}
