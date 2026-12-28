import { tripCardSchema, type TripCard } from '@taxi/shared';
import { useEffect, useState } from 'react';
import { useSession } from '@/features/auth';
import {
  READ_RETRY_MAX_MS,
  READ_RETRY_MS,
  type RideStatusState,
} from './use-ride-status';

/**
 * The trip card (#326), read again after every status change and every ride
 * read, and retried with backoff while it fails. A failed re-read keeps the
 * card already held.
 *
 * A SWAPPED-OUT DRIVER MUST NOT STAY ON SCREEN, so the held card's driver is
 * hidden, while rendering, in two cases:
 *
 * - the card was asked for at or before the ride last had no driver
 *   (`unassignedAt`). Release and re-assignment can land in one render, so the
 *   status alone would never show that anything changed;
 * - a ride read applied after the card was asked for names another driver.
 *   That is the first sign of a swap whose events came while the phone was
 *   offline. A card asked for later than that read is the newer of the two,
 *   and its driver is shown whatever the read said.
 */
export function useTripCard(
  rideId: string | null,
  {
    revision,
    unassignedAt,
    driverId,
    driverReadAt,
  }: Pick<
    RideStatusState,
    'revision' | 'unassignedAt' | 'driverId' | 'driverReadAt'
  >,
): { card: TripCard | null; failed: boolean } {
  const { api } = useSession();
  const [held, setHeld] = useState<{
    rideId: string;
    /** The ride's revision when this card was ASKED for, not when it arrived. */
    revision: number;
    card: TripCard;
  } | null>(null);
  const [failedRideId, setFailedRideId] = useState<string | null>(null);

  useEffect(() => {
    if (rideId === null) return;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryDelay = READ_RETRY_MS;

    const read = () => {
      void api
        .request('GET', `/rides/${rideId}/trip-card`, {
          schema: tripCardSchema,
        })
        .then((card) => {
          if (disposed) return;
          setHeld({ rideId, revision, card });
          setFailedRideId(null);
        })
        .catch(() => {
          if (disposed) return;
          setFailedRideId(rideId);
          retryTimer = setTimeout(read, retryDelay);
          retryDelay = Math.min(retryDelay * 2, READ_RETRY_MAX_MS);
        });
    };
    read();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
    };
  }, [api, rideId, revision]);

  const failed = rideId !== null && failedRideId === rideId;
  if (held === null || held.rideId !== rideId) return { card: null, failed };
  const outdated =
    held.revision <= unassignedAt ||
    (held.revision < driverReadAt &&
      driverId !== null &&
      driverId !== held.card.assigned?.driverId);
  return {
    card: outdated ? { ...held.card, assigned: null } : held.card,
    failed,
  };
}
