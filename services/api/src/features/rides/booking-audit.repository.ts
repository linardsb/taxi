import { dispatchAuditLog } from '@taxi/db';
import type { DbTx } from '../../common/db/db.module';

/**
 * Who booked a phone ride on whose behalf (#19, S9-2). Called only from
 * `RidesRepository.create`, inside the ride's own transaction (#320, G10): a
 * phone ride and its booking row commit together or not at all. `tx` is
 * REQUIRED, as in `insertRideEvent`.
 *
 * Not `insertAudit` in the dispatch slice: that goes through
 * `rideAssignmentSchema`, which requires a `driverId`, and a phone order has no
 * driver yet — the cascade gives it one seconds later, and that assignment
 * writes its own row. `driverId: null` is therefore what distinguishes a
 * booking row from an assignment row on the same ride.
 *
 * No note in the payload: `rides.dispatcher_note` owns it (#303), and the time
 * is the row's `created_at`.
 */
export async function insertBookingAudit(
  tx: DbTx,
  e: { rideId: string; dispatcherId: string },
): Promise<void> {
  await tx.insert(dispatchAuditLog).values({
    rideId: e.rideId,
    driverId: null,
    source: 'dispatcher',
    dispatcherId: e.dispatcherId,
    reason: null,
    payload: { event: 'booked_on_behalf' },
  });
}
