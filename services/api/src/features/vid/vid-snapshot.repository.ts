import { Injectable } from '@nestjs/common';
import {
  carriers,
  drivers,
  rideEvents,
  rides,
  rideSnapshots,
  vehicles,
  vidDeliveries,
} from '@taxi/db';
import type { RideStatus } from '@taxi/shared';
import { desc, eq, sql, type SQL } from 'drizzle-orm';
import type { DbTx } from '../../common/db/db.module';

/** When the ride last moved to `status`, from its own history (K2). */
function statusAt(status: RideStatus): SQL<Date | null> {
  return sql`(SELECT ${rideEvents.occurredAt} FROM ${rideEvents}
    WHERE ${rideEvents.rideId} = ${rides.id} AND ${rideEvents.kind} = 'status'
      AND ${rideEvents.toStatus} = ${status}
    ORDER BY ${rideEvents.seq} DESC LIMIT 1)`.mapWith(rideEvents.occurredAt);
}

/** The one writer of `ride_snapshots` and of new `vid_deliveries` rows. */
@Injectable()
export class VidSnapshotRepository {
  /**
   * The ride's VID facts, in the completing transaction: its `completed` event
   * is not committed yet. The carrier is the driver's; the car is the ride's.
   */
  async readFacts(tx: DbTx, rideId: string) {
    const [row] = await tx
      .select({
        orderId: rides.orderId,
        driverId: rides.driverId,
        paymentMethod: rides.paymentMethod,
        distanceMeters: rides.tripDistanceMeters,
        carrierRegisterNumber: carriers.registerNumber,
        plate: vehicles.plate,
        startedAt: statusAt('in_progress'),
        endedAt: statusAt('completed'),
      })
      .from(rides)
      .leftJoin(drivers, eq(drivers.userId, rides.driverId))
      .leftJoin(carriers, eq(carriers.id, drivers.carrierId))
      .leftJoin(vehicles, eq(vehicles.id, rides.vehicleId))
      .where(eq(rides.id, rideId));
    if (!row) throw new Error(`Ride ${rideId} not found in its completion`);
    return row;
  }

  /**
   * A snapshot revision and its `pending` delivery (the columns' defaults):
   * revision 1 at completion, or the next one after a 400 (`revise`).
   */
  async insertRecord(
    tx: DbTx,
    snapshot: Omit<
      typeof rideSnapshots.$inferInsert,
      'id' | 'revision' | 'supersedes' | 'createdAt'
    >,
    identity: { revision: number; supersedes: string | null } = {
      revision: 1,
      supersedes: null,
    },
  ): Promise<void> {
    const [row] = await tx
      .insert(rideSnapshots)
      .values({ ...snapshot, ...identity })
      .returning({ id: rideSnapshots.id });
    await tx.insert(vidDeliveries).values({ snapshotId: row!.id });
  }

  /**
   * The ride's latest revision with its delivery's status. Two `revise` calls
   * running at once can both read `rejected`; the unique `(ride_id, revision)`
   * index refuses the second insert.
   */
  async latestForRevise(tx: DbTx, rideId: string) {
    const [row] = await tx
      .select({
        id: rideSnapshots.id,
        revision: rideSnapshots.revision,
        fareCents: rideSnapshots.fareCents,
        commissionCents: rideSnapshots.commissionCents,
        status: vidDeliveries.status,
      })
      .from(rideSnapshots)
      .innerJoin(vidDeliveries, eq(vidDeliveries.snapshotId, rideSnapshots.id))
      .where(eq(rideSnapshots.rideId, rideId))
      .orderBy(desc(rideSnapshots.revision))
      .limit(1);
    return row;
  }
}
