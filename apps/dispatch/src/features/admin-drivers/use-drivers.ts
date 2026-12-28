'use client';

import type {
  AdminDriverDetail,
  AdminDriverSummary,
  AdminDriverUpdate,
  AdminPendingVehicle,
  AdminVehicle,
  AdminVehicleUpdate,
  ApprovalDecisionBody,
  Carrier,
  DriverApprovalStatus,
  MessageKey,
} from '@taxi/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminAuthExpiredError, adminErrorKey } from '@/features/admin-shell';
import { clearSession } from '@/features/auth';
import * as api from './drivers-api';

export type Outcome = { ok: true } | { ok: false; key: MessageKey };

/**
 * The driver's or car's status changed under the admin (another tab, another admin):
 * the screen refetches so it shows the real status behind the dialog.
 */
const isStale = (outcome: Outcome) =>
  !outcome.ok && outcome.key === 'admin.error.decision_not_allowed';

/**
 * Effects for the two driver screens (#20) and the waiting cars (#391). Loads
 * run in an effect and write state only in the promise callback —
 * `react-hooks/set-state-in-effect` is an error here — so "loading" is DERIVED
 * (no result for the current request yet) rather than set.
 */

/**
 * The write path both driver screens share: one write at a time (a double tap would
 * approve twice, or race a save against a delete), and a dead or non-admin
 * session goes to /login rather than to an error the admin cannot act on.
 */
