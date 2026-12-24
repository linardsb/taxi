import {
  tripDetailSchema,
  tripPageSchema,
  type Trip,
  type TripDetail,
  type TripPage,
} from '@taxi/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, useSession } from '@/features/auth';
import { loadTrips, saveTrips } from './trip-cache';

/** `offline`: the server was not reached and `data` is the phone's saved copy. */
export type View<T> =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; data: T; offline: boolean };

const codeOf = (error: unknown): string =>
  error instanceof ApiError ? error.code : 'generic';

/**
 * `load` on mount and on every `retry`. The view stays as it was while a retry
 * runs, and an answer that arrives after unmount is dropped: a driver change
 * remounts the screen, so a late page cannot reach the next driver. ONLY
 * `offline` falls back to the saved copy; any other failure is an error.
 */
function useView<T>(
  load: () => Promise<T>,
  saved: () => Promise<T | null>,
  onLoaded?: (data: T) => void,
) {
  const [view, setView] = useState<View<T>>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((data): View<T> => {
        if (!cancelled) onLoaded?.(data);
        return { kind: 'ready', data, offline: false };
      })
      .catch(async (error: unknown): Promise<View<T>> => {
        const code = codeOf(error);
        const data = code === 'offline' ? await saved() : null;
        return data === null
          ? { kind: 'error', code }
          : { kind: 'ready', data, offline: true };
      })
      .then((next) => {
        if (cancelled) return;
        setView(next);
        setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load, saved, onLoaded, attempt]);

  const retry = useCallback(() => {
    setBusy(true);
    setAttempt((n) => n + 1);
  }, []);

  return { view, setView, busy, retry };
}

/** The driver's trips, newest first. Only the first page is kept on the phone. */
export function useTrips(driverId: string) {
  const { api } = useSession();
  const page = useCallback(
    (query: string) =>
      api.request('GET', `/drivers/me/trips${query}`, {
        schema: tripPageSchema,
      }),
    [api],
  );
  const { view, setView, busy, retry } = useView<TripPage>(
    useCallback(() => page(''), [page]),
    useCallback(() => loadTrips(driverId), [driverId]),
    useCallback(
      (first: TripPage) => void saveTrips(driverId, first),
      [driverId],
    ),
  );

  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  /** Appends the page after `before`. A failure keeps what is on screen. */
  const loadMore = (before: string) => {
    setMore({ busy: true, error: null });
    page(`?before=${before}`)
      .then((next) => {
        setView((current) =>
          current.kind === 'ready'
            ? {
                ...current,
                data: {
                  trips: [...current.data.trips, ...next.trips],
                  nextBefore: next.nextBefore,
                },
              }
            : current,
        );
        setMore({ busy: false, error: null });
      })
      .catch((error: unknown) =>
        setMore({ busy: false, error: codeOf(error) }),
      );
  };

  return { view, busy, retry, more, loadMore };
}

/** One trip. `detail` is `null` offline: the saved row has no addresses and no split. */
export function useTrip(driverId: string, tripId: string) {
  const { api } = useSession();
  const { view, busy, retry } = useView<{
    trip: Trip;
    detail: TripDetail | null;
  }>(
    useCallback(
      () =>
        api
          .request('GET', `/drivers/me/trips/${tripId}`, {
            schema: tripDetailSchema,
          })
          .then((detail) => ({ trip: detail, detail })),
      [api, tripId],
    ),
    useCallback(async () => {
      const page = await loadTrips(driverId);
      const trip = page?.trips.find((saved) => saved.id === tripId);
      return trip ? { trip, detail: null } : null;
    }, [driverId, tripId]),
  );
  return { view, busy, retry };
}
