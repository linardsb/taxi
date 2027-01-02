import { ForbiddenException } from '@nestjs/common';
import { rideEvents, type Db } from '@taxi/db';
import {
  CANCEL_REASON_CODES,
  type CancelReasonCode,
  type Ride,
  type RideEventActorKind,
  type RideEventKind,
  type RideReasonCode,
  type RideStatus,
  type UserRole,
} from '@taxi/shared';
import { and, eq } from 'drizzle-orm';
import type { DbTx } from '../../common/db/db.module';

/**
 * Who caused a ride event, and why (#316). `id` is a `users.id` — null only
 * for `system` (a DB check pins that).
 */
export interface RideEventActor {
  kind: RideEventActorKind;
  id: string | null;
  reasonCode?: RideReasonCode | null;
  /** Free text — stored in an undeletable row, never logged. */
  reasonText?: string | null;
}

export const SYSTEM_ACTOR: RideEventActor = { kind: 'system', id: null };

export function driverActor(driverId: string): RideEventActor {
  return { kind: 'driver', id: driverId };
}

const ACTOR_KIND_BY_ROLE: Record<UserRole, RideEventActorKind | null> = {
  rider: 'rider',
  driver: 'driver',
  dispatcher: 'dispatcher',
  admin: 'admin',
  // A carrier never acts on a ride (#323): refused, not a new actor kind.
  carrier: null,
};

/**
 * A JWT role as an event actor. Typed per role, so a new role is a compile
 * error here; a role that may not act on a ride is refused, never mapped.
 */
export function actorKindFromRole(role: UserRole): RideEventActorKind {
  const kind = ACTOR_KIND_BY_ROLE[role];
  if (kind === null) throw new ForbiddenException('insufficient_role');
  return kind;
}

export interface RideEventInput {
  rideId: string;
  kind: RideEventKind;
  fromStatus: RideStatus | null;
  toStatus: RideStatus;
  actor: RideEventActor;
  driverId?: string | null;
  vehicleId?: string | null;
}

/**
 * Appends one `ride_events` row (#316, K1). `tx` is REQUIRED: an event written
 * outside the change's own transaction is exactly the bug the record layer
 * exists to prevent — a status without its event, or an event without its
 * status. Logs nothing: a failure fails the caller's transaction.
 */
export async function insertRideEvent(
  tx: DbTx,
  e: RideEventInput,
): Promise<void> {
  await tx.insert(rideEvents).values({
    rideId: e.rideId,
    kind: e.kind,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    actorKind: e.actor.kind,
    actorId: e.actor.id,
    reasonCode: e.actor.reasonCode ?? null,
    reasonText: e.actor.reasonText ?? null,
    driverId: e.driverId ?? null,
    vehicleId: e.vehicleId ?? null,
  });
}

/**
 * Per cancelled status, which stored code the rider may read: any code of a
 * driver's, and otherwise only "no driver": Dina's (or an admin's)
 * `dispatcher_no_driver_available` and the platform's `system_no_driver_found`
 * (#326). Every other dispatcher code is audit-only. No other status has one.
 */
const READABLE_BY_RIDER: Partial<Record<RideStatus, 'any' | CancelReasonCode>> =
  {
    cancelled_by_driver: 'any',
    cancelled_by_dispatcher: 'dispatcher_no_driver_available',
    cancelled_by_system: 'system_no_driver_found',
  };

/**
 * The reason code a ride that ended this way tells the rider (K2, MK 541
 * p. 7.3), or null. The one place that decides it, for the read, the
 * `ride:status` event, the push and the phone caller's text.
 */
export function reasonShownToRider(
  status: RideStatus,
  code: CancelReasonCode | null,
): CancelReasonCode | null {
  const readable = READABLE_BY_RIDER[status];
  if (code === null || readable === undefined) return null;
  return readable === 'any' || readable === code ? code : null;
}

/**
 * The reason code the rider may read for this ride, from the event its cancel
 * wrote; null when there is none to show. Never the free text: it is not
 * localised and may name somebody.
 */
export async function findRiderCancelReason(
  db: Db,
  ride: Pick<Ride, 'id' | 'status'>,
): Promise<CancelReasonCode | null> {
  if (READABLE_BY_RIDER[ride.status] === undefined) return null;
  // At most one row: the status is terminal.
  const [row] = await db
    .select({ reasonCode: rideEvents.reasonCode })
    .from(rideEvents)
    .where(
      and(
        eq(rideEvents.rideId, ride.id),
        eq(rideEvents.kind, 'status'),
        eq(rideEvents.toStatus, ride.status),
      ),
    )
    .limit(1);
  return reasonShownToRider(
    ride.status,
    CANCEL_REASON_CODES.find((code) => code === row?.reasonCode) ?? null,
  );
}