function useRunner(): {
  busy: boolean;
  run: <T>(write: () => Promise<T>, onOk: (value: T) => void) => Promise<Outcome>;
  onLoadError: (error: unknown) => boolean;
} {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  /** True when the error was an auth failure and has been handled. */
  const onLoadError = useCallback(
    (error: unknown) => {
      if (!(error instanceof AdminAuthExpiredError)) return false;
      clearSession();
      router.replace('/login');
      return true;
    },
    [router],
  );

  const run = useCallback(
    async <T,>(write: () => Promise<T>, onOk: (value: T) => void) => {
      if (inFlight.current) return { ok: false, key: 'admin.error.generic' } as const;
      inFlight.current = true;
      setBusy(true);
      try {
        onOk(await write());
        return { ok: true } as const;
      } catch (error) {
        onLoadError(error);
        return { ok: false, key: adminErrorKey(error) } as const;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [onLoadError],
  );

  return { busy, run, onLoadError };
}

type ListResult = {
  filter: DriverApprovalStatus;
  nonce: number;
  drivers: AdminDriverSummary[] | 'error';
};

export function useDriverList(filter: DriverApprovalStatus): {
  drivers: AdminDriverSummary[] | 'loading' | 'error';
  busy: boolean;
  retry: () => void;
  decide: (userId: string, body: ApprovalDecisionBody) => Promise<Outcome>;
} {
  const { busy, run, onLoadError } = useRunner();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<ListResult | null>(null);

  useEffect(() => {
    let live = true;
    api.listDrivers(filter).then(
      (drivers) => {
        if (live) setResult({ filter, nonce, drivers });
      },
      (error: unknown) => {
        if (live && !onLoadError(error)) setResult({ filter, nonce, drivers: 'error' });
      },
    );
    return () => {
      live = false;
    };
  }, [filter, nonce, onLoadError]);

  // A refetch after an action keeps showing the list it refreshes; only a new
  // filter, or a retry after an error, shows the loading state.
  const stale =
    result === null ||
    result.filter !== filter ||
    (result.drivers === 'error' && result.nonce !== nonce);

  const decide = useCallback(
    async (userId: string, body: ApprovalDecisionBody) => {
      const outcome = await run(
        () => api.setApproval(userId, body),
        () => {
          // The row no longer matches the filter: drop it now, then refetch
          // so a change made in another tab shows up too.
          setResult((r) =>
            r && r.drivers !== 'error'
              ? { ...r, drivers: r.drivers.filter((d) => d.userId !== userId) }
              : r,
          );
          setNonce((n) => n + 1);
        },
      );
      if (isStale(outcome)) setNonce((n) => n + 1);
      return outcome;
    },
    [run],
  );

  return {
    drivers: stale ? 'loading' : result.drivers,
    busy,
    retry: () => setNonce((n) => n + 1),
    decide,
  };
}

type PendingVehiclesResult = {
  nonce: number;
  vehicles: AdminPendingVehicle[] | { error: MessageKey };
};

/** The cars waiting for a decision (#391). Read-only: the driver's page decides. */
export function usePendingVehicles(): {
  vehicles: AdminPendingVehicle[] | 'loading' | { error: MessageKey };
  retry: () => void;
} {
  const { onLoadError } = useRunner();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<PendingVehiclesResult | null>(null);

  useEffect(() => {
    let live = true;
    api.listPendingVehicles().then(
      (vehicles) => {
        if (live) setResult({ nonce, vehicles });
      },
      (error: unknown) => {
        if (live && !onLoadError(error)) {
          setResult({ nonce, vehicles: { error: adminErrorKey(error) } });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [nonce, onLoadError]);

  return {
    vehicles: result?.nonce === nonce ? result.vehicles : 'loading',
    retry: () => setNonce((n) => n + 1),
  };
}

type DetailResult = {
  id: string;
  nonce: number;
  detail: AdminDriverDetail | { error: MessageKey };
  carriers: Carrier[];
};

export function useDriverDetail(id: string): {
  /** A failed load carries its message: a 404 is not a network error. */
  detail: AdminDriverDetail | 'loading' | { error: MessageKey };
  /** Every carrier a car can be linked to (#323); empty until the driver loads. */
  carriers: Carrier[];
  busy: boolean;
  retry: () => void;
  saveProfile: (patch: AdminDriverUpdate) => Promise<Outcome>;
  decide: (body: ApprovalDecisionBody) => Promise<Outcome>;
  saveVehicle: (vehicleId: string, patch: AdminVehicleUpdate) => Promise<Outcome>;
  decideVehicle: (vehicleId: string, body: ApprovalDecisionBody) => Promise<Outcome>;
  retireVehicle: (vehicleId: string) => Promise<Outcome>;
} {
  const { busy, run, onLoadError } = useRunner();
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<DetailResult | null>(null);

  useEffect(() => {
    let live = true;
    // The driver first: an unknown one keeps its own message and asks for no
    // carriers. One load, so the page's loading, error and retry cover both.
    const load = async () => {
      const detail = await api.getDriver(id);
      return { detail, carriers: await api.listCarriers() };
    };
    load().then(
      (loaded) => {
        if (live) setResult({ id, nonce, ...loaded });
      },
      (error: unknown) => {
        if (live && !onLoadError(error)) {
          setResult({ id, nonce, detail: { error: adminErrorKey(error) }, carriers: [] });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [id, nonce, onLoadError]);

  const stale =
    result === null ||
    result.id !== id ||
    ('error' in result.detail && result.nonce !== nonce);

  const replace = useCallback(
    (detail: AdminDriverDetail) => setResult((r) => r && { ...r, detail }),
    [],
  );

  const replaceVehicle = useCallback(
    (vehicle: AdminVehicle) =>
      setResult((r) =>
        r && !('error' in r.detail)
          ? {
              ...r,
              detail: {
                ...r.detail,
                vehicles: r.detail.vehicles.map((v) =>
                  v.id === vehicle.id ? vehicle : v,
                ),
              },
            }
          : r,
      ),
    [],
  );

  return {
    detail: stale ? 'loading' : result.detail,
    carriers: stale ? [] : result.carriers,
    busy,
    retry: () => setNonce((n) => n + 1),
    saveProfile: (patch) => run(() => api.updateDriver(id, patch), replace),
    decide: async (body) => {
      const outcome = await run(() => api.setApproval(id, body), replace);
      if (isStale(outcome)) setNonce((n) => n + 1);
      return outcome;
    },
    saveVehicle: (vehicleId, patch) =>
      run(() => api.updateVehicle(vehicleId, patch), replaceVehicle),
    decideVehicle: async (vehicleId, body) => {
      const outcome = await run(
        () => api.setVehicleApproval(vehicleId, body),
        replaceVehicle,
      );
      if (isStale(outcome)) setNonce((n) => n + 1);
      return outcome;
    },
    // Refetched, not patched locally: deleting an online driver's last car
    // also takes them offline server-side, so the server's copy is the truth.
    retireVehicle: (vehicleId) =>
      run(
        () => api.retireVehicle(vehicleId),
        () => setNonce((n) => n + 1),
      ),
  };
}
