import {
  riderTripPageSchema,
  type MessageKey,
  type RiderTripPage,
} from '@taxi/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, useSession } from '@/features/auth';
import { errorMessageKey } from '@/features/i18n';

/**
 * The rider's past rides (#17), newest first. `load` serves «show more» and
 * every retry: it asks for the page after the last one that arrived, so a
 * retry repeats the request that failed. Nothing is kept on the phone.
 */
export function useTrips() {
  const { api } = useSession();
  /** `null` until the first page arrives. */
  const [page, setPage] = useState<RiderTripPage | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<MessageKey | null>(null);
  const nextBefore = page?.nextBefore ?? null;

  /** An answer without `before` replaces the list, so asking twice never doubles it. */
  const request = useCallback(
    (before: string | null) =>
      api
        .request(
          'GET',
          `/riders/me/trips${before === null ? '' : `?before=${before}`}`,
          { schema: riderTripPageSchema },
        )
        .then((next) =>
          setPage((current) =>
            before === null || current === null
              ? next
              : { ...next, trips: [...current.trips, ...next.trips] },
          ),
        )
        .catch((cause: unknown) =>
          setError(
            errorMessageKey(cause instanceof ApiError ? cause.code : 'generic'),
          ),
        )
        .finally(() => setBusy(false)),
    [api],
  );

  useEffect(() => {
    void request(null);
  }, [request]);

  const load = () => {
    setError(null);
    setBusy(true);
    void request(nextBefore);
  };

  return { trips: page?.trips ?? null, nextBefore, busy, error, load };
}
